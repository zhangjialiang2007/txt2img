/**
 * VAE 解码：隐空间张量 → RGB 像素。
 * 解码器输出为 NCHW、取值范围 [-1, 1]，先还原到 [0, 1] 再量化为 uint8。
 */
import { AppError } from '../errors'
import type { OrtModuleLike, OrtSessionLike } from '../model/ort'
import type { VaeSpec } from '../model/manifest'
import { toFloat32 } from './textEncoder'
import { clampToUint8, nchwToNhwc, scaleArray } from './tensor'

/** 解码结果：按行优先排列的 RGB 像素 */
export interface DecodedImage {
  rgb: Uint8Array
  width: number
  height: number
}

export interface DecodeInput {
  /** 隐空间张量（未反缩放） */
  latent: Float32Array
  channels: number
  height: number
  width: number
  /** 隐空间缩放系数 */
  scale: number
}

/** VAE 解码器封装 */
export class VaeDecoder {
  private readonly session: OrtSessionLike
  private readonly spec: VaeSpec
  private readonly ort: OrtModuleLike

  constructor(deps: { session: OrtSessionLike; spec: VaeSpec; ort: OrtModuleLike }) {
    this.session = deps.session
    this.spec = deps.spec
    this.ort = deps.ort
  }

  /** 解码隐空间张量并转成 8 位 RGB */
  async decode(input: DecodeInput): Promise<DecodedImage> {
    const restored = scaleArray(input.latent, 1 / input.scale)
    const dims = [1, input.channels, input.height, input.width]
    const feeds = { [this.spec.latent]: new this.ort.Tensor('float32', restored, dims) }

    const output = await this.session.run(feeds)
    const tensor = output[this.spec.output]
    if (!tensor) {
      throw new AppError('GENERATION_FAILED', `VAE 缺少输出张量 ${this.spec.output}`)
    }

    const shape = Array.from(tensor.dims)
    if (shape.length !== 4 || shape[0] !== 1 || shape[1] !== 3) {
      throw new AppError('GENERATION_FAILED', `VAE 输出形状异常: [${shape.join(', ')}]，期望 [1, 3, H, W]`)
    }

    const [batch, channels, height, width] = shape
    const nhwc = nchwToNhwc(toFloat32(tensor.data), { n: batch, c: channels, h: height, w: width })
    // [-1, 1] → [0, 1]
    const normalized = scaleArray(nhwc, 0.5, 0.5)

    return { rgb: clampToUint8(normalized), width, height }
  }
}
