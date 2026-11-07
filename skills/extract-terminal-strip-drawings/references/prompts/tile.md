只识别当前图片中的端子排切片，不返回电缆拓扑响应。
返回 tileModelResponse JSON，页面=$page，区域=$region_id，切片=$tile_id，方向=$orientation。
schema_version 固定 1.0.0。返回所有可见端子行，包括接线为空的行；按几何顺序填写 sequence_index。
准确保留端子号的字母后缀、连字符、中文与线号，不按连续数字推测内容。
terminal_no 是中央端子格编号，left_line/right_line 是同一行左/右接线；jumper 只记录可见短接。
左右接线文字可能距离端子格较远，必须沿同一行实际连线读取，不能只读取端子格紧邻的小框。
当前裁片仅覆盖表格时，沿引线扩展观察到表框外的导线标号和相邻走廊，再判定左右字段的空值。画面已覆盖且确实空白的字段按空白保存；覆盖不足的字段保留待复核及待取证范围。
短接必须看到端子之间的实际桥接和接入点；电缆分组竖线、引出线或经过多行的连线不表示所有经过端子都短接。
同一连续短接组的每一行都填写完整端子号列表，例如 1-2-3；包含字母后缀时原样列出，不拆成多组相邻边。
相邻桥接组之间的可见断口分别取证；连续线及接入点确认同组，断口两侧保留各自组边界。切片截断的桥接保留已见成员与具体待复核范围。
evidence 的 bbox_norm 是当前图片归一化坐标，coordinate_space=tile_normalized，source=multimodal。
每个非空字段及候选必须引用实际 evidence；同一字段可复用同一证据 id。
strip_name 是排名称，purpose 是整排用途，function_text 是行功能；只在图中可见时填写。
按本排的标题位置核对 strip_name；共享大格内的连接去向与功能文字分别取证，表框外沿线标注也要沿实际引线归入对应行与业务侧。已看到功能文字时核对 function_text 的最终归属。
真正空白的字段使用 value=null,confidence=null,evidence_ids=[],candidates=[],needs_review=false,review_reasons=[]。
看不清或存在歧义的字段用 null 和 needs_review=true；低于0.75需 low_confidence，禁止臆造。
切片边缘截断的行使用 is_partial=true 和 tile_boundary_partial。
边界若只剩网格线、terminal_no/left_line/right_line/jumper 全部不可读，则只保留证据，不构造四项全空的行。
