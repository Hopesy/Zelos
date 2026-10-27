# 批量识别与绘制入口

普通图片、CAD 转 PNG 任务优先用此入口。Agent 负责看图、选符号、文字、位置、接线和复核决定；固定工具完成准备、坐标转换、测量、证据、绘制及提交。`internal-plan.json` 是生产端内部参数，不是新交换格式。第三方仍只收 MCDESIGN 2.0 单 JSON，数据包任务不调用本入口。

## 三个命令

使用任务提供的受控 Python 替换 `<python>`，引擎路径替换 `<engine>`；在本轮运行目录执行：

```text
<python> -I -B -X utf8 <engine>/scripts/recognition_workflow.py --job work prepare --image input/source.png --library input/symbol-library --scan cad-input/review/scan.json
<python> -I -B -X utf8 <engine>/scripts/recognition_workflow.py --job work build --plan work/plans/internal-plan.json
<python> -I -B -X utf8 <engine>/scripts/recognition_workflow.py --job work submit --reviews work/plans/decisions.json
```

`--library` 使用任务指定快照路径；图片任务没有独立扫描文件时省略 `--scan`。已有 job 沿用原图与库，不覆盖。字体使用部署的 `XDTRACE_DRAWING_FONTS_DIR`，或在子命令前指定 `--font-dir`。

prepare 生成 `work/review/workflow/inventory.json`：原图/库摘要、引脚预览、源图分块列表和原尺寸候选图册。全部连接符目录与符号索引分存为 `connection-catalog.json` 和 `library-index.json`，inventory 记录路径和哈希，按需检索，不整份打印。命令输出只列图册路径、哈希和数量；每张图册的完整候选 ID 在 inventory 的 candidateSheets.items 中，submit 仍逐个核验，不能遗漏。必须查看全部原尺寸分块及候选图册；自动扫描不能代替整图识别。需要普通符号时用 recognition_tools 的 search/describe/sheet；完整几何存盘，只有确需修改 appearance 才按需读它。不要打印整个 Schema、库或几百条图元。

build 校验参数与引用，然后生成草稿 `work/candidate/workflow.dxf`、正式语义计划、文字对照图册、`build.json`、原尺寸 `candidate.png`。尚不发布候选。查看全部文字对照、预览与源图，修正参数后再次 build。墨迹警告提示边界、导线污染等，必须看对应裁片；必要时调整 region 或写有依据的 exclude，不能自动擦线。

submit 校验明确复核记录、哈希和连接覆盖，生成原有 source-image-review/connection-symbol-review 及全部资产，才发布 `output/candidate-electrical.dxf` 并发出阶段报告。Recad 独立核验、打印、视觉验收仍由后端执行。修改参数、图纸或复核图册后要重新 build、检查并提交；旧 build 的复核不能复用。

本入口生成的候选图册、连接符图册及记录、文字图册、当前 CAD 预览、构建和准备报告均自动作为证据登记，无需提交后再写资产补登记脚本。额外查看的手动裁片/选库图册可在 decisions.json 中增加 `extraEvidence:[{file:"../../review/extra.png",sha256:"实际文件SHA256"}]`；路径相对 decisions.json，须在本轮目录内，仅接受 PNG/JPEG/JSON/PDF，哈希不符会拒绝。不要登记任务脚本或原始进程日志。

## 内部参数

根字段 `format="XDTrace.RecognitionPlan/1"`、`sourceSha256`、`paperMm:[宽,高]` 必填；`pageName` 可选。图幅由 Agent 按图判断。其余集合可省略；各集合业务 `id` 唯一。

普通位置、区域、图元坐标均用**原图像素、左上原点、Y 向下**；region 是半开框 `[left,top,right,bottom]`，不可越界。工具统一转换到 `(x,H-y)`，不要预先翻转。库局部定义保持库坐标；显式六项 matrix 是唯一例外，直接使用库局部到 CAD 的最终矩阵。

| 集合 | 每项字段 |
| --- | --- |
| symbols | `id,manifest,variant,origin:[x,y],region,reason`；manifest 为快照内相对路径，variant 为确切 ID/name。可选 `scale,scaleY,rotation`（度，CAD 逆时针）、最终 `matrix:[a,b,c,d,e,f]`、`connections:[[1,2],[3]]`。没有内部连接依据时省略 connections，保留 Unknown；同坐标不同 pin 不合并。 |
| texts | `id,content,region`；工具测量框内墨迹，拟合真实字体生成 TEXT。可选 `font,threshold,exclude:[{sourceRegion:[...],reason:...}]`、`rotation`（CAD 逆时针，0/90/180/270度）。region 始终是源图中可见文字的包围框，工具处理旋转后的宽高和定位；斜向或复杂多行布局走 Drawing 显式局部布局，不从包围框猜测。 |
| groups | `id,graphicElements,region,reason`；原生图元按现有 MCDESIGN 类型字段填写，保留真实命名 GROUP。可选 `objectType,layer,terminals,connections`。terminal 必填 `terminalId,position,status,basis`，position 为源图像素，directionVector 也按源图方向；status 为 Confirmed/Candidate，basis 为 Observed/Definition，Observed 还必须提供 evidence（见下例）。connections 为 terminalId 分组；未匹配连接符使用 `objectType:"ConnectionSymbol"`。 |
| graphics | 图框、设备框等现有类型化图元；不支持 Text/PropertyText/BlockReference（使用对应集合）。例如 `{elementType:"Line",startPoint:{x:10,y:10},endPoint:{x:50,y:10},layerName:"Sys_Device"}`。圆、圆弧、多段线、椭圆与填充保持原生图元。 |
| wires | `id,from,to`，可选 `via:[[x,y],...]`。端点用 `[objectId,pinOrder]` 或 `{kind:"Open"/"Unknown",position:[x,y],reason:"源图依据"}`。自动取真实变换端子位置，不按距离猜接线。 |
| connectionDecisions | `id,position:[x,y],wireIds:[...],state,region,reason`，可选 `groups`（沿用现有协议）。state 为 Connected/NotConnected/Unresolved/Partitioned。工具仅把**已声明**交叉投影到指定导线，未落在线上会报错，不自动决定连通。 |
| layers | Drawing.layer 参数 `{name,color?,weight?,line_type?}`；weight 单位**毫米**，例如0.70，不能填 DXF 整数码70；color 为 ACI 1..255。图元的 layerName 与 line_type 均为字符串。默认集中应用标准图层、线形、颜色。 |

库符号的有依据外观变体可增加 `appearance`，或 `appearanceFile`（相对内部计划文件，仍须在本轮目录内）。内容沿用 Drawing.symbol：`{reason,graphicElements,pins?,lineTypes?}`；图元和引脚是库局部坐标，必须保留全部引脚序号。普通文字、导线、框不要塞进 appearance；参考 [绘制 API](drawing-tools.md)。

库外观察端子示例（位置、状态和依据必须来自本图，不得照抄）：

```json
{"terminalId":"G1","position":{"x":120,"y":30},"status":"Confirmed","basis":"Observed","evidence":{"note":"本图该位置可见接线端","sourceRegion":{"min":{"x":115,"y":25},"max":{"x":125,"y":35}}}}
```

工具复用原有 MCDESIGN Schema 预检图元和端子；多项结构错误一次列出，完整列表保存 `work/review/workflow/parameter-errors.json`。这里不会替用户猜测 Confirmed 或补造观察依据。

## 明确复核记录

从 prepare/build 返回值取 sourceSha256、libraryCatalogHash、buildSha256。检查 build.json 的 modelCandidates；独立图像候选必须逐个覆盖，模型候选由已核对的连接符实际图形覆盖，或明确说明 WireBend/NonSymbol。原始候选由工具保留，不重新扫描后抹掉历史。

有源图扫描时，build 还生成 `candidate-contexts.json`：按“候选中心落在哪些已声明符号/组合/文字区域内”列出对应关系并分组，避免临时重写坐标翻转与查找脚本。它只整理参数间的位置关系，所有 decision 都为 null；文本区域、区域重叠或无匹配都不能直接证明 NonSymbol/Materialized。必须查看源图和图册后，将明确决定与相应 candidateIds 写入 decisions.json；同一组内不同情况应拆开。submit 仍核验每个原始候选、拒绝缺失决定，并校验上下文文件哈希。

submit 返回 published=true 且没有报错，表示本轮候选已提交，尚未通过独立 Recad 和视觉验收。简短说明结果并结束本阶段，后端才能接手；没有具体异常时不再逐项重算资产、读取整个交换Schema或另跑CAD检查。工具返回的 not_run 是后续核验待执行，不能填成通过，也不是需要临时补一套核验算法的错误。

```json
{
  "format": "XDTrace.RecognitionDecisions/1",
  "sourceSha256": "本图摘要",
  "libraryCatalogHash": "本轮完整连接符目录摘要",
  "buildSha256": "本次build.json的SHA256",
  "checkedTileIds": ["实际看过的全部分块ID"],
  "checkedTextSheetIds": ["texts-0"],
  "candidateReviews": [
    {"ids":["image-00001"],"decision":"Materialized","objectRefs":["C1"],"note":"本处源图及对应变体的具体依据"},
    {"ids":["image-00002","image-00003"],"decision":"NonSymbol","note":"这些位置经原尺寸查看均为图框，具体共同依据"}
  ]
}
```

示例 ID 需替换为实际 ID。同一批必须确实检查且有相同依据；禁止用默认值把所有未看候选排除。漏项、重复项、旧哈希、图形不覆盖所指节点都会被拒绝。没有文字或独立分块时相应数组为空，但仍须识图，不能冒充已做独立图像扫描。

批量入口不支持的真实能力缺口，才使用 [Drawing API](drawing-tools.md) 并记录原因。普通参数报错先改数据，不另写整套裁图、测量、预览、证据或 CAD 转换脚本。所有离线报告均保持独立 CAD/视觉验收为 not_run。
