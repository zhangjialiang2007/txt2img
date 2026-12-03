/**
 * 模型状态横幅：加载中 / 就绪 / 未就绪（含缺失文件列表）。
 */
import type { ModelView } from '../shared/types'

export interface StatusBannerProps {
  model?: ModelView
  loading: boolean
}

export function StatusBanner({ model, loading }: StatusBannerProps) {
  if (loading) return <div className="banner banner--muted">正在检测模型…</div>
  if (!model) {
    return <div className="banner banner--error">无法读取模型状态，请先启动服务端（npm run dev）。</div>
  }

  if (model.ready) {
    return (
      <div className="banner banner--ok">
        模型就绪：{model.displayName}
        {model.loadMs ? `（加载 ${model.loadMs} ms）` : ''}
      </div>
    )
  }

  return (
    <div className="banner banner--error">
      <strong>模型未就绪：{model.displayName}</strong>
      {model.error ? <p>{model.error.message}</p> : <p>缺失 {model.missingFiles.length} 个文件：</p>}
      {model.missingFiles.length > 0 && (
        <ul>
          {model.missingFiles.map((file) => (
            <li key={file}>
              <code>{file}</code>
            </li>
          ))}
        </ul>
      )}
      <p>
        补齐后运行 <code>npm run model:check</code> 复核。
      </p>
    </div>
  )
}
