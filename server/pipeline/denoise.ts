/**
 * 去噪主循环：按调度表逐步调用主干网络预测噪声，并做 CFG 与欧拉祖先更新。
 * 主干网络通过 `predict` 注入，单测可用假实现统计调用次数。
 */
import { AppError } from '../errors'
import { type Schedule, applyCfg, eulerAncestralStep } from './scheduler'
import type { Rng } from './tensor'

/** 单次主干网络前向请求（batch 固定为 1） */
export interface PredictRequest {
  /** 潜变量，长度 channels*height*width */
  sample: Float32Array
  channels: number
  height: number
  width: number
  timestep: number
  /** 条件张量，长度 seqLen*hiddenSize */
  encoderHiddenStates: Float32Array
}

/** 噪声预测器（真实实现走 ONNX UNet） */
export type EpsPredictor = (request: PredictRequest) => Promise<Float32Array>

export interface DenoiseInput {
  initialLatent: Float32Array
  channels: number
  height: number
  width: number
  schedule: Schedule
  /** 正向条件 */
  cond: Float32Array
  /** 负向条件 */
  uncond: Float32Array
  /** 引导强度，>1 时每步执行两次前向 */
  guidance: number
  rng: Rng
  predict: EpsPredictor
  onStep?: (step: number, total: number, elapsedMs: number) => void
}

/** 执行完整去噪循环，返回最终潜变量 */
export async function denoise(input: DenoiseInput): Promise<Float32Array> {
  const { schedule, cond, uncond, guidance, predict } = input
  const total = schedule.timesteps.length
  const startedAt = Date.now()
  let latent = input.initialLatent

  for (let i = 0; i < total; i++) {
    const timestep = schedule.timesteps[i]
    const base = {
      sample: latent,
      channels: input.channels,
      height: input.height,
      width: input.width,
      timestep,
    }

    let eps: Float32Array
    if (guidance > 1) {
      // 分别前向，避免依赖 UNet 对 batch>1 的支持差异
      const uncondEps = await predict({ ...base, encoderHiddenStates: uncond })
      const condEps = await predict({ ...base, encoderHiddenStates: cond })
      eps = applyCfg(condEps, uncondEps, guidance)
    } else {
      eps = await predict({ ...base, encoderHiddenStates: cond })
    }

    if (eps.length !== latent.length) {
      throw new AppError(
        'GENERATION_FAILED',
        `主干网络输出长度 ${eps.length} 与潜变量 ${latent.length} 不一致`,
      )
    }

    latent = eulerAncestralStep(latent, eps, schedule.sigmas[i], schedule.sigmas[i + 1], input.rng)
    input.onStep?.(i + 1, total, Date.now() - startedAt)
  }

  return latent
}
