import { describe, expect, it } from 'vitest'
import type { TextEncoderSpec } from '../model/manifest'
import type { OrtModuleLike, OrtSessionLike, OrtTensorLike } from '../model/ort'
import { TextEncoder } from './textEncoder'
import type { ClipTokenizer } from './tokenizer'

const tokenizer = { encode: () => [1, 2, 3] } as unknown as ClipTokenizer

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

function makeSpec(overrides: Partial<TextEncoderSpec> = {}): TextEncoderSpec {
  return {
    inputIds: 'input_ids',
    output: 'last_hidden_state',
    hiddenSize: 4,
    maxLength: 8,
    ...overrides,
  }
}

/** 文本编码器替身：记录喂入参数并返回固定输出 */
function makeSession(output: OrtTensorLike | undefined) {
  const captured: Record<string, OrtTensorLike>[] = []
  const session: OrtSessionLike = {
    run: async (feeds) => {
      captured.push(feeds)
      return { last_hidden_state: output as OrtTensorLike }
    },
  }
  return { session, captured }
}

describe('TextEncoder', () => {
  it('返回 [1, seq, hiddenSize] 条件张量', async () => {
    const { session } = makeSession({ data: new Float32Array(12), dims: [1, 3, 4] })
    const encoder = new TextEncoder({ session, spec: makeSpec(), ort: makeOrt(), tokenizer })

    const condition = await encoder.encode('a cat')

    expect(condition.dims).toEqual([1, 3, 4])
    expect(condition.data).toHaveLength(12)
  })

  it('喂入 int64 的 token id，未声明 attentionMask 时不传', async () => {
    const { session, captured } = makeSession({ data: new Float32Array(12), dims: [1, 3, 4] })
    const encoder = new TextEncoder({ session, spec: makeSpec(), ort: makeOrt(), tokenizer })

    await encoder.encode('a cat')

    expect(Array.from(captured[0].input_ids.data as BigInt64Array)).toEqual([1n, 2n, 3n])
    expect(Array.from(captured[0].input_ids.dims)).toEqual([1, 3])
    expect(Object.keys(captured[0])).toEqual(['input_ids'])
  })

  it('声明 attentionMask 时一并喂入全 1', async () => {
    const { session, captured } = makeSession({ data: new Float32Array(12), dims: [1, 3, 4] })
    const encoder = new TextEncoder({
      session,
      spec: makeSpec({ attentionMask: 'attention_mask' }),
      ort: makeOrt(),
      tokenizer,
    })

    await encoder.encode('a cat')

    expect(Array.from(captured[0].attention_mask.data as BigInt64Array)).toEqual([1n, 1n, 1n])
  })

  it('hiddenSize 与输出不符时报 GENERATION_FAILED', async () => {
    const { session } = makeSession({ data: new Float32Array(12), dims: [1, 3, 5] })
    const encoder = new TextEncoder({ session, spec: makeSpec(), ort: makeOrt(), tokenizer })

    await expect(encoder.encode('a cat')).rejects.toMatchObject({ code: 'GENERATION_FAILED' })
  })

  it('缺少输出张量时报 GENERATION_FAILED', async () => {
    const session: OrtSessionLike = { run: async () => ({}) }
    const encoder = new TextEncoder({ session, spec: makeSpec(), ort: makeOrt(), tokenizer })

    await expect(encoder.encode('a cat')).rejects.toMatchObject({ code: 'GENERATION_FAILED' })
  })
})
