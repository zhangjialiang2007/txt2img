import { describe, expect, it, vi } from 'vitest'
import { type PredictRequest, denoise } from './denoise'
import { buildSchedule } from './scheduler'
import { mulberry32 } from './tensor'

const schedule = buildSchedule({ steps: 4 })
const LATENT_SIZE = 4

/** 固定返回全 value 的预测器，长度与输入潜变量一致 */
function constPredictor(value: number) {
  return vi.fn(async (request: PredictRequest) => new Float32Array(request.sample.length).fill(value))
}

function baseInput() {
  return {
    initialLatent: new Float32Array(LATENT_SIZE),
    channels: 4,
    height: 1,
    width: 1,
    schedule,
    cond: new Float32Array([1]),
    uncond: new Float32Array([2]),
    rng: mulberry32(7),
  }
}

describe('denoise', () => {
  it('CFG=1 时每步一次前向，并按步回调', async () => {
    const predict = constPredictor(0)
    const onStep = vi.fn()

    await denoise({ ...baseInput(), guidance: 1, predict, onStep })

    expect(predict).toHaveBeenCalledTimes(4)
    expect(predict.mock.calls[0][0].timestep).toBe(schedule.timesteps[0])
    expect(onStep).toHaveBeenCalledTimes(4)
    expect(onStep.mock.calls.map((call) => [call[0], call[1]])).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ])
  })

  it('CFG>1 时每步两次前向，顺序为先负向后正向', async () => {
    const predict = constPredictor(0)
    const input = baseInput()

    await denoise({ ...input, guidance: 7, predict })

    expect(predict).toHaveBeenCalledTimes(8)
    for (let step = 0; step < 4; step++) {
      expect(predict.mock.calls[step * 2][0].encoderHiddenStates).toBe(input.uncond)
      expect(predict.mock.calls[step * 2 + 1][0].encoderHiddenStates).toBe(input.cond)
    }
  })

  it('同种子两次生成的潜变量逐元素一致', async () => {
    const first = await denoise({ ...baseInput(), guidance: 1, predict: constPredictor(0.1) })
    const second = await denoise({ ...baseInput(), guidance: 1, predict: constPredictor(0.1) })

    expect(Array.from(first)).toEqual(Array.from(second))
  })

  it('ancestral=true 时不同种子得到不同潜变量', async () => {
    const input = baseInput()
    const first = await denoise({
      ...input,
      guidance: 1,
      ancestral: true,
      predict: constPredictor(0.1),
    })
    const second = await denoise({
      ...input,
      guidance: 1,
      ancestral: true,
      rng: mulberry32(8),
      predict: constPredictor(0.1),
    })

    expect(Array.from(first)).not.toEqual(Array.from(second))
  })

  it('默认非祖先采样时更新完全确定，与种子无关', async () => {
    const input = baseInput()
    const first = await denoise({ ...input, guidance: 1, predict: constPredictor(0.1) })
    const second = await denoise({
      ...input,
      guidance: 1,
      rng: mulberry32(8),
      predict: constPredictor(0.1),
    })

    expect(Array.from(first)).toEqual(Array.from(second))
  })

  it('EulerDiscrete 下喂给主干网络的输入按 sigma 缩放', async () => {
    const predict = constPredictor(0)
    const initialLatent = new Float32Array(LATENT_SIZE).fill(1)

    await denoise({ ...baseInput(), initialLatent, guidance: 1, predict })

    const sigma = schedule.sigmas[0]
    expect(predict.mock.calls[0][0].sample[0]).toBeCloseTo(
      1 / Math.sqrt(sigma * sigma + 1),
      6,
    )
  })

  it('预测张量长度不一致时报 GENERATION_FAILED', async () => {
    const predict = vi.fn(async () => new Float32Array(2))

    await expect(denoise({ ...baseInput(), guidance: 1, predict })).rejects.toMatchObject({
      code: 'GENERATION_FAILED',
    })
  })
})
