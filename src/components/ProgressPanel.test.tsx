// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ProgressPanel } from './ProgressPanel'
import type { GenerationState } from '../hooks/useGeneration'

afterEach(cleanup)

describe('ProgressPanel', () => {
  it('未提交时显示初始状态', () => {
    render(<ProgressPanel state={{ phase: 'idle', submitting: false }} />)

    expect(screen.getByText('尚未提交')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0')
  })

  it('去噪阶段显示步数与百分比', () => {
    const state: GenerationState = {
      phase: 'running',
      submitting: false,
      progress: { stage: 'denoise', step: 2, total: 4, elapsedMs: 1500 },
    }
    render(<ProgressPanel state={state} />)

    expect(screen.getByText('生成中')).toBeTruthy()
    expect(screen.getByText(/第 2\/4 步/)).toBeTruthy()
    expect(screen.getByText(/1\.5s/)).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50')
  })

  it('非去噪阶段不显示步数', () => {
    const state: GenerationState = {
      phase: 'running',
      submitting: false,
      progress: { stage: 'encode', step: 0, total: 1, elapsedMs: 200 },
    }
    render(<ProgressPanel state={state} />)

    expect(screen.getByText(/文本编码/)).toBeTruthy()
    expect(screen.queryByText(/步/)).toBeNull()
  })

  it('排队中显示排队位置', () => {
    const state: GenerationState = {
      phase: 'queued',
      submitting: false,
      task: { id: 't1', status: 'queued', position: 2, seed: 1, createdAt: 0 },
    }
    render(<ProgressPanel state={state} />)

    expect(screen.getByText('排队中')).toBeTruthy()
    expect(screen.getByText('排队第 2 位')).toBeTruthy()
  })

  it('失败状态显示对应文案', () => {
    render(<ProgressPanel state={{ phase: 'failed', submitting: false }} />)

    expect(screen.getByText('生成失败')).toBeTruthy()
  })
})
