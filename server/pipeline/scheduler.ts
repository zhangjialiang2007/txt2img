/**
 * Euler 采样调度器与单步更新。
 * 时间步、sigma 与缩放语义对齐 diffusers 的 EulerDiscreteScheduler：
 * scaled_linear beta、1000 训练步、trailing 间距、init_noise_sigma 与 scale_model_input。
 * SD 2.x / SD-Turbo 自带配置为 trailing + steps_offset=1（offset 只作用于 leading）。
 */
import { type Rng, randnArray } from './tensor'

/** 时间步间距策略，语义同 diffusers 的 timestep_spacing */
export type TimestepSpacing = 'leading' | 'trailing'

/** 调度参数 */
export interface ScheduleOptions {
  /** 推理步数（1~50） */
  steps: number
  /** 训练阶段总步数，默认 1000 */
  trainTimesteps?: number
  betaStart?: number
  betaEnd?: number
  /** 时间步间距，默认 trailing（SD 2.x / SD-Turbo） */
  timestepSpacing?: TimestepSpacing
  /** leading 间距下的训练步偏移，默认 1 */
  stepsOffset?: number
}

/** 一次生成的噪声调度表 */
export interface Schedule {
  /** 从大到小排列的时间步 */
  timesteps: number[]
  /** 与 timesteps 一一对应，末尾追加 0 作为终止 sigma */
  sigmas: Float32Array
  /** 初始潜变量应乘的系数（diffusers 的 init_noise_sigma） */
  initNoiseSigma: number
}

/**
 * 构建 sigma 序列。
 * beta 采用 scaled_linear：在 sqrt 空间线性插值后再平方。
 */
export function buildSchedule(options: ScheduleOptions): Schedule {
  const { steps } = options
  if (!Number.isInteger(steps) || steps < 1 || steps > 50) {
    throw new RangeError(`steps 必须是 1~50 的整数，收到 ${steps}`)
  }

  const trainTimesteps = options.trainTimesteps ?? 1000
  const betaStart = options.betaStart ?? 0.00085
  const betaEnd = options.betaEnd ?? 0.012
  const spacing = options.timestepSpacing ?? 'trailing'
  const offset = options.stepsOffset ?? 1

  // beta_t = (sqrt(betaStart) + t/(T-1) * (sqrt(betaEnd) - sqrt(betaStart)))^2
  const sqrtStart = Math.sqrt(betaStart)
  const sqrtEnd = Math.sqrt(betaEnd)
  const alphasCumprod = new Float64Array(trainTimesteps)
  let cumulative = 1
  for (let t = 0; t < trainTimesteps; t++) {
    const ratio = trainTimesteps === 1 ? 0 : t / (trainTimesteps - 1)
    const sqrtBeta = sqrtStart + (sqrtEnd - sqrtStart) * ratio
    const beta = sqrtBeta * sqrtBeta
    cumulative *= 1 - beta
    alphasCumprod[t] = cumulative
  }

  // 与 diffusers set_timesteps 一致：
  // trailing → round(arange(T, 0, -T/N)) - 1；leading → round(arange(N) * floor(T/N)) + offset，再反转
  const timesteps: number[] = []
  if (spacing === 'trailing') {
    const stepRatio = trainTimesteps / steps
    for (let i = 0; i < steps; i++) {
      timesteps.push(Math.round(trainTimesteps - i * stepRatio) - 1)
    }
  } else {
    const stepRatio = Math.floor(trainTimesteps / steps)
    for (let i = 0; i < steps; i++) {
      timesteps.push(Math.round(i * stepRatio) + offset)
    }
    timesteps.reverse()
  }
  for (let i = 0; i < timesteps.length; i++) {
    timesteps[i] = Math.min(Math.max(timesteps[i], 0), trainTimesteps - 1)
  }

  const sigmas = new Float32Array(steps + 1)
  for (let i = 0; i < steps; i++) {
    const alpha = alphasCumprod[timesteps[i]]
    sigmas[i] = Math.sqrt((1 - alpha) / alpha)
  }
  sigmas[steps] = 0

  // init_noise_sigma：trailing/linspace 取最大 sigma，leading 需补偿 scale_model_input 的放大
  const maxSigma = sigmas[0]
  const initNoiseSigma =
    spacing === 'trailing' ? maxSigma : Math.sqrt(maxSigma * maxSigma + 1)

  return { timesteps, sigmas, initNoiseSigma }
}

/**
 * EulerDiscrete 的 scale_model_input：UNet 输入为 x / sqrt(sigma² + 1)。
 * 若不缩放，输入幅度会随步数变化几个数量级，出图基本不可用。
 */
export function scaleModelInput(x: Float32Array, sigma: number): Float32Array {
  const factor = 1 / Math.sqrt(sigma * sigma + 1)
  const out = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) out[i] = x[i] * factor
  return out
}

/**
 * 无分类器引导：eps = uncond + guidance * (cond - uncond)。
 * 结果写回新数组，不修改入参。
 */
export function applyCfg(
  cond: Float32Array,
  uncond: Float32Array,
  guidance: number,
): Float32Array {
  if (cond.length !== uncond.length) {
    throw new RangeError('CFG 输入长度不一致')
  }
  const out = new Float32Array(cond.length)
  for (let i = 0; i < cond.length; i++) {
    out[i] = uncond[i] + guidance * (cond[i] - uncond[i])
  }
  return out
}

/**
 * 单步欧拉更新：x ← x + eps * (sigmaDown - sigmaFrom) + noise * sigmaUp。
 * ancestral 为 false 时退化为 Euler（不注入噪声），sigmaTo 为 0 时同样不再注入噪声。
 */
export function eulerStep(
  x: Float32Array,
  eps: Float32Array,
  sigmaFrom: number,
  sigmaTo: number,
  rng: Rng,
  ancestral = false,
): Float32Array {
  if (x.length !== eps.length) {
    throw new RangeError('欧拉更新时 sample 与预测张量长度不一致')
  }

  const sigmaUp =
    ancestral && sigmaTo > 0 && sigmaFrom > 0
      ? Math.sqrt((sigmaTo * sigmaTo * (sigmaFrom * sigmaFrom - sigmaTo * sigmaTo)) / (sigmaFrom * sigmaFrom))
      : 0
  const sigmaDown = Math.sqrt(Math.max(sigmaTo * sigmaTo - sigmaUp * sigmaUp, 0))
  const dt = sigmaDown - sigmaFrom

  const noise = sigmaUp > 0 ? randnArray(x.length, rng) : undefined
  const out = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) {
    out[i] = x[i] + eps[i] * dt + (noise ? noise[i] * sigmaUp : 0)
  }
  return out
}
