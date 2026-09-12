'use client'
import { Button } from '@/components/primitives/Button'
import { useLang } from '@/lib/i18n'
import styles from './styles.module.css'

export default function QCPage() {
  const { lang } = useLang()
  return <div className={styles.page}>
    <h1>{lang === 'zh' ? 'QC 预览暂不可用' : 'QC preview is not available yet'}</h1>
    <div className={styles.card} role="status">
      <p>{lang === 'zh' ? '分析前的真实样本分布预览尚未接通。你可以在配置页设置 QC 阈值，运行质控后查看真实分布和保留率。' : 'Pre-run distributions are not available yet. Set QC thresholds in configuration and view real distributions and retention after QC runs.'}</p>
      <p>{lang === 'zh' ? '此页面不会使用演示数据估算你的样本，也不会修改分析参数。' : 'This page does not estimate your samples from demo data or change analysis parameters.'}</p>
      <Button href="/new">{lang === 'zh' ? '返回配置' : 'Back to configuration'}</Button>
    </div>
  </div>
}
