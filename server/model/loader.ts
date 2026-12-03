/**
 * 模型存储与加载：清单校验 → 文件自检 → ORT 会话单例。
 * 模型缺失时服务仍可启动，`/api/models` 会返回缺失项，避免把问题拖到推理中途。
 */
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { ModelView } from '../../src/shared/types'
import { AppError } from '../errors'
import { ClipTokenizer } from '../pipeline/tokenizer'
import { type ModelManifest, loadManifest, manifestPath } from './manifest'
import { type OrtModuleLike, type OrtSessionLike, loadOrt, sessionOptions } from './ort'

/** 对外暴露的模型状态（与前端共享同一视图类型） */
export type ModelStatus = ModelView

/** 已加载的运行时对象 */
export interface ModelRuntime {
  manifest: ModelManifest
  modelDir: string
  tokenizer: ClipTokenizer
  ort: OrtModuleLike
  textEncoder: OrtSessionLike
  unet: OrtSessionLike
  vae: OrtSessionLike
  status: ModelStatus
}

/** 判断路径是否存在 */
async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** 单个模型的清单、文件与推理会话管理 */
export class ModelStore {
  readonly modelsDir: string
  readonly modelId: string
  private runtimePromise: Promise<ModelRuntime> | null = null
  private loadedStatus: ModelStatus | null = null

  constructor(modelsDir: string, modelId: string) {
    this.modelsDir = modelsDir
    this.modelId = modelId
  }

  /** 模型目录绝对路径 */
  get modelDir(): string {
    return join(this.modelsDir, this.modelId)
  }

  /** 只做清单与文件检查，不加载 ONNX 运行时 */
  async inspect(): Promise<ModelStatus> {
    const path = manifestPath(this.modelDir)
    let manifest: ModelManifest
    try {
      manifest = await loadManifest(this.modelDir)
    } catch (error) {
      const appError = error as AppError
      return {
        id: this.modelId,
        displayName: this.modelId,
        manifestPath: path,
        ready: false,
        missingFiles: [],
        loaded: false,
        error: { code: appError.code ?? 'MODEL_MANIFEST_INVALID', message: appError.message },
      }
    }

    const missingFiles: string[] = []
    for (const relative of Object.values(manifest.files)) {
      const absolute = join(this.modelDir, relative)
      if (!(await exists(absolute))) missingFiles.push(absolute)
    }

    return {
      id: manifest.id,
      displayName: manifest.displayName,
      manifestPath: path,
      ready: missingFiles.length === 0,
      missingFiles,
      loaded: this.loadedStatus?.loaded ?? false,
      loadMs: this.loadedStatus?.loadMs,
      defaults: manifest.defaults,
    }
  }

  /** 当前状态（已加载则直接返回缓存，避免重复扫盘） */
  async status(): Promise<ModelStatus> {
    return this.loadedStatus ?? this.inspect()
  }

  /** 获取（必要时创建）运行时；并发调用共享同一次加载 */
  async getRuntime(): Promise<ModelRuntime> {
    if (!this.runtimePromise) {
      this.runtimePromise = this.build().catch((error: unknown) => {
        // 失败不缓存，允许补齐模型后重试
        this.runtimePromise = null
        throw error
      })
    }
    return this.runtimePromise
  }

  private async build(): Promise<ModelRuntime> {
    const started = Date.now()
    const status = await this.inspect()
    if (!status.ready) {
      const detail = status.error?.message ?? `缺失文件: ${status.missingFiles.join(', ')}`
      throw new AppError('MODEL_NOT_READY', `模型未就绪（${status.id}）: ${detail}`)
    }

    const manifest = await loadManifest(this.modelDir)
    const tokenizer = ClipTokenizer.fromFiles(
      join(this.modelDir, manifest.files.vocab),
      join(this.modelDir, manifest.files.merges),
      { maxLength: manifest.textEncoder.maxLength },
    )

    const ort = await loadOrt()
    const options = sessionOptions()
    const [textEncoder, unet, vae] = await Promise.all([
      ort.InferenceSession.create(join(this.modelDir, manifest.files.textEncoder), options),
      ort.InferenceSession.create(join(this.modelDir, manifest.files.unet), options),
      ort.InferenceSession.create(join(this.modelDir, manifest.files.vaeDecoder), options),
    ])

    const loadedStatus: ModelStatus = { ...status, loaded: true, loadMs: Date.now() - started }
    this.loadedStatus = loadedStatus

    return { manifest, modelDir: this.modelDir, tokenizer, ort, textEncoder, unet, vae, status: loadedStatus }
  }
}
