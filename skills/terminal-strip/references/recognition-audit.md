# 逐行视觉核对与字段约定

新建图纸识别场景使用 `zelos.terminal-quality.v1`。主任务将这一策略传给子任务，宿主独立核验时强制检查。历史交付保留原版本，补跑使用当前场景策略。

## 视觉覆盖

逐个用 `read`（本机、云端均支持）或云端 `view_image` 打开 `crop-manifest.json` 中每张 tile。宿主保存真实图片字节的 SHA256 和调用回执。原生文字可以辅助识别；每个 tile 的图形、连接片、字段角色及首末行都要进行视觉核对。联系表或缩略总览用于导航，逐 tile 回执用于验收。图片变化后重新查看对应版本。

最终 JSON 导出后运行：

```text
python scripts/runtime.py run prepare_quality_audit --task-dir <task>
```

此命令创建全为 pending 的 `recognition-audit.json`，已有文件继续填写。按实际检查将 `views[].status` 设为 `reviewed`，保留生成的 tile_id 与图片哈希。未查看项保持 pending，并继续完成检查。源 JSON 修订后重新核对受影响的行，再更新 `result_json_sha256`。

## 连接片

每行 `jumper_state` 必填：`none`（已查看且未见连接片）、`present`（已确认端点）、`uncertain`（端点/线条待确认）。待确认行的 canonical `jumper.needs_review`、`row.needs_review` 均为 true，附对应复核项和证据。

文字转录前先单独检查端子圆圈与连接杆，记录每段连接杆的首末端点和中途断开位置；随后再核对文字字段。连续空接线行也逐行检查圆圈和杆线，短连接片可连接两行，长连接片可跨多个空白行；孤立圆圈按独立端子保留。跨瓦片的杆线沿重叠区接续，并用相邻图确认组边界。完成所有组后再填写 `jumper_state`，逐一复核填为 `none` 的行。

相邻行都出现圆圈时，逐对查看两圈之间的杆线：每处空隙都结束当前组，即使端子编号连续、两行紧邻或两侧文字均为空。转录脚本中的 `o`/`.` 只作为圆圈候选标记，组成员由实际连杆连通关系确定。保存跨组边界的放大图，回读最终 JSON 的组标签，检查解析脚本是否把相邻独立组再次合并。

已确认组写入 `jumper_groups`：

```json
{"strip_id":"strip-1","row_ids":["row-7","row-8","row-9"],"grounded":true,"evidence_ids":["ev-jumper"]}
```

使用最终结果的真实 strip_id/row_id。成员按最终行顺序排列，以可见端子号用 `-` 连接，明确接地追加 `;PE`。例如以上端点编号为 7、8、9 时，三行 `jumper.value` 都填 `7-8-9;PE`，三行都携带组的 linework/text_box 证据。仅首行写组、其余成员为空会在核验时被检出。连接关系未确认时保留 uncertain，继续查看相邻 tile 或扩大范围。

图上连接杆清楚、但某成员未印编号时，`jumper_groups.row_ids` 仍列出整组所有实际行，增加 `needs_review: true` 和具体 `review_reason`。整组各行的 `jumper_state` 为 `uncertain`，`jumper.value` 保持 null、携带整组图形证据，`jumper.needs_review` 与 `row.needs_review` 均为 true 并进入复核。保留该未编号端子的真实行及 null 编号；避免删除它或把其余已编号成员写成一组完整的短接结论。

## 字段口径

旋转和页面方向变化后仍使用同一业务映射：设备端子 → `left_line`，外部线号 → `right_line`，功能说明 → `function_text`。原图所有可见连接标识应完整保留，包括 `R1+ / L1+` 等多个标识。

每个端子排先根据标识和连接上下文确认字段角色，再映射业务列。设备及引脚标识（例如 `+TA-1A:S1`、`-8D12:3`）与线号（例如 `A111`、`4n102`）分别判断；在图面右侧的设备端子仍归入 `left_line`。复合标识与角色疑问保留完整原文、候选和复核理由，避免整列机械复制物理左右。连接网络 `terminal_ref.side` 使用相同业务口径。

按每段表头及实际行内容建立角色判断，功能说明与外部线号分别保留；核对时重新观察原图，再与结果比对。`fields` 中的角色来自图面语义及连接证据。宿主检查角色记录与结果的一致性，独立原图评分继续检验这些角色判断和识读内容。

`rows[].fields` 逐条记录可见字段，角色取 `device_terminal`、`external_wire`、`function`；每条包含 `value` 和最终 evidence_ids。例如：

```json
{"strip_id":"strip-1","row_id":"row-1","jumper_state":"none","fields":[
  {"role":"device_terminal","value":"-8D12:3","evidence_ids":["ev-device"]},
  {"role":"external_wire","value":"R1+ / L1+","evidence_ids":["ev-wire"]},
  {"role":"function","value":"装置电源+","evidence_ids":["ev-function"]}
]}
```

原图仅提供物理两侧且业务角色待确认时，保留 `drawing_left` / `drawing_right` 观察，按阅读正向映射并记录复核原因。横向图先旋转至端子号可读的正向再定位两侧。功能文字仍单列。字段记录与结果逐字一致；各非空连接/功能字段均有角色核对记录。

## 验收

```text
python scripts/runtime.py run verify_delivery --task-dir <task> --source <prepared-input> --require-quality-audit
```

宿主 `verify_project_delivery` 另外核对 tile 图片哈希是否存在于该子任务的实际图片查看回执中，并保存视图分母、已核对视图、实际发送视图、行数及连接片组数。准确率另以原图独立评分记录为依据。
