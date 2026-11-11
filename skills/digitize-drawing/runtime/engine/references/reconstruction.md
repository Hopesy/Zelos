# 原图、文字、标准符号和原生几何

当前交换计划以 [MCDESIGN 2.0](mcdesign-exchange.md) 为准；下文原生建模方法仍适用，旧 joint/handle 辅助脚本不构成交换格式。

## 计划先表达语义，再生成图元

输出计划放任务 `plans/`，至少记录原图哈希/尺寸、像素坐标约定、文字内容及框、符号身份/位置/尺度/方向、库版本/哈希、导线端点/拓扑节点、图层分配、打印比例。图纸上的设备框/说明表格不应因为包含长直线就归为电气连接。

统一约定：数组第 i 列覆盖 `[i,i+1]`，像素中心 `i+0.5`；图像原点左上，CAD 原点左下。用 `cad=(x,H-y)` 转换已经按连续像素坐标表示的点。不要对 OCR 框边界、圆心和中心线不加区分地统一加 0.5；先确认它们当前表示的是像素索引还是连续坐标。

初始任务目录由 `prepare_job.py` 创建：input 为不可变输入；plans 为可审阅定位/连接计划；candidate 为唯一的离线候选图目录；cad 为独立读取及打印证据；review 为预览及误差；delivery 为验收后的正式输出。不要再创建或扫描旧的 `candidates/` 目录，避免被下游收集器误认为第二套输出。

## 文字

文字识别默认使用本地 RapidOCR（PP-OCRv4）+ ONNX Runtime，并由代理自动复核。模型、分块与坐标回写、误检处理及旧流程边界见 [文字识别方案](text-recognition.md)。

OCR 用于提案，由代理结合原图自动校对中文、数字、端子号、页码、极性和单位；保留置信度和原框。所有文字必须创建为原生 TEXT/MTEXT，有属性需求时可用 ATTRIB，不得使用字形轮廓多段线、HATCH、散线、图片或炸开文字替代。以实际字体度量计算基线/字高/宽度因子，避免把墨迹包围框左上当 TEXT 插入点。混合字号可拆多个 TEXT，记录标签与实体的关系。此要求也适用于符号内文字和企业标志中的可读文字；库 SVG 中已转为路径的文字需在任务副本内恢复为文字，不修改源库。不能为提高像素相似度牺牲文字可编辑性。

字体须从明确提供的资源读取，记录文件哈希并内嵌到交换 JSON；缺字体或缺字时阻断，不搜索 CAD 安装目录或静默替换字体。TTC 集合应先明确选择字面并提取为独立 TTF/OTF 资产，再生成协议中的字体引用；不能猜测集合中的字面。核对 PDF 字形和源图外观。全部文字默认 Sys_SymbolAttribute；图层名不自动把 TEXT 转成 ATTRIB。用户要可绑定属性时再按属性块规则创建。

## 库符号

必须先在任务 `input/symbol-library` 的 manifest 中搜索 code/componentType/变体，文件范围和哈希以 `input/library_snapshot.json` 为准，再扩展到相关类别，优先复用标准化定义；读取候选 manifest，检查 insertionOrigin、bounds、coordinateSystem、每个 pin 的坐标、方向、顺序、逻辑映射。实际对比 SVG 与原图局部；抗锯齿、打印粗度、轻微比例差不构成弃用标准符号的理由。相似候选需同时满足可见结构和电气含义/引脚关系，不能以最近外观分数强行替换不同器件。A-H 字母不是通用方向编码。以选定的 `(symbol,variant)` 创建 BLOCK/INSERT；同定义复用块，不重新自绘一份相同符号。

使用相关系数或相关性模板匹配时，先读 [模板匹配的前景与几何筛选](template-matching.md)。高分只用于提出候选；必须联合检查模板前景覆盖率、目标前景覆盖率、精修后的局部几何精度，以及变体间的前景非重叠筛选，避免白背景或局部直线形成接近 1.0 的错误匹配。

McDesign SVG 有累计 transform 和 `data-pin-nodes` 隐藏节点。设内容累计矩阵为 M，隐藏 pin 组累计矩阵为 P，可见几何转到 manifest 局部 CAD 的矩阵为 `inverse(P) @ M`。必须先确认该文件确实使用这套约定；不要用 viewBox 居中代替 insertionOrigin，也不要把 SVG 已有 Y 翻转再翻转一次。

转换 SVG 时按实际有效的 fill/stroke、继承样式和变换处理：

- line → LINE；polyline → 零宽 LWPOLYLINE；circle → CIRCLE；圆弧 → ARC 或带 bulge 的多段线。
- 圆形判断使用 `scripts/svg_geometry.py` 的 `circle_geometry` / `add_round_entity`，对完整局部变换做 SVD，兼顾剪切、镜像、相对轴差和绝对径向误差。导出矩阵的微小非等比舍入可保留为 CIRCLE；真实椭圆输出 ELLIPSE，不能因浮点严格相等失败就把圆离散成折线。具体阈值与数据修复入口见 [SVG 精度与引脚一致性](svg-precision.md)。Bezier 等使用 SPLINE，或记录公差的近似。
- 普通 stroke 不 buffer 成填充；stroke-width 与 CAD 线宽管理分离。只有实心箭头等 fill 保留 HATCH/SOLID。
- dasharray、文字和复杂 CSS/clip/use 需要解析或显式复核。不能把只支持直线路径的脚本称为通用 SVG 转换器。
- 源可见端点可能与 manifest pin 有细小误差，先在局部 CAD 空间测量；普通重建在输出副本修正并记录。用户明确要求维护符号库时，先备份并验证候选，再同步授权的正式库及哈希索引。超容差差异、开口插口的虚拟接触点及不支持的路径应单列，不能用加粗或放大容差冒充一致。

由符号多个引脚与导线中心线共同求平移、旋转和尺度；有非等比证据时使用完整仿射矩阵。镜像先由图像确定，并保留 pin 对应；本包 `cad_ops.py fit` 不自动允许镜像。短尾是符号内部线还是外部引脚，要依原库语义判断，例如 DCP 右尾并不等于外部 pin。

生成时使用 [固定绘制工具](drawing-tools.md) 的 `Drawing.symbol()`、`text()` / `text_box()`、`wire()` 与 `save()`。任务脚本只组装已校对的本图参数，不再实现 `convert_selected_svg`、字体度量或通用实体映射。真实能力缺口按工具说明提供有证据的局部外观扩展；库快照保持只读。

库符号采用 BLOCK/INSERT；无适用库定义的符号调用 `Drawing.group()`。普通外部导线保持独立可编辑实体。候选生成后，工具提取真实句柄并登记内嵌定义、字体、库文件资产和语义；固定后端继续导出及复建。

## 无合适库符号时创建 CAD GROUP

候选库搜索和比较由代理自动完成。记录 `library_search` 的类别范围、候选 `(symbol,variant)`、排除理由及原图框；不能因脚本暂不支持某个 SVG 就跳过适用库定义。确认无合适候选后，按图片创建 LINE、零宽 LWPOLYLINE、CIRCLE、ARC 等原生图元；仅真正实心部分使用填充，文字仍为 TEXT/MTEXT。随后创建真正的命名 GROUP，例如 `IMG_SYMBOL_S083`，保留整体选择和成员编辑能力。

使用 `Drawing.group(object_id, elements, reason=证据, terminals=端子)` 创建真正命名 GROUP，图元使用协议现有类型。无需任务重新操作组字典、登记句柄；工具保存时完成映射，Recad 仍需独立核验。

创建前核对组名唯一、成员存在且不重复、同属模型空间，并排除外部导线和其他符号。保存后由 Recad 独立读取 GROUP 字典及成员句柄核验。创建组不等于完成识别或选库。

GROUP 自身不承载图层；其几何成员放 `Sys_Symbol`，蓝色且 ByLayer；文字成员放 `Sys_SymbolAttribute`。库块中无文字的几何使用 0 层 + ByLayer，符号内文字仍放 `Sys_SymbolAttribute`，不要被通用块归零操作改回符号层。外部导线、短接线、设备框不能混进符号 GROUP。不要将整个图纸组成一个组，或仅同层、同色/同名就视为分组。交互整组选取需要 PICKSTYLE 的组选择位为 1；该设置属于当前宿主使用偏好，数据库验收以真实 GROUP 对象及成员为准。

计划中为每个符号保存 `creation_mode=library_insert` 或 `native_group`。库实例保存 manifest/SVG 哈希、变体、INSERT 句柄；组实例保存 `fallback_reason=no_suitable_library_symbol`、候选排除依据、组名/句柄、成员句柄和连接锚点。GROUP 没有 INSERT 矩阵，连接校验须引用成员实际端点/几何，不能传给 `cad_ops.resolve` 的 INSERT pin 模式。先使用固定工具和已有核验；仅真正能力缺口才编写局部补充，不转交用户。

GROUP 兜底满足用户本次要求，是正常完成路径；只要其几何、真实文字、接线、分层、独立重读和打印比对通过，不因未命中库单独记为失败。报告按图中实例总数列出 `library_insert_count`、`native_group_count`、`unresolved_count` 及每个兜底原因；标准化率为库实例数/全部已识别电气符号实例数，不以变体数量或图元数量代替。

## 导线与框

从原图去除已确认的文字/符号像素，灰度剖面估计主线亚像素中心；水平/竖线可用形态学开运算作候选，斜线可用拟合，但不要直接把整数阈值轮廓边缘当线心。擦除区域会截断线，应通过节点计划恢复；不能保留以掩膜边缘为电气端点的假设。

交叉、T 接、跨线跳线、短路桥和圆点须按图像判别。相邻导线的几何距离小不意味着同网；创建连接约束时附图像依据、候选与置信度，歧义单列。中心线独立抽取只是候选阶段，不是最终连接结果。

## 图层计划 JSON

`cad_ops.py layers` 使用已经确定的句柄和层名，不自动推断类别。`lineweight` 单位是百分之一毫米，数值需按纸幅/比例选择；下例只是示例值：

```json
{
  "layers": {
    "Sys_Symbol": {"color": 5, "lineweight": 25},
    "Sys_Connection": {"color": 1, "lineweight": 25},
    "Sys_SymbolAttribute": {"color": 7, "lineweight": 18},
    "Sys_Device": {"color": 7, "lineweight": 25},
    "FRAME": {"color": 7, "lineweight": 50}
  },
  "assignments": {"AB": "Sys_Symbol", "AC": "Sys_Connection"},
  "symbol_blocks": ["LIB_X2_B"]
}
```

调用：`python cad_ops.py layers --dxf candidate.dxf --plan layers.json --output layered.dxf --report layers-report.json`。输出文件必须不存在；脚本不覆盖原输入。块内几何使用 0 层 + ByLayer，文字/属性使用 Sys_SymbolAttribute + ByLayer；所有可见块定义都应纳入计划。GROUP 几何/文字成员是模型实体，通过 assignments 分别指定图层，不能套用块内归零。TrueColor 会覆盖 ACI，设置 ACI 时要清理遗留 true_color。
