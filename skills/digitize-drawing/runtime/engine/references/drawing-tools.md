# 固定绘制工具

常规任务先使用 [批量识别入口](recognition-workflow.md) 编制参数、构建和提交；本文件是底层 API，供入口真实能力缺口及已有候选恢复使用。不要仅为裁图、文字测量、证据、预览和报告再编排一个任务脚本。

图片任务与 CAD 转图后的识别使用同一接口。Agent 负责识图、选库、位置、文字和连接证据；`scripts/cad_drawing.py` 负责标准 CAD 写入。流程继续为：标准候选 DXF → 提取实际参数并合并语义 → MCDESIGN 单 JSON → 固定复建与 Recad 核验。这里的 Python 参数不是第三方交换格式。

## 环境与调用

选库、变体预览、原图裁片和文字墨迹测量先使用 [识别辅助工具](recognition-tools.md)。墨迹测量只提供区域与诊断，仍须按源图确认文字内容和框，不能直接把所有黑色像素当成文字。

Windows PowerShell 读取本说明和 JSON 时加 `Get-Content -Encoding UTF8`，避免默认代码页乱码。先运行 `prepare_job.py`，只使用本任务库快照。使用应用给出的 Python（`-I -B -X utf8`），在任务脚本内显式加入引擎 scripts 路径。字体只取 `XDTRACE_DRAWING_FONTS_DIR` 或 `Drawing(..., font_dir=...)`；仓库默认使用 `apps/recad/assets/fonts`。独立安装 skill 时需要显式配置受控字体目录，不搜索系统字体。

```python
import sys
sys.path.insert(0, ENGINE_SCRIPTS)  # 使用本次任务提示中给出的固定引擎路径
from cad_drawing import Drawing, matrix

d = Drawing(WORK, font_dir=FONT_DIR, print_settings=PRINT_SETTINGS)
# 下面的身份、坐标、字体和内容来自本图识别；不是固定识别答案。
d.symbol('S1', MANIFEST_RELATIVE_TO_LIBRARY, VARIANT_ID,
         transform=matrix((x, y), scale, rotation, scale_y))
endpoint = d.terminal('S1', GRAPH_PIN_ORDER)
d.wire('W1', [d.terminal_point(endpoint), (wire_x, wire_y)], start=endpoint,
       end={'kind': 'Open', 'position': {'x': wire_x, 'y': wire_y}, 'reason': SOURCE_EVIDENCE})
d.text_box('T1', RECOGNIZED_TEXT, (left, bottom, right, top))
d.save(CANDIDATE_DXF)
```

`PRINT_SETTINGS` 使用协议已有 `paperWidthMm/paperHeightMm/window/scaleNumerator/scaleDenominator`。`scaleNumerator` 和 `scaleDenominator` 必须大于零；等比例适配时可取分子 1、分母 `max(window宽/paperWidthMm, window高/paperHeightMm)`（有页边距时从纸幅扣除）。协议 `issues[].issueCode` 是整数，不能写字符串代码。未标定图片按 drawingUnit 和 `pixel(x,y)=(x,H-y)`；文字框需先转成 CAD 坐标。不能从邻近导线一起计算文字墨迹框。缺打印参数不编造默认纸幅；由 Agent 判断后写入 `d.data['pages'][0]['printSettings']`。

## 接口

`symbol()` 生成的实例自动写入名称、类别、所属库、实例编号及符号／变体键；块使用隐藏原生 ATTRIB，对象图元及对应 GROUP 使用 `XDTRACE_SYMBOL` XDATA。`group()` 使用对象类别，并保留 `properties.symbolName` 中已有的名称。字段、来源和读回核验见 [CAD 符号属性](mcdesign-exchange.md#cad-符号属性)。

文字样式从经过哈希校验的字体文件读取字体族、粗体和斜体信息，随交换包保存，并写入 DXF 的扩展字体数据。AutoCAD 打开成果时使用这些信息匹配已安装字体；在查看成果的电脑上安装交换包声明的同名字体，可避免中文被替换为问号。

| 方法 | 输入与结果 |
| --- | --- |
| `symbol(id, manifest, variant, transform=..., internal_connections=..., evidence=...)` | manifest 路径相对任务库，variant 是实际 ID 或 name。返回对象，保留全部引脚序号及同坐标不同引脚。矩阵 `[a,b,c,d,e,f]` 映射库局部坐标到 CAD；默认不推断内部连通。 |
| `matrix(origin, scale=1, rotation=0, scale_y=None)` | 角度为度，支持负尺度镜像；剪切直接传完整六项矩阵。 |
| `geometry(elements, layer=...)` / `line(start,end,layer=...)` | 使用现有 MCDESIGN 类型图元，返回生产阶段元素 ID。设备框不能登记成 wire。 |
| `group(id, elements, reason=..., terminals=..., internal_connections=...)` | 创建真正命名 GROUP 与 Unmatched 对象，保持成员可编辑；端子必须有识别证据，GROUP 不隐含接通。 |
| `terminal(id, order)` / `terminal_point(endpoint)` | 返回显式端子引用及其已变换坐标；不要用近邻或坐标去重替代身份。 |
| `wire(id, points, start=..., end=...)` | 创建独立导线并登记路径和明确端点。未知不自动补线；交叉/junction 使用 `d.data` 中协议已有字段。 |
| `text(id, content, position, height, font=..., width_factor=1, rotation=0, owner=...)` | 原生 TEXT，position 为基线；默认中文 NotoSansSC、拉丁 LiberationSans，字体文件随包内嵌。 |
| `text_box(id, content, box, font=..., rotation=0)` | 使用字体实际字形边界拟合本图已校对的墨迹框，计算字高、基线和宽度因子；旋转围绕框左下角。 |
| `mtext(id, lines, position, height, width=..., font=..., rotation=0, owner=...)` | 原生 MTEXT，lines 为逐行文字，不解释传入的 CAD 格式控制码。 |
| `asset(file, role, media_type)` / `layer(name,color=...,weight=...,line_type=...)` | 资产复制到任务内并按内容哈希登记；集中图层策略允许有依据的覆写。 |
| `save(candidate)` | 构建 DXF，读取实际图元/块/组/样式，绑定 `g-<handle>`，生成 plans/recognition.json、asset-files.json、drawing-tool-report.json；后者记录转换公差、诊断和映射，cadVerification 始终 not_run。 |
| `Drawing.reopen(work,candidate,font_dir=...)` | 从现有计划、资产和候选恢复，核对已有工具记录的候选哈希；无需历史构建脚本。通过修改 `d.data` 中实际图元和语义再 save；变动对象后同步端子、路径和证据。 |

`internal_connections` 是实例 terminalId 分组；Known 必须覆盖每个端子，包括独立端子单元素组。缺信息保持 Unknown。工具不能替代连接符源图扫描和复核；在最后一次 save 后按最终模型刷新 `connection-symbol-review.json` 的摘要与证据，并登记证据资产。新增资产后需再次 save 或同步 asset-files.json；不要覆盖用户识别证据。

## SVG 范围、样式与局部扩展

`svg_cad.compile_svg()` 使用 `inverse(累计 pin 矩阵) @ 累计可见矩阵`，在内存 XML 副本按既有阈值修复导出舍入误差（不创建临时目录，兼容受限 CLI 进程），源库字节保持不变。支持折线、圆/椭圆、圆弧/椭圆弧、普通矩形、简单实心多边形和路径。贝塞尔及曲线填充边界按局部公差离散并记录；默认公差 0.002 库局部单位。颜色/线宽使用识别标准的 ByLayer 策略，不复刻 SVG 预览像素粗度；线形定义独立登记，库图形在 0 层。

支持无偏移均匀缩放虚线；多段折线将连续相位展开为可编辑 LINE 笔画，同时保留原线形资源和展开记录，不增加交换字段。多段曲线路径连续虚线、非等比虚线、孔洞/相交填充、clip/mask/filter、文字/use、渐变等明确抛出 `UnsupportedSvg`，不能静默省略。零半径圆和孤立的同起终点 arc 按 SVG 定义不产生曲线，并保留 nonRendering 诊断；后者如本意为整椭圆，必须复核源图/库，不能自动猜补。依据：[SVG 路径规则](https://www.w3.org/TR/SVG/paths.html#ArcOutOfRangeParameters)、[圆形规则](https://www.w3.org/TR/SVG/shapes.html#CircleElement)。

遇到错误先核对参数和资源，再确认是否为公共工具缺陷或真实能力缺口。普通库外图形直接用 `group()`；确需库符号外观派生时，`symbol(..., appearance={'reason':证据说明,'graphicElements':类型图元,'pins':完整引脚,'lineTypes':所需线形})` 可局部补充。pins 可省略表示沿用原定义，不能丢失序号；报告保留来源及理由。任务扩展仅产生同一候选和语义，不进入第三方执行入口、不修改公共工具或降低核验。缺字明确报出供选择可用受控字体，不借本机字体补齐。

## 验证边界

工具校验格式、几何与引用，不能证明识别正确、无漏字或连接符合原图。仍须后端 CAD 独立重读、打印、视觉验收和单 JSON 再复建。数据包任务只执行原有 consumer，不解析源 SVG、不重新选择当前库。
