import type { Metadata, Viewport } from 'next'
import { Providers } from './providers'
import { SpecimenBg } from '@/components/brand/SpecimenBg'
import './globals.css'

export const metadata: Metadata = { title: 'GenFlow — 单细胞分析平台' }

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
}

const themeInitScript = `(function(){try{
  var m=localStorage.getItem('gf.theme')||'system';
  var t=m==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):m;
  document.documentElement.dataset.theme=t;
  var l=localStorage.getItem('gf.lang');
  if(l==='en'||l==='zh') document.documentElement.lang=l==='zh'?'zh-CN':'en';
}catch(e){}})();`

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <Providers>
          <SpecimenBg />
          {children}
        </Providers>
      </body>
    </html>
  )
}
