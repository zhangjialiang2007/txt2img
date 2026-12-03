/**
 * 统一错误契约：错误码 → HTTP 状态码映射 + Express 错误中间件。
 * 所有对外错误体固定为 `{ error: { code, message, fields? } }`。
 */
import type { NextFunction, Request, Response } from 'express'

/** 错误码到状态码的映射 */
const STATUS_BY_CODE: Record<string, number> = {
  VALIDATION_ERROR: 400,
  PROMPT_EMPTY: 400,
  IMAGE_NAME_INVALID: 400,
  TASK_NOT_FOUND: 404,
  IMAGE_NOT_FOUND: 404,
  QUEUE_FULL: 429,
  MODEL_NOT_READY: 503,
  MODEL_MANIFEST_INVALID: 503,
  OUT_OF_MEMORY: 500,
  GENERATION_FAILED: 500,
  NOT_FOUND: 404,
}

/** 业务错误：携带错误码与可选字段级原因 */
export class AppError extends Error {
  readonly code: string
  readonly status: number
  readonly fields?: Record<string, string>

  constructor(
    code: string,
    message: string,
    status = STATUS_BY_CODE[code] ?? 500,
    fields?: Record<string, string>,
  ) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.status = status
    this.fields = fields
  }
}

/** 判断是否 ONNX/运行时资源不足类错误 */
export function isOutOfMemory(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
  return message.includes('out of memory') || message.includes('allocation failed')
}

/** 把未知异常转成 AppError，保留原始信息 */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error
  if (isOutOfMemory(error)) {
    return new AppError('OUT_OF_MEMORY', error instanceof Error ? error.message : String(error))
  }
  return new AppError('GENERATION_FAILED', error instanceof Error ? error.message : String(error))
}

/** Express 错误中间件（必须保留四参签名） */
export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const appError = toAppError(error)
  if (appError.status >= 500) console.error('[api] 处理失败:', appError.code, appError.message)
  res.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.fields ? { fields: appError.fields } : {}),
    },
  })
}
