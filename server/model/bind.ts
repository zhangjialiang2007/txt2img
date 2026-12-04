/**
 * 把已加载的 ONNX 会话绑定成管线可用的可调用件。
 * 张量名、隐空间参数全部来自清单，避免代码里硬编码模型细节。
 */
import { AppError } from '../errors'
import type { EpsPredictor } from '../pipeline/denoise'
import { TextEncoder } from '../pipeline/textEncoder'
import type { ClipTokenizer } from '../pipeline/tokenizer'
import { VaeDecoder } from '../pipeline/vae'
import type { ModelRuntime } from './loader'
import type { ModelDefaults, LatentSpec, SamplerSpec } from './manifest'

/** 管线运行所需的全部能力 */
export interface RuntimeBindings {
  modelId: string
  tokenizer: ClipTokenizer
  textEncoder: TextEncoder
  predictor: EpsPredictor
  decoder: VaeDecoder
  latent: LatentSpec
  sampler: SamplerSpec
  defaults: ModelDefaults
}

/** 从运行时对象构建管线绑定 */
export function bindRuntime(runtime: ModelRuntime): RuntimeBindings {
  const { manifest, ort, tokenizer } = runtime
  const spec = manifest.unet
  const seqLen = manifest.textEncoder.maxLength
  const hiddenSize = manifest.textEncoder.hiddenSize

  const predictor: EpsPredictor = async (request) => {
    const feeds = {
      [spec.sample]: new ort.Tensor('float32', request.sample, [
        1,
        request.channels,
        request.height,
        request.width,
      ]),
      [spec.timestep]:
        spec.timestepType === 'int64'
          ? new ort.Tensor('int64', BigInt64Array.from([BigInt(request.timestep)]), [])
          : new ort.Tensor('float32', Float32Array.from([request.timestep]), []),
      [spec.encoderHiddenStates]: new ort.Tensor(
        'float32',
        request.encoderHiddenStates,
        [1, seqLen, hiddenSize],
      ),
    }

    const output = await runtime.unet.run(feeds)
    const tensor = output[spec.output]
    if (!tensor) {
      throw new AppError('GENERATION_FAILED', `主干网络缺少输出张量 ${spec.output}`)
    }

    const data = tensor.data instanceof Float32Array ? tensor.data : Float32Array.from(Array.from(tensor.data, Number))
    if (data.length !== request.sample.length) {
      throw new AppError('GENERATION_FAILED', `主干网络输出长度 ${data.length} 与输入不一致`)
    }
    return data
  }

  return {
    modelId: manifest.id,
    tokenizer,
    textEncoder: new TextEncoder({
      session: runtime.textEncoder,
      spec: manifest.textEncoder,
      ort,
      tokenizer,
    }),
    predictor,
    decoder: new VaeDecoder({ session: runtime.vae, spec: manifest.vae, ort }),
    latent: manifest.latent,
    sampler: manifest.sampler,
    defaults: manifest.defaults,
  }
}
