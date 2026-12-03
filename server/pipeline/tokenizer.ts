/**
 * CLIP byte-level BPE 分词器（自实现，零额外依赖、完全离线）。
 * 算法对齐 GPT-2/CLIP：bytes_to_unicode → 预分词正则 → 按 merge 优先级合并。
 */
import { readFileSync } from 'node:fs'

/** 分词结果最大长度（CLIP 固定 77） */
export const CLIP_MAX_LENGTH = 77

/** 分词器可选配置 */
export interface ClipTokenizerOptions {
  bosId?: number
  eosId?: number
  padId?: number
  maxLength?: number
}

/**
 * 构造 256 个字节到可打印 unicode 字符的映射（GPT-2 原版实现）。
 * 目的：让字节级 BPE 的中间 token 都是合法可显示的字符串，便于存进词表。
 */
export function bytesToUnicode(): Record<number, string> {
  const byteValues: number[] = []
  for (let b = 33; b <= 126; b++) byteValues.push(b)
  for (let b = 161; b <= 172; b++) byteValues.push(b)
  for (let b = 174; b <= 255; b++) byteValues.push(b)

  const codePoints = [...byteValues]
  let extra = 0
  for (let b = 0; b < 256; b++) {
    if (!byteValues.includes(b)) {
      byteValues.push(b)
      codePoints.push(256 + extra)
      extra++
    }
  }

  const map: Record<number, string> = {}
  byteValues.forEach((byte, index) => {
    map[byte] = String.fromCodePoint(codePoints[index])
  })
  return map
}

/** CLIP 预分词正则：缩写、字母串、单个数字、标点串 */
const PRETOKEN_PATTERN =
  /<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/giu

/**
 * 解析 merges.txt：首行可能是 `#version: 0.2`，空行忽略；
 * 行号即合并优先级，越小越优先。
 */
function parseMerges(content: string): Map<string, number> {
  const ranks = new Map<string, number>()
  let rank = 0
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    ranks.set(trimmed, rank++)
  }
  return ranks
}

/** CLIP 文本分词器 */
export class ClipTokenizer {
  private readonly encoder = new Map<string, number>()
  private readonly byteEncoder = bytesToUnicode()
  private readonly mergeRanks: Map<string, number>
  private readonly bpeCache = new Map<string, string[]>()
  private readonly bosId: number
  private readonly eosId: number
  private readonly padId: number
  readonly maxLength: number

  constructor(vocab: Record<string, number>, merges: string[], options: ClipTokenizerOptions = {}) {
    for (const [token, id] of Object.entries(vocab)) this.encoder.set(token, id)
    this.mergeRanks = parseMerges(merges.join('\n'))

    this.bosId = options.bosId ?? this.encoder.get('<|startoftext|>') ?? Number.NaN
    this.eosId = options.eosId ?? this.encoder.get('<|endoftext|>') ?? Number.NaN
    this.padId = options.padId ?? this.eosId
    this.maxLength = options.maxLength ?? CLIP_MAX_LENGTH

    if (!Number.isInteger(this.bosId) || !Number.isInteger(this.eosId)) {
      throw new Error('词表缺少 <|startoftext|> / <|endoftext|>，且未显式提供 bosId/eosId')
    }
  }

  /** 从本地文件加载词表，绝不发起网络请求 */
  static fromFiles(
    vocabPath: string,
    mergesPath: string,
    options: ClipTokenizerOptions = {},
  ): ClipTokenizer {
    const vocab = JSON.parse(readFileSync(vocabPath, 'utf8')) as Record<string, number>
    const merges = readFileSync(mergesPath, 'utf8').split(/\r?\n/)
    return new ClipTokenizer(vocab, merges, options)
  }

  /** 内容 token（不含 BOS/EOS/pad） */
  encodeContent(text: string): number[] {
    const ids: number[] = []
    for (const match of text.matchAll(PRETOKEN_PATTERN)) {
      const piece = match[0]
      const token = Array.from(Buffer.from(piece, 'utf8'))
        .map((byte) => this.byteEncoder[byte])
        .join('')
      for (const merged of this.bpe(token)) {
        const id = this.encoder.get(merged)
        if (id === undefined) {
          throw new Error(`词表中缺少 token: ${JSON.stringify(merged)}（原始片段 ${JSON.stringify(piece)}）`)
        }
        ids.push(id)
      }
    }
    return ids
  }

  /** 完整 token 序列：BOS + 内容 + EOS，不足补 pad，超出截断并保留 EOS */
  encode(text: string): number[] {
    const content = this.encodeContent(text)
    if (content.length >= this.maxLength - 1) {
      return [this.bosId, ...content.slice(0, this.maxLength - 2), this.eosId]
    }
    const ids = [this.bosId, ...content, this.eosId]
    while (ids.length < this.maxLength) ids.push(this.padId)
    return ids
  }

  /** 估算 token 数（含 BOS/EOS），用于预处理阶段的长度控制 */
  countTokens(text: string): number {
    return this.encodeContent(text).length + 2
  }

  /** 单个预分词片段的 BPE 合并 */
  private bpe(token: string): string[] {
    const cached = this.bpeCache.get(token)
    if (cached) return cached

    // CLIP 原实现会把词尾标记 </w> 贴到最后一个字符上再合并（"a" → "a</w>"）
    const chars = Array.from(token)
    let word: string[] =
      chars.length === 0
        ? []
        : [...chars.slice(0, -1), `${chars[chars.length - 1]}</w>`]

    while (word.length > 1) {
      let bestRank = Number.POSITIVE_INFINITY
      let bestLeft: string | null = null
      let bestRight: string | null = null

      for (let i = 0; i < word.length - 1; i++) {
        const rank = this.mergeRanks.get(`${word[i]} ${word[i + 1]}`)
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank
          bestLeft = word[i]
          bestRight = word[i + 1]
        }
      }

      if (bestLeft === null || bestRight === null) break

      // 合并所有相邻出现位置
      const merged: string[] = []
      for (let i = 0; i < word.length; ) {
        if (i < word.length - 1 && word[i] === bestLeft && word[i + 1] === bestRight) {
          merged.push(bestLeft + bestRight)
          i += 2
        } else {
          merged.push(word[i])
          i += 1
        }
      }
      word = merged
    }

    this.bpeCache.set(token, word)
    return word
  }
}
