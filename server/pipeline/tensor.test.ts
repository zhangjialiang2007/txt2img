import { describe, expect, it } from 'vitest'
import {
  clampToUint8,
  mulberry32,
  nchwToNhwc,
  nhwcToNchw,
  randnArray,
  scaleArray,
} from './tensor'

describe('mulberry32', () => {
  it('同种子产生完全相同的序列', () => {
    const a = mulberry32(42)
    const b = mulberry32(42)
    const seqA = Array.from({ length: 16 }, () => a())
    const seqB = Array.from({ length: 16 }, () => b())
    expect(seqA).toEqual(seqB)
  })

  it('不同种子产生不同序列', () => {
    const a = mulberry32(1)
    const b = mulberry32(2)
    expect(Array.from({ length: 8 }, () => a())).not.toEqual(Array.from({ length: 8 }, () => b()))
  })

  it('输出落在 [0,1) 区间', () => {
    const rng = mulberry32(7)
    for (let i = 0; i < 10_000; i++) {
      const value = rng()
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
    }
  })
})

describe('randnArray', () => {
  it('同种子逐元素相等', () => {
    const a = randnArray(1024, mulberry32(2024))
    const b = randnArray(1024, mulberry32(2024))
    expect(Array.from(a)).toEqual(Array.from(b))
  })

  it('均值与方差接近标准正态', () => {
    const data = randnArray(100_000, mulberry32(11))
    let sum = 0
    let squareSum = 0
    for (const value of data) {
      sum += value
      squareSum += value * value
    }
    const count = data.length
    const mean = sum / count
    const variance = squareSum / count - mean * mean
    expect(Math.abs(mean)).toBeLessThan(0.02)
    expect(Math.abs(variance - 1)).toBeLessThan(0.02)
  })
})

describe('scaleArray', () => {
  it('逐元素执行 x * mul + add 且不修改入参', () => {
    const src = new Float32Array([1, 2, 3])
    const out = scaleArray(src, 2, 1)
    expect(Array.from(out)).toEqual([3, 5, 7])
    expect(Array.from(src)).toEqual([1, 2, 3])
  })
})

describe('clampToUint8', () => {
  it('越界截断并按四舍五入取整', () => {
    const out = clampToUint8(new Float32Array([-1, 0, 0.5, 1, 2]))
    expect(Array.from(out)).toEqual([0, 0, 128, 255, 255])
  })
})

describe('NCHW / NHWC 转换', () => {
  const dims = { n: 1, c: 2, h: 2, w: 3 }
  // 通道 0 全为 1，通道 1 全为 2，便于定位通道错位
  const nchw = new Float32Array([1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2])

  it('NCHW → NHWC 按像素交错的顺序排列', () => {
    const nhwc = nchwToNhwc(nchw, dims)
    expect(Array.from(nhwc)).toEqual([1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2])
  })

  it('两次转换可还原原张量', () => {
    const roundTrip = nhwcToNchw(nchwToNhwc(nchw, dims), dims)
    expect(Array.from(roundTrip)).toEqual(Array.from(nchw))
  })
})
