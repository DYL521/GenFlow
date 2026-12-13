# 06 · 对标证据与取舍

访问日期为 2026-12-13。依据公开说明、示例界面及规范做定性对照，没有登录竞品账号或测量跨产品操作时间。引用范围限于链接可验证的功能。

| 参考 | 观察与借鉴 | GenFlow 取舍 |
|---|---|---|
| [CZ CELLxGENE Discover](https://cellxgene.cziscience.com/) | 数据发现与单个数据集的探索有清楚入口 | 工作台先识别项目及范围，进入报告后再进入证据 |
| [CELLxGENE Explorer 与数据产品](https://cellxgene.cziscience.com/docs/01__CellxGene) | 交互探索围绕所选数据集展开 | 将当前研究及选择范围固定在图表附近，避免把局部结果读成全局 |
| [10x Loupe Browser 导航](https://www.10xgenomics.com/support/software/loupe-browser/latest/tutorials/lb-sc-interface-and-navigation) | 类别、图中颜色及列表相互对应 | 注释复核时让当前项、图例与证据同步标识，手机采用详情抽屉 |
| [Broad Single Cell Portal](https://singlecell.broadinstitute.org/single_cell/features/2024-01-04-filter-plotted-cells-for-a-deeper-dive-into-study-data) | 图中数据可按条件缩小范围 | 让过滤范围、恢复全部及导出边界始终可见 |
| [UCSC Cell Browser 示例](https://cells.ucsc.edu/?ds=hydractinia) | 注释、基因、布局、元数据筛选均有具名入口 | 保留分析师可见的入口，首屏无需堆放全部工具 |
| [GraphPad Prism 项目结构](https://graphpad.com/guides/prism/latest/user-guide/how_to_begin.htm) | 表、分析、结果、图和版面保留联系 | 建立从图到表再到运行的可返回路径，过期数据明确标记 |
| [Nature 图件规范](https://research-figure-guide.nature.com/figures/preparing-figures-our-specifications/) | 文字、图例、颜色和最终尺寸影响可读性 | 增加最终尺寸预览、非颜色标记和导出核查，避免仅以 DPI 描述质量 |
| [Cell Press 图形摘要指南](https://crosstalk.cell.com/hubfs/Files/GA_guide.pdf) | 单一视觉焦点便于识别中心信息 | 仅借鉴概览层级，不将图形摘要要求套用到每个结果页 |
| [WCAG 2.2](https://www.w3.org/TR/WCAG22/) | 1.4.1、1.4.3、1.4.4、1.4.10、2.4.7、2.4.11、2.5.8 涵盖颜色、对比、放大、重排、焦点和目标大小 | 普通文字目标 4.5:1，大字 3:1；24px 最低目标需结合例外判断。另设 44px 高频触控目标 |
| [Nielsen Norman Group 可用性启发式](https://media.nngroup.com/media/articles/attachments/Heuristic_Summary1_A4_compressed.pdf) | 系统状态、撤销、预防错误、从错误恢复 | 优先处理保存与启动分开的状态、批量操作和失效数据 |
| [EQUATOR 的 STROBE 清单](https://equator-network.org/reporting-guidelines/strobe/strobe-checklist.html) | 观察研究报告关注纳入对象、缺失及结果解释 | 借鉴流转数量和缺失说明。不能据此认定本软件符合某类医学研究报告规范 |

设计原则按优先级排列。先保证信息真实、来源清楚和分享范围可预期；再缩短证据定位路径；最后优化视觉一致性。竞品存在某项功能本身不构成新增功能的理由。
