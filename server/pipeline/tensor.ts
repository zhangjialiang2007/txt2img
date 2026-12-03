/**
 * 最小张量工具集：只实现本链路需要的定长 Float32 数组操作，
 * 避免为一个噪声生成器引入通用张量库。
 */

/** 随机数发生器 */
export type Rng = () => number

/** 确定性 PRNG（同一 seed 得到同一序列） */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 标准正态噪声（Box-Muller），成对生成。
 * 两两复用一个随机对，减少 log/cos 调用次数。
 */
export function randnArray(length: number, rng: Rng): Float32Array {
  const out = new Float32Array(length)
  for (let i = 0; i < length; i += 2) {
    // u1 避免取 0 导致 log 为 -Infinity
    const u1 = Math.max(rng(), 1e-12)
    const u2 = rng()
    const radius = Math.sqrt(-2 * Math.log(u1))
    const theta = 2 * Math.PI * u2
    out[i] = radius * Math.cos(theta)
    if (i + 1 < length) out[i + 1] = radius * Math.sin(theta)
  }
  return out
}

/** 逐元素 x * mul + add，返回新数组 */
export function scaleArray(src: Float32Array, mul: number, add = 0): Float32Array {
  const out = new Float32Array(src.length)
  for (let i = 0; i < src.length; i++) out[i] = src[i] * mul + add
  return out
}

/** [0,1] 浮点转 0~255 的 8 位像素（越界截断，四舍五入） */
export function clampToUint8(src: Float32Array): Uint8Array {
  const out = new Uint8Array(src.length)
  for (let i = 0; i < src.length; i++) {
    const v = Math.round(src[i] * 255)
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v
  }
  return out
}

/** 张量维度描述（NCHW） */
export interface NchwDims {
  n: number
  c: number
  h: number
  w: number
}

/** NCHW → NHWC，用于按清单声明切换模型输入布局 */
export function nchwToNhwc(src: Float32Array, dims: NchwDims): Float32Array {
  const { n, c, h, w } = dims
  const out = new Float32Array(src.length)
  for (let ni = 0; ni < n; ni++) {
    for (let ci = 0; ci < c; ci++) {
      for (let hi = 0; hi < h; hi++) {
        for (let wi = 0; wi < w; wi++) {
          const srcIndex = ((ni * c + ci) * h + hi) * w + wi
          const dstIndex = ((ni * h + hi) * w + wi) * c + ci
          out[dstIndex] = src[srcIndex]
        }
      }
    }
  }
  return out
}

/** NHWC → NCHW，为 nchwToNhwc 的逆变换 */
export function nhwcToNchw(src: Float32Array, dims: NchwDims): Float32Array {
  const { n, c, h, w } = dims
  const out = new Float32Array(src.length)
  for (let ni = 0; ni < n; ni++) {
    for (let hi = 0; hi < h; hi++) {
      for (let wi = 0; wi < w; wi++) {
        for (let ci = 0; ci < c; ci++) {
          const srcIndex = ((ni * h + hi) * w + wi) * c + ci
          const dstIndex = ((ni * c + ci) * h + hi) * w + wi
          out[dstIndex] = src[srcIndex]
        }
      }
    }
  }
  return out
}
