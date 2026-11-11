# MCDESIGN 2.0 单 JSON 生产与接收

这是现有 MCDESIGN 识别协议的增量草案。有效 Schema 在 `assets/mcdesign/schemas`，L0/L1/L2 和新增能力样例在 `assets/mcdesign/samples`。旧任务兼容不属于当前流程。

## 数据权威

- graphicElements 是实际页面图形；graphicDefinitions 是局部可复用图形。objects 的匹配键不覆盖来源外观。
- embeddedSymbolReference 直接复用原符号参考包的 symbols/variants/graphPins，不另造 manifest 协议；选用变体、引脚语义和可复建几何随包携带。
- 本生产与复建流程只接受 Embedded / Unmatched 和内嵌资源；Library 外部查库、external 资源、未解析的定义引脚均阻断。通用 Schema 保留的外部库能力不属于本流程的完整单文件交付约定。
- Unmatched 对象省略匹配键，保留实例 terminals。Observed 端子要有证据，Candidate 不能成为确定连接。无库定义仍可连接，不猜内部短接。
- placement.matrix 为 `[a,b,c,d,tx,ty]`，`x=a*u+c*v+tx; y=b*u+d*v+ty`。origin 等于平移分量，不同时写 scale/rotation/mirrored。对象引脚局部原点为插入点；块矩阵已包含 basePoint 补偿。
- drawingUnit/Uncalibrated 表示未标定。页面 CAD 坐标不再翻 Y，源图片到页面的变换单独保留。
- wires.from 对应 path[0]，to 对应 path[-1]。端点可为 GraphPin、Terminal、Junction、ExternalPort、Open、Unresolved。
- junctions 的 wireId/segmentIndex/parameter 表达内部 T 接；connectionDecisions 表达 Connected/NotConnected/Partitioned/Unresolved。同坐标不自动并网。
- groups 是真实选择组，不暗示电气连通；resources 类型化描述层、线型、字体和图纸设置。assets 按解码字节的 SHA-256 和长度检验。

## 生产者接口

识图时建立 plans/recognition.json，采用标准 2.0 字段。图元引用使用最终 DXF 的 `g-<handle>`，块定义键为 `definition:<block-name>`。句柄只是生产端定位信息，接收端新建映射。

export 从最终 DXF 生成 graphicElements、graphicDefinitions、groups、resources，这四项不能被旧计划覆盖。内嵌符号图元 ID 也要全局唯一。脚本不从距离猜测端子归属，生产者必须保留识图语义和证据。

asset-files.json 是本机导出参数，不属于交换协议，也不交给接收方：

```json
[
  {"assetId":"source-image","path":"C:/job/input/source.png","role":"Source","mediaType":"image/png"},
  {"assetId":"used-svg","path":"C:/job/input/example.svg","role":"SymbolPreview","mediaType":"image/svg+xml"}
]
```

用 source.assetRef、变体 svgAssetRef、证据 assetRefs 引用内嵌资源。manifest、识别记录或日志可以作为 Provenance/Evidence 字节归档；核心图形、对象和连接不能只存在于私有附件。base64 保存原字节，文字重编码不等于字节无损。

export 不覆盖已有目标；旁侧 .validation.json 是本次报告，不是复建必需文件。“单 JSON”指只提供这个 JSON 就能进行数据复建，DWG、PDF、报告仍可另附。

字体通过 resources.textStyles[].fontAssetRef/bigFontAssetRef 关联 Font 资源；export 核对 DXF 样式文件名后保留关联。Recad 接收带哈希的字体字节，不依赖操作系统已安装字体。打印使用明确物理纸幅、窗口、比例以及固定黑白/对象线宽策略。已有 deviceName、mediaName、plotStyleAssetRef 和 PlotStyle 资产作为协议字段保留，但本渲染器不依赖 CAD 设备安装，也不宣称实现任意 CTB/STB。交付数据模型保持 MCDESIGN 2.0；Recad HTTP 请求和内部读回快照不进入核心交换字段。

源图与库只有局部外观差异时，可在项目内创建可追踪外观变体，记录原符号/变体身份、修改说明、图形和不变的引脚关系；不要偷偷修改库或仍以未修改原版的身份交付。缺少可靠语义的组合继续使用 Unmatched + Observed terminals + 真实 GROUP。OCR 候选框若混入端子圆圈、设备框线，要先查看原分辨率裁图再分离；字宽应依据实际字形墨迹宽度，不能把字形的排版前进宽度当作可见宽度。中西文混合商标按字体字形覆盖范围拆分为真实文字，避免依赖未声明的系统字体回退。

## 图元实现与本轮小补充

### CAD 符号属性

文字样式的 `fontFamily`、`fontBold`、`fontItalic` 由已校验的内嵌字体提取，和 `fontFileName` 一起写入 CAD 原生 STYLE 扩展信息，并通过独立读回核对。成果查看端需要安装对应字体；中文文本以 Unicode 保留。

固定绘制和单 JSON 复建共用 `cad_symbol_properties.py`，按对象实例写入以下身份字段。块引用附着隐藏原生 ATTRIB（flags=1），可用 CAD 属性编辑器查看、编辑；对象图元及成员集合与对象一致的 GROUP 保存同一份 `XDTRACE_SYMBOL` XDATA。隐藏属性从对象几何范围中排除，保持图纸和打印外观。

| 语义字段 | CAD 属性标签 | 来源 |
| --- | --- | --- |
| objectId | XDTRACE_OBJECT_ID | objects[].objectId |
| symbolName | XDTRACE_SYMBOL_NAME | 随附符号 symbolName；库外对象取 properties.symbolName，缺省为空 |
| symbolType | XDTRACE_SYMBOL_TYPE | 随附符号 symbolType；库外对象取 objectType |
| libraryName | XDTRACE_LIBRARY_NAME | 随附符号 libraryName，缺省为空 |
| symbolKey | XDTRACE_SYMBOL_KEY | matchedSymbolKey，缺省为空 |
| variantKey | XDTRACE_VARIANT_KEY | matchedVariantKey，缺省为空 |

XDATA 格式为 APPID `XDTRACE_SYMBOL`、1070 版本号 1、连续 1000 字符串块。字符串按 240 个 ASCII 字符分块，拼接后解码得到上述六字段的 JSON，中文以 Unicode 转义保存。身份数据由现有 MCDESIGN 对象和随附符号派生，交换 Schema 保持原样。每个实例独立写入，复用、镜像、旋转和剪切块均保留各自身份。

保存读回、导出及 Recad 独立核验逐项比较属性和 GROUP 元数据。已有属性与语义冲突或读回丢失时检查失败；旧候选缺省属性可在单 JSON 复建时依据语义补齐。外部修改 ATTRIB 后，应同步对应语义。其余自定义 XDATA 和附着属性仍须提供明确映射。

### 图元支持

沿用 Line、PolyLine、Circle、Arc、Ellipse、Text、PropertyText 和已提出的 BlockReference。

- PolyLine 的 bulges/startWidths/endWidths 数量对应分段。为实心箭头补充 `fillMode: Solid`，声明 FilledPolylines 必需能力；仅接受闭合、无 bulge 的直线多边形。普通线不转填充。
- Text/PropertyText 补充 `textLayout: SingleLine|Multiline`；Multiline 要声明 MultilineText。使用 columnWidth、attachmentPoint（1—9，左上到右下按行编号）、lineSpacingFactor、lineSpacingStyle（1至少，2固定）。content 中 `\P` 表示段落，保留原生 TEXT/MTEXT；不支持此文本编码的接收端必须阻断，不能显示控制串。
- style.colorIndex 保存 ACI 1—255；同时存在 color=#RRGGBB 时 RGB 优先。ByLayer/ByBlock 保留继承。lineWeightMm 是纸面毫米，不随模型矩阵缩放。
- 非等比圆/弧保留解析 ELLIPSE。INSERT 可表示正交伸缩/旋转/镜像；剪切用实例派生块，保留业务身份。
- 当前 MCDESIGN DXF 适配器支持单模型页面。布局图元、三维、未解析 XREF、复杂填充孔洞/曲线边界、样条、动态块、数组 INSERT、MTEXT 分栏/背景以及上述符号身份映射之外的 ATTRIB/XDATA 均要求扩展映射；遇到这些明确报错。新增需求应继续补充协议和代码。

单文件自包含规则与适配器能力边界统一由 mcdesign_exchange.validate_or_raise 执行，生产、skill 接收和独立交付包使用同一校验。图层透明度继承、定义层 internalConnections 尚未实现时明确拒绝；实例端子分组仍按现有规则支持。

## 核验与状态

mcdesign_validate.py 检查 Schema、引用、可逆矩阵、端子坐标、内部站点和资源哈希。mcdesign_topology.py 对实际 DXF 重算导线路径覆盖，检查未说明端点、交叉遗漏、重叠、T 接和分区连接；只有显式节点/端子/判定合并网络。Unknown 元件内部不短接，接头内部未知单列问题。

读取器验证后新建数据库，读回保存 DXF，再由独立 Recad 服务读取实际交付文件。逐项记录几何、资源、GROUP、连接；语义不全时交付可编辑候选并记录 partial，不靠放大容差通过。

MCDESIGN 产品端仍需实现和真实联调。`mcdesignRuntimeImport: not_run` 保留到应用端确实测试通过。小样例仅证明覆盖行为，图片全流程另核验识图遗漏、文字、选库和CAD 服务出图；正式报告必须列出实际图片哈希、命令、通过/失败项及未覆盖功能。

独立核验报告为 cad-geometry.json、cad-topology.json、cad-readback/readback.json，result.json 的 cadReadback/cadTopologyRecomputed/cadPlot 分别记录结果。交换协议已有 completeness.nativeVerification 不被改名，也不从本地 Recad 检查推断 MCDESIGN 产品端或 AutoCAD 的验证状态。
