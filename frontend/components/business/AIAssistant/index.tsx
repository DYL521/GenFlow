'use client'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Sparkles,
  Dna,
  X,
  Play,
  ChevronDown,
  ExternalLink,
  Check,
  ArrowRight,
  AlertTriangle,
} from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Pill, type PillTone } from '@/components/primitives/Pill'
import { useLang } from '@/lib/i18n'
import type { ParamValues } from '@/lib/mock/pipeline'
import type { DraftSample } from '@/lib/mock/samples'
import {
  generateSuggestions,
  QUICK_PROMPTS,
  MOCK_ANSWER,
  type Suggestion,
  type Severity,
} from '@/lib/mock/ai-suggestions'
import styles from './styles.module.css'

interface Props {
  name: string
  description: string
  samples: DraftSample[]
  params: ParamValues
  onApplyPatch: (patch: ParamValues) => void
}

const SEVERITY: Record<Severity, { tone: PillTone; label: { zh: string; en: string } }> = {
  info: { tone: 'indigo', label: { zh: '建议', en: 'Suggest' } },
  optimize: { tone: 'jade', label: { zh: '优化', en: 'Optimize' } },
  warning: { tone: 'amber', label: { zh: '注意', en: 'Caution' } },
  insight: { tone: 'magenta', label: { zh: '洞见', en: 'Insight' } },
}

export function AIAssistant({ name, description, samples, params, onApplyPatch }: Props) {
  const { lang } = useLang()
  const [open, setOpen] = useState(false)
  const [stage, setStage] = useState<'idle' | 'analyzing' | 'suggestions'>('idle')
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [applied, setApplied] = useState<Record<string, boolean>>({})
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<string | null>(null)
  const [answering, setAnswering] = useState(false)
  const timer = useRef<ReturnType<typeof setInterval>>()

  useEffect(() => {
    if (open) {
      setStage('idle')
      setSuggestions([])
      setApplied({})
      setAnswer(null)
    }
    return () => clearInterval(timer.current)
  }, [open])

  const totalCells = samples.reduce((s, x) => s + x.estCells, 0)

  const runAnalysis = () => {
    const all = generateSuggestions({ name, description, samples, params })
    setStage('analyzing')
    setSuggestions([])
    let shown = 0
    clearInterval(timer.current)
    timer.current = setInterval(() => {
      shown += 1
      setSuggestions(all.slice(0, shown))
      if (shown >= all.length) {
        clearInterval(timer.current)
        setStage('suggestions')
      }
    }, 700)
  }

  const handleApply = (s: Suggestion) => {
    setApplied((prev) => ({ ...prev, [s.id]: true }))
    if (s.patch) onApplyPatch(s.patch)
  }

  const askFreeForm = async () => {
    if (!question.trim()) return
    setAnswering(true)
    setAnswer(null)
    // No real LLM endpoint wired yet — simulate latency, return a grounded mock.
    await new Promise((r) => setTimeout(r, 900))
    setAnswer(MOCK_ANSWER[lang])
    setAnswering(false)
  }

  const fab = (
    <button
      type="button"
      className={styles.fab}
      onClick={() => setOpen(true)}
      aria-label={lang === 'zh' ? 'AI 分析建议' : 'AI suggestions'}
    >
      <span className={styles.fabIcon}><Dna size={14} /></span>
      <span>{lang === 'zh' ? 'AI 分析建议' : 'AI suggestions'}</span>
      <span className={styles.fabBadge}>NEW</span>
    </button>
  )

  const panel = open && (
    <>
      <div className={styles.overlay} onClick={() => setOpen(false)} />
      <aside className={styles.panel} role="dialog" aria-modal="true">
        <header className={styles.head}>
          <div className={styles.headIcon}>
            <Dna size={18} />
          </div>
          <div className={styles.headText}>
            <div className={styles.sparkle}>
              {lang === 'zh' ? 'GENFLOW AI · 智能助手' : 'GENFLOW AI · Assistant'}
            </div>
            <div className={styles.headSub}>
              {lang === 'zh' ? '基于你的数据和参数给出建议' : 'Suggestions tuned to your data & params'}
            </div>
          </div>
          <button type="button" className={styles.closeBtn} onClick={() => setOpen(false)} aria-label="Close">
            <X size={16} />
          </button>
        </header>

        <div className={styles.body}>
          {stage === 'idle' && (
            <div className={styles.card}>
              <div className={styles.intro}>
                <div className={styles.introIcon}>
                  <Dna size={14} />
                </div>
                <p className={styles.introText}>
                  {lang === 'zh'
                    ? `你好 👋 我看到你正准备一个共 ${samples.length} 样本 / ${totalCells.toLocaleString()} 细胞的分析。我可以对照领域最佳实践分析你的参数设置，给出建议。要开始吗？`
                    : `Hi 👋 I see you're setting up an analysis — ${samples.length} samples / ${totalCells.toLocaleString()} cells. I'll review your parameters against field best practice and surface things worth tweaking. Shall I begin?`}
                </p>
              </div>
              <Button variant="primary" size="lg" leading={<Play size={14} />} onClick={runAnalysis}>
                {lang === 'zh' ? '开始 AI 分析' : 'Run AI analysis'}
              </Button>
              <div className={styles.quick}>
                <div className={styles.eyebrow}>{lang === 'zh' ? '或者直接问' : 'Or just ask'}</div>
                {QUICK_PROMPTS[lang].map((q, i) => (
                  <button
                    key={i}
                    type="button"
                    className={styles.quickItem}
                    onClick={() => {
                      setQuestion(q)
                      setStage('suggestions')
                    }}
                  >
                    &ldquo;{q}&rdquo;
                  </button>
                ))}
              </div>
            </div>
          )}

          {stage === 'analyzing' && (
            <div className={styles.analyzing}>
              <div className={styles.analyzingIcon}>
                <Sparkles size={16} />
              </div>
              <div className={styles.analyzingText}>
                <div className={styles.analyzingTitle}>
                  {lang === 'zh' ? '正在分析你的设置...' : 'Analyzing your setup...'}
                </div>
                <div className={styles.analyzingSub}>
                  {lang === 'zh'
                    ? `已找到 ${suggestions.length} 条建议`
                    : `Found ${suggestions.length} suggestion${suggestions.length === 1 ? '' : 's'}`}
                </div>
              </div>
              <span className={styles.dots}>
                <i /><i /><i />
              </span>
            </div>
          )}

          {suggestions.map((s) => (
            <SuggestionCard
              key={s.id}
              s={s}
              lang={lang}
              applied={!!applied[s.id]}
              onApply={() => handleApply(s)}
            />
          ))}

          {stage === 'suggestions' && (
            <div className={styles.qa}>
              <div className={styles.eyebrow}>{lang === 'zh' ? '问点别的' : 'Ask anything'}</div>
              <div className={styles.qaBox}>
                <textarea
                  className={styles.qaInput}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder={lang === 'zh' ? '例如：什么时候该用 SCTransform？' : 'e.g., When should I use SCTransform?'}
                  rows={2}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      askFreeForm()
                    }
                  }}
                />
                <button
                  type="button"
                  className={styles.qaSend}
                  onClick={askFreeForm}
                  disabled={!question.trim() || answering}
                  aria-label="Send"
                >
                  <ArrowRight size={15} />
                </button>
              </div>
              {answering && (
                <div className={styles.thinking}>
                  <Dna size={14} />
                  <span>{lang === 'zh' ? 'AI 正在思考' : 'AI thinking'}</span>
                  <span className={styles.dots}>
                    <i /><i /><i />
                  </span>
                </div>
              )}
              {answer && !answering && (
                <div className={styles.answer}>
                  <div className={styles.answerEyebrow}>{lang === 'zh' ? 'AI 回复' : 'AI'}</div>
                  <div className={styles.answerText}>{answer}</div>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className={styles.foot}>
          <AlertTriangle size={12} />
          <span>
            {lang === 'zh'
              ? 'AI 建议仅供参考。最终决策请结合实验背景。'
              : 'AI suggestions are reference only. Always vet against your experimental context.'}
          </span>
        </footer>
      </aside>
    </>
  )

  return (
    <>
      {fab}
      {typeof window !== 'undefined' && panel && createPortal(panel, document.body)}
    </>
  )
}

function SuggestionCard({
  s,
  lang,
  applied,
  onApply,
}: {
  s: Suggestion
  lang: 'zh' | 'en'
  applied: boolean
  onApply: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const sev = SEVERITY[s.severity]

  return (
    <div
      className={styles.suggestion}
      style={{ borderLeftColor: `var(--stain-${sev.tone})`, opacity: applied ? 0.65 : 1 }}
    >
      <div className={styles.sugHead}>
        <Pill tone={sev.tone} soft dot={!applied}>
          {sev.label[lang]}
        </Pill>
        {s.step && <span className={styles.stepTag}>Step {s.step}</span>}
        <span style={{ flex: 1 }} />
        {applied && (
          <Pill tone="jade">
            <Check size={10} /> <span style={{ marginLeft: 4 }}>{lang === 'zh' ? '已应用' : 'Applied'}</span>
          </Pill>
        )}
      </div>

      <h4 className={styles.sugTitle}>{s.title[lang]}</h4>
      <p className={styles.sugSummary}>{s.summary[lang]}</p>

      {s.patch && (
        <div className={styles.diff}>
          {Object.entries(s.patch).map(([stepId, fields]) =>
            Object.entries(fields).map(([k, v]) => (
              <div key={`${stepId}.${k}`} className={styles.diffRow}>
                <span className={styles.diffKey}>
                  {stepId}.{k}
                </span>
                <span className={styles.diffArrow}>→</span>
                <span className={styles.diffVal}>{Array.isArray(v) ? v.join(', ') : String(v)}</span>
              </div>
            ))
          )}
        </div>
      )}

      <button type="button" className={styles.whyBtn} onClick={() => setExpanded((e) => !e)}>
        <ChevronDown size={12} style={{ transform: expanded ? 'rotate(180deg)' : undefined }} />
        {lang === 'zh' ? '为什么' : 'Why'}
      </button>
      {expanded && <div className={styles.why}>{s.why[lang]}</div>}

      {s.refs && s.refs.length > 0 && (
        <div className={styles.refs}>
          <div className={styles.eyebrow}>{lang === 'zh' ? '参考文献' : 'References'}</div>
          {s.refs.map((r, i) => (
            <a
              key={i}
              href={r.url || '#'}
              target="_blank"
              rel="noreferrer"
              className={styles.ref}
              onClick={(e) => {
                if (!r.url) e.preventDefault()
              }}
            >
              <ExternalLink size={11} />
              <span>
                <span className={styles.refAuthor}>{r.author}</span>
                {' · '}
                <span className={styles.refTitle}>{r.title}</span>
                {' · '}
                <span className={styles.refVenue}>{r.venue}</span>
              </span>
            </a>
          ))}
        </div>
      )}

      {s.patch && !applied && (
        <div className={styles.sugActions}>
          <Button variant="primary" size="sm" leading={<Check size={12} />} onClick={onApply}>
            {lang === 'zh' ? '应用建议' : 'Apply'}
          </Button>
        </div>
      )}
    </div>
  )
}
