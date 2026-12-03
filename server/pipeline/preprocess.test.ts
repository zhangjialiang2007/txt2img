import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NEGATIVE_PROMPT,
  normalizeText,
  preprocessPrompt,
  splitClauses,
} from './preprocess'

describe('normalizeText', () => {
  it('去除控制字符、折叠空白并去首尾空白', () => {
    const raw = '  古风少女  \n 站在桃花树下，\u0000水墨风格  '
    expect(normalizeText(raw)).toBe('古风少女 站在桃花树下，水墨风格')
  })
})

describe('splitClauses', () => {
  it('按中英文标点断句并过滤空子句', () => {
    expect(splitClauses('古风少女。桃花树下；水墨风格！')).toEqual([
      '古风少女',
      '桃花树下',
      '水墨风格',
    ])
  })

  it('连续标点不会产生空子句', () => {
    expect(splitClauses('a,,,b；；c')).toEqual(['a', 'b', 'c'])
  })
})

describe('preprocessPrompt', () => {
  it('多子句以半角逗号重新拼接', async () => {
    const result = await preprocessPrompt({ prompt: '古风少女。桃花树下；水墨风格！' })
    expect(result.clauses).toEqual(['古风少女', '桃花树下', '水墨风格'])
    expect(result.prompt).toBe('古风少女,桃花树下,水墨风格')
  })

  it('空提示词被拒绝并给出可读原因', async () => {
    await expect(preprocessPrompt({ prompt: '   \n\t ' })).rejects.toMatchObject({
      code: 'PROMPT_EMPTY',
      message: '提示词不能为空',
    })
  })

  it('未提供负面提示词时使用默认值并标记来源', async () => {
    const result = await preprocessPrompt({ prompt: 'ink wash' })
    expect(result.negativePrompt).toBe(DEFAULT_NEGATIVE_PROMPT)
    expect(result.negativeFromDefault).toBe(true)
  })

  it('负面提示词去重（忽略大小写）', async () => {
    const result = await preprocessPrompt({ prompt: 'ink wash', negativePrompt: 'blurry, Blurry, lowres' })
    expect(result.negativePrompt).toBe('blurry,lowres')
    expect(result.negativeFromDefault).toBe(false)
  })

  it('超过 token 上限时丢弃尾部子句并标记 truncated', async () => {
    const result = await preprocessPrompt(
      { prompt: 'aaaa。bbbb。cccc' },
      { countTokens: (text) => text.length, maxTokens: 10 },
    )
    expect(result.prompt).toBe('aaaa,bbbb')
    expect(result.clauses).toEqual(['aaaa', 'bbbb'])
    expect(result.truncated).toBe(true)
  })

  it('单子句仍超长时按字符收缩', async () => {
    const result = await preprocessPrompt(
      { prompt: 'abcdefghijklmnop' },
      { countTokens: (text) => text.length, maxTokens: 5 },
    )
    expect(result.prompt).toHaveLength(5)
    expect(result.truncated).toBe(true)
  })

  it('未超限时不标记 truncated', async () => {
    const result = await preprocessPrompt(
      { prompt: 'a,b' },
      { countTokens: (text) => text.length, maxTokens: 77 },
    )
    expect(result.truncated).toBe(false)
  })

  it('扩写成功后使用扩写结果', async () => {
    const result = await preprocessPrompt(
      { prompt: '少女', expandPrompt: true },
      { expander: async () => '少女,柔和光影,水墨质感' },
    )
    expect(result.prompt).toBe('少女,柔和光影,水墨质感')
    expect(result.degraded).toBe(false)
  })

  it('扩写抛错时降级为原提示词并标记 degraded', async () => {
    const result = await preprocessPrompt(
      { prompt: '少女', expandPrompt: true },
      {
        expander: async () => {
          throw new Error('expander offline')
        },
      },
    )
    expect(result.prompt).toBe('少女')
    expect(result.degraded).toBe(true)
  })

  it('开启扩写但未配置扩写器时降级', async () => {
    const result = await preprocessPrompt({ prompt: '少女', expandPrompt: true })
    expect(result.degraded).toBe(true)
    expect(result.prompt).toBe('少女')
  })

  it('返回结构包含全部约定字段', async () => {
    const result = await preprocessPrompt({ prompt: 'ink wash' })
    expect(Object.keys(result).sort()).toEqual([
      'clauses',
      'degraded',
      'negativeFromDefault',
      'negativePrompt',
      'prompt',
      'truncated',
    ])
  })
})
