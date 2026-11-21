export interface SectionContent {
  id: 'summary' | 'atlas' | 'clusters' | 'deg' | 'pathway' | 'comm' | 'subtype' | 'appendix'
  titleKey: string
}

export const RESULT_SECTIONS: SectionContent[] = [
  { id: 'summary', titleKey: 'res.s1' },
  { id: 'atlas', titleKey: 'res.s2' },
  { id: 'clusters', titleKey: 'res.s3' },
  { id: 'deg', titleKey: 'res.s4' },
  { id: 'pathway', titleKey: 'res.s5' },
  { id: 'comm', titleKey: 'res.s6' },
  { id: 'subtype', titleKey: 'res.s7' },
  { id: 'appendix', titleKey: 'res.s8' },
]

export interface ReportSubSection {
  id: string
  labelKey: string
  backendStep?: number
}

export interface ReportStep {
  id: `step${number}`
  num: number
  titleKey: string
  descriptionKey?: string
  subSections?: ReportSubSection[]
}

export const REPORT_STEPS: ReportStep[] = [
  { id: 'step1', num: 1, titleKey: 'res.step1', descriptionKey: 'res.step1.desc' },
  { id: 'step2', num: 2, titleKey: 'res.step2', descriptionKey: 'res.step2.desc' },
  { id: 'step3', num: 3, titleKey: 'res.step3', descriptionKey: 'res.step3.desc' },
  { id: 'step4', num: 4, titleKey: 'res.step4', descriptionKey: 'res.step4.desc' },
  { id: 'step5', num: 5, titleKey: 'res.step5', descriptionKey: 'res.step5.desc' },
  { id: 'step6', num: 6, titleKey: 'res.step6', descriptionKey: 'res.step6.desc' },
  {
    id: 'step7',
    num: 7,
    titleKey: 'res.step7',
    descriptionKey: 'res.step7.desc',
    subSections: [
      { id: 'compare', labelKey: 'res.sub.cellchat_compare' },
      { id: 'diff', labelKey: 'res.sub.cellchat_diff' },
      { id: 'pathway', labelKey: 'res.sub.cellchat_pathway' },
      { id: 'bubble', labelKey: 'res.sub.cellchat_bubble' },
    ],
  },
  {
    id: 'step8',
    num: 8,
    titleKey: 'res.step8',
    descriptionKey: 'res.step8.desc',
    subSections: [
      { id: 'deg', labelKey: 'res.sub.deg' },
      { id: 'go', labelKey: 'res.sub.go' },
      { id: 'kegg', labelKey: 'res.sub.kegg' },
      { id: 'gsea', labelKey: 'res.sub.gsea' },
    ],
  },
  {
    id: 'step9',
    num: 9,
    titleKey: 'res.s7',
    descriptionKey: 'res.subtype.desc',
    subSections: [
      { id: 'ec', labelKey: 'res.sub.ec', backendStep: 9 },
      { id: 'lsec', labelKey: 'res.sub.lsec', backendStep: 10 },
      { id: 'mac', labelKey: 'res.sub.macrophage', backendStep: 11 },
    ],
  },
  { id: 'step10', num: 10, titleKey: 'res.step12', descriptionKey: 'res.step12.desc' },
]

export const LEGACY_SECTION_MAP: Record<string, string[]> = {
  summary: ['step1'],
  atlas: ['step2', 'step3', 'step4'],
  clusters: ['step5', 'step6'],
  deg: ['step8'],
  pathway: ['step8'],
  comm: ['step7'],
  subtype: ['step9'],
  appendix: ['step10'],
}
