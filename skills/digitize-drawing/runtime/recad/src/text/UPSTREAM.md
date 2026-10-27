# 无 GUI 文字排版适配来源

许可证为 [MIT](../../UPSTREAM-LICENSE)，Copyright (c) 2026 mlightcad。

- `AcPdfTextLayout.ts`、`AcPdfMTextParser.ts` 来自 Recad 的 `packages/pdf-renderer/src/renderer`，对应当前锁定的 `@mlightcad/pdf-renderer@1.7.4`。本地来源文件的 SHA-256 分别为 `44e248bee2f956988685431ef26a80ea11612ac760ef75a06a77122fa7ab94c2`、`b1909292b682cfe5ea013dfdebcb8377a7dd05fdbed43fcbc8e6b2bc573569df`。
- 改动：NodeNext 显式导入扩展名；通过 CJS 读取 data-model；单独保留最小颜色类型/函数；增加 SHX 大写字高和下伸比例参数；保留 `\\N` 硬分栏并按栏宽、高度和流向排版。没有引入上游 GUI、Three.js 或完整 mtext-renderer。
- `fonts.ts` 的 `PenAdvance` 适配自 `@mlightcad/mtext-renderer@0.13.3` 的 `ShxPenAdvanceStrategy`，保留终笔位置的字距语义。SHX 字形解码直接使用 `@mlightcad/shx-parser@1.4.5` 的独立 ESM bundle。
- `render.ts` 同步生成 `AcPdfEntity`，使用锁定版本 PDF renderer 的内部收集/颜色接口，避免块与遮罩复制到尚未完成的异步文字。升级 PDF renderer 时必须执行文字与打印专项测试。

`style.ts`、`fonts.ts`、`render.ts` 为本服务适配层，不是另一个 CAD 几何内核。字高按 CAD cap height 换算；字体只来自资源清单；BigFont 按文字样式配对并显式指定编码。缺失、损坏、缺字或未验证排版均阻断。

`bigfont.ts` 是普通 BigFont 的字节码适配层：剥离每个记录的名称、保留零值度量、展开共享状态的子形状，并在水平方向跳过 code 14 后的完整指令，再交给既有 SHX 几何 VM。`gbcbig` 的 0x8e/0x8f 是真实子形状，不能视作无作用标记；不再对各子形状单独拟合包围框。上伸量为零时采用 8 单位 cap，已用两个不同上伸量的自制字体通过 AutoCAD 独立参考验证，不依赖字体文件名判断。

BigFont 的凸度圆弧额外替换锁定版本 `ShxShapeParser.handleArcSegment` 的实例接口。上游按 10 度取整会将小圆弧压成直线；适配器按弓高误差 0.0001 cap 单位细分，保留终点及抬笔语义。该误差在最终文字变换前度量。接口不存在时明确失败；升级 shx-parser 必须运行字形、打印和参考 PDF 回归。其余几何继续由上游 VM 执行，不修改 node_modules。

格式依据：[字体描述](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Customization/files/GUID-88F0ED5F-A4CA-41C8-AD63-0E1B0CA5E703.htm)、[特殊指令及共享状态](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Customization/files/GUID-06832147-16BE-4A66-A6D0-3ADF98DC8228.htm)、[扩展 BigFont](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-MAC-Customization/files/GUID-00ED0CC6-A4BE-4591-93FA-598CC40AA43D.htm)。上游普通字体及低层 VM 保留原许可证。

普通 BigFont 的水平执行（含 modes=2 双向字体）已完成 `gbcbig` 抽样与 `chineset` 连续文字参考验证，详见 [第四阶段记录](../../docs/recad-phase4-validation.json)。第七阶段增加已验证的扩展 BigFont（五字段定义/7,0 子形状）、code 11 分数圆弧、SHAPE、复杂线型和双向 SHX 基线竖排。负基点及部分嵌套组合仍未实现；这些测试不代表全部中文 SHX 兼容。

`single-line.ts` 为第五阶段新增的单行 SHX 适配器，复用原有字形 VM 和 PDF 笔画接口。它不把 TEXT/ATTRIB 当作 MTEXT：对齐宽度排除最后一个可见字形的终笔字距，保留首尾空格和字形左边界；Middle 使用实际上下边界，MC 使用 cap 中线，Bottom 使用字体下伸量。宽度系数只缩放字形横坐标，倾斜偏移按最终字高计算。Aligned/Fit 使用两个真实对齐点，实体镜像在局部坐标执行。`render.ts` 保留上游 `subWorldDraw` 的属性显示/隐藏与标签选择，只替换同步笔画生成。

`imports.ts` 在 LibreDWG 数据库释放前保留转换器遗漏的镜像标志、法向、属性默认文字和零坐标对齐点。样式引用只能从原始句柄解析，不能从块模板猜测，因为实例属性可以覆盖字体；解析失败返回 `DWG_TEXT_STYLE` 并阻止渲染。上游可能在多个集合暴露同一对象，修复各对象后对诊断去重。适配依赖锁定版本的 dynapi 和对象模型，升级时须复测 ASCII DXF、R2000 与新版 DWG。

格式依据：[TEXT DXF 组码](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-62E5383D-8A14-47B4-BFC4-35824CAE8363.htm)、[TEXT 对齐语义](https://help.autodesk.com/cloudhelp/2022/ENU/AutoCAD-MAC-Core/files/GUID-C2B46B5D-6C17-4DD3-9AA1-ADB924CAEBFF.htm)。自制字形与 AutoCAD 参考在固定物理坐标比较，不通过拟合变换校正误差。历史布局结果见 [第五阶段记录](../../docs/recad-phase5-validation.json)；其新版 DWG 属性样式缺口已在 [第六阶段](../../docs/recad-phase6-validation.json) 修复，对应 C/WASM 源码和补丁见 [解码模块](../../vendor/libredwg/README.md)。严格样式诊断仍保留。第七阶段已补 TTF 两点对齐/镜像、STYLE 镜像与 R2018 嵌入多行属性；完整状态以 [当前实施记录](../../docs/Recad完整替换实施记录.md) 为准。

`../text-columns.ts` 保留 R2018 Embedded Object 排版程序，静态栏、等高动态栏与手动高度栏使用同一行布局；反向排列改变各栏在总体框内的位置。逐栏遮罩使用各栏定义宽高，保留栏间空隙。独立读回重新输出完整嵌入字段，不能只写组码 75～79。`../legacy-columns.ts` 解析旧版 XDATA/EED 的关联程序，核对实际子栏的数量、位置、方向和表现属性后归一到同一排版，不猜测缺失链接。静态栏边界仅替换真实控制符，保留转义反斜杠和空首栏；动态栏按源记录顺序恢复完整文字。反向排列将旧主栏的首栏位置转换为整体框左端。`../text-mask.ts` 的独立读回保留原始遮罩标志、ACI/真彩色和边距，避免画布色变成不明颜色。参考来源：[ezdxf MTEXT internals](https://ezdxf.readthedocs.io/en/stable/dxfinternals/entities/mtext.html)。
