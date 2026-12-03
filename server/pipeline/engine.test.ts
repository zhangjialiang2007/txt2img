import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProgressInfo } from '../../src/shared/types'
import type { RuntimeBindings } from '../model/bind'
import type { PredictRequest } from './denoise'
import { createEngine } from './engine'
import type { GenerationResult } from './engine'

let tempDir: string

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'txt2img-engine-'))
})

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true })
})

/** 16×16 的确定性图案，用于回读 PNG 校验像素 */
const RGB = new Uint8Array(16 * 16 * 3)
for (let i = 0; i < RGB.length; i++) RGB[i] = i % 251

/** 假运行时：分词、编码、去噪、解码全部替换，只有编排逻辑是真的 */
function makeRuntime(overrides: Partial<RuntimeBindings> = {}): RuntimeBindings {
  return {
    modelId: 'fake-model',
    tokenizer: {
      maxLength: 77,
      countTokens: (text: string) => text.split(/[\s,]+/).filter(Boolean).length,
      encode: () => [1, 2, 3],
    },
    textEncoder: { encode: async () => ({ data: new Float32Array(12), dims: [1, 3, 4] }) },
    predictor: async (request: PredictRequest) => new Float32Array(request.sample.length),
    decoder: { decode: async () => ({ rgb: RGB, width: 16, height: 16 }) },
    latent: { channels: 4, scale: 0.18215, downsample: 8 },
    defaults: { width: 512, height: 512, steps: 4, guidance: 1 },
    ...overrides,
  } as unknown as RuntimeBindings
}

const params = {
  prompt: 'a cat',
  negativePrompt: 'blurry',
  width: 512,
  height: 512,
  steps: 4,
  guidance: 1,
  seed: 42,
}

function makeEngine(dir: string, runtime: RuntimeBindings = makeRuntime()) {
  return createEngine({
    getRuntime: async () => runtime,
    outputsDir: dir,
    now: () => new Date(2026, 0, 2, 3, 4, 5),
  })
}

/** 回读 PNG 首像素，确认写盘内容与解码器输出一致 */
function firstPixel(rgb: Uint8Array): number[] {
  return [rgb[0], rgb[1], rgb[2]]
}

describe('createEngine', () => {
  it('串起六段链路并写出可读的 PNG', async () => {
    const dir = join(tempDir, 'full')
    const progress: ProgressInfo[] = []

    const result = await makeEngine(dir).generate(params, {
      reportProgress: (info) => progress.push(info),
    })

    expect(result.file).toBe('20260102-030405-42.png')
    expect(result).toMatchObject({ seed: 42, steps: 4, guidance: 1, width: 16, height: 16 })
    expect(result.prompt).toBe('a cat')
    expect(result.negativePrompt).toBe('blurry')

    // 进度：先预处理，再逐步去噪，最后解码
    expect(progress[0].stage).toBe('preprocess')
    expect(progress.filter((info) => info.stage === 'denoise').map((info) => info.step)).toEqual([
      1, 2, 3, 4,
    ])
    expect(progress.at(-1)?.stage).toBe('decode')

    const buffer = await readFile(join(dir, result.file))
    expect(buffer.length).toBe(result.bytes)

    const png = PNG.sync.read(buffer)
    expect(png.width).toBe(16)
    expect(png.height).toBe(16)
    expect([png.data[0], png.data[1], png.data[2], png.data[3]]).toEqual([...firstPixel(RGB), 255])
    expect([png.data[4], png.data[5], png.data[6], png.data[7]]).toEqual([
      RGB[3],
      RGB[4],
      RGB[5],
      255,
    ])
  })

  it('同参数两次生成的 PNG 逐字节一致', async () => {
    const [first, second] = await Promise.all([
      makeEngine(join(tempDir, 'a')).generate(params, { reportProgress: () => {} }),
      makeEngine(join(tempDir, 'b')).generate(params, { reportProgress: () => {} }),
    ])
    expect(first.bytes).toBe(second.bytes)
    expect(await readFile(join(tempDir, 'a', first.file))).toEqual(
      await readFile(join(tempDir, 'b', second.file)),
    )
  })

  it('未指定种子时由随机源补上', async () => {
    const engine = createEngine({
      getRuntime: async () => makeRuntime(),
      outputsDir: join(tempDir, 'random-seed'),
      randomSeed: () => 777,
    })

    const result: GenerationResult = await engine.generate(
      { ...params, seed: undefined },
      { reportProgress: () => {} },
    )
    expect(result.seed).toBe(777)
    expect(result.file).toContain('-777.png')
  })

  it('尺寸不能被降采样倍数整除时报 VALIDATION_ERROR', async () => {
    const engine = makeEngine(join(tempDir, 'bad-size'))

    await expect(
      engine.generate({ ...params, width: 500 }, { reportProgress: () => {} }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
  })

  it('模型未就绪时直接抛出，不写文件', async () => {
    const engine = createEngine({
      getRuntime: async () => {
        throw Object.assign(new Error('模型未就绪'), { code: 'MODEL_NOT_READY' })
      },
      outputsDir: join(tempDir, 'not-ready'),
    })

    await expect(engine.generate(params, { reportProgress: () => {} })).rejects.toMatchObject({
      code: 'MODEL_NOT_READY',
    })
  })
})
