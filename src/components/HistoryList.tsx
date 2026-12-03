/**
 * 会话内历史：只保存本次页面生命周期内的结果，刷新即清空。
 */
import type { HistoryEntry } from '../hooks/useGeneration'

export interface HistoryListProps {
  items: HistoryEntry[]
  activeId?: string
  onSelect: (id: string) => void
}

export function HistoryList({ items, activeId, onSelect }: HistoryListProps) {
  return (
    <section className="panel">
      <h2>本次会话（{items.length}）</h2>
      {items.length === 0 ? (
        <p className="muted">生成的图片会出现在这里，刷新页面即清空。</p>
      ) : (
        <ul className="history">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={`history__item${item.id === activeId ? ' history__item--active' : ''}`}
                onClick={() => onSelect(item.id)}
              >
                {item.task.result && (
                  <img src={item.task.result.url} alt={`种子 ${item.task.result.seed}`} />
                )}
                <span>seed {item.task.result?.seed}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
