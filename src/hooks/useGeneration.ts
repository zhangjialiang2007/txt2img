/**
 * 生成流程状态管理：提交任务、订阅 SSE、维护会话内历史。
 * 与网络层解耦（api.ts），便于组件测试时整体 mock。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, fetchModel, submitGeneration, subscribeTask } from '../api'
import type { GenerateParams, ModelView, ProgressInfo, TaskView } from '../shared/types'

export type Phase = 'idle' | 'queued' | 'running' | 'succeeded' | 'failed'

/** 界面错误展示结构 */
export interface UiError {
  code: string
  message: string
  fields?: Record<string, string>
}

export interface GenerationState {
  phase: Phase
  task?: TaskView
  progress?: ProgressInfo
  submitting: boolean
  error?: UiError
}

export interface HistoryEntry {
  id: string
  task: TaskView
  params: GenerateParams
}

export interface GenerationController {
  model?: ModelView
  modelLoading: boolean
  state: GenerationState
  history: HistoryEntry[]
  activeId?: string
  submit: (params: GenerateParams) => Promise<void>
  select: (id: string) => void
  regenerate: () => Promise<void>
}

const INITIAL_STATE: GenerationState = { phase: 'idle', submitting: false }

/** 生成流程 hook */
export function useGeneration(): GenerationController {
  const [model, setModel] = useState<ModelView>()
  const [modelLoading, setModelLoading] = useState(true)
  const [state, setState] = useState<GenerationState>(INITIAL_STATE)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [activeId, setActiveId] = useState<string>()

  const closeStream = useRef<(() => void) | null>(null)
  const lastParams = useRef<GenerateParams | null>(null)
  const currentId = useRef<string | undefined>(undefined)

  // 首屏读取模型状态
  useEffect(() => {
    let alive = true
    fetchModel()
      .then((view) => {
        if (alive) setModel(view)
      })
      .catch((error: unknown) => {
        if (!alive) return
        setState((prev) => ({
          ...prev,
          error: {
            code: 'MODEL_NOT_READY',
            message: error instanceof Error ? error.message : '无法读取模型状态',
          },
        }))
      })
      .finally(() => {
        if (alive) setModelLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  // 卸载时断开 SSE
  useEffect(() => () => closeStream.current?.(), [])

  /** 把任务快照落到界面状态，成功时写入历史 */
  const applyTask = useCallback((task: TaskView, params: GenerateParams) => {
    currentId.current = task.id
    setActiveId(task.id)
    setState({
      phase: task.status,
      task,
      progress: task.progress,
      submitting: false,
      error:
        task.status === 'failed'
          ? (task.error ?? { code: 'GENERATION_FAILED', message: '生成失败' })
          : undefined,
    })

    if (task.status === 'succeeded' && task.result) {
      setHistory((prev) => {
        const entry: HistoryEntry = { id: task.id, task, params }
        return prev.some((item) => item.id === task.id)
          ? prev.map((item) => (item.id === task.id ? entry : item))
          : [entry, ...prev]
      })
    }
  }, [])

  const submit = useCallback(
    async (params: GenerateParams) => {
      closeStream.current?.()
      closeStream.current = null
      setState({ phase: 'queued', submitting: true })

      try {
        const created = await submitGeneration(params)
        lastParams.current = params
        applyTask(
          { id: created.id, status: 'queued', seed: created.seed, createdAt: Date.now() },
          params,
        )

        closeStream.current = subscribeTask(created.id, {
          onSnapshot: (task) => {
            if (task.id === currentId.current) applyTask(task, params)
          },
          onProgress: (progress) => {
            setState((prev) =>
              prev.task?.id === created.id ? { ...prev, phase: 'running', progress } : prev,
            )
          },
          onSettled: (task) => {
            if (task.id === currentId.current) applyTask(task, params)
          },
          onError: () => {
            setState((prev) =>
              prev.task?.id === created.id && prev.phase !== 'succeeded' && prev.phase !== 'failed'
                ? { ...prev, phase: 'failed', error: { code: 'STREAM_ERROR', message: '进度连接中断' } }
                : prev,
            )
          },
        })
      } catch (error) {
        const apiError = error instanceof ApiError ? error : undefined
        setState({
          phase: 'failed',
          submitting: false,
          error: {
            code: apiError?.code ?? 'NETWORK_ERROR',
            message: apiError?.message ?? '提交失败',
            fields: apiError?.fields,
          },
        })
      }
    },
    [applyTask],
  )

  const select = useCallback(
    (id: string) => {
      const entry = history.find((item) => item.id === id)
      if (!entry) return
      closeStream.current?.()
      closeStream.current = null
      currentId.current = entry.id
      setActiveId(entry.id)
      setState({
        phase: entry.task.status,
        task: entry.task,
        progress: entry.task.progress,
        submitting: false,
      })
    },
    [history],
  )

  const regenerate = useCallback(async () => {
    // 以当前展示结果的参数为准，历史切换后不会误用"最近一次提交"的参数
    const params = history.find((item) => item.id === activeId)?.params ?? lastParams.current
    if (!params) return
    await submit({ ...params, seed: state.task?.result?.seed ?? params.seed })
  }, [activeId, history, state.task, submit])

  return { model, modelLoading, state, history, activeId, submit, select, regenerate }
}
