/**
 * 生成引擎：把六段链路串起来（预处理 → 文本编码 → 噪声 → 去噪 → 解码 → 落盘）。
 * 所有重活都通过 `getRuntime()` 注入，测试可替换成假实现，无需真模型。
 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { GenerateParams, ProgressInfo, Stage } from '../../src/shared/types'
import { AppError } from '../errors'
import type { RuntimeBindings } from '../model/bind'
import { denoise } from './denoise'
import { DEFAULT_OUTPUT_LIMIT, buildOutputName, ensureOutputDir, pruneOutputs } from './output'
import { encodePngRgb } from './png'
import { preprocessPrompt } from './preprocess'
import { buildSchedule } from './scheduler'
import { mulberry32, randnArray } from './tensor'

/** 各阶段耗时（毫秒） */
export type StageTimings = Record<Stage, number>

/** 一次生成的结果 */
export interface GenerationResult {
  /** 输出文件名（不含目录） */
  file: string
  seed: number
  width: number
  height: number
  steps: number
  guidance: number
  elapsedMs: number
  stages: StageTimings
  /** 实际使用的正向提示词 */
  prompt: string
  /** 实际使用的负向提示词 */
  negativePrompt: string
  truncated: boolean
  degraded: boolean
  /** PNG 字节数 */
  bytes: number
}

/** 生成过程中回调进度的能力 */
export interface GenerationContext {
  reportProgress(progress: ProgressInfo): void
}

/** 生成管线契约（HTTP 层只依赖它） */
export interface GenerationPipeline {
  generate(params: GenerateParams, context: GenerationContext): Promise<GenerationResult>
}

export interface EngineOptions {
  /** 惰性获取模型运行时，模型未就绪时抛 MODEL_NOT_READY */
  getRuntime: () => Promise<RuntimeBindings>
  outputsDir: string
  outputLimit?: number
  now?: () => Date
  randomSeed?: () => number
}

/** 创建生成引擎 */
export function createEngine(options: EngineOptions): GenerationPipeline {
  const { getRuntime, outputsDir } = options
  const outputLimit = options.outputLimit ?? DEFAULT_OUTPUT_LIMIT
  const now = options.now ?? (() => new Date())
  const randomSeed = options.randomSeed ?? (() => Math.floor(Math.random() * 2 ** 31))

  return {
    async generate(params: GenerateParams, context: GenerationContext): Promise<GenerationResult> {
      const startedAt = Date.now()
      const stages: StageTimings = { preprocess: 0, encode: 0, denoise: 0, decode: 0 }
      const elapsed = () => Date.now() - startedAt

      context.reportProgress({ stage: 'preprocess', step: 0, total: 1, elapsedMs: 0 })
      let mark = Date.now()
      const runtime = await getRuntime()
      const pre = await preprocessPrompt(
        {
          prompt: params.prompt,
          negativePrompt: params.negativePrompt,
          expandPrompt: params.expandPrompt === true,
        },
        {
          countTokens: (text) => runtime.tokenizer.countTokens(text),
          maxTokens: runtime.tokenizer.maxLength,
        },
      )
      stages.preprocess = Date.now() - mark

      const seed = params.seed ?? randomSeed()
      const latentChannels = runtime.latent.channels
      const latentHeight = params.height / runtime.latent.downsample
      const latentWidth = params.width / runtime.latent.downsample
      if (!Number.isInteger(latentHeight) || !Number.isInteger(latentWidth)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `尺寸必须能被 ${runtime.latent.downsample} 整除`,
          undefined,
          { width: '尺寸不合法', height: '尺寸不合法' },
        )
      }

      mark = Date.now()
      context.reportProgress({ stage: 'encode', step: 0, total: 1, elapsedMs: elapsed() })
      const cond = await runtime.textEncoder.encode(pre.prompt)
      const uncond = await runtime.textEncoder.encode(pre.negativePrompt)
      stages.encode = Date.now() - mark

      const sampler = runtime.sampler ?? {
        timestepSpacing: 'trailing' as const,
        stepsOffset: 1,
        ancestral: false,
      }
      const schedule = buildSchedule({
        steps: params.steps,
        timestepSpacing: sampler.timestepSpacing,
        stepsOffset: sampler.stepsOffset,
      })
      const initialLatent = randnArray(
        latentChannels * latentHeight * latentWidth,
        mulberry32(seed),
      )
      // diffusers 的 init_noise_sigma：初始潜变量需按最大 sigma 缩放，否则噪声幅度与模型预期不符
      const initSigma = schedule.initNoiseSigma
      for (let i = 0; i < initialLatent.length; i++) initialLatent[i] *= initSigma

      mark = Date.now()
      const latent = await denoise({
        initialLatent,
        channels: latentChannels,
        height: latentHeight,
        width: latentWidth,
        schedule,
        cond: cond.data,
        uncond: uncond.data,
        guidance: params.guidance,
        ancestral: sampler.ancestral,
        rng: mulberry32(seed ^ 0x9e3779b9),
        predict: runtime.predictor,
        onStep: (step, total) =>
          context.reportProgress({ stage: 'denoise', step, total, elapsedMs: elapsed() }),
      })
      stages.denoise = Date.now() - mark

      mark = Date.now()
      context.reportProgress({ stage: 'decode', step: 0, total: 1, elapsedMs: elapsed() })
      const image = await runtime.decoder.decode({
        latent,
        channels: latentChannels,
        height: latentHeight,
        width: latentWidth,
        scale: runtime.latent.scale,
      })
      const png = encodePngRgb(image.width, image.height, image.rgb)
      await ensureOutputDir(outputsDir)
      const file = buildOutputName(now(), seed)
      await writeFile(join(outputsDir, file), png)
      stages.decode = Date.now() - mark

      // 清理失败不影响本次生成结果
      await pruneOutputs(outputsDir, outputLimit).catch((error: unknown) => {
        console.warn('[engine] 清理历史图片失败:', error)
      })

      return {
        file,
        seed,
        width: image.width,
        height: image.height,
        steps: params.steps,
        guidance: params.guidance,
        elapsedMs: elapsed(),
        stages,
        prompt: pre.prompt,
        negativePrompt: pre.negativePrompt,
        truncated: pre.truncated,
        degraded: pre.degraded,
        bytes: png.length,
      }
    },
  }
}
