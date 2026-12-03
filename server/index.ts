/**
 * 服务端入口：装配模型存储、生成引擎与 HTTP 服务。
 * 模型缺失不阻塞启动，便于先验证前后端链路。
 */
import { createApp } from './app'
import { loadConfig } from './config'
import { bindRuntime, type RuntimeBindings } from './model/bind'
import { ModelStore } from './model/loader'
import { createEngine } from './pipeline/engine'

const config = loadConfig()
const store = new ModelStore(config.modelsDir, config.modelId)

/** 运行时绑定只构建一次；失败不缓存，补齐模型后可重试 */
let bindingsPromise: Promise<RuntimeBindings> | null = null
function getRuntime(): Promise<RuntimeBindings> {
  if (!bindingsPromise) {
    bindingsPromise = store
      .getRuntime()
      .then(bindRuntime)
      .catch((error: unknown) => {
        bindingsPromise = null
        throw error
      })
  }
  return bindingsPromise
}

const pipeline = createEngine({
  getRuntime,
  outputsDir: config.outputsDir,
  outputLimit: config.outputLimit,
})

const { app } = createApp({
  pipeline,
  modelInfo: () => store.status(),
  outputsDir: config.outputsDir,
})

const server = app.listen(config.port, config.host, () => {
  console.log(`[server] 已启动 http://${config.host}:${config.port}`)
  void store.status().then((status) => {
    if (status.ready) {
      console.log(`[server] 模型就绪: ${status.id}（${status.displayName}）`)
    } else {
      const detail = status.error?.message ?? status.missingFiles.join(', ')
      console.warn(`[server] 模型未就绪: ${detail}`)
      console.warn('[server] 运行 `npm run model:check` 查看缺失项')
    }
  })
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    console.log(`[server] 收到 ${signal}，正在关闭`)
    server.close(() => process.exit(0))
  })
}
