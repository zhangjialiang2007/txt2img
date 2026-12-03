/**
 * 输出目录管理：文件名生成、目录创建、按数量上限清理旧文件。
 */
import { mkdir, readdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'

/** 默认保留的图片数量 */
export const DEFAULT_OUTPUT_LIMIT = 200

/** 生成 `<yyyyMMdd-HHmmss>-<seed>.png`，使用本地时间 */
export function buildOutputName(date: Date, seed: number): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `${stamp}-${seed}.png`
}

/** 确保输出目录存在 */
export async function ensureOutputDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
}

/**
 * 清理超出数量上限的图片，按修改时间从旧到新删除。
 * @returns 被删除的文件名
 */
export async function pruneOutputs(
  dir: string,
  limit = DEFAULT_OUTPUT_LIMIT,
): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.png'))
    .map((entry) => entry.name)

  if (files.length <= limit) return []

  const withTime = await Promise.all(
    files.map(async (name) => ({ name, mtimeMs: (await stat(join(dir, name))).mtimeMs })),
  )
  withTime.sort((a, b) => a.mtimeMs - b.mtimeMs)

  const removable = withTime.slice(0, files.length - limit)
  await Promise.all(removable.map((file) => unlink(join(dir, file.name))))
  return removable.map((file) => file.name)
}
