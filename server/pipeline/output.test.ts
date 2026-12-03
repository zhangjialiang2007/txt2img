import { mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildOutputName, ensureOutputDir, pruneOutputs } from './output'

const createdDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'txt2img-output-'))
  createdDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

describe('buildOutputName', () => {
  it('使用本地时间与种子生成文件名', () => {
    const name = buildOutputName(new Date(2026, 10, 27, 9, 5, 3), 12345)
    expect(name).toBe('20261127-090503-12345.png')
  })
})

describe('ensureOutputDir', () => {
  it('目录不存在时递归创建', async () => {
    const dir = join(await makeTempDir(), 'nested', 'images')
    await ensureOutputDir(dir)
    expect((await stat(dir)).isDirectory()).toBe(true)
  })
})

describe('pruneOutputs', () => {
  it('超出上限时按修改时间删除最旧的文件', async () => {
    const dir = await makeTempDir()
    const base = new Date(2026, 0, 1, 0, 0, 0).getTime()
    for (let i = 0; i < 205; i++) {
      const file = join(dir, `img-${String(i).padStart(3, '0')}.png`)
      await writeFile(file, 'x')
      const time = new Date(base + i * 1000)
      await utimes(file, time, time)
    }

    const removed = await pruneOutputs(dir, 200)
    expect(removed).toHaveLength(5)
    expect(removed.sort()).toEqual(['img-000.png', 'img-001.png', 'img-002.png', 'img-003.png', 'img-004.png'])

    const remaining = await readdir(dir)
    expect(remaining).toHaveLength(200)
    expect(remaining).not.toContain('img-000.png')
    expect(remaining).toContain('img-204.png')
  })

  it('未超限时不删除任何文件', async () => {
    const dir = await makeTempDir()
    await writeFile(join(dir, 'a.png'), 'x')
    expect(await pruneOutputs(dir, 200)).toEqual([])
    expect(await readdir(dir)).toEqual(['a.png'])
  })

  it('忽略非 png 文件', async () => {
    const dir = await makeTempDir()
    await writeFile(join(dir, 'a.txt'), 'x')
    await writeFile(join(dir, 'b.png'), 'x')
    expect(await pruneOutputs(dir, 1)).toEqual([])
    expect((await readdir(dir)).sort()).toEqual(['a.txt', 'b.png'])
  })
})
