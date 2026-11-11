# CAD 独立核验与打印验收

## 数据检查

1. 使用 mcdesign_exchange.py 校验和重放单 JSON。审计必须无错误、无自动修复。
2. `handoff-to-autocad/scripts/rebuild_cad.py --input <单 JSON> --output <新目录> --plot` 默认通过 Recad 独立重读生成的 rebuilt.dxf。服务地址来自 --recad-url 或 XDTRACE_RECAD_URL。
3. cad-geometry.json 逐实体比较位置、解析几何、文字、样式、块定义和矩阵，检查真实 GROUP 成员、图层、线型、字体和图纸设置。
4. cad-topology.json 使用独立读回图元重算导线路径、实例引脚和连接，与单 JSON 重放结果比较。不能只比较图元数量或复用生产者的通过标记。

Recad 的 readback.json 是内部证据，来源为独立读取器。其记录重新分配句柄后得到 cad-readback.dxf，用于验证而非交付；最终文件始终是 result.json 中 dxfSha256 绑定的 rebuilt.dxf。未识别的连接按原图保留，GROUP 本身不表示电气连通。

## 打印

pages[].printSettings 必须有 paperWidthMm、paperHeightMm、window、scaleNumerator、scaleDenominator。图片任务 window 为源图像素坐标 [0,0] 到 [width,height]，保持坐标映射；打印不能通过独立拉伸改变长宽比。图幅由 Agent 判断，PNG 从 300 DPI 起步，像素随实际图幅变化，不为限制像素而降低 DPI。

默认固定黑白及对象纸面线宽策略。字体用随包 Font 资产和原始哈希，不替换缺失字体。Recad 生成 print-plan.json，将输入、资源、字体覆盖、窗口、纸幅、矩阵和 PNG DPI 绑定到成果。cad-plot-check.json 保存计划哈希和 PDF/PNG 哈希，失败不输出通过。

## 图片验收

XDTrace 将原图与 PDF 按同一窗口和比例配准，输出整图对照和原分辨率重叠分块。Agent 实际查看所有分块，检查文字、符号、线条、节点、图框和布局；低分辨率总览不能代替局部检查。像素指标只作诊断，缺字、几何不一致和主要漏识别不能由 Agent 的通过文字覆盖。

验收 JSON 绑定 dxfSha256 和全部 checkedRegions。每次修正生成新核验目录，重新进行独立读取、连接检查、打印和图像验收。成果被改动后原报告失效。最多自动修正两轮的任务调度与协议数据分开；未决拓扑忠实保留可通过图片保真验收，不能为了清零疑点补线。

result.json 的 cadReadback、cadTopologyRecomputed、cadPlot 分别对应真实检查；MCDESIGN 产品导入、GUI、电气仿真保持独立状态。没有执行就记录 not_run。--dxf-only 仅生成离线候选，不能称完整核验。
