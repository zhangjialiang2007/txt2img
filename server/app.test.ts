/**
 * L2 接口测试：用假管线跑通提交/查询/SSE/图片/错误契约，不需要真实模型。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ModelView, ProgressInfo, TaskView } from '../src/shared/types'
import { createApp } from './app'
import type { GenerationPipeline, GenerationResult } from './pipeline/engine'

const READY_MODEL: ModelView = {
  id: 'fake',
  displayName: 'Fake Model',
  manifestPath: '/tmp/fake/manifest.json',
  ready: true,
  missingFiles: [],
  loaded: true,
  defaults: { width: 512, height: 512, steps: 4, guidance: 1 },
}

/** 构造一次固定结果 */
function makeResult(params: { seed?: number; width: number; height: number; steps: number; guidance: number; prompt: string }, file = '20261203-120000-42.png'): GenerationResult {
  return {
    file,
    seed: params.seed ?? 42,
    width: params.width,
    height: params.height,
    steps: params.steps,
    guidance: params.guidance,
    elapsedMs: 12,
    stages: { preprocess: 1, encode: 2, denoise: 8, decode: 1 },
    prompt: params.prompt,
    negativePrompt: 'lowres, blurry',
    truncated: false,
    degraded: false,
    bytes: 1234,
  }
}

/** 立即成功的假管线 */
function createFastPipeline(): { pipeline: GenerationPipeline; calls: unknown[] } {
  const calls: unknown[] = []
  const pipeline: GenerationPipeline = {
    async generate(params, context) {
      calls.push(params)
      context.reportProgress({ stage: 'denoise', step: 1, total: 1, elapsedMs: 5 })
      return makeResult(params)
    },
  }
  return { pipeline, calls }
}

/** 手动控制放行时机与进度上报的假管线 */
function createGatedPipeline() {
  let release!: () => void
  let report!: (progress: ProgressInfo) => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })

  const pipeline: GenerationPipeline = {
    async generate(params, context) {
      report = context.reportProgress
      await gate
      return makeResult(params)
    },
  }
  return {
    pipeline,
    release: () => release(),
    report: (progress: ProgressInfo) => report(progress),
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

let outputsDir: string

beforeEach(async () => {
  outputsDir = await mkdtemp(join(tmpdir(), 'txt2img-app-'))
})

afterEach(async () => {
  await rm(outputsDir, { recursive: true, force: true })
})

/** 创建被测应用 */
function setup(options: {
  pipeline?: GenerationPipeline
  model?: ModelView
  maxQueueSize?: number
} = {}) {
  const { pipeline } = options.pipeline ? { pipeline: options.pipeline } : createFastPipeline()
  return createApp({
    pipeline,
    modelInfo: () => options.model ?? READY_MODEL,
    outputsDir,
    maxQueueSize: options.maxQueueSize,
  })
}

/** 轮询直到任务到达终态 */
async function waitForSettled(app: ReturnType<typeof setup>['app'], id: string): Promise<TaskView> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const response = await request(app).get(`/api/generations/${id}`)
    const task = response.body as TaskView
    if (task.status === 'succeeded' || task.status === 'failed') return task
    await delay(10)
  }
  throw new Error('任务未在预期时间内结束')
}

describe('POST /api/generations', () => {
  it('合法参数返回 202 与任务 ID、种子', async () => {
    const { app } = setup()
    const response = await request(app)
      .post('/api/generations')
      .send({ prompt: 'a cat', width: 512, height: 512, steps: 2, guidance: 1 })

    expect(response.status).toBe(202)
    expect(response.body.id).toEqual(expect.any(String))
    expect(response.body.status).toBe('queued')
    expect(response.body.seed).toEqual(expect.any(Number))
  })

  it('显式种子被原样采用', async () => {
    const { app } = setup()
    const response = await request(app)
      .post('/api/generations')
      .send({ prompt: 'a cat', width: 512, height: 512, steps: 2, guidance: 1, seed: 777 })

    expect(response.body.seed).toBe(777)
  })

  it('非法参数返回 400 与字段级原因', async () => {
    const { app } = setup()
    const response = await request(app)
      .post('/api/generations')
      .send({ prompt: '   ', width: 500, height: 512, steps: 2, guidance: 1 })

    expect(response.status).toBe(400)
    expect(response.body.error.code).toBe('VALIDATION_ERROR')
    expect(response.body.error.fields.prompt).toBeTruthy()
    expect(response.body.error.fields.width).toBeTruthy()
  })

  it('模型未就绪时返回 503', async () => {
    const { app } = setup({ model: { ...READY_MODEL, ready: false, error: { code: 'MODEL_NOT_READY', message: '缺少文件' } } })
    const response = await request(app)
      .post('/api/generations')
      .send({ prompt: 'a cat', width: 512, height: 512, steps: 2, guidance: 1 })

    expect(response.status).toBe(503)
    expect(response.body.error.code).toBe('MODEL_NOT_READY')
  })

  it('排队已满时返回 429', async () => {
    const gated = createGatedPipeline()
    const { app } = setup({ pipeline: gated.pipeline, maxQueueSize: 1 })
    const body = { prompt: 'a cat', width: 512, height: 512, steps: 2, guidance: 1 }

    expect((await request(app).post('/api/generations').send(body)).status).toBe(202)
    await delay(10) // 让第一个任务进入运行态
    expect((await request(app).post('/api/generations').send(body)).status).toBe(202)

    const third = await request(app).post('/api/generations').send(body)
    expect(third.status).toBe(429)
    expect(third.body.error.code).toBe('QUEUE_FULL')

    gated.release()
  })
})

describe('GET /api/generations/:id', () => {
  it('任务完成后返回结果视图', async () => {
    const { app } = setup()
    const created = await request(app)
      .post('/api/generations')
      .send({ prompt: 'a cat', width: 512, height: 768, steps: 2, guidance: 1, seed: 42 })

    const task = await waitForSettled(app, created.body.id)
    expect(task.status).toBe('succeeded')
    expect(task.result?.width).toBe(512)
    expect(task.result?.height).toBe(768)
    expect(task.result?.url).toBe('/api/images/20261203-120000-42.png')
    expect(task.result?.stages.denoise).toBe(8)
  })

  it('未知任务返回 404', async () => {
    const { app } = setup()
    const response = await request(app).get('/api/generations/not-exists')
    expect(response.status).toBe(404)
    expect(response.body.error.code).toBe('TASK_NOT_FOUND')
  })
})

describe('GET /api/generations/:id/events', () => {
  it('按 snapshot → progress → succeeded 顺序推送并关闭连接', async () => {
    const gated = createGatedPipeline()
    const { app } = setup({ pipeline: gated.pipeline })
    const created = await request(app)
      .post('/api/generations')
      .send({ prompt: 'a cat', width: 512, height: 512, steps: 2, guidance: 1 })

    const server = app.listen(0, '127.0.0.1')
    await new Promise<void>((resolve) => server.once('listening', () => resolve()))
    const { port } = server.address() as AddressInfo

    const responsePromise = fetch(`http://127.0.0.1:${port}/api/generations/${created.body.id}/events`)
    await delay(50) // 等订阅建立
    gated.report({ stage: 'denoise', step: 1, total: 2, elapsedMs: 3 })
    gated.report({ stage: 'denoise', step: 2, total: 2, elapsedMs: 9 })
    gated.release()

    const response = await responsePromise
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const text = await response.text()
    const events = [...text.matchAll(/^event: (.+)$/gm)].map((match) => match[1])

    expect(events).toEqual(['snapshot', 'progress', 'progress', 'succeeded'])
    expect(text).toContain('"step":2')
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
})

describe('GET /api/images/:file', () => {
  it('存在的图片返回 200 与 image/png', async () => {
    const { app } = setup()
    const file = '20261203-120000-42.png'
    await writeFile(join(outputsDir, file), Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    const response = await request(app).get(`/api/images/${file}`)
    expect(response.status).toBe(200)
    expect(response.headers['content-type']).toContain('image/png')
  })

  it('目录穿越被拒绝', async () => {
    const { app } = setup()
    const response = await request(app).get('/api/images/..%2F..%2Fpackage.json')
    expect(response.status).toBe(400)
    expect(response.body.error.code).toBe('IMAGE_NAME_INVALID')
  })

  it('文件不存在返回 404', async () => {
    const { app } = setup()
    const response = await request(app).get('/api/images/20990101-000000-1.png')
    expect(response.status).toBe(404)
    expect(response.body.error.code).toBe('IMAGE_NOT_FOUND')
  })
})

describe('模型与健康检查', () => {
  it('/api/models 返回模型状态', async () => {
    const { app } = setup()
    const response = await request(app).get('/api/models')
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ id: 'fake', ready: true })
  })

  it('/api/health 返回服务与模型概要', async () => {
    const { app } = setup()
    const response = await request(app).get('/api/health')
    expect(response.status).toBe(200)
    expect(response.body.status).toBe('ok')
    expect(response.body.model).toEqual({ id: 'fake', ready: true })
  })

  it('未知接口返回 404 错误体', async () => {
    const { app } = setup()
    const response = await request(app).get('/api/unknown')
    expect(response.status).toBe(404)
    expect(response.body.error.code).toBe('NOT_FOUND')
  })
})
