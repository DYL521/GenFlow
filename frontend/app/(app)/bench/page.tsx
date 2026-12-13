'use client'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import useSWR from 'swr'
import { Activity, ArrowRight, ArrowUpRight, BookOpen, CheckCheck, ChevronRight, ClipboardCheck, Database, FileChartColumn, FolderKanban, LayoutGrid, List, Microscope, Plus, RefreshCw, Search, SlidersHorizontal, Trash2, Workflow } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { EmptyState } from '@/components/primitives/EmptyState'
import { Spinner } from '@/components/primitives/Spinner'
import { Modal } from '@/components/primitives/Modal'
import { Pill, type PillTone } from '@/components/primitives/Pill'
import { ProjectCard } from '@/components/business/ProjectCard'
import { useLang, useT } from '@/lib/i18n'
import { toastBus } from '@/lib/toast-bus'
import { listProjects, deleteProject, apiErrorMessage, type Project } from '@/lib/api'
import { PROJECT_FILTERS, projectDestination, projectStatus, selectProjects, type ProjectFilter } from '@/lib/project-workspace'
import styles from './styles.module.css'

const TONES: Record<Project['display_status'], PillTone> = { idle: 'neutral', running: 'indigo', completed: 'jade', failed: 'rose', stale: 'amber', partial: 'indigo', awaiting_review: 'amber' }
const LABELS: Record<ProjectFilter, [string, string]> = { all: ['全部项目', 'All projects'], idle: ['草稿', 'Drafts'], running: ['运行中', 'Running'], completed: ['已完成', 'Completed'], failed: ['失败', 'Failed'], awaiting_review: ['待审核', 'Needs review'], partial: ['部分完成', 'Partial'], stale: ['需更新', 'Outdated'] }

export default function BenchPage() {
  const t = useT()
  const { lang } = useLang()
  const zh = lang === 'zh'
  const router = useRouter()
  const searchParams = useSearchParams()
  const rawFilter = searchParams.get('status')
  const filter: ProjectFilter = PROJECT_FILTERS.includes(rawFilter as ProjectFilter) ? rawFilter as ProjectFilter : 'all'
  const { data: projects = [], isLoading, isValidating, error, mutate } = useSWR<Project[]>('/projects', listProjects, { revalidateOnFocus: true, refreshInterval: 8000 })
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'updated' | 'name'>('updated')
  const [view, setView] = useState<'list' | 'grid'>(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 700px)').matches ? 'grid' : 'list'
  )
  const [pendingDelete, setPendingDelete] = useState<Project | null>(null)
  const [deleting, setDeleting] = useState(false)
  const changeFilter = (value: ProjectFilter) => router.replace(value === 'all' ? '/bench' : `/bench?status=${value}`, { scroll: false })
  const filtered = useMemo(() => selectProjects(projects, filter, query, sort), [projects, filter, query, sort])
  const count = (status: ProjectFilter) => status === 'all' ? projects.length : projects.filter(p => projectStatus(p) === status).length
  const attention = useMemo(() => selectProjects(projects, 'all', '', 'updated').filter(p => ['failed', 'awaiting_review'].includes(projectStatus(p))), [projects])
  const scoped = filter !== 'all' || Boolean(query.trim())
  const clearFilters = () => { changeFilter('all'); setQuery('') }
  const available = !error && !isLoading
  const stats = [
    { filter: 'all', label: zh ? '研究项目' : 'Research projects', icon: FolderKanban, detail: zh ? '所有研究与分析记录' : 'All studies and analyses' },
    { filter: 'running', label: zh ? '正在分析' : 'Running analyses', icon: Activity, detail: zh ? '查看执行进度与日志' : 'Monitor progress and logs' },
    { filter: 'awaiting_review', label: zh ? '等待审核' : 'Awaiting review', icon: ClipboardCheck, detail: zh ? '确认细胞类型后继续' : 'Confirm cell identities to continue' },
    { filter: 'completed', label: zh ? '已完成分析' : 'Completed analyses', icon: FileChartColumn, detail: zh ? '浏览图表与下载报告' : 'Explore figures and reports' },
  ] as const
  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return
    setDeleting(true)
    try {
      const id = pendingDelete.id
      await deleteProject(id)
      await mutate(prev => (prev ?? []).filter(p => p.id !== id), { revalidate: false })
      toastBus.emit({ type: 'success', message: zh ? '项目已删除' : 'Project deleted' })
      setPendingDelete(null)
    } catch (e) { toastBus.emit({ type: 'error', message: apiErrorMessage(e, zh ? '删除失败' : 'Delete failed') }) }
    finally { setDeleting(false) }
  }
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div><div className={styles.eyebrow}>RESEARCH WORKSPACE</div><h1>{zh ? '单细胞研究工作台' : 'Single-cell workspace'}</h1><p>{zh ? '管理研究项目，追踪分析进度，探索细胞异质性。' : 'Manage your studies, track analyses, and explore cellular heterogeneity.'}</p></div>
        <div className={styles.headActions}><Button href="/guide" variant="outline" leading={<BookOpen size={15} />}>{zh ? '分析指南' : 'Analysis guide'}</Button><Button href="/new" leading={<Plus size={16} />}>{zh ? '新建分析' : 'New analysis'}</Button></div>
      </header>
      <section className={styles.stats} aria-label={zh ? '项目统计' : 'Project statistics'}>
        {stats.map(stat => <button type="button" key={stat.filter} aria-pressed={filter === stat.filter} className={styles.stat} onClick={() => changeFilter(stat.filter)}><div className={styles.statLabel}><span>{stat.label}</span><stat.icon size={18} /></div><strong>{available ? count(stat.filter).toLocaleString() : '—'}</strong><div className={styles.statDetail}>{stat.detail}<ArrowUpRight size={13} /></div></button>)}
      </section>
      <div className={styles.columns}>
        <div className={styles.primaryColumn}>
          {available && attention.length > 0 && <section className={styles.attention} aria-label={zh ? '待处理事项' : 'Action required'}><div className={styles.attentionHeading}><ClipboardCheck size={16} /><strong>{zh ? '需要你的关注' : 'Your attention is needed'}</strong><span>{attention.length}</span></div>{attention.slice(0, 3).map(p => <Link key={p.id} href={projectDestination(p)} className={styles.attentionItem}><span><strong>{p.name}</strong><small>{projectStatus(p) === 'failed' ? (zh ? '分析失败 · 查看日志并重试' : 'Analysis failed · inspect logs and retry') : (zh ? '细胞注释待审核 · 确认后继续下游分析' : 'Review annotations to continue downstream analysis')}</small></span><ChevronRight size={16} /></Link>)}{attention.length > 3 && <p className={styles.attentionMore}>{zh ? '显示最近 3 项；其余项目可通过待审核和失败筛选查看。' : 'Showing 3 recent items. Use Needs review and Failed filters for the rest.'}</p>}</section>}
          <section className={styles.projects}>
            <div className={styles.sectionHead}>
              <div>
                <h2>{filter === 'all' ? (zh ? '研究项目' : 'Research projects') : LABELS[filter][zh ? 0 : 1]}
                  <span>{available ? filtered.length : '—'}</span>
                </h2>
                <p>{scoped && available
                  ? (zh ? `全部 ${projects.length} 个项目中，${filtered.length} 个符合条件` : `${filtered.length} of ${projects.length} projects match`)
                  : (zh ? '按状态或关键词查找研究项目' : 'Find projects by status or keyword')}</p>
              </div>
              {scoped && <button className={styles.clearScope} type="button" onClick={clearFilters}>{zh ? '清除筛选' : 'Clear filters'}</button>}
              <button className={styles.iconButton} type="button" aria-label={zh ? '刷新项目' : 'Refresh projects'} title={zh ? '刷新项目' : 'Refresh projects'} disabled={isValidating} onClick={() => void mutate()}><RefreshCw size={16} className={isValidating ? styles.spinning : ''} /></button></div>
            <div className={styles.filters} aria-label={zh ? '项目状态筛选' : 'Filter by status'}>{PROJECT_FILTERS.map(value => <button type="button" key={value} aria-pressed={filter === value} className={filter === value ? styles.filterActive : ''} onClick={() => changeFilter(value)}>{LABELS[value][zh ? 0 : 1]}{value === 'running' && available && count(value) > 0 && <span className={styles.runningDot} />}</button>)}</div>
            <div className={styles.toolbar}><label className={styles.search}><Search size={16} /><input type="search" aria-label={zh ? '搜索项目名称、描述或 ID' : 'Search by project name, description, or ID'} placeholder={zh ? '搜索项目名称、描述或 ID…' : 'Search projects…'} value={query} onChange={e => setQuery(e.target.value)} /></label><label className={styles.sort}><SlidersHorizontal size={14} /><select aria-label={zh ? '项目排序' : 'Sort projects'} value={sort} onChange={e => setSort(e.target.value as 'updated' | 'name')}><option value="updated">{zh ? '最近更新' : 'Recently updated'}</option><option value="name">{zh ? '项目名称' : 'Project name'}</option></select></label><div className={styles.viewToggle} aria-label={zh ? '显示方式' : 'Display mode'}><button type="button" aria-label={zh ? '列表视图' : 'List view'} aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={16} /></button><button type="button" aria-label={zh ? '卡片视图' : 'Grid view'} aria-pressed={view === 'grid'} onClick={() => setView('grid')}><LayoutGrid size={15} /></button></div></div>
            {error ? <div className={styles.empty} role="alert"><Database size={28} /><h3>{zh ? '暂时无法加载项目' : 'Projects could not be loaded'}</h3><p>{zh ? '请检查网络连接后重试，项目统计暂不可用。' : 'Check your connection and retry. Project statistics are unavailable.'}</p><Button onClick={() => void mutate()}>{zh ? '重新加载' : 'Retry'}</Button></div>
              : isLoading ? <div className={styles.empty} role="status"><Spinner size={24} /><p>{zh ? '正在加载研究项目…' : 'Loading research projects…'}</p></div>
              : filtered.length === 0 ? <div className={styles.empty}><FolderKanban size={32} /><EmptyState title={projects.length ? (zh ? '没有符合条件的项目' : 'No matching projects') : (zh ? '开始你的第一个单细胞研究' : 'Start your first single-cell study')} description={projects.length ? (zh ? '试试其他关键词或项目状态。' : 'Try another keyword or status.') : (zh ? '创建项目，上传表达矩阵，然后配置样本分组与分析流程。' : 'Create a project, upload expression matrices, and configure your analysis.')} action={projects.length ? undefined : <Button href="/new" leading={<Plus size={15} />}>{zh ? '创建研究项目' : 'Create project'}</Button>} /></div>
              : view === 'grid' ? <div className={styles.grid}>{filtered.map(p => <ProjectCard key={p.id} project={p} onRequestDelete={setPendingDelete} />)}</div>
              : <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>{zh ? '项目' : 'Project'}</th><th>{zh ? '样本' : 'Samples'}</th><th>{zh ? '状态 / 步骤' : 'Status / steps'}</th><th>{zh ? '最近更新' : 'Updated'}</th><th><span className={styles.srOnly}>{zh ? '操作' : 'Actions'}</span></th></tr></thead><tbody>{filtered.map(p => { const status = projectStatus(p); const samples = p.grouping?.samples ?? []; const included = samples.filter(s => s.group !== 'exclude').length; const groups = Array.from(new Set(samples.filter(s => s.group && s.group !== 'exclude').map(s => s.group))); const date = new Date(p.updated_at); return <tr key={p.id}><td><Link className={styles.projectIdentity} href={projectDestination(p)}><span className={styles.projectIcon}><Microscope size={19} /></span><span><strong>{p.name}</strong><small>{groups.length ? groups.join(' / ') : p.description || (zh ? '尚未配置样本分组' : 'Sample groups not configured')}</small></span></Link></td><td><strong className={styles.sampleCount}>{included}</strong><small className={styles.sampleMeta}>{samples.length !== included ? (zh ? `${samples.length - included} 已排除` : `${samples.length - included} excluded`) : 'scRNA-seq'}</small></td><td><Pill tone={TONES[status]} dot>{t('status.' + status)}</Pill><small className={styles.stepCount}>{p.steps_done} / {p.steps_total} {zh ? '步骤完成' : 'steps completed'}</small></td><td className={styles.date}>{Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString(zh ? 'zh-CN' : 'en-GB')}</td><td><div className={styles.rowActions}><Link href={projectDestination(p)} aria-label={`${zh ? '打开项目' : 'Open project'} ${p.name}`} className={styles.iconButton}><ArrowUpRight size={17} /></Link><Link href={`/projects/${encodeURIComponent(p.id)}/progress`} aria-label={`${zh ? '查看流程' : 'View pipeline'} ${p.name}`} title={zh ? '流程与运行记录' : 'Pipeline and runs'} className={styles.iconButton}><Workflow size={15} /></Link><button type="button" className={styles.deleteButton} disabled={status === 'running'} title={status === 'running' ? (zh ? '分析运行中，无法删除' : 'Cannot delete while running') : (zh ? '删除项目' : 'Delete project')} aria-label={`${zh ? '删除项目' : 'Delete project'} ${p.name}`} onClick={() => setPendingDelete(p)}><Trash2 size={14} /></button></div></td></tr> })}</tbody></table></div>}
            <div className={styles.tableFooter}><span aria-live="polite">{available ? (zh ? `显示 ${filtered.length} 个项目` : `${filtered.length} projects shown`) : (zh ? '等待项目数据' : 'Awaiting project data')}</span><span>{zh ? '每 8 秒自动刷新' : 'Refreshes every 8 seconds'}</span></div>
          </section>
        </div>
        <aside className={styles.rail}>
          <section className={styles.workflow}><div className={styles.railEyebrow}>ANALYSIS WORKFLOW</div><h2>{zh ? '从表达矩阵到研究发现' : 'From matrix to insight'}</h2><p>{zh ? '以研究问题为起点，让每一步分析清晰可控。' : 'Start with a biological question. Keep every analysis step in view.'}</p><ol>{[
            { icon: Database, title: zh ? '数据与实验设计' : 'Data & study design', detail: zh ? '导入矩阵 · 设置样本分组' : 'Import matrices · define sample groups' },
            { icon: SlidersHorizontal, title: zh ? '质控与数据整合' : 'QC & integration', detail: zh ? '过滤 · 标准化 · 批次校正' : 'Filter · normalize · correct batches' },
            { icon: Microscope, title: zh ? '聚类与细胞注释' : 'Clusters & annotation', detail: zh ? '降维聚类 · Marker · 人工审核' : 'Embedding · markers · human review' },
            { icon: Workflow, title: zh ? '探索生物学差异' : 'Biological interpretation', detail: zh ? '差异表达 · 通路 · 细胞通讯' : 'Differential expression · pathways' },
            { icon: FileChartColumn, title: zh ? '结果与报告' : 'Results & reports', detail: zh ? '浏览图表 · 下载研究结果' : 'Explore figures · download results' },
          ].map((step, index) => <li key={index}><span className={styles.workflowIcon}><step.icon size={17} /></span><div><strong>{step.title}</strong><small>{step.detail}</small></div></li>)}</ol><Link href="/guide">{zh ? '了解完整分析流程' : 'Explore the workflow'}<ArrowRight size={15} /></Link></section>
          <section className={styles.notes}><div className={styles.noteTitle}><CheckCheck size={17} /><h3>{zh ? '开始之前' : 'Before you begin'}</h3></div><p>{zh ? '准备完整表达矩阵，明确样本来源、实验分组和生物学重复。' : 'Prepare complete expression matrices, sample provenance, conditions, and biological replicates.'}</p><div className={styles.formats}><span>10x MTX</span><span>H5</span><span>H5AD</span><span>RDS</span></div><Link href="/guide#data">{zh ? '数据准备要求' : 'Data preparation'}<ArrowUpRight size={14} /></Link></section>
          <div className={styles.scope}><Microscope size={16} /><p>{zh ? '当前内置注释与亚群分析包含肝脏相关配置；用于其他组织时，请先核对 Marker 与分析参数。' : 'Built-in annotations and subtypes include liver-focused settings. Check markers and parameters for other tissues.'}</p></div>
        </aside>
      </div>
      <footer className={styles.footer}><span>GenFlow / Single-cell RNA sequencing</span><span>{zh ? '数据驱动 · 研究为本' : 'Built around your research'}</span></footer>
      <Modal open={!!pendingDelete} onClose={() => { if (!deleting) setPendingDelete(null) }} title={zh ? '删除项目？' : 'Delete project?'} footer={<><Button variant="outline" disabled={deleting} onClick={() => setPendingDelete(null)}>{zh ? '取消' : 'Cancel'}</Button><Button variant="danger" loading={deleting} onClick={confirmDelete}>{zh ? '永久删除' : 'Delete permanently'}</Button></>}><p>{zh ? `将永久删除「${pendingDelete?.name ?? ''}」及其所有上传数据、运行记录与结果，此操作无法撤销。` : `This permanently removes “${pendingDelete?.name ?? ''}” with all uploaded data, run history, and results. This cannot be undone.`}</p></Modal>
    </div>
  )
}
