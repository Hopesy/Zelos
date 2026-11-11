# CAD 转图与大图复核

适用于 XDTrace 已将模型空间打印为 PDF、再转为 PNG 的任务。此阶段仍按图片识别，输出图层、颜色、线型和符号使用既有标准。原 CAD 的字体、依赖和打印范围检查属于输入渲染，不能据此直接复制其设备、接线或图层语义。

## 图幅与清晰度

300 DPI 是物理打印尺寸的采样密度：像素约等于毫米数 / 25.4 × DPI。保留已确定的纸幅和比例，图幅越大像素越多，不把所有输入先缩成 A3 或固定像素。单位与打印设置均不明确时，应补充打印参数，不能猜成毫米。资源超限应明确报告，不能降低 DPI 后冒充原分辨率。

整图缩略图只用于定位。识别和验收使用原分辨率重叠分块，记录 sourceBounds 和 sourceScale=1；按图幅增加分块数量。跨块符号、端子、文字和导线要利用重叠区域消重与核对，不能在切片边界截断对象。

## XDTrace 独立节点候选

后端固定脚本 `scripts/recognition_input.py` 在模型建立前对 PNG 扫描，生成 `cad-input/review/scan.json` 及原分辨率分块。只读这些输入；不要修改或重生成扫描来消除未决候选。

扫描提出长线正交接近、分支/交叉和线旁小环候选，不等于 CO、TLRU、TLRO、TOUL、TOUR 的分类，也不保证找全。先逐块查看所有像素内容，再结合完整 ConnectionSymbol 库和引脚判断；另行补充扫描未发现的节点。

把所有 `image-*` 候选合并到 `plans/connection-symbol-review.json`，与模型候选并存：

- 保留 candidateId 与 kind="ImageCandidate"，补上当前页面的 pageId；原样复制 sourceRegion 到 evidence.sourceRegion。不要用独立图像候选替换模型生成的 RightAngleCorner/Branch 候选，两类记录各自保留。
- pixelPosition 是原图坐标，用当前 sourceToPageMatrix 转成页面 position，不能重复翻转 Y。
- 用 Materialized、WireBend 或 NonSymbol 和局部证据作决定；Materialized 引用真实连接符对象及其图形，误检应有依据地排除，不能为通过检查硬放符号。

逐块复核后写 `plans/source-image-review.json`：

```json
{"format":"XDTrace.SourceImageReview/1","sourceSha256":"原始PNG文件SHA256","scanSha256":"scan.json文件SHA256","checkedTileIds":["实际查看的所有分块ID"]}
```

后端检查扫描与原图绑定、全部分块、每个独立候选及其原图位置；后续既有连接符检查继续验证对象、图形和引脚。只核对已建数据、只看缩略图或只填写完整 ID 列表都不构成实际图像复核。

输入转图质量、源图识别质量和 JSON 独立复建是三项不同证据。输入丢字、缺外部图片或遮罩被改黑时，应先修复转图，不能让识别补猜被丢弃的内容。

Recad 能力版本 13 补齐 DXF/DWG 阵列块入口、旋转但不随自身缩放改变的间距、重复属性、读回类型标记和正负 Z 平面单行文字；保留此前 R12、扩展 BigFont 负基点和旧分栏子 GROUP 修复。服务 `/ready` 检查固定依赖、解码器哈希、资源清单及 PDF/PNG 小样；它不代替当前图纸的字体覆盖和外观核验。嵌套扩展字体仍明确拒绝。实际能力以服务报告和本次图纸核验为准。这属于源 CAD 转图，识别仍只读 PNG，不把原生 ATTRIB 或其分栏程序塞入 MCDESIGN 语义。未解析 XREF、特殊竖排及未支持字体组合仍应由转换服务明确报告。
