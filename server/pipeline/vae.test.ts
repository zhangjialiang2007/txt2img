import { describe, expect, it } from 'vitest'
import type { OrtModuleLike, OrtSessionLike, OrtTensorLike } from '../model/ort'
import { VaeDecoder } from './vae'

const spec = { latent: 'latent_sample', output: 'sample' }

/** 只记录喂入参数的最小 ORT 门面 */
function makeOrt(): OrtModuleLike {
  class FakeTensor {
    data: Float32Array | BigInt64Array
    dims: readonly number[]

    constructor(_type: string, data: Float32Array | BigInt64Array, dims: number[]) {
      this.data = data
      this.dims = dims
    }
  }

  const failing: OrtSessionLike = { run: async () => ({}) }
  return {
    InferenceSession: { create: async () => failing },
    Tensor: FakeTensor,
  } as unknown as OrtModuleLike
}

/** 解码器替身：忽略输入，返回固定 NCHW 输出 */
function makeSession(output: OrtTensorLike | undefined): OrtSessionLike {
  return {
    // undefined 用于覆盖"缺少输出张量"分支
    run: async () => ({ sample: output as OrtTensorLike }),
  }
}

describe('VaeDecoder', () => {
  it('NCHW 浮点输出转成交错的 8 位 RGB', async () => {
    // 3 通道各 2 像素：R(-1, 0) G(0, 0.5) B(1, 0)
    const data = new Float32Array([-1, 0, 0, 0.5, 1, 0])
    const decoder = new VaeDecoder({
      session: makeSession({ data, dims: [1, 3, 1, 2] }),
      spec,
      ort: makeOrt(),
    })

    const image = await decoder.decode({
      latent: new Float32Array(4),
      channels: 4,
      height: 1,
      width: 1,
      scale: 0.5,
    })

    expect(image.width).toBe(2)
    expect(image.height).toBe(1)
    expect(Array.from(image.rgb)).toEqual([0, 128, 255, 128, 191, 128])
  })

  it('送入解码器前按缩放系数还原潜变量', async () => {
    let feeds: Record<string, OrtTensorLike> = {}
    const session: OrtSessionLike = {
      run: async (input) => {
        feeds = input
        return { sample: { data: new Float32Array(12), dims: [1, 3, 1, 2] } }
      },
    }
    const decoder = new VaeDecoder({ session, spec, ort: makeOrt() })

    await decoder.decode({
      latent: new Float32Array([0.5, 0]),
      channels: 4,
      height: 1,
      width: 1,
      scale: 0.5,
    })

    const latent = feeds.latent_sample
    expect(Array.from(latent.data as Float32Array)).toEqual([1, 0])
    expect(Array.from(latent.dims)).toEqual([1, 4, 1, 1])
  })

  it('缺少输出张量时报 GENERATION_FAILED', async () => {
    const decoder = new VaeDecoder({ session: makeSession(undefined), spec, ort: makeOrt() })

    await expect(
      decoder.decode({ latent: new Float32Array(4), channels: 4, height: 1, width: 1, scale: 1 }),
    ).rejects.toMatchObject({ code: 'GENERATION_FAILED' })
  })

  it('输出形状不是 [1,3,H,W] 时报 GENERATION_FAILED', async () => {
    const decoder = new VaeDecoder({
      session: makeSession({ data: new Float32Array(4), dims: [1, 4, 1, 1] }),
      spec,
      ort: makeOrt(),
    })

    await expect(
      decoder.decode({ latent: new Float32Array(4), channels: 4, height: 1, width: 1, scale: 1 }),
    ).rejects.toMatchObject({ code: 'GENERATION_FAILED' })
  })
})
