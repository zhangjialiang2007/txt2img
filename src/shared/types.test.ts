import { describe, expect, it } from 'vitest'
import { PARAM_LIMITS, validateGenerateParams } from './types'

const validInput = {
  prompt: 'ink wash painting of a peach blossom',
  width: 512,
  height: 768,
  steps: 4,
  guidance: 1,
}

describe('validateGenerateParams', () => {
  it('合法参数返回规范化后的值', () => {
    const result = validateGenerateParams(validInput)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value).toMatchObject(validInput)
      expect(result.value.expandPrompt).toBe(false)
    }
  })

  it('空提示词按字段返回原因', () => {
    const result = validateGenerateParams({ ...validInput, prompt: '   ' })
    expect(result).toEqual({ ok: false, errors: { prompt: '提示词不能为空' } })
  })

  it('宽高必须是 64 的整数倍', () => {
    const result = validateGenerateParams({ ...validInput, width: 500 })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.width).toMatch(/64 的整数倍/)
  })

  it('宽高必须落在允许区间', () => {
    const result = validateGenerateParams({ ...validInput, height: 1280 })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.height).toBe(
        `height 必须在 ${PARAM_LIMITS.minSize}~${PARAM_LIMITS.maxSize} 之间`,
      )
    }
  })

  it('步数超范围时报错', () => {
    expect(validateGenerateParams({ ...validInput, steps: 0 }).ok).toBe(false)
    expect(validateGenerateParams({ ...validInput, steps: 51 }).ok).toBe(false)
    expect(validateGenerateParams({ ...validInput, steps: 3.5 }).ok).toBe(false)
  })

  it('引导强度必须是有限数字且在范围内', () => {
    expect(validateGenerateParams({ ...validInput, guidance: Number.NaN }).ok).toBe(false)
    expect(validateGenerateParams({ ...validInput, guidance: 25 }).ok).toBe(false)
  })

  it('种子必须是非负整数，可省略', () => {
    expect(validateGenerateParams({ ...validInput, seed: -1 }).ok).toBe(false)
    expect(validateGenerateParams({ ...validInput, seed: 1.5 }).ok).toBe(false)
    const result = validateGenerateParams({ ...validInput, seed: 42 })
    expect(result.ok && result.value.seed).toBe(42)
  })

  it('多个字段同时非法时一次性返回全部原因', () => {
    const result = validateGenerateParams({ prompt: '', width: 500, height: 100, steps: 100, guidance: -1 })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual([
        'guidance',
        'height',
        'prompt',
        'steps',
        'width',
      ])
    }
  })
})
