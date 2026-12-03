// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResultPanel } from './ResultPanel'
import type { ResultView } from '../shared/types'

const result: ResultView = {
  file: '20260101-101010-42.png',
  url: '/api/images/20260101-101010-42.png',
  seed: 42,
  width: 512,
  height: 768,
  steps: 4,
  guidance: 1,
  elapsedMs: 3200,
  stages: { denoise: 2000 },
  prompt: 'a cat',
  negativePrompt: 'blurry',
  truncated: false,
  degraded: false,
  bytes: 2048,
}

afterEach(cleanup)

describe('ResultPanel', () => {
  it('展示图片与参数元信息', () => {
    render(<ResultPanel result={result} />)

    const image = screen.getByAltText('生成结果') as HTMLImageElement
    expect(image.getAttribute('src')).toBe(result.url)
    expect(image.width).toBe(512)
    expect(image.height).toBe(768)
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.getByText('512×768')).toBeTruthy()
    expect(screen.getByText('3.2s')).toBeTruthy()
    expect(screen.getByText(result.file)).toBeTruthy()
  })

  it('下载链接带种子命名的文件名', () => {
    render(<ResultPanel result={result} />)

    const link = screen.getByRole('link', { name: '下载 PNG' }) as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe(result.url)
    expect(link.getAttribute('download')).toBe(result.file)
  })

  it('点击重生成回调，生成中禁用', async () => {
    const user = userEvent.setup()
    const onRegenerate = vi.fn()

    const { rerender } = render(<ResultPanel result={result} onRegenerate={onRegenerate} />)
    await user.click(screen.getByRole('button', { name: '用相同种子重新生成' }))
    expect(onRegenerate).toHaveBeenCalledTimes(1)

    rerender(<ResultPanel result={result} busy onRegenerate={onRegenerate} />)
    const button = screen.getByRole('button', { name: '用相同种子重新生成' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('截断与降级时给出提示', () => {
    render(<ResultPanel result={{ ...result, truncated: true, degraded: true }} />)

    expect(screen.getByText('提示词超长，已按模型上限截断。')).toBeTruthy()
    expect(screen.getByText('提示词扩写失败，已按原提示词生成。')).toBeTruthy()
  })

  it('未提供重生成回调时不渲染该按钮', () => {
    render(<ResultPanel result={result} />)

    expect(screen.queryByRole('button', { name: '用相同种子重新生成' })).toBeNull()
  })
})
