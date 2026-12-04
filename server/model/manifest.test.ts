import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppError } from '../errors'
import { loadManifest, parseManifest } from './manifest'

const examplePath = join(process.cwd(), 'server/model/manifest.example.json')
let tempDir: string

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'txt2img-manifest-'))
})

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true })
})

/** 读取仓库内的示例清单，测试内按需克隆后改动 */
async function readExample(): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(examplePath, 'utf8')) as Record<string, unknown>
}

describe('parseManifest', () => {
  it('仓库示例清单可解析且字段完整', async () => {
    const manifest = parseManifest(await readExample())

    expect(manifest.id).toBe('sd-turbo')
    expect(manifest.files.unet).toBe('unet/model.onnx')
    expect(manifest.textEncoder).toMatchObject({ inputIds: 'input_ids', hiddenSize: 1024, maxLength: 77 })
    expect(manifest.unet.encoderHiddenStates).toBe('encoder_hidden_states')
    expect(manifest.latent).toEqual({ channels: 4, scale: 0.18215, downsample: 8 })
    expect(manifest.sampler).toEqual({
      timestepSpacing: 'trailing',
      stepsOffset: 1,
      ancestral: false,
    })
    expect(manifest.defaults).toEqual({ width: 512, height: 512, steps: 4, guidance: 1 })
  })

  it('省略 sampler 时按 SD-Turbo 默认值补齐', async () => {
    const raw = await readExample()
    delete raw.sampler

    expect(parseManifest(raw).sampler).toEqual({
      timestepSpacing: 'trailing',
      stepsOffset: 1,
      ancestral: false,
    })
  })

  it('sampler.timestepSpacing 只接受 leading/trailing', async () => {
    const raw = await readExample()
    ;(raw.sampler as Record<string, unknown>).timestepSpacing = 'linspace'

    expect(() => parseManifest(raw)).toThrowError(/sampler\.timestepSpacing 应为 leading 或 trailing/)
  })

  it('sampler.stepsOffset 必须是非负整数', async () => {
    const raw = await readExample()
    ;(raw.sampler as Record<string, unknown>).stepsOffset = 1.5

    expect(() => parseManifest(raw)).toThrowError(/sampler\.stepsOffset 应为非负整数/)
  })

  it('省略 attentionMask 时按未声明处理', async () => {
    const raw = await readExample()
    delete (raw.textEncoder as Record<string, unknown>).attentionMask

    expect(parseManifest(raw).textEncoder.attentionMask).toBeUndefined()
  })

  it('缺少子对象时报出字段路径', async () => {
    expect(() => parseManifest({})).toThrowError(/清单字段 files 应为对象/)
  })

  it('缺字段时错误码为 MODEL_MANIFEST_INVALID', async () => {
    const raw = await readExample()
    delete (raw.unet as Record<string, unknown>).output

    try {
      parseManifest(raw)
      throw new Error('应当抛错')
    } catch (error) {
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('MODEL_MANIFEST_INVALID')
      expect((error as AppError).message).toContain('unet.output')
    }
  })

  it('hiddenSize 必须为正数', async () => {
    const raw = await readExample()
    ;(raw.textEncoder as Record<string, unknown>).hiddenSize = 0

    expect(() => parseManifest(raw)).toThrowError(/textEncoder\.hiddenSize 应为正数/)
  })

  it('guidance 允许为 0 但必须是数字', async () => {
    const raw = await readExample()
    ;(raw.defaults as Record<string, unknown>).guidance = 0
    expect(parseManifest(raw).defaults.guidance).toBe(0)

    ;(raw.defaults as Record<string, unknown>).guidance = '1'
    expect(() => parseManifest(raw)).toThrowError(/defaults\.guidance 应为数字/)
  })
})

describe('loadManifest', () => {
  it('清单文件缺失时给出可定位的路径', async () => {
    await expect(loadManifest(join(tempDir, 'nope'))).rejects.toMatchObject({
      code: 'MODEL_MANIFEST_INVALID',
      message: expect.stringContaining('清单缺失'),
    })
  })

  it('JSON 语法错误时报解析失败', async () => {
    const dir = join(tempDir, 'bad-json')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'manifest.json'), '{ not json', 'utf8')

    await expect(loadManifest(dir)).rejects.toMatchObject({
      code: 'MODEL_MANIFEST_INVALID',
      message: expect.stringContaining('JSON 解析失败'),
    })
  })

  it('正常清单返回解析结果', async () => {
    const dir = join(tempDir, 'ok')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'manifest.json'), JSON.stringify(await readExample()), 'utf8')

    const manifest = await loadManifest(dir)
    expect(manifest.id).toBe('sd-turbo')
  })
})
