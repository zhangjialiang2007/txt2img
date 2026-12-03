/**
 * 进度面板：状态文案 + 进度条 + 当前阶段与耗时。
 */
import type { Stage } from '../shared/types'
import type { GenerationState, Phase } from '../hooks/useGeneration'

const PHASE_LABEL: Record<Phase, string> = {
  idle: '尚未提交',
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '生成失败',
}

const STAGE_LABEL: Record<Stage, string> = {
  preprocess: '预处理',
  encode: '文本编码',
  denoise: '去噪',
  decode: '解码输出',
}

export interface ProgressPanelProps {
  state: GenerationState
}

export function ProgressPanel({ state }: ProgressPanelProps) {
  const { phase, progress, task } = state
  const percent = progress && progress.total > 0 ? Math.round((progress.step / progress.total) * 100) : 0

  return (
    <div className="progress">
      <div className="progress__head">
        <span className={`badge badge--${phase}`}>{PHASE_LABEL[phase]}</span>
        {phase === 'queued' && task?.position !== undefined && (
          <span className="muted">排队第 {task.position} 位</span>
        )}
        {progress && (
          <span className="muted">
            {STAGE_LABEL[progress.stage]}
            {progress.stage === 'denoise' ? ` 第 ${progress.step}/${progress.total} 步` : ''} ·{' '}
            {(progress.elapsedMs / 1000).toFixed(1)}s
          </span>
        )}
      </div>

      <div className="progress__bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <div className="progress__fill" style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}
