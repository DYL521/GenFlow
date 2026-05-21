export type ToastType = 'success' | 'error' | 'info' | 'warning'
export interface ToastEmit {
  type: ToastType
  message: string
  duration?: number
}

type Listener = (t: ToastEmit) => void
const listeners = new Set<Listener>()

export const toastBus = {
  emit(t: ToastEmit) {
    listeners.forEach((l) => l(t))
  },
  on(l: Listener) {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
}
