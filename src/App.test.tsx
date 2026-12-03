// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { ApiError, fetchModel, submitGeneration, subscribeTask } from './api'
import type { TaskEventHandlers } from './api'
import type { ModelView, ResultView } from './shared/types'

// 网络层整体替身：只保留 ApiError 的类身份，供 hook 的 instanceof 判定
vi.mock('./api', () => {
  class MockApiError extends Error {
    readonly status: number
    readonly code: string
    readonly fields?: Record<string, string>

    constructor(
      status: number,
      payload?: { code?: string; message?: string; fields?: Record<string, string> },
    ) {
      super(payload?.message ?? `请求失败（HTTP ${status}）`)
      this.name = 'MockApiError'
      this.status = status
      this.code = payload?.code ?? 'NETWORK_ERROR'
      this.fields = payload?.fields
    }
  }

  return {
    ApiError: MockApiError,
    fetchModel: vi.fn(),
    submitGeneration: vi.fn(),
    subscribeTask: vi.fn(),
  }
})

const mockedFetchModel = vi.mocked(fetchModel)
const mockedSubmit = vi.mocked(submitGeneration)
const mockedSubscribe = vi.mocked(subscribeTask)

const readyModel: ModelView = {
  id: 'sd-turbo',
  displayName: 'SD-Turbo',
  manifestPath: 'models/sd-turbo/manifest.json',
  ready: true,
  missingFiles: [],
  loaded: false,
  defaults: { width: 512, height: 512, steps: 4, guidance: 1 },
}

const result: ResultView = {
  file: '20260101-101010-42.png',
  url: '/api/images/20260101-101010-42.png',
  seed: 42,
  width: 512,
  height: 512,
  steps: 4,
  guidance: 1,
  elapsedMs: 3200,
  stages: { denoise: 2000 },
  prompt: 'a cat',
  negativePrompt: '',
  truncated: false,
  degraded: false,
  bytes: 2048,
}

beforeEach(() => {
  vi.clearAllMocks()
  mockedFetchModel.mockResolvedValue(readyModel)
  mockedSubscribe.mockReturnValue(vi.fn())
})

afterEach(cleanup)

describe('App', () => {
  it('提交后经 SSE 事件驱动进度、结果与会话历史', async () => {
    const user = userEvent.setup()
    mockedSubmit.mockResolvedValue({ id: 't1', status: 'queued', seed: 42 })

    render(<App />)
    expect(await screen.findByText(/模型就绪：SD-Turbo/)).toBeTruthy()

    await user.type(screen.getByLabelText('提示词'), 'a cat')
    await user.click(screen.getByRole('button', { name: '生成图片' }))

    await waitFor(() => expect(mockedSubmit).toHaveBeenCalledTimes(1))
    expect(mockedSubmit.mock.calls[0][0]).toEqual({
      prompt: 'a cat',
      negativePrompt: undefined,
      width: 512,
      height: 512,
      steps: 4,
      guidance: 1,
      seed: undefined,
      expandPrompt: false,
    })

    await waitFor(() => expect(mockedSubscribe).toHaveBeenCalledTimes(1))
    const [taskId, handlers] = mockedSubscribe.mock.calls[0] as [string, TaskEventHandlers]
    expect(taskId).toBe('t1')

    act(() => {
      handlers.onSnapshot?.({
        id: 't1',
        status: 'running',
        seed: 42,
        createdAt: 0,
        progress: { stage: 'denoise', step: 2, total: 4, elapsedMs: 1500 },
      })
    })
    expect(screen.getByText(/第 2\/4 步/)).toBeTruthy()
    // 任务执行中不允许再次提交
    expect((screen.getByRole('button', { name: '生成图片' }) as HTMLButtonElement).disabled).toBe(true)

    act(() => {
      handlers.onProgress?.({ stage: 'denoise', step: 4, total: 4, elapsedMs: 2600 })
    })
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100')

    act(() => {
      handlers.onSettled?.({ id: 't1', status: 'succeeded', seed: 42, createdAt: 0, result })
    })

    const image = (await screen.findByAltText('生成结果')) as HTMLImageElement
    expect(image.getAttribute('src')).toBe(result.url)
    expect(screen.getByText('seed 42')).toBeTruthy()
    expect(screen.getByText('本次会话（1）')).toBeTruthy()
    expect(screen.getByRole('link', { name: '下载 PNG' })).toBeTruthy()
  })

  it('点击重生成沿用当前结果的种子与参数', async () => {
    const user = userEvent.setup()
    mockedSubmit.mockResolvedValue({ id: 't1', status: 'queued', seed: 42 })

    render(<App />)
    await screen.findByText(/模型就绪：SD-Turbo/)

    await user.type(screen.getByLabelText('提示词'), 'a cat')
    await user.click(screen.getByRole('button', { name: '生成图片' }))
    await waitFor(() => expect(mockedSubscribe).toHaveBeenCalledTimes(1))

    const [, handlers] = mockedSubscribe.mock.calls[0] as [string, TaskEventHandlers]
    act(() => {
      handlers.onSettled?.({ id: 't1', status: 'succeeded', seed: 42, createdAt: 0, result })
    })
    await screen.findByAltText('生成结果')

    await user.click(screen.getByRole('button', { name: '用相同种子重新生成' }))

    await waitFor(() => expect(mockedSubmit).toHaveBeenCalledTimes(2))
    expect(mockedSubmit.mock.calls[1][0]).toMatchObject({ prompt: 'a cat', seed: 42 })
  })

  it('模型未就绪时展示缺失文件并禁用提交', async () => {
    mockedFetchModel.mockResolvedValue({
      ...readyModel,
      ready: false,
      missingFiles: ['unet/model.onnx'],
    })

    render(<App />)

    expect(await screen.findByText('模型未就绪：SD-Turbo')).toBeTruthy()
    expect(screen.getByText('unet/model.onnx')).toBeTruthy()
    const button = screen.getByRole('button', { name: '生成图片' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('字段级校验失败就近提示且不显示错误码横幅', async () => {
    const user = userEvent.setup()
    mockedSubmit.mockRejectedValue(
      new ApiError(400, {
        code: 'VALIDATION_ERROR',
        message: '参数不合法',
        fields: { prompt: '提示词不能为空' },
      }),
    )

    render(<App />)
    await screen.findByText(/模型就绪：SD-Turbo/)

    await user.type(screen.getByLabelText('提示词'), 'a cat')
    await user.click(screen.getByRole('button', { name: '生成图片' }))

    expect(await screen.findByText('提示词不能为空')).toBeTruthy()
    expect(screen.queryByText(/VALIDATION_ERROR/)).toBeNull()
    expect(mockedSubscribe).not.toHaveBeenCalled()
  })

  it('队列已满时显示错误码横幅', async () => {
    const user = userEvent.setup()
    mockedSubmit.mockRejectedValue(new ApiError(429, { code: 'QUEUE_FULL', message: '队列已满' }))

    render(<App />)
    await screen.findByText(/模型就绪：SD-Turbo/)

    await user.type(screen.getByLabelText('提示词'), 'a cat')
    await user.click(screen.getByRole('button', { name: '生成图片' }))

    expect(await screen.findByText('QUEUE_FULL：队列已满')).toBeTruthy()
  })
})
