/**
 * 前端 API 封装：模型状态、任务提交、任务查询与 SSE 订阅。
 * 所有错误统一抛 ApiError，便于界面按错误码提示。
 */
import type { GenerateParams, ModelView, ProgressInfo, TaskView } from './shared/types'

/** 服务端错误体 */
export interface ApiErrorPayload {
  code: string
  message: string
  fields?: Record<string, string>
}

/** 带错误码的请求异常 */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fields?: Record<string, string>

  constructor(status: number, payload?: Partial<ApiErrorPayload>) {
    super(payload?.message ?? `请求失败（HTTP ${status}）`)
    this.name = 'ApiError'
    this.status = status
    this.code = payload?.code ?? 'NETWORK_ERROR'
    this.fields = payload?.fields
  }
}

/** 解析响应：非 2xx 统一转 ApiError */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      headers: { 'Content-Type': 'application/json' },
      ...init,
    })
  } catch {
    throw new ApiError(0, { code: 'NETWORK_ERROR', message: '无法连接服务端，请确认后端已启动' })
  }

  const text = await response.text()
  let payload: unknown = null
  if (text !== '') {
    try {
      payload = JSON.parse(text)
    } catch {
      throw new ApiError(response.status, { code: 'BAD_RESPONSE', message: '服务端返回了非 JSON 内容' })
    }
  }

  if (!response.ok) {
    const body = (payload as { error?: ApiErrorPayload } | null)?.error
    throw new ApiError(response.status, body)
  }
  return payload as T
}

/** 读取模型状态 */
export function fetchModel(): Promise<ModelView> {
  return request<ModelView>('/api/models')
}

/** 提交生成任务 */
export interface SubmitResponse {
  id: string
  status: 'queued'
  seed: number
}

export function submitGeneration(params: GenerateParams): Promise<SubmitResponse> {
  return request<SubmitResponse>('/api/generations', {
    method: 'POST',
    body: JSON.stringify(params),
  })
}

/** 查询任务 */
export function fetchTask(id: string): Promise<TaskView> {
  return request<TaskView>(`/api/generations/${encodeURIComponent(id)}`)
}

/** SSE 事件回调 */
export interface TaskEventHandlers {
  onSnapshot?: (task: TaskView) => void
  onProgress?: (progress: ProgressInfo) => void
  onSettled?: (task: TaskView) => void
  onError?: (error: Error) => void
}

/** 订阅任务进度，返回取消订阅函数 */
export function subscribeTask(id: string, handlers: TaskEventHandlers): () => void {
  const source = new EventSource(`/api/generations/${encodeURIComponent(id)}/events`)
  let closed = false

  const close = () => {
    if (closed) return
    closed = true
    source.close()
  }
  const parseTask = (event: Event) => JSON.parse((event as MessageEvent<string>).data) as TaskView

  source.addEventListener('snapshot', (event) => handlers.onSnapshot?.(parseTask(event)))
  source.addEventListener('progress', (event) => {
    handlers.onProgress?.(JSON.parse((event as MessageEvent<string>).data) as ProgressInfo)
  })
  source.addEventListener('succeeded', (event) => {
    handlers.onSettled?.(parseTask(event))
    close()
  })
  source.addEventListener('failed', (event) => {
    handlers.onSettled?.(parseTask(event))
    close()
  })
  source.onerror = () => {
    // 终态后服务端会关闭连接，此时已主动 close，不再报错
    if (closed) return
    close()
    handlers.onError?.(new Error('进度连接中断'))
  }

  return close
}
