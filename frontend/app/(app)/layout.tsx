import { TopNav } from '@/components/nav/TopNav'
import { AuthGuard } from '@/components/AuthGuard'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGuard>
      <div className="app workspace">
        <TopNav />
        <main id="workspace-main" className="workspace-main">
          {children}
        </main>
      </div>
    </AuthGuard>
  )
}
