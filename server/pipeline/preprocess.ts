/**
 * 提示词预处理：清洗 → 断句 → 可选扩写 → 长度控制，并归一化负面提示词。
 * 纯函数为主，token 计数与扩写通过依赖注入，便于单测与替换实现。
 */

/** 未提供负面提示词时使用的默认负向词 */
export const DEFAULT_NEGATIVE_PROMPT =
  'lowres,blurry,worst quality,low quality,jpeg artifacts,deformed,disfigured,extra fingers,bad anatomy'

/** 预处理错误（空提示词等） */
export class PromptError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'PromptError'
    this.code = code
  }
}

export interface PreprocessInput {
  prompt: string
  negativePrompt?: string
  /** 是否启用扩写，默认关闭 */
  expandPrompt?: boolean
}

export interface PreprocessDeps {
  /** 可插拔扩写器 */
  expander?: (prompt: string) => Promise<string>
  /** token 计数器（通常传入分词器的 countTokens） */
  countTokens?: (text: string) => number
  /** token 上限，默认 CLIP 的 77 */
  maxTokens?: number
}

export interface PreprocessResult {
  /** 最终正向提示词（子句以半角逗号连接） */
  prompt: string
  /** 最终负面提示词 */
  negativePrompt: string
  /** 断句后的子句序列 */
  clauses: string[]
  negativeFromDefault: boolean
  truncated: boolean
  degraded: boolean
}

/** 换行、制表等空白类控制字符统一转为空格 */
const WHITESPACE_CONTROLS = /[\n\r\t\f\v\u2028\u2029]/g

/** 其余控制字符与零宽字符直接删除，避免在词中间插入空格 */
// eslint-disable-next-line no-control-regex -- 这里就是要匹配控制字符，属有意为之
const INVISIBLE_CHARS = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u200b-\u200f\ufeff]/g

/** 断句标点：中英文逗号、句号、分号、叹号、问号、顿号与换行 */
const CLAUSE_DELIMITERS = /[，,。；;！!？?、\n\r]+/

/** 去控制字符、折叠空白、去首尾空白 */
export function normalizeText(text: string): string {
  return text
    .replace(WHITESPACE_CONTROLS, ' ')
    .replace(INVISIBLE_CHARS, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 按标点断句，过滤空子句并去首尾空白 */
export function splitClauses(text: string): string[] {
  return text
    .split(CLAUSE_DELIMITERS)
    .map((clause) => clause.trim())
    .filter((clause) => clause.length > 0)
}

/** 子句去重（忽略大小写与首尾空白），保留首次出现顺序 */
export function dedupeClauses(clauses: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const clause of clauses) {
    const key = clause.trim().toLowerCase()
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    result.push(clause.trim())
  }
  return result
}

/** 归一化负面提示词，返回文本与是否来自默认值 */
function resolveNegative(raw: string | undefined): { text: string; fromDefault: boolean } {
  const cleaned = normalizeText(raw ?? '')
  if (cleaned === '') return { text: DEFAULT_NEGATIVE_PROMPT, fromDefault: true }
  return { text: dedupeClauses(splitClauses(cleaned)).join(','), fromDefault: false }
}

/**
 * 执行完整的提示词预处理。
 * 空提示词抛错；扩写失败降级为原始提示词并标记 degraded。
 */
export async function preprocessPrompt(
  input: PreprocessInput,
  deps: PreprocessDeps = {},
): Promise<PreprocessResult> {
  const normalized = normalizeText(input.prompt ?? '')
  if (normalized === '') throw new PromptError('PROMPT_EMPTY', '提示词不能为空')

  let text = normalized
  let degraded = false

  if (input.expandPrompt) {
    if (!deps.expander) {
      degraded = true
    } else {
      try {
        const expanded = normalizeText(await deps.expander(normalized))
        if (expanded === '') degraded = true
        else text = expanded
      } catch {
        // 扩写是增强项，失败不得中断生成
        degraded = true
      }
    }
  }

  let clauses = dedupeClauses(splitClauses(text))
  if (clauses.length === 0) clauses = [text]

  // 长度控制：优先丢弃尾部子句；单子句仍超长时按字符收缩
  let truncated = false
  const { countTokens, maxTokens = 77 } = deps
  if (countTokens) {
    while (clauses.length > 1 && countTokens(clauses.join(',')) > maxTokens) {
      clauses.pop()
      truncated = true
    }
    if (countTokens(clauses.join(',')) > maxTokens) {
      let only = clauses[0]
      while (only.length > 1 && countTokens(only) > maxTokens) only = only.slice(0, -1)
      clauses = [only]
      truncated = true
    }
  }

  const negative = resolveNegative(input.negativePrompt)

  return {
    prompt: clauses.join(','),
    negativePrompt: negative.text,
    clauses,
    negativeFromDefault: negative.fromDefault,
    truncated,
    degraded,
  }
}
