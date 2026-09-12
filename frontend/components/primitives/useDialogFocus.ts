'use client'
import { useEffect, useRef } from 'react'

const dialogs: HTMLElement[] = []
let previousOverflow = ''

export function useDialogFocus(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const previous = document.activeElement as HTMLElement | null
    if (!dialogs.length) {
      previousOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    dialogs.push(dialog)
    const controls = () => Array.from(dialog.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]'
    )).filter(e => e.getClientRects().length > 0)
    ;(controls()[0] ?? dialog).focus()
    const onKey = (e: KeyboardEvent) => {
      if (dialogs[dialogs.length - 1] !== dialog) return
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); return }
      if (e.key !== 'Tab') return
      const targets = controls()
      const first = targets[0] ?? dialog
      const last = targets[targets.length - 1] ?? dialog
      if (!dialog.contains(document.activeElement) || document.activeElement === dialog ||
        (!e.shiftKey && document.activeElement === last) || (e.shiftKey && document.activeElement === first)) {
        e.preventDefault(); (e.shiftKey ? last : first).focus()
      }
    }
    const onFocus = (e: FocusEvent) => {
      if (dialogs[dialogs.length - 1] === dialog && !dialog.contains(e.target as Node)) (controls()[0] ?? dialog).focus()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('focusin', onFocus)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('focusin', onFocus)
      const wasTop = dialogs[dialogs.length - 1] === dialog
      const index = dialogs.indexOf(dialog)
      if (index >= 0) dialogs.splice(index, 1)
      if (!dialogs.length) document.body.style.overflow = previousOverflow
      if (wasTop && previous?.isConnected) previous.focus()
    }
  }, [open])
  return ref
}
