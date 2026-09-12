import { TopNav } from '@/components/nav/TopNav'
import { AuthGuard } from '@/components/AuthGuard'
import { SpecimenBg } from '@/components/brand/SpecimenBg'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGuard>
      <SpecimenBg />
      <div className="app" style={{ position: 'relative', zIndex: 1 }}>
        <TopNav />
        <main style={{ padding: '38px clamp(16px, 3vw, 40px) 90px', maxWidth: 1280, margin: '0 auto', width: '100%', minWidth: 0 }}>
          {children}
        </main>
      </div>
    </AuthGuard>
  )
}
