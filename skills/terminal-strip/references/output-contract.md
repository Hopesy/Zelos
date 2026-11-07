# 输出契约

## 目录

- [1. 事实源与文件角色](#1-事实源与文件角色)
- [2. 逐 tile 模型响应](#2-逐-tile-模型响应)
- [3. 字段对象](#3-字段对象)
- [4. 证据和坐标回映](#4-证据和坐标回映)
- [5. 最终 JSON](#5-最终-json)
- [6. v1.1 连接网络](#6-v11-连接网络)
- [7. 状态](#7-状态)
- [8. Excel 映射](#8-excel-映射)
- [9. 测试与迁移交付](#9-测试与迁移交付)

## 1. 事实源与文件角色

`terminal-result.json` 是唯一业务事实源。Excel、标注图、复核清单、校验报告和 Markdown 报告只能从它确定性生成，不得从原始模型响应直接生成 Excel。

- `manifest.json`：输入文件哈希、300 DPI 页面尺寸和页面图路径。
- `layout.json`：总览图上的端子排区域和区域方向。
- `crop-manifest.json`：区域切片、重叠 tile 及 tile 到原页的坐标映射。
- `raw/model-responses/*.json`：逐 tile 保存的原始模型响应，只作为审计输入。
- `terminal-result.json`：合并、去重、坐标回映和校验后的最终业务结果。
- `review-queue.json`：从最终 JSON 的 `review_queue` 派生，不单独让模型编写。
- `validation-report.json`：Schema、坐标、证据、业务规则和 Excel 回读校验结果。
- `terminal-result.xlsx`：最终 JSON 的表格视图。
- `terminal-review.html`：由标准结果和原始页图生成的离线人工核对页；修改与进度保存在独立核对记录，见 [人工核对](human-review.md)。

所有 JSON 使用 UTF-8，禁止 NaN、Infinity 和未声明字段。版本边界如下：

- `1.0.0` 是向后兼容的基础契约；既有 tile 响应和不含语义/拓扑扩展的最终结果继续由当前脚本接收和生成。
- `1.1.0` 是当前捆绑脚本可执行的语义与拓扑扩展。`prepare_connection_views.py` 生成连接视图和矢量 sidecar，`merge_and_validate.py` 接收 `topologyModelResponse` 并生成 `connection_network`，`export_results.py` 导出并逐单元格回读 v1.1 Excel，`draw_evidence.py` 生成连接证据图。启用 connectivity 时必须同时提供 connection manifest、全部必需视图响应，并通过拓扑门禁。
- v1.0 文档和实例继续合法；v1.1 不改变 v1.0 的既有必填字段。

## 2. 逐 tile 模型响应

每张 tile 只允许返回一个 JSON 对象：

```text
schema_version
page
region_id
tile_id
evidence[]
strip_name
purpose (optional)
rows[]
```

使用 `terminal-result.schema.json#/$defs/tileModelResponse` 校验。`page`、`region_id` 和 `tile_id` 必须与 `crop-manifest.json` 当前 tile 完全一致。

模型响应中的全部 `bbox_norm` 和 `polygon_norm` 都以当前 tile 为坐标空间：左上角为原点，x 向右、y 向下，数值范围 `[0,1]`。模型不得直接输出原页像素坐标。

模型为每个证据分配 tile 内唯一 `evidence_id`。字段只能引用同一响应 `evidence[]` 中存在的 ID。模型不输出最终 `strip_id`，也不决定跨 tile 去重结果。

`purpose` 与每个 row 的 `function_text` 都是可选 `fieldValue`。仅在图面存在直接文字证据时输出；省略它们仍是合法 v1.0 响应，不能用空对象、经验含义或端子号推导补齐。

## 3. 字段对象

`strip_name` 保存图纸上的端子排标识，如 `-X17`；用途说明（如 `TA引线`）单独保存在 `purpose`。保留标识前缀、大小写和编号。同名分段通过原图、页码及区域 ID 定位。

`strip_name`、`purpose`、`terminal_no`、`left_line`、`right_line`、`jumper`、`function_text`、电缆标签、远端去向和导体标签均使用相同 `fieldValue` 结构：

```json
{
  "value": "4n101",
  "confidence": 0.91,
  "evidence_ids": ["ev-001"],
  "candidates": [],
  "needs_review": false,
  "review_reasons": []
}
```

约束：

- 不可读或不存在时写 `null`，不得写空字符串、占位符或猜测值。
- `value` 非空时，`confidence` 必须是 `[0,1]` 数值且 `evidence_ids` 至少一个。
- 每个候选值都必须带置信度和至少一个证据 ID。
- 候选值必须互不重复，并且不能与已选 `value` 重复。
- 有候选项时必须 `needs_review=true`。
- `terminal_no=null` 必须带 `missing_required_field`；`left_line`、`right_line`、`jumper`、`purpose` 和 `function_text` 为空可以是正常情况。
- `sequence_index` 只是几何阅读顺序，绝不能写入或推导 `terminal_no`。

## 4. 证据和坐标回映

最终 JSON 中的证据全部转换为 `coordinate_space: "page_normalized"`，并保留原始 `page`、`region_id`、`tile_id`、可选 `view_id` 和 `source_response`。v1.1 拓扑响应可以先使用 `view_normalized`，但提交最终 JSON 前必须按已声明的 view 变换回原页。

当前切片不旋转。令 tile 在原页上的归一化框为 `[tx0, ty0, tx1, ty1]`，tile 内框为 `[x0, y0, x1, y1]`，则：

```text
page_x = tx0 + tile_x * (tx1 - tx0)
page_y = ty0 + tile_y * (ty1 - ty0)
```

使用同一公式回映 bbox、polygon 和 row bbox。若后续增加旋转 tile，必须先在 `crop-manifest.json` 增加明确变换，不能继续套用上述公式。

`bbox_norm` 固定为 `[x0,y0,x1,y1]`，必须满足：

```text
0 <= x0 < x1 <= 1
0 <= y0 < y1 <= 1
```

像素框只允许从页面宽高派生。渲染标注图时可用 `floor(x0*width)`、`floor(y0*height)`、`ceil(x1*width)`、`ceil(y1*height)`；不得反向修改归一化事实坐标。

拓扑证据可位于端子排 `bbox_norm` 之外，例如电缆束路由、远端箭头和去向文字。此类证据不套用“必须与 strip 相交”的字段门禁，而应分别与所引用 cable 的 `route_polylines_norm`、edge 的 `polyline_norm` 或 node 的 `point_norm` 做页面、距离和包围关系校验。

## 5. 最终 JSON

最终对象必须包含：

```text
schema_version
document
pages[]
terminal_strips[]
evidence[]
review_queue[]
validation
result_status
provenance
```

- `document` 保存输入文件名、SHA-256、媒体类型、文件大小、渲染 DPI 和页数。
- `pages[]` 保存原页像素尺寸、页面类型、页面布局方向和质量计数。
- `terminal_strips[]` 保存原页区域、单 strip 方向、阅读方向和业务行。
- `evidence[]` 是全局唯一证据表；合并时给 tile 局部 ID 加稳定前缀。
- `review_queue[]` 使用 JSON Pointer 指向待复核字段或结构。
- `validation` 保存确定性校验结果。
- `provenance` 保存模型、OCR、提示词、脚本和原始响应目录。

v1.1 可以增加 `terminal_strips[].purpose` 和 `rows[].function_text`。`provenance.features` 是可选的能力声明；当 v1.1 的该数组包含 `connectivity` 时，最终对象必须同时包含 `connection_network` 和 `validation.topology_valid`。仅含 `semantic_fields` 的 v1.1 对象可以没有连接网络。`provenance` 还可记录 `connection_view_manifest`、`raw_topology_response_dir`，模型角色可使用 `topology`。

单个 strip 的 `orientation.value` 只允许 `horizontal`、`vertical` 或 `unknown`。`mixed` 只允许出现在页面 `layout_orientation`。

## 6. v1.1 连接网络

`connection_network` 固定包含 `cables[]`、`conductors[]`、`nodes[]`、`edges[]`、`needs_review` 和 `review_reasons`。ID、页码、几何和证据均以最终原页坐标为准：

```text
cable: cable_id, page, label, remote_destination, route_polylines_norm,
       conductor_ids, evidence_ids, confidence, needs_review, review_reasons
conductor: conductor_id, cable_id, label, evidence_ids, confidence,
           needs_review, review_reasons
node: node_id, node_type, page, point_norm, [terminal_ref], [cable_id],
      [conductor_id], [confidence], evidence_ids, needs_review, review_reasons
edge: edge_id, edge_type, from_node_id, to_node_id, page, polyline_norm,
      [cable_id], [conductor_id], evidence_ids, confidence,
      needs_review, review_reasons
```

`terminal_ref` 必须是 `{strip_id,row_id,side}`，`side` 只允许 `left|right`。`node_type` 只允许 `terminal_port|cable_tap|junction|remote_endpoint|continuation|no_junction_crossing`；`edge_type` 只允许 `core_branch|jumper|wire|continuation`。

`route_polylines_norm` 表示电缆束的分组路径，不是电气导通边。只有 `edges[]` 表示电气连接；普通交叉点记录为 `no_junction_crossing`，不得作为任何 edge 的端点。未能可靠跨相邻视图续接的 `continuation` 节点或边必须 `needs_review=true` 且包含 `open_route_endpoint`。

逐视图拓扑模型响应使用 `terminal-result.schema.json#/$defs/topologyModelResponse` 校验，字段为 `schema_version=1.1.0`、`response_id`、`page`、可选 `view_id`/`view_ids`、`coordinate_space`、`evidence[]` 以及四类网络对象数组。`view_normalized` 响应必须声明 `view_id`；`view_ids` 用于记录一次响应实际覆盖的 connection-manifest 视图集合。拓扑证据使用独立 `topologyEvidence`：`region_id`、`tile_id`、`view_id` 均可省略（前两项也可为 null），避免伪造端子 tile 身份。它是审计输入，不是可直接交付的最终网络。

## 7. 状态

- `valid`：无复核项、无硬错误，且 Excel 回读一致。
- `needs_review`：结构和证据合法，存在至少一个开放复核项，Excel 仍可生成。
- `invalid`：Schema、坐标、证据引用或 Excel 一致性存在硬错误。不得把 Excel 作为有效交付结果。

`needs_review` 必须按 `field -> row -> strip -> page -> document status` 以及 `network item -> connection_network -> document status` 自下向上传播。`review_queue` 必须由最终状态派生并通过一致性校验。存在连接网络时，`topology_valid=false` 是硬错误；开放但结构合法的拓扑疑点使用 review 状态，不能伪装为 `topology_valid=false`。

## 8. Excel 映射

每个 terminal strip 一个数据 Sheet；识别到唯一且合法的 strip 名称时使用该名称，否则使用 `P{page:03d}-TS{index:03d}`。在“识别概览”中记录 `strip_id -> sheet_name`。

v1.1 端子 Sheet 固定保留 A-I；存在 `connection_network` 时只在末尾追加 J-N：

| Excel 列 | 列名 | 来源 |
| --- | --- | --- |
| A | 左侧连接线 | `left_line.value` |
| B | 端子号 | `terminal_no.value` |
| C | 右侧连接线 | `right_line.value` |
| D | 短接 | `jumper.value` |
| E | 序号 | `sequence_index` |
| F | 行ID | `row_id` |
| G | 状态 | `row.needs_review` |
| H | 复核原因 | `row.review_reasons` |
| I | 功能说明 | `function_text.value` |
| J | 直接电缆 | 当前端子 `terminal_port` 直接相连的 `core_branch` 所属电缆标签 |
| K | 直接芯线 | 同一直接 `core_branch` 所属导体标签 |
| L | 连接位置 | 同一直接 `core_branch` 的端子节点相对端子号文字证据在原页的位置 |
| M | 远端去向 | 同一直接 `core_branch` 所属电缆远端去向 |
| N | 连接说明 | 直接连接侧别、短接关系或无连接说明 |

完整识别已检出电缆时，须继续完成端子到芯线的直接 `core_branch` 追踪。仅有电缆/远端列表且全部缺少直接连接的交付会被宿主拦截，应继续识别或如实报告未完成范围。

只用直接落在当前端子的 `core_branch` 填写 J-M。L 列比较端子节点 `point_norm` 与同页端子号文字 `bbox_norm`：竖向端子排按 x 显示“左|右”，横向按 y 显示“上|下”。`terminal_ref.side` 继续表示设备侧/外部侧的业务归属；图面连接位置由几何证据独立确定。方向或文字证据缺失、节点落在文字框内、多份证据方向冲突时 L 留空，N 标明“图面连接位置待复核”。当前端子仅通过 `jumper` 连到另一端子的电缆时，保持本端 J-M 为空，只在 N 写明短接对端及其连接摘要；不得把对端的电缆、芯线、连接位置或远端去向复制成本端直接接线。

所有业务单元格按文本写入，`null` 写空单元格，保留 `001` 等前导零。行顺序严格按 `sequence_index`。v1.1 无连接网络时端子 Sheet 固定 9 列；有连接网络时固定 14 列，数据行数必须等于 `rows[]` 长度并另加一行表头。

为避免哈希循环，先生成并校验业务 Sheet，再写入最终 JSON 的 `excel_consistent=true`，最后重新生成工作簿并在元数据中嵌入最终 JSON SHA-256，再做一次回读校验。

存在连接网络时，继续保留“电缆清单”和“连接拓扑”附页，不得用端子成果列替代附页。按 A4 横向、单页宽度和适应页面配置端子 Sheet；折叠 E、F、H 技术列，并设置表头重复和覆盖 A-N 的打印区域。

重新打开工作簿，逐 Sheet 校验完整单元格内容、精确行数和列数，并校验横向打印、单页宽度、适应页面及技术列折叠设置。必须达到 100% 一致；不得手工拼接或绕过最终 JSON 事实源。

## 9. 测试与迁移交付

新图纸子任务统一将结果目录设为自身工作空间的 `deliverables/`，`terminal-result.json`、Excel 和全部相对路径证据均位于该目录。恢复已有任务时继续使用既有目录，主任务将该目录传给 `verify_project_delivery`；新任务省略 `directory` 时默认使用 `deliverables`。

项目级标准交付由 Zelos 宿主确定性生成：固定入口为 `deliverables/<projectTaskId>/manifest.json`（`zelos.project-output.v1`）。入口的 `revisionDirectory` 指向独立版本目录，包含 `summary.json`、`sources.json`、`relations.json`、`checksums.sha256` 及 `drawings/<source SHA256 前16位>/`。每份已核验图纸在该子目录直接提供 `terminal-result.json`、`terminal-result.xlsx` 和保持相对结构的证据；原件及目录外转换附件在 `attachments/` 中保存，完整原始路径映射在索引的 `files[].originalPath`。

主 Agent 负责逐图核验、协作和业务说明，宿主负责标准项目索引、固定版本文件复制和标准 ZIP。宿主会保留未核验、排除、参考、失败和缺交状态，程序依据 `entries` 与 `deliveryStatus` 展示。发布时先写版本文件，最后原子更新固定入口；此前已发布的版本保留。API、磁盘和标准 ZIP 使用相同索引与哈希。详细接口见 Zelos 的 `docs/design/project-output.md`。

桌面 GUI 测试、自动测试和服务调用交付同一种结果目录。每份图纸独立保存 `terminal-result.json`、`terminal-result.xlsx`、`manifest.json`、`layout.json`、`crop-manifest.json`、`review-queue.json`、`validation-report.json`、`recognition-report.md`，以及 `raw/pages/` 完整页图、`raw/overview/` 总览、`raw/crops/` 裁剪图、`raw/model-responses/` 原始响应和 `evidence/` 图像证据。证据目录保留清单、布局图、标注图；有拓扑时另有局部拓扑图与连接视图/响应。项目级覆盖清单不得替代单图结果。

完整识别同时保存 `drawing-identity.json`，按 [cable-cabinet-recognition.md](cable-cabinet-recognition.md) 记录图号、本柜身份、全页电缆出口与去向观察、逐根分支对账及证据。这份附表随现有交付包保存，语义与覆盖由主任务对照原图核验；宿主继续按既有 JSON/Excel 合同验证文件与引用。

最终执行 `runtime.py run verify_delivery --task-dir <task> --source <prepare_pages 的输入>`。该检查不修改识别数据，验证既有文件是否齐全、自洽，写入 `delivery-manifest.json`。其中 `delivery_valid` 只代表文件交付检查，`recognition_accuracy_verified=false` 不会因 Schema 或 Excel 通过自动变为真。复核状态原样保留。未提供 `--source` 时明确标记未独立核验原输入，不把包内哈希一致当成源文件真实性证明。

接线网络有独立范围要求：传入 `--require-connectivity` 后，缺少网络、连接视图或原始拓扑响应必须失败。没有接线识别的结果不得通过填空数组冒充完整接线成果。图纸归类任务仍只交付归类及图片，不强行产生端子表。

宿主核验同时检查端子瓦片和 `connection-view-manifest.json` 中所有 `requires_response=true` 的连接视图查看回执，按当前图片 SHA256 匹配。生成图片后须逐张用 `read/view_image` 实际查看并检查对应拓扑；图片更新后重新查看。识别出电缆时，交付需包含必需连接视图及直接芯线连接。

可以通过 `--archive <任务目录外的新ZIP>` 生成可搬运成果包，包内保持相对路径。`delivery-manifest.json` 为附加文件索引，不修改 XDTerminal 的业务 Schema。归档只收录规范成果与原始证据，不打包临时脚本、运行环境或其他任务。保留所有原始识别值，缺失信息通过状态和报告表达。

当前 XDTerminal 远端接收器按原名接收 JSON、Excel、manifest、layout 和原始页图。它尚未同步所有额外裁剪、证据图和执行响应。迁移验收应同时核对完整文件包；测试阶段文件打包通过，不等于该接收器已完成全量附件传输。
