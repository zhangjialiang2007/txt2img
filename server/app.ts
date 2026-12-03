/**
 * HTTP 层：参数校验、任务队列、SSE 进度、图片读取与健康检查。
 * 只依赖 `GenerationPipeline` 接口，便于用假实现做接口测试。
 */
import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import express, { type Express } from 'express'
import {
  PARAM_LIMITS,
  type GenerateParams,
  type ResultView,
  type TaskView,
  validateGenerateParams,
} from '../src/shared/types'
import { AppError, errorHandler } from './errors'
import type { ModelStatus } from './model/loader'
import type { GenerationPipeline, GenerationResult } from './pipeline/engine'
import { QueueFullError, TaskQueue } from './queue'

/** 任务记录：队列只存状态，结果与入参自己保存 */
interface TaskRecord {
  id: string
  params: GenerateParams
  seed: number
  createdAt: number
  result?: GenerationResult
}

export interface AppOptions {
  pipeline: GenerationPipeline
  /** 模型状态读取函数（可为异步） */
  modelInfo: () => ModelStatus | Promise<ModelStatus>
  outputsDir: string
  maxQueueSize?: number
  now?: () => number
}

export interface CreatedApp {
  app: Express
  queue: TaskQueue
  tasks: Map<string, TaskRecord>
}

/** 合法图片文件名白名单 */
const IMAGE_NAME_PATTERN = /^[A-Za-z0-9._-]+\.png$/

/** 创建 Express 应用 */
export function createApp(options: AppOptions): CreatedApp {
  const now = options.now ?? Date.now
  const tasks = new Map<string, TaskRecord>()

  const queue = new TaskQueue({
    maxQueueSize: options.maxQueueSize ?? PARAM_LIMITS.maxQueueSize,
    run: async ({ id, reportProgress }) => {
      const record = tasks.get(id)
      if (!record) throw new AppError('TASK_NOT_FOUND', `任务不存在: ${id}`)
      record.result = await options.pipeline.generate(
        { ...record.params, seed: record.seed },
        { reportProgress },
      )
    },
  })

  const toResultView = (result: GenerationResult): ResultView => ({
    file: result.file,
    url: `/api/images/${encodeURIComponent(result.file)}`,
    seed: result.seed,
    width: result.width,
    height: result.height,
    steps: result.steps,
    guidance: result.guidance,
    elapsedMs: result.elapsedMs,
    stages: result.stages,
    prompt: result.prompt,
    negativePrompt: result.negativePrompt,
    truncated: result.truncated,
    degraded: result.degraded,
    bytes: result.bytes,
  })

  /** 组装任务视图，任务不存在直接 404 */
  const view = (id: string): TaskView => {
    const snapshot = queue.get(id)
    const record = tasks.get(id)
    if (!snapshot || !record) throw new AppError('TASK_NOT_FOUND', `任务不存在: ${id}`)
    return {
      id: snapshot.id,
      status: snapshot.status,
      position: snapshot.position,
      progress: snapshot.progress,
      seed: record.seed,
      createdAt: record.createdAt,
      result: record.result ? toResultView(record.result) : undefined,
      error: snapshot.error,
    }
  }

  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '64kb' }))

  app.get('/api/health', async (_req, res) => {
    const model = await options.modelInfo()
    res.json({
      status: 'ok',
      uptimeMs: Math.round(process.uptime() * 1000),
      memory: { rssMB: Math.round(process.memoryUsage().rss / 1048576) },
      model: { id: model.id, ready: model.ready },
    })
  })

  app.get('/api/models', async (_req, res) => {
    res.json(await options.modelInfo())
  })

  app.post('/api/generations', async (req, res) => {
    const parsed = validateGenerateParams(req.body)
    if (!parsed.ok) {
      throw new AppError('VALIDATION_ERROR', '参数校验失败', 400, parsed.errors)
    }

    // 模型未就绪直接拒绝，避免把注定失败的任务塞进队列
    const model = await options.modelInfo()
    if (!model.ready) {
      const detail = model.error?.message ?? `缺失文件: ${model.missingFiles.join(', ')}`
      throw new AppError('MODEL_NOT_READY', `模型未就绪: ${detail}`)
    }

    const seed = parsed.value.seed ?? Math.floor(Math.random() * 2 ** 31)
    const id = randomUUID()
    tasks.set(id, { id, params: parsed.value, seed, createdAt: now() })

    try {
      queue.enqueue(id)
    } catch (error) {
      tasks.delete(id)
      if (error instanceof QueueFullError) throw new AppError('QUEUE_FULL', error.message, 429)
      throw error
    }

    res.status(202).json({ id, status: 'queued', seed })
  })

  app.get('/api/generations/:id', (req, res) => {
    res.json(view(req.params.id))
  })

  // SSE：连接即发快照，逐步发进度，终态事件后关闭
  app.get('/api/generations/:id/events', (req, res) => {
    const id = req.params.id
    const initial = view(id)

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })

    const send = (event: string, payload: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)
    }
    send('snapshot', initial)

    if (initial.status === 'succeeded' || initial.status === 'failed') {
      send(initial.status === 'succeeded' ? 'succeeded' : 'failed', initial)
      res.end()
      return
    }

    const unsubscribe = queue.subscribe((snapshot) => {
      if (snapshot.id !== id) return
      if (snapshot.status === 'queued' || snapshot.status === 'running') {
        if (snapshot.progress) send('progress', snapshot.progress)
        return
      }
      send(snapshot.status === 'succeeded' ? 'succeeded' : 'failed', view(id))
      unsubscribe()
      res.end()
    })

    req.on('close', unsubscribe)
  })

  app.get('/api/images/:file', async (req, res) => {
    const file = req.params.file
    if (!IMAGE_NAME_PATTERN.test(file) || file.includes('..')) {
      throw new AppError('IMAGE_NAME_INVALID', '非法文件名')
    }

    const root = resolve(options.outputsDir)
    const absolute = resolve(root, file)
    // 解析后再校验，防住编码后的目录穿越
    if (!absolute.startsWith(root + sep)) {
      throw new AppError('IMAGE_NAME_INVALID', '文件路径越界')
    }

    try {
      await access(absolute)
    } catch {
      throw new AppError('IMAGE_NOT_FOUND', '图片不存在')
    }

    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    res.sendFile(absolute, { headers: { 'Content-Type': 'image/png' } })
  })

  // 未匹配的 /api 路径统一 404
  app.use('/api', (_req, _res, next) => {
    next(new AppError('NOT_FOUND', '接口不存在'))
  })

  app.use(errorHandler)

  return { app, queue, tasks }
}
