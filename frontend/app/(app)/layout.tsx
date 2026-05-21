import { TopNav } from '@/components/nav/TopNav'
import { AuthGuard } from '@/components/AuthGuard'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGuard>
      <div className="app" style={{ position: 'relative', zIndex: 1 }}>
        <TopNav />
        <main style={{ padding: 'var(--s-7) var(--s-6)', maxWidth: 1320, margin: '0 auto', width: '100%' }}>
          {children}
        </main>
      </div>
    </AuthGuard>
  )
}
