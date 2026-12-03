/**
 * 生成参数表单：提示词、负面提示词、尺寸、步数、引导强度与种子。
 * 空提示词或模型未就绪时禁止提交。
 */
import { type FormEvent, useMemo, useState } from 'react'
import { PARAM_LIMITS, type GenerateParams, type ModelDefaults } from '../shared/types'

export interface GenerationFormProps {
  defaults: ModelDefaults
  disabled?: boolean
  submitting?: boolean
  /** 任务执行中（排队或生成中），用于防重复提交 */
  busy?: boolean
  /** 服务端返回的字段级错误 */
  fieldErrors?: Record<string, string>
  onSubmit: (params: GenerateParams) => void
}

export function GenerationForm({
  defaults,
  disabled = false,
  submitting = false,
  busy = false,
  fieldErrors,
  onSubmit,
}: GenerationFormProps) {
  const [prompt, setPrompt] = useState('')
  const [negativePrompt, setNegativePrompt] = useState('')
  const [width, setWidth] = useState(defaults.width)
  const [height, setHeight] = useState(defaults.height)
  const [steps, setSteps] = useState(defaults.steps)
  const [guidance, setGuidance] = useState(defaults.guidance)
  const [seed, setSeed] = useState('')
  const [expandPrompt, setExpandPrompt] = useState(false)

  const sizes = useMemo(() => {
    const list: number[] = []
    for (let size = PARAM_LIMITS.minSize; size <= PARAM_LIMITS.maxSize; size += PARAM_LIMITS.sizeStep) {
      list.push(size)
    }
    return list
  }, [])

  const locked = disabled || submitting || busy
  const canSubmit = prompt.trim() !== '' && !locked

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canSubmit) return

    const parsedSeed = Number(seed)
    onSubmit({
      prompt: prompt.trim(),
      negativePrompt: negativePrompt.trim() === '' ? undefined : negativePrompt.trim(),
      width,
      height,
      steps,
      guidance,
      seed: seed.trim() !== '' && Number.isInteger(parsedSeed) && parsedSeed >= 0 ? parsedSeed : undefined,
      expandPrompt,
    })
  }

  return (
    <form className="form" onSubmit={handleSubmit}>
      <div className="field">
        <label htmlFor="prompt">提示词</label>
        <textarea
          id="prompt"
          rows={4}
          value={prompt}
          placeholder="例如：ink wash painting of a peach blossom, soft light"
          onChange={(event) => setPrompt(event.target.value)}
        />
        {fieldErrors?.prompt && <p className="hint hint--error">{fieldErrors.prompt}</p>}
      </div>

      <div className="field">
        <label htmlFor="negativePrompt">负面提示词</label>
        <textarea
          id="negativePrompt"
          rows={2}
          value={negativePrompt}
          placeholder="留空使用默认负面提示词"
          onChange={(event) => setNegativePrompt(event.target.value)}
        />
      </div>

      <div className="row">
        <div className="field">
          <label htmlFor="width">宽度</label>
          <select id="width" value={width} onChange={(event) => setWidth(Number(event.target.value))}>
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          {fieldErrors?.width && <p className="hint hint--error">{fieldErrors.width}</p>}
        </div>

        <div className="field">
          <label htmlFor="height">高度</label>
          <select id="height" value={height} onChange={(event) => setHeight(Number(event.target.value))}>
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          {fieldErrors?.height && <p className="hint hint--error">{fieldErrors.height}</p>}
        </div>
      </div>

      <div className="row">
        <div className="field">
          <label htmlFor="steps">步数</label>
          <input
            id="steps"
            type="number"
            min={PARAM_LIMITS.minSteps}
            max={PARAM_LIMITS.maxSteps}
            value={steps}
            onChange={(event) => setSteps(Number(event.target.value))}
          />
          {fieldErrors?.steps && <p className="hint hint--error">{fieldErrors.steps}</p>}
        </div>

        <div className="field">
          <label htmlFor="guidance">引导强度（CFG）</label>
          <input
            id="guidance"
            type="number"
            min={PARAM_LIMITS.minGuidance}
            max={PARAM_LIMITS.maxGuidance}
            step={0.5}
            value={guidance}
            onChange={(event) => setGuidance(Number(event.target.value))}
          />
          {fieldErrors?.guidance && <p className="hint hint--error">{fieldErrors.guidance}</p>}
        </div>
      </div>

      <div className="field">
        <label htmlFor="seed">种子</label>
        <input
          id="seed"
          type="number"
          min={0}
          value={seed}
          placeholder="留空则随机"
          onChange={(event) => setSeed(event.target.value)}
        />
        {fieldErrors?.seed && <p className="hint hint--error">{fieldErrors.seed}</p>}
      </div>

      <label className="checkbox">
        <input
          type="checkbox"
          checked={expandPrompt}
          onChange={(event) => setExpandPrompt(event.target.checked)}
        />
        扩写提示词（需服务端配置扩写器，否则自动降级）
      </label>

      <button type="submit" className="primary" disabled={!canSubmit}>
        {submitting ? '提交中…' : '生成图片'}
      </button>
      {disabled && <p className="hint">模型未就绪时无法提交。</p>}
    </form>
  )
}
