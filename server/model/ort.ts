/**
 * ONNX Runtime 的轻量门面。
 * 只在真正加载模型时动态 import 原生模块，保证只读清单/跑单测时不加载 GB 级运行时。
 */
import { cpus } from 'node:os'

/** ORT 张量的最小结构 */
export interface OrtTensorLike {
  data: Float32Array | BigInt64Array
  dims: readonly number[]
}

/** ORT 会话的最小结构 */
export interface OrtSessionLike {
  run(feeds: Record<string, OrtTensorLike>): Promise<Record<string, OrtTensorLike>>
}

/** 用到的 ORT 模块面 */
export interface OrtModuleLike {
  InferenceSession: {
    create(path: string, options?: Record<string, unknown>): Promise<OrtSessionLike>
  }
  Tensor: new (
    type: 'float32' | 'int64',
    data: Float32Array | BigInt64Array,
    dims: number[],
  ) => OrtTensorLike
}

/** 动态加载 onnxruntime-node */
export async function loadOrt(): Promise<OrtModuleLike> {
  return (await import('onnxruntime-node')) as unknown as OrtModuleLike
}

/** 会话选项：CPU、全图优化、顺序执行、留一个核给主线程 */
export function sessionOptions(): Record<string, unknown> {
  return {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
    executionMode: 'sequential',
    intraOpNumThreads: Math.max(1, cpus().length - 1),
  }
}
