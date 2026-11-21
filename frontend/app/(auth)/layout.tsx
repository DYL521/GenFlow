import { SpecimenBg } from '@/components/brand/SpecimenBg'

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SpecimenBg />
      <div style={{ position: 'relative', zIndex: 1, minHeight: '100vh' }}>{children}</div>
    </>
  )
}
