// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HistoryList } from './HistoryList'
import type { HistoryEntry } from '../hooks/useGeneration'
import type { TaskView } from '../shared/types'

function makeEntry(id: string, seed: number): HistoryEntry {
  const task: TaskView = {
    id,
    status: 'succeeded',
    seed,
    createdAt: 0,
    result: {
      file: `${id}.png`,
      url: `/api/images/${id}.png`,
      seed,
      width: 512,
      height: 512,
      steps: 4,
      guidance: 1,
      elapsedMs: 1000,
      stages: {},
      prompt: 'a cat',
      negativePrompt: '',
      truncated: false,
      degraded: false,
      bytes: 1024,
    },
  }
  return { id, task, params: { prompt: 'a cat', width: 512, height: 512, steps: 4, guidance: 1 } }
}

afterEach(cleanup)

describe('HistoryList', () => {
  it('空历史给出说明', () => {
    render(<HistoryList items={[]} onSelect={vi.fn()} />)

    expect(screen.getByText('本次会话（0）')).toBeTruthy()
    expect(screen.getByText(/刷新页面即清空/)).toBeTruthy()
  })

  it('渲染缩略图与种子并可切换', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const items = [makeEntry('a', 11), makeEntry('b', 22)]
    render(<HistoryList items={items} activeId="b" onSelect={onSelect} />)

    expect(screen.getByText('本次会话（2）')).toBeTruthy()
    expect(screen.getByText('seed 11')).toBeTruthy()
    expect(screen.getByText('seed 22')).toBeTruthy()

    const active = screen.getByRole('button', { name: /seed 22/ })
    expect(active.className).toContain('history__item--active')

    await user.click(screen.getByRole('button', { name: /seed 11/ }))
    expect(onSelect).toHaveBeenCalledWith('a')
  })
})
