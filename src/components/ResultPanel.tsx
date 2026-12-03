/**
 * 结果面板：图片、参数元信息、下载与同种子重生成。
 */
import type { ResultView } from '../shared/types'

export interface ResultPanelProps {
  result: ResultView
  busy?: boolean
  onRegenerate?: () => void
}

export function ResultPanel({ result, busy = false, onRegenerate }: ResultPanelProps) {
  return (
    <div className="result">
      <img className="result__image" src={result.url} alt="生成结果" width={result.width} height={result.height} />

      <dl className="result__meta">
        <div>
          <dt>种子</dt>
          <dd>{result.seed}</dd>
        </div>
        <div>
          <dt>尺寸</dt>
          <dd>
            {result.width}×{result.height}
          </dd>
        </div>
        <div>
          <dt>步数</dt>
          <dd>{result.steps}</dd>
        </div>
        <div>
          <dt>CFG</dt>
          <dd>{result.guidance}</dd>
        </div>
        <div>
          <dt>耗时</dt>
          <dd>{(result.elapsedMs / 1000).toFixed(1)}s</dd>
        </div>
        <div>
          <dt>文件</dt>
          <dd>
            <code>{result.file}</code>
          </dd>
        </div>
      </dl>

      <div className="result__actions">
        <a className="button" href={result.url} download={result.file}>
          下载 PNG
        </a>
        {onRegenerate && (
          <button type="button" className="button" onClick={onRegenerate} disabled={busy}>
            用相同种子重新生成
          </button>
        )}
      </div>

      {result.truncated && <p className="hint">提示词超长，已按模型上限截断。</p>}
      {result.degraded && <p className="hint">提示词扩写失败，已按原提示词生成。</p>}
    </div>
  )
}
