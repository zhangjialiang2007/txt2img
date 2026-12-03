import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ModelStore } from './loader'

let modelsDir: string
let example: string

beforeAll(async () => {
  modelsDir = await mkdtemp(join(tmpdir(), 'txt2img-models-'))
  example = await readFile(join(process.cwd(), 'server/model/manifest.example.json'), 'utf8')
})

afterAll(async () => {
  await rm(modelsDir, { recursive: true, force: true })
})

/** 准备一个模型目录；withWeights 为 true 时补齐清单声明的全部文件 */
async function prepare(modelId: string, withWeights: boolean): Promise<string> {
  const dir = join(modelsDir, modelId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'manifest.json'), example, 'utf8')
  if (withWeights) {
    for (const relative of [
      'text_encoder/model.onnx',
      'unet/model.onnx',
      'vae_decoder/model.onnx',
      'tokenizer/vocab.json',
      'tokenizer/merges.txt',
    ]) {
      const target = join(dir, relative)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, '', 'utf8')
    }
  }
  return dir
}

describe('ModelStore', () => {
  it('清单缺失时标记未就绪并保留错误原因', async () => {
    const store = new ModelStore(modelsDir, 'no-such-model')
    const status = await store.inspect()

    expect(status.ready).toBe(false)
    expect(status.error?.code).toBe('MODEL_MANIFEST_INVALID')
    expect(status.missingFiles).toEqual([])
  })

  it('权重缺失时列出绝对路径', async () => {
    const dir = await prepare('empty', false)
    const status = await new ModelStore(modelsDir, 'empty').inspect()

    expect(status.ready).toBe(false)
    expect(status.error).toBeUndefined()
    expect(status.missingFiles).toHaveLength(5)
    for (const file of status.missingFiles) expect(file.startsWith(dir)).toBe(true)
  })

  it('文件齐备时就绪并带出默认参数', async () => {
    await prepare('ready', true)
    const status = await new ModelStore(modelsDir, 'ready').inspect()

    expect(status.ready).toBe(true)
    expect(status.missingFiles).toEqual([])
    expect(status.displayName).toBe('SD-Turbo (ONNX fp32, CPU)')
    expect(status.defaults).toEqual({ width: 512, height: 512, steps: 4, guidance: 1 })
    expect(status.loaded).toBe(false)
  })

  it('未就绪时 getRuntime 报 MODEL_NOT_READY，且失败不缓存', async () => {
    const store = new ModelStore(modelsDir, 'empty')

    await expect(store.getRuntime()).rejects.toMatchObject({ code: 'MODEL_NOT_READY' })
    // 第二次仍会重新检查，而不是复用已失败的 Promise
    await expect(store.getRuntime()).rejects.toMatchObject({ code: 'MODEL_NOT_READY' })
  })
})
