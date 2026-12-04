/**
 * 模型清单（manifest.json）类型与解析。
 * 清单是唯一的模型事实来源：文件布局、张量名、隐空间参数与默认采样参数都在这里声明。
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ModelDefaults } from '../../src/shared/types'
import { AppError } from '../errors'
import type { TimestepSpacing } from '../pipeline/scheduler'

/** 清单声明的文件（相对模型目录） */
export interface ModelFiles {
  textEncoder: string
  unet: string
  vaeDecoder: string
  vocab: string
  merges: string
}

/** 文本编码器张量契约 */
export interface TextEncoderSpec {
  inputIds: string
  /** 部分导出需要 attention_mask，缺省则不传 */
  attentionMask?: string
  output: string
  hiddenSize: number
  maxLength: number
}

/** timestep 输入的张量类型 */
export type TimestepTensorType = 'float32' | 'int64'

/** UNet 张量契约 */
export interface UnetSpec {
  sample: string
  timestep: string
  /** timestep 输入的 dtype：optimum 导出的 SD 为 float32 标量，部分导出为 int64 */
  timestepType: TimestepTensorType
  encoderHiddenStates: string
  output: string
}

/** VAE 解码器张量契约 */
export interface VaeSpec {
  latent: string
  output: string
}

/** 隐空间参数 */
export interface LatentSpec {
  channels: number
  scale: number
  downsample: number
}

/** 采样器参数，缺省值与 SD 2.x / SD-Turbo 一致 */
export interface SamplerSpec {
  /** 时间步间距 */
  timestepSpacing: TimestepSpacing
  /** 训练步偏移 */
  stepsOffset: number
  /** 是否注入祖先噪声 */
  ancestral: boolean
}

export type { ModelDefaults } from '../../src/shared/types'

/** 完整清单 */
export interface ModelManifest {
  id: string
  displayName: string
  files: ModelFiles
  textEncoder: TextEncoderSpec
  unet: UnetSpec
  vae: VaeSpec
  latent: LatentSpec
  sampler: SamplerSpec
  defaults: ModelDefaults
}

function invalid(path: string, reason: string): AppError {
  return new AppError('MODEL_MANIFEST_INVALID', `清单字段 ${path} ${reason}`)
}

function asObject(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid(path, '应为对象')
  }
  return value as Record<string, unknown>
}

function asString(source: Record<string, unknown>, key: string, path: string): string {
  const value = source[key]
  if (typeof value !== 'string' || value.trim() === '') throw invalid(`${path}.${key}`, '应为非空字符串')
  return value
}

function asOptionalString(
  source: Record<string, unknown>,
  key: string,
  path: string,
): string | undefined {
  const value = source[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.trim() === '') throw invalid(`${path}.${key}`, '应为非空字符串')
  return value
}

function asNumber(source: Record<string, unknown>, key: string, path: string): number {
  const value = source[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid(`${path}.${key}`, '应为数字')
  return value
}

function asPositiveNumber(source: Record<string, unknown>, key: string, path: string): number {
  const value = asNumber(source, key, path)
  if (value <= 0) throw invalid(`${path}.${key}`, '应为正数')
  return value
}

function asOptionalBoolean(
  source: Record<string, unknown>,
  key: string,
  path: string,
  fallback: boolean,
): boolean {
  const value = source[key]
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw invalid(`${path}.${key}`, '应为布尔值')
  return value
}

function asOptionalInteger(
  source: Record<string, unknown>,
  key: string,
  path: string,
  fallback: number,
): number {
  const value = source[key]
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw invalid(`${path}.${key}`, '应为非负整数')
  }
  return value
}

function asTimestepType(
  source: Record<string, unknown>,
  key: string,
  path: string,
): TimestepTensorType {
  const value = source[key]
  if (value === undefined) return 'float32'
  if (value !== 'float32' && value !== 'int64') {
    throw invalid(`${path}.${key}`, '应为 float32 或 int64')
  }
  return value
}

function asTimestepSpacing(
  source: Record<string, unknown>,
  key: string,
  path: string,
): TimestepSpacing {
  const value = source[key]
  if (value === undefined) return 'trailing'
  if (value !== 'leading' && value !== 'trailing') {
    throw invalid(`${path}.${key}`, '应为 leading 或 trailing')
  }
  return value
}

/** 解析并校验清单，字段缺失或类型错误时抛 MODEL_MANIFEST_INVALID */
export function parseManifest(raw: unknown): ModelManifest {
  const root = asObject(raw, 'root')
  const files = asObject(root.files, 'files')
  const textEncoder = asObject(root.textEncoder, 'textEncoder')
  const unet = asObject(root.unet, 'unet')
  const vae = asObject(root.vae, 'vae')
  const latent = asObject(root.latent, 'latent')
  const sampler = root.sampler === undefined ? {} : asObject(root.sampler, 'sampler')
  const defaults = asObject(root.defaults, 'defaults')

  return {
    id: asString(root, 'id', 'root'),
    displayName: asString(root, 'displayName', 'root'),
    files: {
      textEncoder: asString(files, 'textEncoder', 'files'),
      unet: asString(files, 'unet', 'files'),
      vaeDecoder: asString(files, 'vaeDecoder', 'files'),
      vocab: asString(files, 'vocab', 'files'),
      merges: asString(files, 'merges', 'files'),
    },
    textEncoder: {
      inputIds: asString(textEncoder, 'inputIds', 'textEncoder'),
      attentionMask: asOptionalString(textEncoder, 'attentionMask', 'textEncoder'),
      output: asString(textEncoder, 'output', 'textEncoder'),
      hiddenSize: asPositiveNumber(textEncoder, 'hiddenSize', 'textEncoder'),
      maxLength: asPositiveNumber(textEncoder, 'maxLength', 'textEncoder'),
    },
    unet: {
      sample: asString(unet, 'sample', 'unet'),
      timestep: asString(unet, 'timestep', 'unet'),
      timestepType: asTimestepType(unet, 'timestepType', 'unet'),
      encoderHiddenStates: asString(unet, 'encoderHiddenStates', 'unet'),
      output: asString(unet, 'output', 'unet'),
    },
    vae: {
      latent: asString(vae, 'latent', 'vae'),
      output: asString(vae, 'output', 'vae'),
    },
    latent: {
      channels: asPositiveNumber(latent, 'channels', 'latent'),
      scale: asPositiveNumber(latent, 'scale', 'latent'),
      downsample: asPositiveNumber(latent, 'downsample', 'latent'),
    },
    sampler: {
      timestepSpacing: asTimestepSpacing(sampler, 'timestepSpacing', 'sampler'),
      stepsOffset: asOptionalInteger(sampler, 'stepsOffset', 'sampler', 1),
      ancestral: asOptionalBoolean(sampler, 'ancestral', 'sampler', false),
    },
    defaults: {
      width: asPositiveNumber(defaults, 'width', 'defaults'),
      height: asPositiveNumber(defaults, 'height', 'defaults'),
      steps: asPositiveNumber(defaults, 'steps', 'defaults'),
      guidance: asNumber(defaults, 'guidance', 'defaults'),
    },
  }
}

/** 清单文件位置 */
export function manifestPath(modelDir: string): string {
  return join(modelDir, 'manifest.json')
}

/** 读取并解析模型目录下的 manifest.json */
export async function loadManifest(modelDir: string): Promise<ModelManifest> {
  const path = manifestPath(modelDir)
  let content: string
  try {
    content = await readFile(path, 'utf8')
  } catch {
    throw new AppError('MODEL_MANIFEST_INVALID', `清单缺失: ${path}`)
  }
  try {
    return parseManifest(JSON.parse(content))
  } catch (error) {
    if (error instanceof AppError) {
      throw new AppError('MODEL_MANIFEST_INVALID', `${path}: ${error.message}`)
    }
    throw new AppError('MODEL_MANIFEST_INVALID', `${path}: JSON 解析失败`)
  }
}
