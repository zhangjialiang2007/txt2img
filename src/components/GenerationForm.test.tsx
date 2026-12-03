// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GenerationForm } from './GenerationForm'
import type { GenerateParams, ModelDefaults } from '../shared/types'

const defaults: ModelDefaults = { width: 512, height: 512, steps: 4, guidance: 1 }

afterEach(cleanup)

describe('GenerationForm', () => {
  it('提示词为空时禁止提交，填写后恢复', async () => {
    const user = userEvent.setup()
    render(<GenerationForm defaults={defaults} onSubmit={vi.fn()} />)

    const button = screen.getByRole('button', { name: '生成图片' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)

    await user.type(screen.getByLabelText('提示词'), 'a cat')
    expect(button.disabled).toBe(false)
  })

  it('提交时裁剪空白并省略空的可选字段', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn<(params: GenerateParams) => void>()
    render(<GenerationForm defaults={defaults} onSubmit={onSubmit} />)

    await user.type(screen.getByLabelText('提示词'), '  a cat  ')
    await user.type(screen.getByLabelText('负面提示词'), '   ')
    await user.click(screen.getByRole('button', { name: '生成图片' }))

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0][0]).toEqual({
      prompt: 'a cat',
      negativePrompt: undefined,
      width: 512,
      height: 512,
      steps: 4,
      guidance: 1,
      seed: undefined,
      expandPrompt: false,
    })
  })

  it('尺寸下拉与合法种子按数字提交', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn<(params: GenerateParams) => void>()
    render(<GenerationForm defaults={defaults} onSubmit={onSubmit} />)

    await user.type(screen.getByLabelText('提示词'), 'a cat')
    await user.selectOptions(screen.getByLabelText('宽度'), '768')
    await user.type(screen.getByLabelText('种子'), '42')
    await user.click(screen.getByRole('button', { name: '生成图片' }))

    expect(onSubmit.mock.calls[0][0]).toMatchObject({ width: 768, seed: 42 })
  })

  it('种子 0 按数字 0 提交而非被当作未指定', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn<(params: GenerateParams) => void>()
    render(<GenerationForm defaults={defaults} onSubmit={onSubmit} />)

    await user.type(screen.getByLabelText('提示词'), 'a cat')
    await user.type(screen.getByLabelText('种子'), '0')
    await user.click(screen.getByRole('button', { name: '生成图片' }))

    expect(onSubmit.mock.calls[0][0].seed).toBe(0)
  })

  it('模型未就绪时禁止提交并说明原因', () => {
    render(<GenerationForm defaults={defaults} disabled onSubmit={vi.fn()} />)

    const button = screen.getByRole('button', { name: '生成图片' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(screen.getByText('模型未就绪时无法提交。')).toBeTruthy()
  })

  it('任务执行中禁止再次提交但不显示未就绪提示', () => {
    render(<GenerationForm defaults={defaults} busy onSubmit={vi.fn()} />)

    const button = screen.getByRole('button', { name: '生成图片' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(screen.queryByText('模型未就绪时无法提交。')).toBeNull()
  })

  it('提交中按钮文案变化且禁用', () => {
    render(<GenerationForm defaults={defaults} submitting onSubmit={vi.fn()} />)

    const button = screen.getByRole('button', { name: '提交中…' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('服务端字段错误就近展示', () => {
    render(<GenerationForm defaults={defaults} fieldErrors={{ prompt: '提示词不能为空' }} onSubmit={vi.fn()} />)

    expect(screen.getByText('提示词不能为空')).toBeTruthy()
  })
})
