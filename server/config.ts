/**
 * 服务端配置：目录、端口、模型标识均可通过环境变量覆盖，默认值面向本地使用。
 */
import { resolve } from 'node:path'

export interface ServerConfig {
  port: number
  host: string
  /** 模型根目录（内部按 <modelId>/ 定位） */
  modelsDir: string
  modelId: string
  /** 生成图片目录 */
  outputsDir: string
  /** 保留的图片数量上限 */
  outputLimit: number
}

/** 从环境变量读取配置，路径统一解析为绝对路径 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const root = process.cwd()
  const port = Number(env.PORT ?? 8787)
  const outputLimit = Number(env.OUTPUT_LIMIT ?? 200)

  return {
    port: Number.isFinite(port) ? port : 8787,
    host: env.HOST ?? '127.0.0.1',
    modelsDir: resolve(root, env.MODELS_DIR ?? 'models'),
    modelId: env.MODEL_ID ?? 'sd-turbo',
    outputsDir: resolve(root, env.OUTPUTS_DIR ?? 'outputs'),
    outputLimit: Number.isFinite(outputLimit) && outputLimit > 0 ? outputLimit : 200,
  }
}
