import axios from 'axios'

// Empty string → relative URLs → nginx routes /api/* to backend
const BASE = process.env.NEXT_PUBLIC_API_URL ?? ''

export const api = axios.create({ baseURL: BASE })

api.interceptors.request.use(config => {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// Auth
export const authRegister = (params: {
  name: string
  phone?: string
  email?: string
  password: string
}) => api.post('/api/auth/register', params).then(r => r.data)

export const authLogin = (identifier: string, password: string) =>
  api.post('/api/auth/login', { identifier, password }).then(r => {
    localStorage.setItem('token', r.data.access_token)
    return r.data
  })

export const authSendOtp = (phone: string) =>
  api.post('/api/auth/send-otp', { phone }).then(r => r.data)

export const authLoginOtp = (phone: string, otp: string, name?: string) =>
  api.post('/api/auth/login-otp', { phone, otp, name }).then(r => {
    localStorage.setItem('token', r.data.access_token)
    return r.data
  })

export const authMe = () => api.get('/api/auth/me').then(r => r.data)

export const authLogout = () => {
  localStorage.removeItem('token')
  window.location.href = '/login'
}

// Projects
export type GroupDef   = { name: string; color: string }
export type SampleMeta = { sample_id: string; name: string; group: string; oss_prefix?: string }
export type Grouping   = {
  groups: GroupDef[]
  samples: SampleMeta[]
  control_group: string | null
  disease_group: string | null
}
export type FileRef = {
  key: string; filename: string; size_bytes: number; file_type: string
}
export type ParamSchema = {
  key: string; label: string; type: 'int' | 'float' | 'bool' | 'str' | 'select'
  desc: string; options?: string[]
}
export type PipelineStep = {
  step: number; name: string
  status: 'pending' | 'ready' | 'running' | 'done' | 'failed' | 'skipped'
  params: Record<string, unknown>
  inputs: FileRef[]; outputs: FileRef[]
  error_message: string; error_log_key: string
  started_at?: string; finished_at?: string
  run_count: number; stale: boolean
  param_schema: ParamSchema[]
  duration_seconds?: number
}
export type StepSummary = { step: number; status: string }
export type Project = {
  id: string; name: string; description: string
  status: 'pending' | 'running' | 'completed' | 'failed'
  grouping: Grouping | null
  steps: StepSummary[]
  steps_done: number; steps_total: number
  result_url?: string; error_message?: string; created_at: string
}

export const listProjects  = () => api.get<Project[]>('/api/projects').then(r => r.data)
export const getProject    = (id: string) => api.get<Project>(`/api/projects/${id}`).then(r => r.data)
export const createProject = (name: string, description = '') =>
  api.post<Project>('/api/projects', { name, description }).then(r => r.data)
export const updateGrouping = (id: string, grouping: Grouping) =>
  api.patch(`/api/projects/${id}/grouping`, grouping).then(r => r.data)
// Steps
export const listSteps = (id: string) =>
  api.get<{ steps: PipelineStep[] }>(`/api/projects/${id}/steps`).then(r => r.data.steps)
export const getStep = (id: string, step: number) =>
  api.get<PipelineStep>(`/api/projects/${id}/steps/${step}`).then(r => r.data)
export const updateStepParams = (id: string, step: number, params: Record<string, unknown>) =>
  api.patch(`/api/projects/${id}/steps/${step}/params`, { params }).then(r => r.data)
export const resetStepParams = (id: string, step: number) =>
  api.post(`/api/projects/${id}/steps/${step}/reset-params`).then(r => r.data)
export const runStep = (id: string, step: number, force = false) =>
  api.post(`/api/projects/${id}/steps/${step}/run`, { force }).then(r => r.data)
export const runProject = (id: string) =>
  api.post(`/api/projects/${id}/run`).then(r => r.data)
export const stepFileUrl = (id: string, step: number, key: string) =>
  `/api/projects/${id}/steps/${step}/files/${key}`
export const recommendParams = (id: string, step: number) =>
  api.get<{ recommendations: Record<string, unknown>; source: string }>(`/api/projects/${id}/steps/${step}/recommend`).then(r => r.data)

// Upload
export const presignUpload = (project_id: string, sample_name: string, filename: string) =>
  api.post<{ upload_url: string; oss_key: string }>('/api/upload/presign', {
    project_id, sample_name, filename, content_type: 'application/octet-stream'
  }).then(r => r.data)

export const uploadComplete = (
  project_id: string, sample_name: string, sample_id: string, oss_key: string
) => api.post('/api/upload/complete', {
  project_id, sample_name, sample_id, oss_key, file_type: 'auto'
}).then(r => r.data)

export const deleteSample = (projectId: string, sampleId: string, resetSteps = false) =>
  api.delete(`/api/projects/${projectId}/samples/${sampleId}`, { params: { reset_steps: resetSteps } }).then(r => r.data)

export type SystemConfig = {
  max_file_size_gb: number
  max_samples_per_project: number
  max_files_per_upload: number
}
export const getSystemConfig = () =>
  api.get<SystemConfig>('/api/admin/config').then(r => r.data)
