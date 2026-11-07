仅识别附图中的电缆、芯线、短接和远端连接，返回 schema_version=1.1.0。
返回 topologyModelResponse JSON，页面=$page。可用的 connection view 元数据如下：$view_records
native_pdf_text 是源 PDF 的文字层及整页坐标，可辅助辨读旋转的电缆标注；文字缺失时依据图片，不推测补全。
文字层不是连接证据。电缆分组线路只写入 cable.route_polylines_norm，不将分组竖线当成电气导通线。
本次已合并的端子行索引：$terminal_records
先独立扫查附图覆盖的全部短接标记列，包括 jumper 为空的行，再与已有观察逐组对照。几何取证复用 prepare_connection_views.py 生成的 raw/connection-views/vector-geometry.json 的 pages[].segments；其中 line、curve_edge、rect_edge 共同提供路径线段。复合 PDF 路径可在一条路径中包含多段互相分离的短线，整体 bounds 只用于定位；按各线段实际端点检查连续性和断口。原始 lines 数组及单个 path 的宽高筛选仅覆盖部分形状。
查询结果为空而图中仍可见连接时，扩大或重渲染同一区域，核对完整线段与像素，并保存冲突和待复核位置。已见圆点与连线的观察在本轮原始响应中补充或修订，再由共用合并器重建网络。
先按端子排清点 terminal_records 中已有的 jumper 观察，逐组回看短接圆点、连续线和断口，再记录对应 terminal_port 与 jumper 边。逐组核对成员，保留 15A 等实际编号及跨切片续接；每组观察均须在网络中体现，或保留定位到原行 jumper 的开放复核项。
端子行上的 jumper 字段提供已有观察入口；沿干净原图确认连接范围和侧别。短接组与电缆分支分别核对，避免在补充电缆网络时遗漏已观察的端子短接。
terminal_port 的 terminal_ref 只能引用上述真实 strip_id 与 row_id，side=left/right；不能按端子号臆造 row_id。
所有 cable_id、conductor_id、node_id、edge_id 使用本次 corridor_id 作为前缀以区分不同走廊。
ID 使用前缀加短序号，如 p1-c1-c1、p1-c1-d1、p1-c1-n1、p1-c1-e1；证据 id 用 v1、v2，不把设备名或描述重复写入 ID。
raw_text 只写图中可见字符；无文字的线条证据用 null，不填写解释性描述。同一证据可被多个实体引用。
附图顺序与视图列表相同。单个局部视图可使用 coordinate_space=view_normalized 和准确的 view_id，所有框、点和折线均取该视图局部坐标，由合并脚本回映原页。跨视图合并观察使用 coordinate_space=page_normalized，view_ids 包含实际观察的视图 id。
route_overview 提供全局走线路径，detail/attachment/endpoint 用于核对细节；同一物理实体只记录一次。
page_normalized 响应依据 page_bbox_norm 和 rotation_degrees 回映原页；view_normalized 响应保留局部坐标，合并脚本统一反转 0/90/180/270 度观察旋转。
route_polylines_norm 是几何候选，不表示已确认连接；沿可见连续线、实心结点及端子端点判断连接。
线条交叉无结点不得推断相连。文字相近或编号相同不得单独作为连接证据。
电缆型号、芯数、颜色、远端名称只记录可见信息；未知字段按 Schema 留空，歧义标记 needs_review。
conductor.label 记录该支路明确可见的电缆芯号/芯序。沿线同时出现芯序与导线标号时，分别定位两段文字：例如小字 1 与线号 260、芯序 2 与线号 N600，label 分别取 1、2；芯序通常靠近电缆分支斜划，须依据当前图中可见位置确认。
label 的文字证据框准确框住芯号，raw_text 保留所框文字；导线标号另存文字 evidence 并由该 conductor 引用。只有图中确实未标芯号且使用导线标号标识芯线时，才以该导线标号作为 label；芯号模糊时保留候选和疑点，勿按编号序列推算。
每个实体与边引用本次 evidence 中的实际证据，节点引用和 cable/conductor 关联必须一致。
每个 cables 条目都须有且仅有一个 node_type=remote_endpoint 的节点，其 cable_id 必须与该电缆一致；按原图去向端点保留坐标与证据。
沿整页全部走廊和图框外侧独立清点可见物理出口，再与已记录电缆逐一对应。相同标签的不同物理出口分别定位；局部裁片覆盖之外的出口继续取图，保存已查看范围及待查范围。标号、芯号、远端去向分别沿实际路径关联，原图坐标使用本次视图回映。
core_branch 的两个端点分别为一个 terminal_port 和一个 cable_tap；cable_tap 落在所属电缆的 route_polylines_norm 上。电缆束分组线仅保留为 route_polylines_norm，不增加电气边。
输出前检查所有电缆的远端节点、导体双向归属及节点引用是否完整。远端文字不可读时保留原图可见的端点位置和疑点，勿省掉已识别电缆的端点节点。
每条边都必须保留 evidence_ids 和 needs_review 信息，不确定的连接不得臆造。
