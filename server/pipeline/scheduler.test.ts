import { describe, expect, it } from 'vitest'
import { applyCfg, buildSchedule, eulerAncestralStep } from './scheduler'
import { mulberry32 } from './tensor'

describe('buildSchedule', () => {
  it('4 步时 timesteps 为 [999, 749, 500, 250]（与 diffusers 默认 spacing 一致）', () => {
    const { timesteps } = buildSchedule({ steps: 4 })
    expect(timesteps).toEqual([999, 749, 500, 250])
  })

  it('sigma 严格递减且末位为 0', () => {
    const { sigmas } = buildSchedule({ steps: 4 })
    expect(sigmas).toHaveLength(5)
    for (let i = 1; i < sigmas.length; i++) {
      expect(sigmas[i]).toBeLessThan(sigmas[i - 1])
    }
    expect(sigmas[sigmas.length - 1]).toBe(0)
  })

  it('初始 sigma 落在 SD 系列的 14.6 附近', () => {
    const { sigmas } = buildSchedule({ steps: 4 })
    expect(sigmas[0]).toBeGreaterThan(14)
    expect(sigmas[0]).toBeLessThan(15)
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

describe('eulerAncestralStep', () => {
  it('sigmaTo 为 0 时不注入噪声，结果确定', () => {
    const x = new Float32Array([0, 0])
    const eps = new Float32Array([1, 1])
    const a = eulerAncestralStep(x, eps, 1, 0, mulberry32(1))
    const b = eulerAncestralStep(x, eps, 1, 0, mulberry32(999))
    expect(Array.from(a)).toEqual([-1, -1])
    expect(Array.from(a)).toEqual(Array.from(b))
  })

  it('eps 为 0 且 sigmaTo > 0 时仅注入祖先噪声', () => {
    const x = new Float32Array(4)
    const eps = new Float32Array(4)
    const out = eulerAncestralStep(x, eps, 2, 1, mulberry32(7))
    expect(Array.from(out).every((value) => value !== 0)).toBe(true)
  })

  it('同种子下祖先噪声可复现', () => {
    const x = new Float32Array(8)
    const eps = new Float32Array(8).fill(0.5)
    const a = eulerAncestralStep(x, eps, 3, 1.5, mulberry32(123))
    const b = eulerAncestralStep(x, eps, 3, 1.5, mulberry32(123))
    expect(Array.from(a)).toEqual(Array.from(b))
  })

  it('sample 与预测张量长度不一致抛 RangeError', () => {
    expect(() =>
      eulerAncestralStep(new Float32Array(2), new Float32Array(3), 1, 0.5, mulberry32(1)),
    ).toThrow(RangeError)
  })
})
