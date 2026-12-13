import axios from 'axios'

const BASE = process.env.NEXT_PUBLIC_API_URL ?? ''
export const api = axios.create({ baseURL: BASE })

/** Absolute URL for a backend asset the browser loads directly (<img src>,
 *  <a href>, window.location, fetch) instead of through the axios client. A
 *  bare `/api/...` resolves against the page origin, which 404s whenever the
 *  API is served from a different host (CDN, split-origin dev, separate API
 *  domain), so we prepend the API base. Already-absolute URLs (e.g. a presigned
 *  OSS PUT url) are passed through untouched. Protected project assets must be
 *  fetched through the authenticated API client rather than a direct img URL. */
export const assetUrl = (path: string) =>
  /^(https?:|wss?:|\/\/)/.test(path) ? path : `${BASE}${path}`

/** Extract human-readable message from FastAPI/Pydantic validation errors. */
export function apiErrorMessage(e: unknown, fallback = '请求失败'): string {
  const err = e as { response?: { data?: { detail?: string | unknown[] | Record<string, unknown> } } }
  const data = err?.response?.data
  if (typeof data?.detail === 'string') return data.detail
  if (Array.isArray(data?.detail) && data.detail.length > 0) {
    return data.detail
      .map((d: unknown) => {
        if (typeof d === 'object' && d !== null) {
          const item = d as { msg?: string; message?: string }
          return item.msg || item.message || JSON.stringify(d)
        }
        return String(d)
      })
      .join('; ')
  }
  if (typeof data?.detail === 'object' && data.detail !== null) {
    const obj = data.detail as { msg?: string; message?: string }
    return obj.msg || obj.message || JSON.stringify(data.detail)
  }
  return fallback
}

api.interceptors.request.use(config => {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

api.interceptors.response.use(response => response, error => {
  if (error.response?.status === 401 && typeof window !== 'undefined' &&
    !['/login', '/register'].includes(window.location.pathname)) {
    localStorage.removeItem('token')
    const next = window.location.pathname + window.location.search
    window.location.replace('/login?expired=1&next=' + encodeURIComponent(next))
  }
  return Promise.reject(error)
})

// ── Auth ─────────────────────────────────────────────────────────────────────
export const authRegister = (p: { name: string; phone?: string; email?: string; password: string }) =>
  api.post('/api/auth/register', p).then(r => r.data)
export const authLogin = (identifier: string, password: string) =>
  api.post('/api/auth/login', { identifier, password }).then(r => {
    localStorage.setItem('token', r.data.access_token); return r.data
  })
export const authSendOtp = (phone: string) => api.post('/api/auth/send-otp', { phone }).then(r => r.data)
export const authLoginOtp = (phone: string, otp: string, name?: string) =>
  api.post('/api/auth/login-otp', { phone, otp, name }).then(r => {
    localStorage.setItem('token', r.data.access_token); return r.data
  })
export type UserAccount = {
  id: string
  name: string
  email?: string | null
  phone?: string | null
  has_password: boolean
  phone_verified?: boolean
  quota_gb?: number
  used_bytes?: number | null
  created_at?: string | null
}
export const authMe = () => api.get<UserAccount>('/api/auth/me').then(r => r.data)
export const updateProfile = (p: { name?: string; email?: string | null; phone?: string | null }) =>
  api.patch<UserAccount>('/api/auth/me', p).then(r => r.data)
export const changePassword = (newPassword: string, currentPassword?: string) =>
  api.post('/api/auth/change-password', { new_password: newPassword, current_password: currentPassword }).then(r => r.data)
export const authLogout = () => { localStorage.removeItem('token'); window.location.href = '/login' }

// ── Shared types ──────────────────────────────────────────────────────────────
export type GroupDef   = { name: string; color: string }
export type SampleMeta = { sample_id: string; name: string; group: string; donor_id?: string | null; batch?: string | null; oss_prefix?: string }
export type Grouping   = {
  groups: GroupDef[]; samples: SampleMeta[]
  control_group: string | null; disease_group: string | null
}
export type FileRef    = { key: string; filename: string; size_bytes: number; file_type: string }
export type ParamSchema = {
  key: string; label: string; type: 'int' | 'float' | 'bool' | 'str' | 'select'
  desc: string; options?: string[]
}

// ── Step cache (replaces PipelineStep for most UI purposes) ──────────────────
export type StepCache = {
  step: number; name: string
  status: 'pending' | 'ready' | 'running' | 'done' | 'failed' | 'stale' | 'skipped'
  stale: boolean; run_count: number
  outputs: FileRef[]
  last_started_at?: string; last_finished_at?: string
  last_run_id?: string
  error_message: string; log_key: string
  duration_seconds?: number
  param_schema: ParamSchema[]
  params: Record<string, unknown>
}

// ── Project ───────────────────────────────────────────────────────────────────
export type Project = {
  id: string; name: string; description: string
  /** Tissue preset (liver | pbmc | generic); older projects report liver. */
  tissue_preset?: string
  grouping: Grouping | null
  created_at: string; updated_at: string
  result_url?: string
  // Runtime derived
  pipeline_status: 'idle' | 'running'
  display_status: 'idle' | 'running' | 'completed' | 'failed' | 'stale' | 'partial' | 'awaiting_review'
  can_run: boolean
  current_run_id?: string
  current_run_started_at?: string | null
  steps_done: number; steps_total: number
  step_cache: StepCache[]
  annotation_confirmed?: boolean
  annotation_confirmed_at?: string | null
  awaiting_annotation_review?: boolean
}

// ── PipelineRun ───────────────────────────────────────────────────────────────
export type StepStateOut = {
  step: number; name: string
  status: 'pending' | 'skipped' | 'running' | 'done' | 'failed'
  skipped_reason: string
  started_at?: string; finished_at?: string; duration_seconds?: number
  error_message: string; outputs: FileRef[]
}
export type PipelineRun = {
  id: string; run_number: number
  run_type: 'full' | 'step'; triggered_step?: number; force: boolean
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  started_at: string; ended_at?: string; heartbeat_at: string
  is_zombie: boolean; failed_at_step?: number; error_summary: string
  step_states: StepStateOut[]
}

// ── Project API ───────────────────────────────────────────────────────────────
export const listProjects  = () => api.get<Project[]>('/api/projects').then(r => r.data)
export const getProject    = (id: string) => api.get<Project>(`/api/projects/${id}`).then(r => r.data)
export const createProject = (name: string, description = '', tissuePreset = 'liver') =>
  api.post<Project>('/api/projects', { name, description, tissue_preset: tissuePreset }).then(r => r.data)
export const deleteProject = (id: string) =>
  api.delete<{ status: string; id: string }>(`/api/projects/${id}`).then(r => r.data)
// Per-page cross-device drafts (key: 'annotation' | 'markers').
export const getDraft = <T = unknown>(id: string, key: string) =>
  api.get<{ key: string; data: T | null }>(`/api/projects/${id}/drafts/${key}`).then(r => r.data.data)
export const putDraft = (id: string, key: string, data: unknown) =>
  api.put(`/api/projects/${id}/drafts/${key}`, { data }).then(r => r.data)
export const deleteDraft = (id: string, key: string) =>
  api.delete(`/api/projects/${id}/drafts/${key}`).then(r => r.data)
export const updateGrouping = (id: string, grouping: Grouping) =>
  api.patch(`/api/projects/${id}/grouping`, grouping).then(r => r.data)
export const deleteSample  = (projectId: string, sampleId: string, resetSteps = false) =>
  api.delete(`/api/projects/${projectId}/samples/${sampleId}`, { params: { reset_steps: resetSteps } }).then(r => r.data)

// ── Runs API ──────────────────────────────────────────────────────────────────
export const createRun = (id: string, body: { run_type?: 'full' | 'step'; step?: number; force?: boolean }) =>
  api.post(`/api/projects/${id}/runs`, body).then(r => r.data)
export const listRuns  = (id: string) =>
  api.get<{ runs: PipelineRun[] }>(`/api/projects/${id}/runs`).then(r => r.data.runs)
export const getCurrentRun = (id: string) =>
  api.get<{ run: PipelineRun | null }>(`/api/projects/${id}/runs/current`).then(r => r.data.run)
export const cancelRun = (id: string, runId: string) =>
  api.delete(`/api/projects/${id}/runs/${runId}`).then(r => r.data)
export const resetRun  = (id: string, runId: string) =>
  api.post(`/api/projects/${id}/runs/${runId}/reset`).then(r => r.data)

export type ProjectTable = {
  filename: string
  columns: string[]
  rows: Record<string, string>[]
  total_rows: number
  filtered_rows: number
  offset: number
  limit: number
  q: string
}
export const getProjectTable = (id: string, filename: string, limit = 80, offset = 0, q = '') =>
  api.get<ProjectTable>(`/api/projects/${id}/tables/${encodeURIComponent(filename)}`, {
    params: { limit, offset, q },
  }).then(r => r.data)
export type ProjectAssets = { figures: string[]; tables: string[]; has_h5ad?: boolean }
export const getProjectAssets = (id: string) =>
  api.get<ProjectAssets>(`/api/projects/${id}/assets`).then(r => r.data)

export type ShareLinkItem = {
  id: string
  project_id: string
  token_prefix: string
  label: string
  expires_at: string
  revoked: boolean
  active: boolean
  access_count: number
  last_accessed_at?: string | null
  created_at: string
  token?: string
  share_path?: string
}

export const listShareLinks = (projectId: string) =>
  api.get<{ items: ShareLinkItem[] }>(`/api/projects/${projectId}/shares`).then(r => r.data)

export const createShareLink = (projectId: string, payload: { label?: string; expires_days?: number }) =>
  api.post<ShareLinkItem>(`/api/projects/${projectId}/shares`, payload).then(r => r.data)

export const revokeShareLink = (projectId: string, shareId: string) =>
  api.delete<ShareLinkItem>(`/api/projects/${projectId}/shares/${shareId}`).then(r => r.data)

export const createLocalSession = () =>
  api.post<{ access_token: string; token_type: string }>('/api/auth/local-session').then(r => r.data)

export type GeneQueryRecord = {
  gene: string
  cell_type?: string
  group?: string
  avg_expr?: number | null
  pct_expr?: number | null
  scope?: 'cluster_marker' | 'deg'
  label?: string
  avg_log2FC?: number | null
  pct_1?: number | null
  pct_2?: number | null
  p_val_adj?: number | null
}
export type GeneQueryResult = {
  source: 'expression_matrix' | 'marker_deg_index' | 'unavailable'
  requested: string[]
  matched: string[]
  missing: string[]
  cell_types: string[]
  groups: string[]
  records: GeneQueryRecord[]
}
export const queryProjectGenes = (id: string, genes: string) =>
  api.get<GeneQueryResult>(`/api/projects/${id}/genes/query`, { params: { genes } }).then(r => r.data)

// Convenience wrappers used by existing UI
export const runProject = (id: string) => createRun(id, { run_type: 'full' })
export const runStep    = (id: string, step: number, force = false) =>
  createRun(id, { run_type: 'step', step, force })

// ── Steps API (params + log + files) ─────────────────────────────────────────
export const listSteps = (id: string) =>
  api.get<{ steps: StepCache[] }>(`/api/projects/${id}/steps`).then(r => r.data.steps)
export const getStep = (id: string, step: number) =>
  api.get<StepCache>(`/api/projects/${id}/steps/${step}`).then(r => r.data)
export const updateStepParams = (id: string, step: number, params: Record<string, unknown>) =>
  api.patch(`/api/projects/${id}/steps/${step}/params`, { params }).then(r => r.data)
export const resetStepParams  = (id: string, step: number) =>
  api.post(`/api/projects/${id}/steps/${step}/reset-params`).then(r => r.data)
export const stepFileUrl = (id: string, step: number, key: string) =>
  `/api/projects/${id}/steps/${step}/files/${key}`
export const recommendParams = (id: string, step: number) =>
  api.get<{ recommendations: Record<string, unknown>; source: string }>(
    `/api/projects/${id}/steps/${step}/recommend`
  ).then(r => r.data)

// ── Cell-type marker library (step 6) ────────────────────────────────────────
export type MarkerLibrary = Record<string, string[]>
export type MarkersResponse = {
  project_id: string
  markers: MarkerLibrary
  is_custom: boolean
  default: MarkerLibrary
}
export const getMarkers = (id: string) =>
  api.get<MarkersResponse>(`/api/projects/${id}/annotation/markers`).then(r => r.data)
export const saveMarkers = (id: string, markers: MarkerLibrary) =>
  api.put<{ markers: MarkerLibrary; is_custom: boolean; n_types: number }>(
    `/api/projects/${id}/annotation/markers`, { markers }).then(r => r.data)
export const resetMarkers = (id: string) =>
  api.delete<{ markers: MarkerLibrary; is_custom: boolean }>(
    `/api/projects/${id}/annotation/markers`).then(r => r.data)

// ── Subtype marker libraries (steps 9, 10, 11) ───────────────────────────────
export type SubtypeStepConfig = {
  step: number
  label: { zh: string; en: string }
  slot_label?: string | null
  markers: MarkerLibrary
  default: MarkerLibrary
  target_cell_types: string[]
  default_target_cell_types: string[]
  module_markers?: MarkerLibrary
  default_module_markers?: MarkerLibrary
  is_custom: boolean
  polarization_markers?: MarkerLibrary
  default_polarization_markers?: MarkerLibrary
}
export type SubtypeMarkersResponse = {
  project_id: string
  tissue_preset?: string
  available_cell_types?: string[]
  steps: Record<string, SubtypeStepConfig>
}
export const getSubtypeMarkers = (id: string) =>
  api.get<SubtypeMarkersResponse>(`/api/projects/${id}/annotation/subtype-markers`).then(r => r.data)
export const saveSubtypeMarkers = (
  id: string,
  step: number,
  payload: {
    markers?: MarkerLibrary
    target_cell_types?: string[]
    slot_label?: string | null
    module_markers?: MarkerLibrary
    polarization_markers?: MarkerLibrary
  },
) =>
  api.put<SubtypeStepConfig>(
    `/api/projects/${id}/annotation/subtype-markers/${step}`, payload).then(r => r.data)
export const resetSubtypeMarkers = (id: string, step: number) =>
  api.delete<SubtypeStepConfig>(
    `/api/projects/${id}/annotation/subtype-markers/${step}`).then(r => r.data)

// ── Upload API ────────────────────────────────────────────────────────────────
export const presignUpload = (project_id: string, sample_name: string, filename: string) =>
  api.post<{ upload_url: string; oss_key: string }>('/api/upload/presign', {
    project_id, sample_name, filename, content_type: 'application/octet-stream'
  }).then(r => r.data)
export const uploadComplete = (project_id: string, sample_name: string, sample_id: string, oss_key: string, file_type = 'auto') =>
  api.post('/api/upload/complete', { project_id, sample_name, sample_id, oss_key, file_type }).then(r => r.data)

// ── Admin ─────────────────────────────────────────────────────────────────────
export type TissuePreset = {
  id: string
  label: { zh: string; en: string }
  description?: { zh: string; en: string }
  /** Subtype steps (9-11) enabled by default for this tissue. */
  subtype_steps: number[]
  /** Step-8 DEG cell types; empty = most abundant annotated types. */
  deg_cell_types: string[]
}

export type SystemConfig = {
  max_file_size_gb: number
  max_samples_per_project: number
  max_files_per_upload: number
  /** Self-registration open (ALLOW_REGISTRATION). */
  registration_enabled?: boolean
  /** SMS one-time-code login available (Aliyun SMS configured, or SMS_MOCK in dev). */
  sms_login_enabled?: boolean
  auth_mode?: 'multi_user' | 'local_single_user'
  tissue_presets?: TissuePreset[]
}
export const getSystemConfig = () => api.get<SystemConfig>('/api/admin/config').then(r => r.data)
