'use client'
import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { toastBus, type ToastEmit } from '@/lib/toast-bus'
import styles from './styles.module.css'

interface Toast extends ToastEmit {
  id: number
}

interface Ctx {
  push: (t: ToastEmit) => void
}

const ToastCtx = createContext<Ctx>({ push: () => {} })

let nextId = 1

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const [mounted, setMounted] = useState(false)

  useEffect(() => { setMounted(true) }, [])

  const push = useCallback((t: ToastEmit) => {
    const id = nextId++
    setItems((arr) => [...arr, { ...t, id }])
    const duration = t.duration ?? 3200
    window.setTimeout(() => {
      setItems((arr) => arr.filter((x) => x.id !== id))
    }, duration)
  }, [])

  useEffect(() => toastBus.on(push), [push])

  return (
    <ToastCtx.Provider value={{ push }}>
      {children}
      {mounted &&
        createPortal(
          <div className={styles.stack} aria-live="polite">
            {items.map((t) => (
              <div key={t.id} className={`${styles.toast} ${styles[t.type]}`} role="status">
                {t.message}
              </div>
            ))}
          </div>,
          document.body
        )}
    </ToastCtx.Provider>
  )
}

export const useToast = () => useContext(ToastCtx)
