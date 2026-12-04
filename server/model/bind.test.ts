import { describe, expect, it } from 'vitest'
import type { ClipTokenizer } from '../pipeline/tokenizer'
import { bindRuntime } from './bind'
import type { ModelRuntime } from './loader'
import type { ModelManifest } from './manifest'
import type { OrtModuleLike } from './ort'

const manifest: ModelManifest = {
  id: 'fake-model',
  displayName: 'Fake Model',
  files: {
    textEncoder: 'text_encoder/model.onnx',
    unet: 'unet/model.onnx',
    vaeDecoder: 'vae_decoder/model.onnx',
    vocab: 'tokenizer/vocab.json',
    merges: 'tokenizer/merges.txt',
  },
  textEncoder: { inputIds: 'input_ids', output: 'last_hidden_state', hiddenSize: 2, maxLength: 4 },
  unet: {
    sample: 'sample',
    timestep: 'timestep',
    timestepType: 'float32',
    encoderHiddenStates: 'encoder_hidden_states',
    output: 'out_sample',
  },
  vae: { latent: 'latent_sample', output: 'sample' },
  latent: { channels: 4, scale: 0.18215, downsample: 8 },
  sampler: { timestepSpacing: 'trailing', stepsOffset: 1, ancestral: false },
  defaults: { width: 256, height: 256, steps: 1, guidance: 1 },
}

interface CreatedTensor {
  type: string
  data: Float32Array | BigInt64Array
  dims: number[]
}

/** 构造只关心 UNet 喂入的假运行时 */
function makeRuntime(unetOutput: Record<string, { data: Float32Array; dims: number[] }>) {
  const created: CreatedTensor[] = []

  class FakeTensor {
    type: string
    data: Float32Array | BigInt64Array
    dims: readonly number[]

    constructor(type: string, data: Float32Array | BigInt64Array, dims: number[]) {
      this.type = type
      this.data = data
      this.dims = dims
      created.push({ type, data, dims })
    }
  }

  const ort = {
    InferenceSession: { create: async () => ({ run: async () => unetOutput }) },
    Tensor: FakeTensor,
  } as unknown as OrtModuleLike

  const tokenizer = { encode: () => [1], countTokens: () => 1, maxLength: 4 } as unknown as ClipTokenizer
  const session = { run: async () => unetOutput }

  const runtime = {
    manifest,
    modelDir: 'models/fake',
    tokenizer,
    ort,
    textEncoder: session,
    unet: session,
    vae: session,
    status: { id: 'fake-model', displayName: 'Fake Model', manifestPath: '', ready: true, missingFiles: [], loaded: true },
  } as unknown as ModelRuntime

  return { runtime, created }
}

const request = {
  sample: new Float32Array(4),
  channels: 4,
  height: 1,
  width: 1,
  timestep: 999,
  encoderHiddenStates: new Float32Array(8),
}

describe('bindRuntime', () => {
  it('暴露清单中的模型标识、隐空间参数与默认值', () => {
    const { runtime } = makeRuntime({ out_sample: { data: new Float32Array(4), dims: [1, 4, 1, 1] } })
    const bindings = bindRuntime(runtime)

    expect(bindings.modelId).toBe('fake-model')
    expect(bindings.latent).toEqual(manifest.latent)
    expect(bindings.defaults).toEqual(manifest.defaults)
  })

  it('按清单张量名与形状喂入 UNet', async () => {
    const { runtime, created } = makeRuntime({
      out_sample: { data: new Float32Array([1, 2, 3, 4]), dims: [1, 4, 1, 1] },
    })
    const bindings = bindRuntime(runtime)

    const eps = await bindings.predictor(request)

    expect(created.map((tensor) => tensor.dims)).toEqual([
      [1, 4, 1, 1],
      [],
      [1, 4, 2],
    ])
    expect(created[1].type).toBe('float32')
    expect((created[1].data as Float32Array)[0]).toBe(999)
    expect(Array.from(eps)).toEqual([1, 2, 3, 4])
  })

  it('timestepType 为 int64 时按整数标量喂入', async () => {
    const { runtime, created } = makeRuntime({
      out_sample: { data: new Float32Array(4), dims: [1, 4, 1, 1] },
    })
    runtime.manifest.unet.timestepType = 'int64'
    const bindings = bindRuntime(runtime)

    await bindings.predictor(request)

    expect(created[1].type).toBe('int64')
    expect(created[1].dims).toEqual([])
    expect((created[1].data as BigInt64Array)[0]).toBe(999n)
  })

  it('缺少输出张量时报 GENERATION_FAILED', async () => {
    const { runtime } = makeRuntime({})
    const bindings = bindRuntime(runtime)

    await expect(bindings.predictor(request)).rejects.toMatchObject({ code: 'GENERATION_FAILED' })
  })

  it('输出长度与输入不一致时报 GENERATION_FAILED', async () => {
    const { runtime } = makeRuntime({ out_sample: { data: new Float32Array(2), dims: [1, 4, 1, 1] } })
    const bindings = bindRuntime(runtime)

    await expect(bindings.predictor(request)).rejects.toMatchObject({ code: 'GENERATION_FAILED' })
  })
})
