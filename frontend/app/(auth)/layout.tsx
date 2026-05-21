export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <div style={{ position: 'relative', zIndex: 1, minHeight: '100vh' }}>{children}</div>
}
