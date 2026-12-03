import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { bytesToUnicode, CLIP_MAX_LENGTH, ClipTokenizer } from './tokenizer'

/**
 * 构造一个可控的小词表，用于验证 BPE 合并、特殊 token 与补齐/截断逻辑。
 * 真实词表的正确性由下面的金标准用例覆盖。
 */
function buildSyntheticVocab() {
  const byteEncoder = bytesToUnicode()
  const encodeBytes = (text: string) =>
    Array.from(Buffer.from(text, 'utf8'))
      .map((byte) => byteEncoder[byte])
      .join('')

  const vocab: Record<string, number> = {}
  let nextId = 0
  const add = (token: string) => {
    if (!(token in vocab)) vocab[token] = nextId++
  }

  add('<|startoftext|>') // 0
  add('<|endoftext|>') // 1
  for (const char of ['a', 'b', 'c', 'd']) add(encodeBytes(char)) // 2~5
  // 词尾字符会带上 </w>，合并结果同样带后缀
  add('ab</w>') // 6
  add('cd</w>') // 7

  return { vocab, merges: ['a b</w>', 'c d</w>'], encodeBytes }
}

const FIXTURE_DIR = fileURLToPath(new URL('../../test/fixtures/clip-tokenizer/', import.meta.url))
const hasRealVocab = existsSync(join(FIXTURE_DIR, 'vocab.json')) && existsSync(join(FIXTURE_DIR, 'merges.txt'))

describe('ClipTokenizer（合成词表）', () => {
  const { vocab, merges } = buildSyntheticVocab()
  const tokenizer = new ClipTokenizer(vocab, merges)

  it('按 merge 规则合并字节对', () => {
    expect(tokenizer.encodeContent('ab cd')).toEqual([6, 7])
  })

  it('完整序列以 BOS 开头、EOS 结尾并补齐到 77', () => {
    const ids = tokenizer.encode('ab cd')
    expect(ids).toHaveLength(CLIP_MAX_LENGTH)
    expect(ids[0]).toBe(0)
    expect(ids[1]).toBe(6)
    expect(ids[2]).toBe(7)
    expect(ids[3]).toBe(1)
    expect(ids.slice(4).every((id) => id === 1)).toBe(true)
  })

  it('countTokens 计入 BOS 与 EOS', () => {
    expect(tokenizer.countTokens('ab cd')).toBe(4)
  })

  it('超过上限时截断并保留结尾 EOS', () => {
    const short = new ClipTokenizer(vocab, merges, { maxLength: 3 })
    expect(short.encode('ab cd')).toEqual([0, 6, 1])
  })

  it('词表缺少字节 token 时报错并指出缺失项', () => {
    expect(() => tokenizer.encodeContent('ax')).toThrow(/词表中缺少 token/)
  })

  it('缺少特殊 token 且未显式提供时构造失败', () => {
    expect(() => new ClipTokenizer({ a: 1 }, [])).toThrow(/startoftext/)
  })
})

describe.skipIf(!hasRealVocab)('ClipTokenizer（真实 CLIP 词表）', () => {
  const tokenizer = ClipTokenizer.fromFiles(
    join(FIXTURE_DIR, 'vocab.json'),
    join(FIXTURE_DIR, 'merges.txt'),
  )

  it('金标准：a photo of a cat 的内容 token', () => {
    expect(tokenizer.encodeContent('a photo of a cat')).toEqual([320, 1125, 539, 320, 2368])
  })

  it('BOS/EOS 使用 CLIP 固定 id', () => {
    const ids = tokenizer.encode('a photo of a cat')
    expect(ids[0]).toBe(49406)
    expect(ids[ids.length - 1]).toBe(49407)
  })

  it('中文提示词走 UTF-8 字节，不抛错但 token 数明显偏多', () => {
    const chinese = tokenizer.encodeContent('水墨风格')
    const english = tokenizer.encodeContent('ink wash')
    expect(chinese.length).toBeGreaterThan(english.length)
  })
})
