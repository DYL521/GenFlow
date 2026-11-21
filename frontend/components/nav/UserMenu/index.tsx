'use client'
import { useRouter } from 'next/navigation'
import { DropdownMenu } from '@/components/primitives/DropdownMenu'
import { useT } from '@/lib/i18n'
import { authLogout } from '@/lib/api'
import styles from './styles.module.css'

export function UserMenu({ initial = 'U' }: { initial?: string }) {
  const t = useT()
  const router = useRouter()
  return (
    <DropdownMenu
      placement="bottom-end"
      trigger={
        <button type="button" className={styles.trigger} aria-label="account">
          {initial}
        </button>
      }
      items={[
        { key: 'profile', label: t('nav.profile'), onClick: () => router.push('/profile') },
        { key: 'div1', label: '', divider: true },
        { key: 'logout', label: t('nav.logout'), danger: true, onClick: () => authLogout() },
      ]}
    />
  )
}
