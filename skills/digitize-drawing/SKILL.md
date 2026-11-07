---
name: digitize-drawing
description: 在 Zelos 中将电气图片、PDF、DWG 和 DXF 数字化为可编辑 DXF 与 MCDESIGN 2.0 单 JSON，复用已部署的 XDTrace 固定工具、符号库及 Recad，执行逐图核验和项目交付。
---

# 数字化图纸

Zelos Agent 负责识图、计划、协作和图片验收。本技能运行包提供 XDTrace 固定算法、163 类符号库及业务 Python 环境，固定依赖 `zelos-recad`、`zelos-repdf` 公开包，复用文档 MCP 服务使用的同一引擎。数字化固定流程通过通用工具 `run_skill` 调用；交互式文档工具沿场景 MCP 连接动态发现。命令及参数见 `runtime.json`。

先读 [执行与交付](references/workflow.md)，调用 `run_skill({"skill":"digitize-drawing","command":"doctor","args":{}})` 并保存就绪结果。随后清点原件并组织子任务。环境异常如实记录，继续可独立完成的清点工作；运行包由部署流程安装。

## 项目组织

- 完整数字化先清点全部原件，保存页数、类型、来源哈希和覆盖状态。包括单张原图在内，均调用 `register_project_sources`，原件标记 process，参考索引和符号库标记 reference。筛选请求完成预检清单即可。
- 一份原始文件对应一个子任务，其全部页与视图保持同一归属。使用 `spawn_agents(mode=parallel)`、`workspace=isolated`，显式传入 `sourceId`、完整原件及必要索引，子任务从技能内置资源建立自身符号库快照。默认并行 4 个，余项等待槽位。每份原件只派发一次，恢复沿用任务与已有检查点。
- 主任务答复子任务业务问题、确认消息、核验交付并汇总；无新事项时结束本轮等待宿主唤醒。记录人工选图、手动派发、业务代答及成果代修等介入。

## 单图流程

1. 准备原图、全部页及符号库快照。PDF 逐页处理；图片保留原尺寸。通过run_skill 的 prepare 命令 准备输入。CAD 先 inspect 并制定打印计划，再 prepare 由 Recad 转图；当前适配使用 Model 视图，发现其他有效布局时记录未覆盖范围并请求主任务处理。
2. 读 [XDTrace 识别协议](references/xdtrace/recognition-workflow.md)，按 XDTrace `recognition_workflow.py` 的 prepare → build → submit 操作。Agent 看整图、全部分块、候选图册与文字对照，填写 internal-plan.json 和绑定 buildSha256 的 decisions.json。保留文字为 TEXT/MTEXT、库符号引脚序号、真实 GROUP、导线端点及未知连接。
3. submit 发布候选后，由**当前 Zelos 子任务继续**调用run_skill 的 pipeline 命令，指定 job、candidate、cadInput 和新 output 目录；宿主冻结输入并保存转换、CAD 服务作业和全部输出的哈希回执。该运行环境由 Zelos 负责后续调度，需自行完成独立核验、视觉验收、结果索引和结项。
4. 查看当前 visual-evidence.json 的整图、差异图及含回路/功能文字的原图/CAD 局部；纯图框、边框分区、标题栏装饰及品牌标志按免验范围记录 regionScopes 的依据，checkedRegions 仍覆盖全部区域。保存 acceptance.json 的实际结论、dxfSha256、checkedRegions、summary 和 issues；passed 时省略 restartStage，每项 issue 填 stageKey、severity、至少 5 字的 detail 和 1–10 个功能区域 evidence。发现主要错漏时修正已有计划，重新 build/submit，使用新输出目录重跑核验，最多两轮自动修正；仍有主要问题时保留 failed/blocked 及证据。
5. 生成 `deliverables/digitization-result.json`，调用本技能 verify 命令 检查当前版本。通过后登记交付文件、结束子任务；主任务调用宿主 `verify_project_delivery`，宿主同时核对服务器保存的转换/核验回执、完整输出哈希及实际图片查看回执。项目标准入口由宿主发布到 `deliverables/<主任务ID>/manifest.json`。

分别报告执行状态、CAD/交换核验、Agent 图片验收、人工复核和源图未决连接。人工复核维持 pending，准确率需附样本、分母和原图证据。保留原件、历史候选与真实失败记录。

宿主记录技能运行版本、输入与输出哈希、进程或容器身份。停止时回收整个执行进程树；执行器失联后运行包按租约自动退出，重启继续清理遗留运行。相同参数重试复用哈希一致的可信回执；修订使用新输出目录。
