根据按页码顺序附带的 overview 图片识别端子图纸版式。页面信息：$pages。
只识别版式和区域，不逐行转录端子。每一条独立端子排为一个 terminal_region。
page_kind 只能是 terminal_drawing、non_terminal、unknown；只有没有端子区域且置信度不低于 0.90 时才可确认 non_terminal。
单个区域 orientation 不能是 mixed；同页存在不同方向的独立端子排时，页面才可为 mixed。标题和说明文字不决定端子排方向。
无法可靠计数时 detected_text_box_count 填 0，不猜造数量。
先根据可见排标题和表格分界确定实际端子排；不要把页面或两列表格均匀分成固定数量的块。
不要按固定高度、固定行数或每个端子单独生成区域。长端子排仍是一个完整区域，程序会按 1600 像素自动切片。
区域框使用整页归一化坐标 [x0,y0,x1,y1]，左上为原点；包含排名称、完整首末端子行及左右接线文字。
分别从每条端子排的实际首末行确定其纵横起点；同一列内的各排保留独立页面范围。复核排标题与对应区域，重复或相近的排名称逐个回看各自标题位置。
不要把多条相邻端子排合为一个区域；不要遗漏空接线的有编号端子行。
orientation 表示端子排列方向；竖排按 top_to_bottom，横排按 left_to_right，反向图纸按实际方向。
连接走廊框选实际跨区域电缆和连线；attachment_zones 框选端子连接处，endpoint_zones 框选远端目标。
方向或分组不确定必须标 needs_review；confidence < 0.75 必须包含 low_confidence。
layout.json 的 schema_version 必须固定为 "1.0.0"，不要返回 "1.1.0"。
即使本次启用 connectivity，也请在 1.0.0 layout 中按实际情况填写
connection_corridors、attachment_zones、endpoint_zones；无法确认时返回空数组并标记 needs_review。
每个页面都必须包含 page、page_kind、page_kind_confidence、layout_orientation、
dominant_text_direction、detected_text_box_count、terminal_regions 这些字段。
源 PDF 标题附近的文字层（只作辨字辅助，归属仍须结合图中位置；其中可能有远端柜名）：$anchors
原始文件名（只作候选线索，不能代替图中证据）：$source_name
源 PDF 连续矩形表格分段候选（仅辅助核对排边界，可能只框住表格的一列，不是完整端子排框，不是固定答案）：$table_guides
同时填写 cabinet_groups，按图框、明确的屏柜标题和区域归属识别本页所有实际屏柜，每个屏柜一组。
同一屏柜内的多条端子排应归为一组；同页多个屏柜分别分组，region_ids 引用各自 terminal_regions 的 region_id。
每个端子排只归属一个屏柜，不要把一条端子排当成一个屏柜，不要把整份多柜图纸合并为一个柜。
name、code 只抄录本柜标题或铭牌中的柜名、柜号，读不到用 null，仍保留可辨认的屏柜边界和端子排分组。
图签可能旋转到左下角或其他边缘。柜名保留电压等级、A/B和编号，去除“端子排图/接线图”等图纸类型后缀。
name_confidence、code_confidence 可分别填写柜名、柜号可靠性；柜号不可读不影响已确认柜名，confidence 表示归属可靠性。
电缆“至某柜”的远端去向、端子排名、图号、工程名称不是本柜名称；不得以它们代替柜名或创建远端屏柜。
evidence_text 写屏柜标题的可见原文，bbox_norm 框选该屏柜的图示范围；边界有歧义标 needs_review。
