/**
 * 文本编码：提示词 → token id → ONNX 文本编码器 → 条件张量 [1, seq, dim]。
 * 分词完全离线（本地词表），编码器会话由调用方注入，便于单测替换。
 */
import { AppError } from '../errors'
import type { TextEncoderSpec } from '../model/manifest'
import type { OrtModuleLike, OrtSessionLike } from '../model/ort'
import type { ClipTokenizer } from './tokenizer'

/** 条件张量：形状固定为 [1, seqLen, hiddenSize] */
export interface ConditionTensor {
  data: Float32Array
  dims: [number, number, number]
}

/** 把 ORT 输出统一转成 Float32Array */
export function toFloat32(data: Float32Array | BigInt64Array): Float32Array {
  if (data instanceof Float32Array) return data
  return Float32Array.from(Array.from(data, (value) => Number(value)))
}

/** 文本编码器封装 */
export class TextEncoder {
  private readonly session: OrtSessionLike
  private readonly spec: TextEncoderSpec
  private readonly ort: OrtModuleLike
  private readonly tokenizer: ClipTokenizer

  constructor(deps: {
    session: OrtSessionLike
    spec: TextEncoderSpec
    ort: OrtModuleLike
    tokenizer: ClipTokenizer
  }) {
    this.session = deps.session
    this.spec = deps.spec
    this.ort = deps.ort
    this.tokenizer = deps.tokenizer
  }

  /** 编码一段文本，返回条件张量 */
  async encode(text: string): Promise<ConditionTensor> {
    const ids = this.tokenizer.encode(text)
    const dims = [1, ids.length]
    const idsData = BigInt64Array.from(ids, (id) => BigInt(id))
    const feeds: Record<string, unknown> = {
      [this.spec.inputIds]: new this.ort.Tensor('int64', idsData, dims),
    }
    if (this.spec.attentionMask) {
      const mask = BigInt64Array.from(ids, () => 1n)
      feeds[this.spec.attentionMask] = new this.ort.Tensor('int64', mask, dims)
    }

    const output = await this.session.run(feeds as never)
    const tensor = output[this.spec.output]
    if (!tensor) {
      throw new AppError('GENERATION_FAILED', `文本编码器缺少输出张量 ${this.spec.output}`)
    }

    const shape = Array.from(tensor.dims)
    if (shape.length !== 3 || shape[0] !== 1 || shape[2] !== this.spec.hiddenSize) {
      throw new AppError(
        'GENERATION_FAILED',
        `文本编码器输出形状异常: [${shape.join(', ')}]，期望 [1, seq, ${this.spec.hiddenSize}]`,
      )
    }

    return { data: toFloat32(tensor.data), dims: [shape[0], shape[1], shape[2]] }
  }
}
