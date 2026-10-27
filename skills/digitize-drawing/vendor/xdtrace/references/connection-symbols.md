# 连接符识别与覆盖核验

连接符是独立的识别类别。只重建外观并通过导线拓扑检查，不能证明 CO、T 接、跨线和其他连接符已对象化。

## 源图识别

1. 从任务 input/symbol-library 的 manifest 枚举全部 `symbolType.code=ConnectionSymbol`，不使用固定符号白名单。脚本 `mcdesign_connections.catalog` 返回家族、精确键、全部变体和引脚。名字相似的 TLRO 与 TLRO_1 不是同一定义。
2. 结合源图中心线、端点、斜接、圆点、跨线弧提出候选；同时扫描现有导线的直角拐弯和 junction，避免在画线阶段吞掉连接符。运行 `python <skill>/scripts/mcdesign_connections.py --input <识别JSON> --library <任务/input/symbol-library> --output <新候选文件>` 可生成待复核草稿。它只检查已建数据，不能代替整张原图的搜索，也不是自动图像分类器。
3. 原分辨率裁图核对每个候选的外形、邻接方向、端子数量及电气含义，再联合引脚位置拟合完整仿射矩阵。普通导线弯折可判为 WireBend，装饰线可判 NonSymbol，并记录源图证据；不能为了满足数量硬放符号。没有适用库定义时，使用 Unmatched 的 ConnectionSymbol、独立原生图形／GROUP、观察端子及证据。
   XDTrace CAD 转图任务还提供建模前的原图独立候选，必须与模型候选合并复核，见 [CAD 转图与大图复核](cad-image-input.md)。扫描候选不是符号分类；完整分块检查仍要补查候选之外的原图。
4. 匹配对象用 Embedded 和精确 symbolKey/variantKey；复制全部 graphPins，实例 terminals 逐一对应 GraphPin.Order。TLRU A/B 的 6 个引脚只有 3 个位置，仍是 6 个身份。保留 connectToOrders，不能按坐标去重，也不能据此未经复核地猜实例内部网络。
5. 连接符拥有自己的图形，导线在真实端子处分段、去掉已由符号表示的线段。明确 instance internalConnections；跨线符号可能有多个隔离组，同坐标不自动短接。库外观不完全适用时使用已有项目外观变体机制，注明原始定义与修改依据，保持原库不变。

## 可复查证据与交付

`plans/connection-symbol-review.json` 是识别质量证据，不改变 MCDESIGN 核心字段。记录脚本定义的 format、源图 SHA、完整库目录摘要、finalModelDigest 和候选列表。每行保留 candidateId/kind/pageId/position；Materialized 决策给出 objectRefs，WireBend/NonSymbol 给出排除依据；所有决策提供 evidence.note 与原图像素坐标 sourceRegion。

记录原始候选，完成对象化后用 `model_digest` 更新最终模型摘要。不要在修复后用空候选重新生成证据以抹掉漏识别历史。每个连接符都要有对应源图区域；同一个复杂连接符可以覆盖多个候选。

XDTrace 在导出前后检查此证据，并作为普通 Evidence asset 内嵌，provenance.connectionSymbolReviewAssetRef 仅指向证据。缺证据、遗留未复核节点、实际图形不覆盖候选、模型改变后复用旧证据均不能通过。完整库摘要在生产端核对；只凭 JSON 的接收端检查自包含定义、全部引脚、模型摘要和实际图形覆盖，不依赖外部库。通用 MCDESIGN 接收算法不要求任意第三方数据都附带此生产证据。

覆盖检查仅证明已复核候选已落实。另行核对整图和原分辨率局部；数据复建一致、原生 AUDIT 通过都不能替代源图识别完整性。
