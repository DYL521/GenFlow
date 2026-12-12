'use client'
import { useCallback, useEffect, useState } from 'react'
import { Copy, Link2, Trash2, X } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import {
  apiErrorMessage,
  createShareLink,
  listShareLinks,
  revokeShareLink,
  type ShareLinkItem,
} from '@/lib/api'
import { toastBus } from '@/lib/toast-bus'

interface ShareReviewModalProps {
  projectId: string
  open: boolean
  lang: 'zh' | 'en'
  onClose: () => void
}

export function ShareReviewModal({ projectId, open, lang, onClose }: ShareReviewModalProps) {
  const zh = lang === 'zh'
  const [items, setItems] = useState<ShareLinkItem[]>([])
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [label, setLabel] = useState('')
  const [expiresDays, setExpiresDays] = useState(14)
  const [freshUrl, setFreshUrl] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const res = await listShareLinks(projectId)
      setItems(res.items ?? [])
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, zh ? '加载分享链接失败' : 'Failed to load share links') })
    } finally {
      setLoading(false)
    }
  }, [projectId, zh])

  useEffect(() => {
    if (open) {
      setFreshUrl(null)
      void refresh()
    }
  }, [open, refresh])

  if (!open) return null

  const handleCreate = async () => {
    setCreating(true)
    try {
      const created = await createShareLink(projectId, {
        label: label.trim() || (zh ? '审稿人只读链接' : 'Reviewer read-only link'),
        expires_days: expiresDays,
      })
      const origin = typeof window !== 'undefined' ? window.location.origin : ''
      const url = `${origin}${created.share_path ?? `/share/${created.token ?? ''}`}`
      setFreshUrl(url)
      setLabel('')
      await refresh()
      toastBus.emit({ type: 'success', message: zh ? '已生成只读审稿链接，请立即复制保存。' : 'Read-only review link created.' })
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, zh ? '创建失败' : 'Failed to create share link') })
    } finally {
      setCreating(false)
    }
  }

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toastBus.emit({ type: 'success', message: zh ? '已复制到剪贴板' : 'Copied to clipboard' })
    } catch {
      toastBus.emit({ type: 'error', message: zh ? '复制失败，请手动选中复制' : 'Copy failed' })
    }
  }

  const handleRevoke = async (shareId: string) => {
    try {
      await revokeShareLink(projectId, shareId)
      await refresh()
      toastBus.emit({ type: 'success', message: zh ? '已撤销该分享链接' : 'Share link revoked' })
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, zh ? '撤销失败' : 'Failed to revoke') })
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={zh ? '审稿人只读分享链接' : 'Shareable read-only review link'}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.55)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: '100%', maxWidth: 560, borderRadius: 14, padding: 20,
          background: 'var(--bg-0, #fff)', color: 'var(--ink-0, #0f172a)',
          border: '1px solid var(--line-2, #e2e8f0)', boxShadow: '0 20px 50px rgba(0,0,0,0.22)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Link2 size={16} />
            {zh ? '分享审稿只读链接' : 'Shareable read-only review link'}
          </h3>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}>
            <X size={18} />
          </button>
        </div>
        <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--ink-2, #64748b)' }}>
          {zh
            ? '允许期刊审稿人或合作者免登录只读浏览本报告并下载带 SHA-256 清单的归档包；链接可随时撤销。'
            : 'Let reviewers or collaborators browse this report read-only and download the SHA-256 verified archive without signing in. Revoke anytime.'}
        </p>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={zh ? '备注（如：Nature Reviewer #2）' : 'Label (e.g. Nature Reviewer #2)'}
            style={{
              flex: '1 1 220px', padding: '7px 10px', borderRadius: 8, fontSize: 13,
              border: '1px solid var(--line-2, #cbd5e1)', background: 'var(--bg-1, #f8fafc)', color: 'inherit',
            }}
          />
          <select
            value={expiresDays}
            onChange={(e) => setExpiresDays(Number(e.target.value))}
            style={{
              padding: '7px 10px', borderRadius: 8, fontSize: 13,
              border: '1px solid var(--line-2, #cbd5e1)', background: 'var(--bg-1, #f8fafc)', color: 'inherit',
            }}
          >
            <option value={7}>{zh ? '7 天有效' : '7 days'}</option>
            <option value={14}>{zh ? '14 天有效' : '14 days'}</option>
            <option value={30}>{zh ? '30 天有效' : '30 days'}</option>
            <option value={90}>{zh ? '90 天有效' : '90 days'}</option>
          </select>
          <Button onClick={handleCreate} loading={creating}>
            {zh ? '生成链接' : 'Create link'}
          </Button>
        </div>

        {freshUrl && (
          <div
            style={{
              padding: 12, borderRadius: 10, marginBottom: 14,
              background: 'var(--bg-1, #f1f5f9)', border: '1px solid var(--stain-indigo, #6366f1)',
            }}
          >
            <div style={{ fontSize: 12, marginBottom: 6, fontWeight: 600 }}>
              {zh ? '新链接（明文仅展示一次，请立即复制）：' : 'New link (shown once — copy now):'}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                readOnly
                value={freshUrl}
                style={{
                  flex: 1, padding: '6px 8px', borderRadius: 6, fontSize: 12, fontFamily: 'monospace',
                  border: '1px solid var(--line-2, #cbd5e1)', background: 'var(--bg-0, #fff)', color: 'inherit',
                }}
              />
              <Button variant="outline" leading={<Copy size={13} />} onClick={() => handleCopy(freshUrl)}>
                {zh ? '复制' : 'Copy'}
              </Button>
            </div>
          </div>
        )}

        <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8, color: 'var(--ink-2, #64748b)' }}>
          {zh ? `已有分享链接（${items.length}）` : `Existing links (${items.length})`}
        </div>
        {loading ? (
          <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>{zh ? '加载中…' : 'Loading…'}</div>
        ) : items.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>{zh ? '暂无分享链接。' : 'No share links yet.'}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 240, overflowY: 'auto' }}>
            {items.map((item) => (
              <div
                key={item.id}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                  padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line-2, #e2e8f0)',
                  opacity: item.active ? 1 : 0.55,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    {item.label}{' '}
                    <code style={{ fontSize: 11, fontWeight: 400 }}>{item.token_prefix}…</code>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-2, #64748b)' }}>
                    {item.revoked
                      ? (zh ? '已撤销' : 'Revoked')
                      : item.active
                        ? `${zh ? '到期' : 'Expires'}: ${item.expires_at.slice(0, 10)}`
                        : (zh ? '已过期' : 'Expired')}
                    {' · '}
                    {zh ? `访问 ${item.access_count} 次` : `${item.access_count} views`}
                  </div>
                </div>
                {item.active && (
                  <Button variant="ghost" leading={<Trash2 size={13} />} onClick={() => handleRevoke(item.id)}>
                    {zh ? '撤销' : 'Revoke'}
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
