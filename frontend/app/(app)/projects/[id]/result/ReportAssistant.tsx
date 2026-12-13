import { useState } from 'react'
import { api } from '@/lib/api'
import { Button } from '@/components/primitives/Button'

type Answer = {
  run_id: string | null
  mode: 'local' | 'fallback' | 'openai'
  model: string | null
  tool: 'unsupported' | 'summary' | 'annotation'
  text: string
  evidence_files: string[]
}

export function ReportAssistant({ id, zh }: { id: string; zh: boolean }) {
  const [answer, setAnswer] = useState<Answer>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <details data-report-assistant style={{ marginBlock: 16, overflowWrap: 'anywhere' }}>
      <summary style={{ cursor: 'pointer' }}>{zh ? '报告助手 · 结果摘要与注释复核' : 'Report assistant · Summary and annotation review'}</summary>
      <form style={{ display: 'grid', gap: 12, marginBlock: 12 }} onSubmit={async event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const question = String(form.get('question')).trim()
        if (!question || busy) return
        setBusy(true)
        setError('')
        setAnswer(undefined)
        try {
          const response = await api.post<Answer>(`/api/projects/${id}/copilot`, {
            question, allow_remote: form.has('remote'), language: zh ? 'zh' : 'en',
          })
          setAnswer(response.data)
        } catch (err) {
          const status = (err as { response?: { status?: number } }).response?.status
          setError(status === 409
            ? (zh ? '结果正在更新或已过期，请在分析完成后刷新报告。' : 'Results changed or are stale. Refresh once analysis finishes.')
            : (zh ? '查询失败，请稍后重试。' : 'Query failed. Try again.'))
        } finally {
          setBusy(false)
        }
      }}>
        <input name="question" required maxLength={500} disabled={busy} style={{ padding: 10, minWidth: 0, font: 'inherit', color: 'inherit', background: 'transparent', border: '1px solid currentColor', borderRadius: 6 }}
          aria-label={zh ? '提问' : 'Question'} placeholder={zh ? '例如：总结质控结果' : 'Example: Summarize QC results'} />
        <label><input type="checkbox" name="remote" disabled={busy} /> {zh ? '允许将问题发给 OpenAI 选择工具。请勿填写敏感信息。' : 'Send the question to OpenAI for tool selection. Omit sensitive data.'}</label>
        <Button type="submit" disabled={busy}>{busy ? '…' : zh ? '查询证据' : 'Look up evidence'}</Button>
      </form>
      <div aria-live="polite">
        {error}
        {answer && <>
          <small>{answer.model || (answer.mode === 'fallback' ? (zh ? '模型不可用，已使用本地规则' : 'Model unavailable, using local rules') : (zh ? '本地规则' : 'Local rules'))}</small>
          <p style={{ whiteSpace: 'pre-wrap', maxHeight: '45vh', overflow: 'auto' }}>{answer.text || (answer.tool === 'unsupported' ? (zh ? '目前支持报告摘要和注释复核。' : 'Ask for a report summary or annotation review.') : (zh ? '项目暂无可用证据。' : 'No evidence available.'))}</p>
          <div><small>{zh ? '运行记录' : 'Run'} · {answer.run_id ?? (zh ? '未记录' : 'Unavailable')}</small></div>
          {answer.evidence_files.length > 0 && <small>{zh ? '证据文件' : 'Evidence files'} · {answer.evidence_files.join(' · ')}</small>}
        </>}
      </div>
    </details>
  )
}
