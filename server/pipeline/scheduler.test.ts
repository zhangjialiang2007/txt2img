import { describe, expect, it } from 'vitest'
import { applyCfg, buildSchedule, eulerStep, scaleModelInput } from './scheduler'
import { mulberry32 } from './tensor'

describe('buildSchedule', () => {
  it('默认 trailing 间距：4 步为 [999, 749, 499, 249]', () => {
    const { timesteps } = buildSchedule({ steps: 4 })
    expect(timesteps).toEqual([999, 749, 499, 249])
  })

  it('leading 间距使用整数步长并叠加 steps_offset', () => {
    const { timesteps } = buildSchedule({ steps: 3, timestepSpacing: 'leading', stepsOffset: 1 })
    expect(timesteps).toEqual([667, 334, 1])
  })

  it('sigma 严格递减且末位为 0', () => {
    const { sigmas } = buildSchedule({ steps: 4 })
    expect(sigmas).toHaveLength(5)
    for (let i = 1; i < sigmas.length; i++) {
      expect(sigmas[i]).toBeLessThan(sigmas[i - 1])
    }
    expect(sigmas[sigmas.length - 1]).toBe(0)
  })

  it('trailing 的初始 sigma 落在 SD 系列的 14.6 附近', () => {
    const { sigmas } = buildSchedule({ steps: 4 })
    expect(sigmas[0]).toBeGreaterThan(14)
    expect(sigmas[0]).toBeLessThan(15)
  })

  it('trailing 的 init_noise_sigma 等于最大 sigma，leading 需补偿平方和', () => {
    const trailing = buildSchedule({ steps: 4 })
    expect(trailing.initNoiseSigma).toBeCloseTo(trailing.sigmas[0], 6)

    const leading = buildSchedule({ steps: 4, timestepSpacing: 'leading' })
    expect(leading.initNoiseSigma).toBeCloseTo(
      Math.sqrt(leading.sigmas[0] ** 2 + 1),
      6,
    )
  })

  it('步数不同不影响首个 sigma 量级，但影响序列长度', () => {
    const one = buildSchedule({ steps: 1 })
    const twenty = buildSchedule({ steps: 20 })
    expect(one.sigmas).toHaveLength(2)
    expect(twenty.sigmas).toHaveLength(21)
    expect(twenty.sigmas[0]).toBeCloseTo(one.sigmas[0], 3)
  })

  it('非法步数抛 RangeError', () => {
    expect(() => buildSchedule({ steps: 0 })).toThrow(RangeError)
    expect(() => buildSchedule({ steps: 51 })).toThrow(RangeError)
    expect(() => buildSchedule({ steps: 2.5 })).toThrow(RangeError)
  })
})

describe('scaleModelInput', () => {
  it('按 1/sqrt(sigma^2+1) 缩放', () => {
    const x = new Float32Array([3, 4])
    const out = scaleModelInput(x, 2)
    expect(out[0]).toBeCloseTo(3 / Math.sqrt(5), 6)
    expect(out[1]).toBeCloseTo(4 / Math.sqrt(5), 6)
  })

  it('不修改入参', () => {
    const x = new Float32Array([1])
    scaleModelInput(x, 10)
    expect(x[0]).toBe(1)
  })
})

describe('applyCfg', () => {
  it('guidance=1 时等价于取条件预测', () => {
    const cond = new Float32Array([1, 2])
    const uncond = new Float32Array([3, 4])
    expect(Array.from(applyCfg(cond, uncond, 1))).toEqual([1, 2])
  })

  it('按 uncond + guidance*(cond-uncond) 计算', () => {
    const cond = new Float32Array([2, 4])
    const uncond = new Float32Array([1, 1])
    expect(Array.from(applyCfg(cond, uncond, 2))).toEqual([3, 7])
  })

  it('长度不一致抛 RangeError', () => {
    expect(() => applyCfg(new Float32Array(2), new Float32Array(3), 1)).toThrow(RangeError)
  })
})

describe('eulerStep', () => {
  it('sigmaTo 为 0 时不注入噪声，结果确定', () => {
    const x = new Float32Array([0, 0])
    const eps = new Float32Array([1, 1])
    const a = eulerStep(x, eps, 1, 0, mulberry32(1))
    const b = eulerStep(x, eps, 1, 0, mulberry32(999))
    expect(Array.from(a)).toEqual([-1, -1])
    expect(Array.from(a)).toEqual(Array.from(b))
  })

  it('非祖先模式下仅做确定性欧拉更新', () => {
    const x = new Float32Array([1, 2])
    const eps = new Float32Array([0.5, -0.5])
    const out = eulerStep(x, eps, 10, 5, mulberry32(3))
    expect(out[0]).toBeCloseTo(1 + 0.5 * (5 - 10), 6)
    expect(out[1]).toBeCloseTo(2 - 0.5 * (5 - 10), 6)
  })

  it('ancestral=true 且 eps 为 0 时仅注入祖先噪声', () => {
    const x = new Float32Array(4)
    const eps = new Float32Array(4)
    const out = eulerStep(x, eps, 2, 1, mulberry32(7), true)
    expect(Array.from(out).every((value) => value !== 0)).toBe(true)
  })

  it('同种子下祖先噪声可复现', () => {
    const x = new Float32Array(8)
    const eps = new Float32Array(8).fill(0.5)
    const a = eulerStep(x, eps, 3, 1.5, mulberry32(123), true)
    const b = eulerStep(x, eps, 3, 1.5, mulberry32(123), true)
    expect(Array.from(a)).toEqual(Array.from(b))
  })

  it('sample 与预测张量长度不一致抛 RangeError', () => {
    expect(() =>
      eulerStep(new Float32Array(2), new Float32Array(3), 1, 0.5, mulberry32(1)),
    ).toThrow(RangeError)
  })
})
