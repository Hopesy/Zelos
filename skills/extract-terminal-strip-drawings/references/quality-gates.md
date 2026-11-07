# 质量门禁

## 目录

- [1. 初始阈值](#1-初始阈值)
- [2. 硬失败](#2-硬失败)
- [3. 必须复核](#3-必须复核)
- [4. 状态传播](#4-状态传播)
- [5. 去重和冲突](#5-去重和冲突)
- [6. Excel 门禁](#6-excel-门禁)
- [7. 最小测试矩阵](#7-最小测试矩阵)

## 1. 初始阈值

原型阶段固定并在 `validation.quality_gate_version` 记录：

| 门禁 | 初始值 |
| --- | ---: |
| 非空字段最低免复核置信度 | 0.80 |
| strip 方向最低免复核置信度 | 0.75 |
| 高置信非端子页阈值 | 0.90 |
| 可疑空结果文本框数 | 20 |
| 重叠行去重 IoU | 0.50 |
| 坐标回映允许误差 | 1 px |

置信度只用于触发复核，不能替代证据或跨来源一致性检查。

当前捆绑脚本同时执行 v1.0 与 v1.1 门禁。`merge_and_validate.py` 和 `connection_network.py` 执行以下拓扑引用、几何、覆盖和电气关系校验，`export_results.py` 执行 v1.1 工作表回读，`draw_evidence.py` 生成用于人工视觉核验的拓扑证据图。

## 2. 硬失败

以下任一条件令 `result_status=invalid`：

- JSON Schema 不通过或出现未声明字段。
- `schema_version` 不受支持。
- page、region、tile、strip、row、evidence 或 review ID 重复。
- 引用了不存在的 page、region、tile 或 evidence。
- `crop-manifest.json` 中任一 tile 没有通过 Schema 的模型响应。
- 非空字段或候选值没有证据。
- `bbox_norm` 越界、零面积、包含非有限数，或 tile 到原页无法回映。
- 同一页不同业务行复用完全相同的 `row_bbox_norm`；先合并同一物理行的重复观察，按原图恢复各端子排的独立起点及各行坐标。
- 端子字段证据与所属 strip 完全不相交。拓扑证据按自身 cable/edge/node 几何校验，不适用此条 strip 相交规则。
- 同一字段候选重复，或候选与已选值相同。
- 单个 strip 的方向出现 `mixed`。
- 方向与阅读方向不兼容。
- `sequence_index` 重复、不连续或与声明阅读方向矛盾。
- `needs_review=false`，但子字段存在复核状态或 review reasons。
- `review_queue` 与结果树中的开放复核状态不一致。
- Excel 回读与最终 JSON 任一业务单元格、行数或顺序不一致。
- v1.0 对象含 `connection_network`，或 v1.1 的 `provenance.features` 含 `connectivity` 却缺少 `connection_network`/`validation.topology_valid`。
- cable、conductor、node、edge ID 重复，或 cable 与 conductor 的双向成员关系不一致。
- node/edge/cable 引用了不存在的 terminal row、cable、conductor、node 或 evidence。
- edge 自环、端点不存在、端点与 edge 页码不同，或 edge 折线端点没有落在所引用 node 的容差内。
- `terminal_port` 缺有效 `{strip_id,row_id,side}`；`cable_tap` 不在所属 cable 的 `route_polylines_norm` 容差内；每根 cable 的 `remote_endpoint` 数量不为 1。
- `core_branch` 不是连接一个 `terminal_port` 与一个 `cable_tap`，或 `jumper` 不是连接两个 `terminal_port`。
- `no_junction_crossing` 带电气关联字段或被任一 edge 引用；把 cable 束路由当作导电 edge。
- 最终拓扑证据仍为 `view_normalized`、坐标无法回映，或拓扑证据与其 cable/edge/node 自身几何不相容。
- `topologyModelResponse.view_id/view_ids` 引用未知 connection-manifest 视图，或 `view_ids` 没有覆盖该响应声称用于拼接的全部必需视图。
- 存在连接网络且 `validation.topology_valid=false`。

硬失败时仍保存原始响应和 `validation-report.json`，但不得把 Excel 标为有效结果。

## 3. 必须复核

以下情况结构仍可有效，但必须进入 `review_queue`：

- 字段置信度低于 0.80。
- strip 方向置信度低于 0.75或方向为 unknown。
- 存在候选值、多模型冲突或 OCR 与模型不一致。
- `terminal_no` 缺失。
- 同一物理端子排内多个行记录了相同非空端子号（按 NFKC 与首尾空白规范化比较，`01`、`1`、`1A` 分别保留）。逐行回看编号与行锚点；仍需复核时，每个相关 `terminal_no` 保留 `needs_review=true`、`ambiguous_grouping` 或 `manual_review_required`，并各有一个指向该字段的开放复核项。组装预检与接收校验共同检查，其他排上的同号按各自范围保存。
- 业务左右侧、行分组或阅读顺序不明确。
- partial 行未能与相邻 tile 完整行合并。
- 相同位置的重叠 tile 给出不同文字。
- 连接编号不符合旧正则；必须保留值，只报 `unrecognized_connection_format`。
- 已检测到 terminal region，但最终结构化行数为 0。
- 页面最终 0 行且文本框数不少于 20，除非同时满足：`page_kind=non_terminal`、置信度不低于 0.90、terminal region 数为 0。
- 页面类型为 unknown 且没有足够证据证明是非端子页。
- cable 标签或远端去向不可读，导体归属不明，或者可见连接没有唯一 cable/conductor 关联。
- 普通交叉是否存在接点无法确认；不得在复核前创建电气连接。
- continuation 未能在相邻 view 中按几何、走向、线型和标签全部相容地续接，或路由关键端点位于裁剪范围之外。
- 同一端子侧存在多个非短接附件、可见端子连接没有拓扑 edge，或短接文字/图形没有对应 jumper edge。

## 4. 状态传播

确定性计算，不接受模型自行清除上级状态：

```text
field.needs_review
  -> row.needs_review
  -> strip.needs_review
  -> page.needs_review
  -> result_status=needs_review

network item.needs_review
  -> connection_network.needs_review
  -> result_status=needs_review
```

每个 true 状态至少有一个稳定原因码。`review_queue` 为所有最细粒度开放问题的去重集合，`target_path` 使用最终 JSON Pointer。上级传播状态不重复制造内容相同的复核项。

拓扑校验发现行 `jumper` 有值但缺对应边时，共用合并器保留该值和证据，将 `orphan_terminal_connection` 写入字段、行、端子排、所属页及网络的复核状态，并在原字段保留一项开放复核记录。组装、Excel 导出和调用方接收复用同一语义检查，拒收遗漏复核项或上层状态仍标为通过的草稿。已明确登记的未解决观察仍可按 `needs_review` 交付。

项目汇总分别列出结构与文件核验结果、开放复核项及实际原图覆盖。`topology_valid` 表示引用和几何约束通过；完整短接、电缆和去向质量须逐项结合原图及开放问题记录说明。处理复核项时先按原因和端子排归组，补取相关原图后更新观察并重跑合并、项目预检和 Excel 回读。

复核路径从当前 `terminal-result` 或 `draft` 根定位到实际存在的字段或结构，字段值为 null 时路径仍有效。外层调用封装独立处理。共用成果校验器解析路径并核对每页 `terminal_region_count`、`structured_row_count` 与实际交付排/行数；导出与远端接收沿用同一检查，原始草稿保留供返工。

最终成果的端子排和行矩形复用 `terminal_common.validate_bbox` 检查有序、非空、有限的页面范围；同页行框按物理坐标检查完全重合，错误回执同时给出两条行框的 JSON Pointer。不同页可使用相同归一化坐标，邻接或局部重叠框继续保留各自位置。该检查只报告错误，原始观察和业务值保持原样。

可选字段 `left_line`、`right_line`、`jumper`、`purpose`、`function_text` 为 null 且没有候选时，不自动触发复核。`terminal_no` 为 null 必须触发。结构合法但信息开放的拓扑问题使用 review；引用断裂、非法连接或坐标错误使用 `topology_valid=false` 和 invalid，二者不得混淆。

## 5. 去重和冲突

1. 先将所有 bbox 回映为原页归一化坐标。
2. 仅在同 page、同 region 内比较。
3. 规范化文字一致且 row bbox IoU >= 0.50 时合并，证据取并集。
4. 同一位置候选冲突时形成一个逻辑行和多个候选，不输出重复 Excel 行。
5. 合并完成后重新分配稳定 `row_id` 和连续 `sequence_index`。
6. 不允许仅因 terminal_no 相邻或相同就跨远距离合并。

## 6. Excel 门禁

从最终 JSON 单向生成工作簿，然后重新加载并检查：

- strip 数与数据 Sheet 数相同。
- “识别概览”的 strip_id 和 Sheet 映射完整且唯一。
- 每个端子 Sheet 行数等于对应 `rows[]` 长度加一行表头。
- v1.1 端子 Sheet 固定保留 A-I；存在连接网络时固定追加 J-N，总列数为 14。
- 第 n 行对应 `sequence_index=n`。
- A-I 与端子行 JSON 完全一致；J-N 与确定性连接摘要完全一致；null 对应真正空单元格。
- J-M 只接受直接落在当前 `terminal_port` 的 `core_branch`。L 按 strip 方向将 `left|right` 转换为竖向“左|右”或横向“上|下”，方向未知时为空。仅经 `jumper` 获得的对端电缆、芯线、连接位置和远端去向不得复制到本端 J-M，只能写入 N 的连接说明。
- 单元格按文本保存，前导零、大小写和标点不变。
- 不存在模型响应绕过 JSON 写入的额外行或字段。
- 存在连接网络时继续保留“电缆清单”和“连接拓扑”附页，并逐单元格回读。
- 端子 Sheet 使用 A4 横向、单页宽度和适应页面；回读校验横向、宽度适配、页面适配及 E/F/H 技术列折叠。
- 工作簿记录的 JSON SHA-256 等于最终文件哈希。

一致率必须为 100%。

## 7. 最小测试矩阵

1. 非空字段无 evidence，Schema 或业务校验失败。
2. 候选无 evidence，校验失败。
3. optional null 不触发复核，terminal_no null 触发并传播。
4. 可见号码 1、模糊、3 时中间不得生成 2。
5. `4n101` 被保留并只产生格式警告。
6. 单横向、单竖向、同页横竖混排均得到正确 page/strip 方向。
7. 单 strip 写 mixed 时校验失败。
8. tile 四角和任意内部 bbox 回映误差不超过 1 像素。
9. 两个重叠 tile 相同结果合并为一行。
10. 两个重叠 tile 冲突结果形成候选和一个复核项。
11. region 已检测但 0 行时不能得到 valid。
12. 高置信非端子负样本允许合法空结果。
13. review 状态逐级传播且 queue 无遗漏、无重复。
14. Excel 回读后 Sheet、行序、字段、空值和前导零 100% 一致。
15. 未带 v1.1 字段的旧 v1.0 fixture 继续通过；v1.0 增加 `connection_network` 必须失败。
16. v1.1 仅含 `semantic_fields` 时可无网络；`features` 含 `connectivity` 时缺 network 或 `topology_valid` 必须失败。
17. cable/conductor 双向成员关系不一致、重复 ID、未知引用和每 cable 非唯一远端端点均失败。
18. `core_branch`、`jumper` 端点类型错误或 edge/node 页码、几何端点不一致均失败。
19. 普通交叉作为 `no_junction_crossing` 时不产生导通；任何 edge 引用该节点均失败。
20. continuation 只有在相邻视图且几何、走向、线型、标签相容时才合并；否则保留 `open_route_endpoint` 复核。
21. bundle route 与 conductor edge 分离；把粗束线直接输出为导电边必须失败并报 `bundle_conductor_confusion`。
22. topology evidence 可在 strip bbox 外且能通过自身几何校验；无法回映或落在无关 cable/edge/node 上必须失败。
23. `purpose`/`function_text` 缺失不破坏 v1.0；非空值无 evidence、复核状态不向上传播时失败。
24. `topologyModelResponse` 合法实例通过；缺 view 变换、无 evidence 的非空对象、未复核 continuation 和非法 crossing 实例失败。
25. `view_ids` 精确覆盖本响应使用的 connection-manifest 视图；未知、遗漏或伪造 view ID 均失败。
26. v1.1 端子 Sheet 保持 A-I 顺序并追加 J-N；J-M 仅输出本端直接 `core_branch`，L 按横竖布局显示连接位置，短接对端连接只进入 N。
27. Excel 回读精确检查新增列、表头、行列数、附页和打印设置；任一不一致均失败。
