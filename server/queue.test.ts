import { describe, expect, it } from 'vitest'
import { QueueFullError, TaskQueue } from './queue'

/** 等待微任务与队列排空 */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('TaskQueue 串行执行', () => {
  it('同一时刻只运行一个任务，且按入队顺序执行', async () => {
    const order: string[] = []
    const gates: Array<() => void> = []
    const queue = new TaskQueue({
      maxQueueSize: 5,
      run: async ({ id }) => {
        order.push(id)
        await new Promise<void>((resolve) => gates.push(resolve))
      },
    })

    queue.enqueue('a')
    queue.enqueue('b')
    await tick()

    expect(order).toEqual(['a'])
    expect(queue.get('a')?.status).toBe('running')
    expect(queue.get('b')).toMatchObject({ status: 'queued', position: 1 })

    gates.shift()?.()
    await tick()
    expect(order).toEqual(['a', 'b'])

    gates.shift()?.()
    await tick()
    expect(queue.get('b')?.status).toBe('succeeded')
  })

  it('前一个任务结束后刷新排队位置', async () => {
    const gates: Array<() => void> = []
    const queue = new TaskQueue({
      maxQueueSize: 3,
      run: async () => {
        await new Promise<void>((resolve) => gates.push(resolve))
      },
    })

    queue.enqueue('a')
    queue.enqueue('b')
    queue.enqueue('c')
    await tick()
    expect(queue.get('b')?.position).toBe(1)
    expect(queue.get('c')?.position).toBe(2)

    gates.shift()?.()
    await tick()
    expect(queue.get('b')?.status).toBe('running')
    expect(queue.get('c')?.position).toBe(1)
  })
})

describe('TaskQueue 容量与状态', () => {
  it('排队数达到上限后拒绝新任务，且不产生脏状态', async () => {
    const queue = new TaskQueue({ maxQueueSize: 3, run: () => new Promise<void>(() => {}) })

    queue.enqueue('a')
    await tick()
    queue.enqueue('b')
    queue.enqueue('c')
    queue.enqueue('d')

    expect(() => queue.enqueue('e')).toThrow(QueueFullError)
    expect(queue.get('e')).toBeUndefined()
    expect(queue.waitingCount).toBe(3)
  })

  it('重复任务 id 被拒绝', async () => {
    const queue = new TaskQueue({ maxQueueSize: 3, run: () => new Promise<void>(() => {}) })
    queue.enqueue('a')
    expect(() => queue.enqueue('a')).toThrow(/任务已存在/)
  })

  it('执行抛错时标记 failed 并保留错误码', async () => {
    const queue = new TaskQueue({
      maxQueueSize: 1,
      run: async () => {
        throw Object.assign(new Error('oom'), { code: 'OUT_OF_MEMORY' })
      },
    })

    queue.enqueue('x')
    await tick()
    expect(queue.get('x')).toMatchObject({
      status: 'failed',
      error: { code: 'OUT_OF_MEMORY', message: 'oom' },
    })
  })

  it('未知 id 返回 undefined', () => {
    const queue = new TaskQueue({ maxQueueSize: 1, run: async () => {} })
    expect(queue.get('nope')).toBeUndefined()
  })
})

describe('TaskQueue 事件与进度', () => {
  it('进度上报会广播给订阅者', async () => {
    const queue = new TaskQueue({
      maxQueueSize: 1,
      run: async ({ reportProgress }) => {
        reportProgress({ stage: 'denoise', step: 1, total: 4, elapsedMs: 10 })
      },
    })
    const seen: string[] = []
    const unsubscribe = queue.subscribe((snapshot) => {
      seen.push(`${snapshot.status}:${snapshot.progress?.step ?? '-'}`)
    })

    queue.enqueue('a')
    await tick()
    unsubscribe()

    expect(seen).toContain('queued:-')
    expect(seen).toContain('running:-')
    expect(seen).toContain('running:1')
    expect(seen).toContain('succeeded:1')
  })

  it('取消订阅后不再收到事件', async () => {
    const queue = new TaskQueue({ maxQueueSize: 1, run: async () => {} })
    let count = 0
    const unsubscribe = queue.subscribe(() => count++)
    queue.enqueue('a')
    unsubscribe()
    const before = count
    await tick()
    expect(count).toBe(before)
  })
})
