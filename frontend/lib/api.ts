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
export type StepProgress = {
  step: number; name: string; status: string
  progress_pct: number; message: string
  started_at?: string; finished_at?: string
}
export type Project = {
  id: string; name: string; description: string
  status: 'pending' | 'running' | 'completed' | 'failed'
  grouping: Grouping | null
  steps: StepProgress[]
  result_url?: string
  error_message?: string
  created_at: string
}

export const listProjects  = () => api.get<Project[]>('/api/projects').then(r => r.data)
export const getProject    = (id: string) => api.get<Project>(`/api/projects/${id}`).then(r => r.data)
export const createProject = (name: string, description = '') =>
  api.post<Project>('/api/projects', { name, description }).then(r => r.data)
export const updateGrouping = (id: string, grouping: Grouping) =>
  api.patch(`/api/projects/${id}/grouping`, grouping).then(r => r.data)
export const runProject = (id: string) =>
  api.post(`/api/projects/${id}/run`).then(r => r.data)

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
