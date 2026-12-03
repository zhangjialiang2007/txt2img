/**
 * 文生图页面：参数表单 + 实时进度 + 结果展示 + 会话内历史。
 */
import './App.css'
import { GenerationForm } from './components/GenerationForm'
import { HistoryList } from './components/HistoryList'
import { ProgressPanel } from './components/ProgressPanel'
import { ResultPanel } from './components/ResultPanel'
import { StatusBanner } from './components/StatusBanner'
import { useGeneration } from './hooks/useGeneration'
import type { ModelDefaults } from './shared/types'

const FALLBACK_DEFAULTS: ModelDefaults = { width: 512, height: 512, steps: 4, guidance: 1 }

function App() {
  const { model, modelLoading, state, history, activeId, submit, select, regenerate } = useGeneration()
  const defaults = model?.defaults ?? FALLBACK_DEFAULTS
  const busy = state.phase === 'queued' || state.phase === 'running'
  const errorText = state.error && !state.error.fields ? `${state.error.code}：${state.error.message}` : undefined

  return (
    <div className="app">
      <header className="app__header">
        <div>
          <h1>本地文生图</h1>
          <p className="muted">ONNX Runtime · CPU 推理 · 全部在你自己的机器上完成</p>
        </div>
      </header>

      <StatusBanner model={model} loading={modelLoading} />

      <main className="app__main">
        <section className="panel">
          <h2>参数</h2>
          <GenerationForm
            key={model?.id ?? 'pending'}
            defaults={defaults}
            disabled={!model?.ready}
            submitting={state.submitting}
            busy={busy}
            fieldErrors={state.error?.fields}
            onSubmit={submit}
          />
        </section>

        <section className="panel">
          <h2>进度与结果</h2>
          <ProgressPanel state={state} />
          {errorText && <div className="banner banner--error">{errorText}</div>}
          {state.task?.result ? (
            <ResultPanel result={state.task.result} busy={busy} onRegenerate={regenerate} />
          ) : (
            <p className="muted">提交后在此查看进度与结果。</p>
          )}
        </section>
      </main>

      <HistoryList items={history} activeId={activeId} onSelect={select} />
    </div>
  )
}

export default App
