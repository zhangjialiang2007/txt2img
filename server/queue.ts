/**
 * 进程内 FIFO 单并发任务队列。
 * 目的：ONNX 模型常驻内存且推理不可并发，所有生成任务必须串行执行。
 */
import type { ProgressInfo, TaskStatus } from '../src/shared/types'

/** 结构化任务错误 */
export interface TaskError {
  code: string
  message: string
}

/** 任务快照（对外只读副本） */
export interface TaskSnapshot {
  id: string
  status: TaskStatus
  /** 排队位置，从 1 开始；运行中或已结束时不存在 */
  position?: number
  progress?: ProgressInfo
  error?: TaskError
}

/** 任务执行上下文 */
export interface RunContext {
  id: string
  reportProgress: (progress: ProgressInfo) => void
}

/** 任务执行体 */
export type TaskRunner = (context: RunContext) => Promise<void>

/** 队列已满 */
export class QueueFullError extends Error {
  readonly code = 'QUEUE_FULL'
  constructor(message = '队列已满，请等待当前任务完成') {
    super(message)
    this.name = 'QueueFullError'
  }
}

export interface TaskQueueOptions {
  /** 允许排队等待的任务数上限（不含正在运行的任务） */
  maxQueueSize: number
  run: TaskRunner
}

/** 单并发 FIFO 队列 */
export class TaskQueue {
  private readonly snapshots = new Map<string, TaskSnapshot>()
  private readonly waiting: string[] = []
  private readonly listeners = new Set<(snapshot: TaskSnapshot) => void>()
  private readonly maxQueueSize: number
  private readonly run: TaskRunner
  private running: string | null = null

  constructor(options: TaskQueueOptions) {
    this.maxQueueSize = options.maxQueueSize
    this.run = options.run
  }

  /** 入队；队列已满抛 QueueFullError */
  enqueue(id: string): TaskSnapshot {
    if (this.snapshots.has(id)) throw new Error(`任务已存在: ${id}`)
    if (this.waiting.length >= this.maxQueueSize) throw new QueueFullError()

    const snapshot: TaskSnapshot = { id, status: 'queued', position: this.waiting.length + 1 }
    this.snapshots.set(id, snapshot)
    this.waiting.push(id)
    this.emit(snapshot)
    queueMicrotask(() => void this.drain())
    return { ...snapshot }
  }

  /** 查询任务快照 */
  get(id: string): TaskSnapshot | undefined {
    const snapshot = this.snapshots.get(id)
    return snapshot ? { ...snapshot } : undefined
  }

  /** 订阅任务变更，返回取消订阅函数 */
  subscribe(listener: (snapshot: TaskSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 当前排队等待的任务数 */
  get waitingCount(): number {
    return this.waiting.length
  }

  /** 取出下一个任务执行；执行完继续排空 */
  private async drain(): Promise<void> {
    if (this.running !== null || this.waiting.length === 0) return

    const id = this.waiting.shift() as string
    this.running = id
    this.refreshPositions()
    this.update(id, { status: 'running', position: undefined })

    try {
      await this.run({
        id,
        reportProgress: (progress) => this.update(id, { progress }),
      })
      this.update(id, { status: 'succeeded' })
    } catch (error) {
      this.update(id, { status: 'failed', error: toTaskError(error) })
    } finally {
      this.running = null
      void this.drain()
    }
  }

  /** 重排排队位置并广播 */
  private refreshPositions(): void {
    this.waiting.forEach((id, index) => this.update(id, { position: index + 1 }))
  }

  private update(id: string, patch: Partial<TaskSnapshot>): void {
    const current = this.snapshots.get(id)
    if (!current) return
    const next: TaskSnapshot = { ...current, ...patch }
    this.snapshots.set(id, next)
    this.emit(next)
  }

  private emit(snapshot: TaskSnapshot): void {
    for (const listener of this.listeners) listener({ ...snapshot })
  }
}

/** 把任意异常转成结构化任务错误 */
function toTaskError(error: unknown): TaskError {
  if (error instanceof Error) {
    const code = (error as Error & { code?: unknown }).code
    return {
      code: typeof code === 'string' ? code : 'GENERATION_FAILED',
      message: error.message,
    }
  }
  return { code: 'GENERATION_FAILED', message: String(error) }
}
