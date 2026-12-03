/**
 * 前后端共享契约：生成参数、任务状态、进度事件与参数校验。
 * 前端与 server 均从这里导入，避免校验阈值各处漂移。
 */

/** 参数边界常量，前后端共同遵守 */
export const PARAM_LIMITS = {
  minSize: 256,
  maxSize: 1024,
  sizeStep: 64,
  minSteps: 1,
  maxSteps: 50,
  minGuidance: 0,
  maxGuidance: 20,
  /** 排队中任务上限，超出即拒绝（429） */
  maxQueueSize: 3,
} as const

/** 任务状态机 */
export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed'

/** 链路阶段，用于进度上报 */
export type Stage = 'preprocess' | 'encode' | 'denoise' | 'decode'

/** 一次生成的入参 */
export interface GenerateParams {
  prompt: string
  negativePrompt?: string
  width: number
  height: number
  steps: number
  guidance: number
  seed?: number
  /** 是否启用提示词扩写（默认关闭） */
  expandPrompt?: boolean
}

/** 进度快照 */
export interface ProgressInfo {
  stage: Stage
  step: number
  total: number
  elapsedMs: number
}

/** 模型默认采样参数 */
export interface ModelDefaults {
  width: number
  height: number
  steps: number
  guidance: number
}

/** 模型状态（GET /api/models） */
export interface ModelView {
  id: string
  displayName: string
  manifestPath: string
  ready: boolean
  missingFiles: string[]
  loaded: boolean
  loadMs?: number
  defaults?: ModelDefaults
  error?: { code: string; message: string }
}

/** 生成结果视图 */
export interface ResultView {
  file: string
  url: string
  seed: number
  width: number
  height: number
  steps: number
  guidance: number
  elapsedMs: number
  stages: Record<string, number>
  prompt: string
  negativePrompt: string
  truncated: boolean
  degraded: boolean
  bytes: number
}

/** 任务视图（GET /api/generations/:id 与 SSE 终态事件） */
export interface TaskView {
  id: string
  status: TaskStatus
  position?: number
  progress?: ProgressInfo
  seed: number
  createdAt: number
  result?: ResultView
  error?: { code: string; message: string }
}

/** 字段级校验结果 */
export type ValidationResult =
  | { ok: true; value: GenerateParams }
  | { ok: false; errors: Record<string, string> }

/** 判断是否为整数 */
function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

/**
 * 校验生成参数。
 * 校验失败时按字段返回原因，便于前端就近提示与后端 400 响应。
 */
export function validateGenerateParams(input: unknown): ValidationResult {
  const errors: Record<string, string> = {}
  const raw = (input ?? {}) as Record<string, unknown>

  // 提示词：仅空白视为空
  const prompt = typeof raw.prompt === 'string' ? raw.prompt : ''
  if (prompt.trim() === '') errors.prompt = '提示词不能为空'

  const negativePrompt =
    typeof raw.negativePrompt === 'string' ? raw.negativePrompt : undefined

  // 宽高：64 的整数倍，且落在 [256, 1024]
  const checkSize = (key: 'width' | 'height', value: unknown) => {
    if (!isInt(value)) {
      errors[key] = `${key} 必须是整数`
      return
    }
    const { minSize, maxSize, sizeStep } = PARAM_LIMITS
    if (value < minSize || value > maxSize) {
      errors[key] = `${key} 必须在 ${minSize}~${maxSize} 之间`
      return
    }
    if (value % sizeStep !== 0) errors[key] = `${key} 必须是 ${sizeStep} 的整数倍`
  }
  checkSize('width', raw.width)
  checkSize('height', raw.height)

  // 步数
  if (!isInt(raw.steps)) {
    errors.steps = 'steps 必须是整数'
  } else if (raw.steps < PARAM_LIMITS.minSteps || raw.steps > PARAM_LIMITS.maxSteps) {
    errors.steps = `steps 必须在 ${PARAM_LIMITS.minSteps}~${PARAM_LIMITS.maxSteps} 之间`
  }

  // 引导强度
  if (typeof raw.guidance !== 'number' || !Number.isFinite(raw.guidance)) {
    errors.guidance = 'guidance 必须是数字'
  } else if (
    raw.guidance < PARAM_LIMITS.minGuidance ||
    raw.guidance > PARAM_LIMITS.maxGuidance
  ) {
    errors.guidance = `guidance 必须在 ${PARAM_LIMITS.minGuidance}~${PARAM_LIMITS.maxGuidance} 之间`
  }

  // 种子：可选，必须是非负整数
  if (raw.seed !== undefined && (!isInt(raw.seed) || raw.seed < 0)) {
    errors.seed = 'seed 必须是非负整数'
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  return {
    ok: true,
    value: {
      prompt,
      negativePrompt,
      width: raw.width as number,
      height: raw.height as number,
      steps: raw.steps as number,
      guidance: raw.guidance as number,
      seed: raw.seed as number | undefined,
      expandPrompt: raw.expandPrompt === true,
    },
  }
}
