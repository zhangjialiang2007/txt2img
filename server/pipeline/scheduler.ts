/**
 * Euler Ancestral 采样调度器。
 * 公式与 timestep 选取对齐 diffusers 的 EulerAncestralDiscreteScheduler 默认配置
 * （scaled_linear beta、1000 训练步、leading 间距）。
 */
import { type Rng, randnArray } from './tensor'

/** 调度参数 */
export interface ScheduleOptions {
  /** 推理步数（1~50） */
  steps: number
  /** 训练阶段总步数，默认 1000 */
  trainTimesteps?: number
  betaStart?: number
  betaEnd?: number
}

/** 一次生成的噪声调度表 */
export interface Schedule {
  /** 从大到小排列的时间步 */
  timesteps: number[]
  /** 与 timesteps 一一对应，末尾追加 0 作为终止 sigma */
  sigmas: Float32Array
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

  // timesteps = round(linspace(0, T-1, steps+1)) 先反转为递减，再去掉末尾（对应 diffusers 的 [::-1][:-1]）
  const raw: number[] = []
  for (let i = 0; i <= steps; i++) {
    raw.push(Math.round((i * (trainTimesteps - 1)) / steps))
  }
  raw.reverse()
  raw.pop()
  const timesteps = raw

  const sigmas = new Float32Array(steps + 1)
  for (let i = 0; i < steps; i++) {
    const alpha = alphasCumprod[timesteps[i]]
    sigmas[i] = Math.sqrt((1 - alpha) / alpha)
  }
  sigmas[steps] = 0

  return { timesteps, sigmas }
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
 * 单步欧拉祖先更新：x ← x + eps * (sigmaDown - sigmaFrom) + noise * sigmaUp。
 * sigmaTo 为 0 时不再注入噪声（保证最后一步输出确定）。
 */
export function eulerAncestralStep(
  x: Float32Array,
  eps: Float32Array,
  sigmaFrom: number,
  sigmaTo: number,
  rng: Rng,
): Float32Array {
  if (x.length !== eps.length) {
    throw new RangeError('欧拉更新时 sample 与预测张量长度不一致')
  }

  const sigmaUp =
    sigmaTo > 0 && sigmaFrom > 0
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
