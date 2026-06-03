import { TopNav } from '@/components/nav/TopNav'
import { AuthGuard } from '@/components/AuthGuard'
import { SpecimenBg } from '@/components/brand/SpecimenBg'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGuard>
      <SpecimenBg />
      <div className="app" style={{ position: 'relative', zIndex: 1 }}>
        <TopNav />
        <main style={{ padding: 'var(--s-7) var(--s-6)', maxWidth: 1320, margin: '0 auto', width: '100%' }}>
          {children}
        </main>
      </div>
    </AuthGuard>
  )
}
