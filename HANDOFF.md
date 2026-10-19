# Zelos 任务交接

更新时间：2026-10-18，北京时间。工作区：`C:\Users\zhouh\Desktop\Zelos`，Windows / PowerShell。

## 本轮最新状态（优先于后面的历史记录）

- **Pi 升级与 pi-code 接入（2026-10-18）**：服务端、执行镜像及 Pi 家族 overrides 已统一锁到 1.3.0；新增 pi-code 1.5.2、jiti 2.7.0。构建校验覆盖版本、锁文件和 pi-code 原语接口。通过宿主适配加载 matcher、条件判断、JSON verdict、prompt/agent runners；配置发现、账户、权限、工具执行和业务子任务仍由 Zelos 管理。
- **配置与 hooks**：个人 → 已授权祖先 → 当前目录；同层 local 高于 shared，.zelos 高于 .claude。新增 HTTP/prompt/agent/async 支持、disableAllHooks 和 allowedHttpHookUrls；沿用 frozen snapshot、deny/ask/allow、角色范围和执行回执。模型 hook 使用任务账户并入账；agent hook 提供经过宿主权限检查的只读工具。异步检查在 finish_task、verify_project_delivery 和 Stop/SubagentStop 前收齐，停止会取消并收尾。完整合同与示例见 [HOOKS.MD](docs/HOOKS.MD)。
- **实际兼容修复**：Pi 1.3 在 reload 时废弃旧扩展上下文；MCP 刷新已移到新 runner 绑定之后。另修复异步 hook 未收齐时误阻止 finish_task、启动模型 hook 用量缺少定价标记；保留旧中断 hook 回执键，恢复时进入核对流程。新的读取检查保持任务完成状态。
- **本轮验证记录**：日志集中在 `.qa/pi-upgrade/`。前端 165 项、配置/权限/角色与扩展 UI 21 项、生命周期 25 项、权限/导航 19 项通过（该组另有 1 项平台跳过）、SDK/原生工具/插件门禁 47 项、会话/检查点/后台输入 12 项、桌面 WebSocket 16 项通过。真实 Pi 四类 hook、真实 Docker env/command hook 和用量回归 14 项通过；资源 reload 与 hook 集成最终 15 项通过，见 `reload-hooks-final.log`。各组有重叠，用例数分别记录。
- **最新部署**：两个本地镜像已更新；当前 `zelos-app` 使用镜像 `sha256:7dcc667ae988cf716e62ed24f2f6f0b09614c816507e4980a0aaa7a5081dcf5b`，保留原环境、端口、Docker socket 绑定和 `zelos-local-data` 数据卷。565 个后端文件与本地构建一致，容器 healthy，3100 健康接口正常；容器内再次确认 Pi 1.3.0 / pi-code 1.5.2。运行镜像源哈希为 `bf904d24db5c64c271b6cc2beb288d9633306509055978f22f120b9997a2fce5`。桌面已正常关闭再打开；最新启动器 exec 会话 **25272**，日志 `C:\Users\zhouh\.zelos\logs\launch-desktop-1792301094570.log`。保持该启动器运行；下面历史启动器编号已经过时。没有发布远端镜像或重新进行图纸验收。
- **服务端全量回归完成（2026-10-18）**：构建通过，186 个 `App/server/test/*.test.mjs` 文件完整顺序扫描结束。原始扫描 `full-2.tap` 共 882 项：876 通过、4 项因两个集成组总超时取消、2 项条件跳过；生命周期完整复验 25/25、扩展导航完整复验 7/7 通过，CAD/Docker 与 Linux 专属检查补齐两项跳过，另覆盖直接命令的 Docker 分支。按完整测试路径合并去重后，最终 **883/883 通过，0 失败、0 跳过**。原始结果与逐项复验来源保留在 [.qa/server-full-20261018/regression-summary.json](.qa/server-full-20261018/regression-summary.json)，可运行同目录 `summarize.mjs` 重新核对；`full-1.tap` 和 `tail-audit.tap` 为早期诊断批次。
- **本轮回归修正**：有状态模型夹具单独处理会话标题；授权用例显式使用 default，新任务默认值按 full 验证；附件夹具读取实际 JSON 路径；资源继承使用 v5 instructions 编译接口、技能/命令按个人优先选择；本机技能与独立子任务按执行器私有目录核验。多阶段集成组按实际耗时增加总测试预算，业务断言与操作超时保留。hook 集成测试主动停止临时工作容器。修改集中于测试夹具及测试收尾，服务端构建和当前部署保持一致。
- **Docker 清理与运行状态**：已删除旧验证镜像 `zelos-project-validation:20261017` 及两个旧 runtime source 镜像（`cf1d61de…`、`6c318ac5…`），清理 4 个已确认绑定临时测试目录的遗留工作容器。完整回归结束后临时测试容器残留为 0，当前 Zelos 镜像及数据卷保留，其他项目镜像保留。最终健康接口返回 `ok:true`，桌面窗口正常。清理与环境记录见同目录 `environment-and-cleanup.json`。远端 CI 留待后续单独执行。

以下为升级前一轮的记录；版本、部署和本轮测试以本节新增记录为准。

- 用户已明确停止第五轮真实识别测试并判定失败。不要继续该测试、不计算或声称识别准确率；XDTerminal 仍不在范围。后续重点是授权卡片、默认完全访问、与 Claude 参考一致的目录和加载关系。
- 上轮已优化 ToolPermissionCard，新任务默认 full，新本机运行缓存放到 `$ZELOS_HOME/executor/<device>/projects/<hash>`；协议保留旧逻辑路径。现有第五轮 `.zelos/runtime` 和 `output/mcp` 迁移被自动审批拒绝（仅返回 blocked by policy），未搬移或删除。不得换方式重试该迁移。
- 本轮已接入 hooks/env/permissions：共享/本地/个人设置按层合并；local 高于 shared，同类 .zelos 高于 .claude；env 按键覆盖，权限数组和 hooks 合并去重。新增 workspace-execution-settings、workspace-hooks、agent-workspace-hooks。执行器固定配置版本，命令环境隔离，权限 deny/ask/allow 接入宿主门，command hooks 接入工具及生命周期，UserPromptSubmit 的拒绝会阻止模型请求。资源面板显示名称和来源，不显示变量值。
- 支持范围、示例及差异见 docs/resources.md 的“执行配置”。不是全部 Claude hooks/企业策略实现：未知事件/类型/字段显式报错并停止，不静默跳过。云端独立子任务只看到显式输入，文件式 hook 的脚本/依赖也需作为输入；本机子任务的项目目录变量指回原项目。
- 验证：前端 165/165、前后端构建通过；hooks/权限/层级/真实 Pi 授权回归 19/19；真实 Docker env + hook stdin 测试通过。桌面 WebSocket 链路的 15 个子用例经复验全部通过，本机执行器、MCP 和命令日志定向回归通过（日志中一项平台跳过）。测试使用临时数据和受控模型，测试账户与第五轮绘图任务未参与。全量服务端和远端 CI 未运行。
- 测试环境注意：device-execution.test.mjs 应从 server 目录执行。交付夹具需完整 Python 依赖，本轮使用 ZELOS_TERMINAL_PYTHON=C:\Users\zhouh\.cache\zelos\terminal-tools\4fa4342c8a5deaf6\python\Scripts\python.exe。系统 Python 和 Codex 通用 Python 均不具备全部交付依赖。旧回执测试已显式选择 default 权限，避免与新任务默认 full 的产品行为冲突。
- 部署：本地 zelos-app:local 与 zelos-runtime:0.1.0 镜像已重建；完整 App/server/dist、App/web/dist 已同步到现有 zelos-app 并正常重启，561 个后端文件一致、3100 健康接口正常。现有容器保留原创建配置与数据卷，未发布远端镜像。旧桌面窗口已正常关闭并以当前源码重新启动；启动器 exec 会话 1851 保持运行，日志 C:\Users\zhouh\.zelos\logs\launch-desktop-1792295992961.log，不要终止该会话。
- 仍未 commit/push；工作区包含大量前序改动，不得回滚或用 HEAD 推断运行版本。不要并行打开生产 PGlite。

## 2026-10-17 历史记录（测试续跑要求已被用户取消）

- 用户要求先修复 Claude 风格的目录与分层加载，再重启并用第五轮项目实际测试；重点是端子识别准确率及子任务推进。XDTerminal 不在本轮范围。不要要求用户重复确认已授权的常规工作。
- 代码新增项目运行/成果沿用、项目 ZIP/manifest、独立 Schema、消息压缩与故障窗口测试、项目交付面板；资源目录改为 `.zelos/runtime/{inputs,skills,tasks}`，公共指令与 Agent 角色分开；旧任务按 workspaceLayout 保持原目录。资源优先级与 Claude 保留差异见 docs/resources.md。
- 最新前端构建和 164 项测试通过；后端 55 项定向测试中两处夹具/根目录问题修复，随后目录、交付、来源 3 项复验通过；其余 53 项通过。此前隔离 Docker 17 项通过。不是全服务器全量测试，也不是识别准确率验收。
- 最新构建已复制到 zelos-app（含 App/server/package.json/lock 和 App/web/dist），正常重启，553 个后端文件比对一致、健康检查正常。新增预检提示后已再次构建并重启服务；本地镜像 zelos-app:local 重建成功，ID `sha256:e14e44dcfe03091b364f4165d5878071f73efb28339a9d0c813d3f0d4596724a`。当前容器保留原创建配置与数据卷，运行文件已更新一致；没有发布远端镜像。桌面通过正常关闭窗口再启动重启，登录测试账号保留。构建备份及日志：`.qa/restart-hierarchy-20261017/`。
- 曾有包含强制 Stop-Process 的组合重启命令被自动审批拒绝，未执行；随后正常关闭窗口的方式成功，独立启动命令获准执行。
- 最后一次后台 Start-Process 组合启动也被自动审批拒绝，只返回 blocked by policy。没有重试该后台命令；改用前台 `node scripts/launch.mjs --desktop`，命令获准并成功启动，窗口 ID 5179544。前台启动器 exec 会话 47229 仍运行，日志 `C:\Users\zhouh\.zelos\logs\launch-desktop-1792239027639.log`；不要主动终止该会话以免关闭桌面。
- 第五轮工作空间已通过桌面文件夹选择器绑定。只新增项目 AGENTS.md 和 `.zelos/agents/terminal-reader.md`；原件不改。真实测试任务 ID：`804a25ac-ca68-42e2-8add-f5a06c9d3cf3`，标题“端子识别五轮验收与子任务协作测试”，模型 deepseek-flash / Max。
- 本批测试范围：两份根目录 PDF + R0306(013) 东华线智能控制柜电源回路端子排 DWG。其余原件要求登记 reference，明确本批范围外；不得当成没有端子的排除证明。首次 Bash 许可因更新重启已停止；20:13 已在同一任务发送继续要求，改用现成目录/文件工具完成清单，并向模型说明 CAD 预检阻塞。实际目录读取与登记工具已成功，模型报告 44 项（含 AGENTS.md 参考文件）。当前等待 PDF MCP `inspect(operation=inspect)` 许可，`dwg.list_roots` 显示处理中；尚未分派子任务，成果面板 0。原来的 Bash 许可问题卡已过时，不要误报仍等 Bash。computer-use guidance 禁止代操作安全/隐私权限请求；没有代点 MCP 许可或改权限策略。
- 独立视觉基准：`.qa/fifth-round/ground-truth/sample-baseline.json`，75 行，54 个非空右连接值和 21 个空值，含 4Q2D:15A 特殊编号。原图哈希、整页、局部均保存。基准由 Codex 看原图转录，尚非电气专家签审；未送入识别模型。结果未产生，准确率暂不能计算。
- 新增评分工具 `scripts/score-terminal-sample.py`：独立计算来源哈希、保留空值/字母后缀、拒绝重复择优计分，缺结果为 pending/null；6 项测试通过。当前 `.qa/fifth-round/sample-assessment.json` 为 0 行已评、75 行待结果。新增真实 Pi 角色快照/预加载技能/权限收窄/隔离工作区测试也已通过，使用受控模型响应。
- 实际 CAD 新发现：38/38 原件可解析且哈希未变，但均有解析警告和纸空间视口，4 份另有 dynamic-block。R0306(013) 实际转换一页 Model，55 个文字条目；布局1的两个视口未渲染，8 条警告。严格交付门槛仍拒绝，不能当已完成识别。诊断 `.qa/fifth-round/cad-preflight/preflight.json`；具体边界见 `docs/fifth-round-acceptance.md`。
- 已将 CAD 解析警告/跳过布局/页面问题提前投影到转换 manifest、进度事件、HTML 和检查索引；补充子任务尽早回报阻塞、主任务继续其他图纸的协作说明。真实 DWG 重跑显示 `review_required`；4 项新增提示测试与 11 项检查工具回归通过，扫描 PDF 的 no-native-text 不误作 CAD 阻塞。没有删除警告或宣称视口渲染已修复。
- 还需：处理许可后继续当前测试任务，观察真正创建/运行/完成/失败及恢复，逐行对比结果，记录准确率和错误；完成真实 UI 验收，更新本段与 TODO。不得以本地受控测试或校验通过替代真实识别结果。

## 接手先看

- 用户在深入读取与分析后要求继续处理 Zelos 未完成项，明确“XDterminal先不用管”。本轮已推进原图清单、派发去重、通信恢复和交付门槛；剩余范围见 [TODO](docs/TODO.md)。未重跑或修改历史识别数据。
- 当前分支 `main`。本地 HEAD 和本地记录的 `origin/main` 均为 `09b2c15b460ed6d5d7556fd8aac1dc2f5a18ff8e`，提交标题 `feat: add read-only Office previews`。本次未重新 fetch 远端。
- **10 月 16 日三组改动曾部署：人工核对 HTML、子任务执行时间、恢复与启动失败替换。10 月 17 日改造已构建进新 Docker 镜像；18:22 再次只读核对时容器已运行，537 个后端文件与本地构建一致。** 所有改动仍未 commit / push，不能用 Git HEAD 推断运行版本。
- 用户随后要求重启容器和桌面端，并明确要求“完全重置 docker 再重新安装”。**已备份后卸载旧 Docker Desktop，安装 4.95.0.242831，引擎 29.8.2 可用；全新环境确认容器、数据卷为空。** 两个 Zelos 镜像已重建，数据卷已恢复且逐文件比对通过。18:17 的启动命令曾被自动审批拒绝；18:22 再查时外部状态已变化：`zelos-app` 为 `running healthy`，3100 健康接口返回正常，Zelos 桌面主窗口进程存在（18:20 启动）。本助手没有重试被拒绝的启动命令，不能把后续启动归因于本助手操作。
- 不要回滚工作区的既有未提交改动；`App/server/src/tasks.ts` 同时包含计时和恢复两组改动。
- 第二轮识别目录仅做过只读审计，没有修正历史任务、删除失败记录或改写识别成果。新恢复机制不会自动迁移历史记录。
- 本轮未发现适用的 `AGENTS.md`。未使用子 agent；不要因交接文件描述项目内部多 Agent 功能而自行启动协作子 agent。

## 10 月 17 日新增工程改造

- `App/server/src/project-sources.ts`：登记 `zelos.project-sources.v1`，实际字节计算 sourceId、哈希、大小，同内容别名合并。全部附件及派发参考材料须登记；派发后冻结原件集合。`coordination_id + sourceId` 唯一约束与事务阻止不同调用 ID 重复派发，一份子任务必须含完整原件；恢复沿用校验过的快照。
- `agent-message-history.ts`、协作 API/工具和检查点：父子收发历史稳定游标分页，未答/已答/已处理/失效状态，同内容答复幂等、冲突拒绝，终止及恢复使未答旧问题失效；上下文只放少量索引和总数。
- `project-delivery.ts`、`terminal-verifier.ts`、Skill `verify_project_delivery.py`：从应用内置可信 bundle 复核原件、实际 PDF 页数、CAD 转换全部页及像素、JSON/Excel/证据。校验后逐文件再次核对字节并固定版本；本机文件保留本机快照，云端注册不可变上传版本。重新核验先清除旧通过状态。
- 父任务完成工具和最终落库核对清单；`project_delivery` 保存按内容生成版本的项目汇总。API/A2A/父文件面板只选择当前 epoch 的已核验版本；复检失败或恢复会撤下旧选择，原文件不删除。始终保留 `reviewStatus=pending`、`recognitionAccuracyVerified=false`。
- Skill 人工核对导出改为完整新包：保留原结果与人工 sidecar、复制 raw/证据，重绘标注和核对页，经标准复检生成新 ZIP。字段规范补充连接标识/功能说明区分、横排左右映射和短接证据规则；没有批量改写历史 JSON。
- `.github/workflows/business-checks.yml` 增加前后端构建/测试、云执行镜像、Python 校验环境和 Skill 测试。工作流尚未在远端运行，不称 CI 已通过。
- 同步前端过时断言与后端旧测试夹具，保留用户已有人工核对、计时和恢复改动。新图纸场景提示词已接上登记、消息分页与宿主核验工具；旧任务冻结的 Skill 不强制替换。

历史阶段限制已由上面的最新工程改造部分取代。真实图纸准确性、生产完整流程仍待本轮验收；历史失败链、精简 delivery 目录和字段不一致保持原状。

本轮测试使用临时 DATA_DIR 与 `.qa/reliability-tests/home`，没有另开生产 PGlite。可信云校验脚本已通过真实 Python 本地执行；重装后又通过真实 Docker 临时隔离容器执行可信 bundle，受控单页夹具的 19 个证据文件复核通过（不代表识别准确性）。实际项目工作目录执行链、下载和故障端到端仍待验证；本机直接校验器也已执行。测试和部署不能合并称为完成。

## 用户已经确定的行为

1. 子任务显示实际执行时间，不显示创建以来的总时长；排队、问询等待、中断间隔不计入。
2. 子任务失败尽量继续原任务，保留原图关联、任务 ID、名称、工作目录、输入快照、会话和已有成果。
3. 刚启动就失败、还没实际执行，确有必要创建新任务时，旧任务无需保留，新任务沿用旧名称，不添加“补跑／重发”等后缀。
4. 端子排人工核对功能放进 Skill 的 HTML 模板，以标准产物生成离线页面；不是在 Zelos 主界面另做识别核对产品。
5. Office 需求是预览，不需要编辑 Word 等文件；Office 只读预览已经在上述 HEAD 提交。

## 已完成一：子任务恢复与启动失败替换

核心文件：

- `App/server/src/subtask-recovery.ts`（新增）：恢复判定、启动失败替换、旧失败通知处理。
- `App/server/src/tasks.ts`：`delegate()` 调用恢复逻辑，持久化派发回执，防止重复调用创建或重复恢复；更新冲突提示。
- `App/server/src/agent-subtasks.ts`：工具参数和说明。
- `App/server/src/agent-coordination.ts`：提示主任务继续原任务。
- `App/server/test/agent-coordination-contract.test.mjs`：新增恢复、替换、幂等和回滚测试。
- `skills/terminal-strip/references/project-coordination.md`：同步 Skill 恢复指导。

对主 Agent 暴露的调用方式仍是 `spawn_agents`：

```json
{
  "mode": "parallel",
  "tasks": [{
    "title": "原任务名称",
    "prompt": "继续处理尚未完成的部分，先核对已有成果",
    "workspace": "isolated",
    "inputFiles": ["与原任务相同的输入清单"],
    "retryOf": "原任务 ID"
  }]
}
```

这里的 `retryOf` **默认语义已经改变**：继续原任务，不再默认创建另一个 taskId。恢复时忽略新传入的标题，保留旧名称、原始 prompt 和 subtask_spec；有原会话时，新的恢复说明作为协作输入送入会话。原始输入快照继续由 `prepareSubtaskWorkspace()` 校验，原文件后来变化也不会替换已保存的快照。

必要替换时，在上述单项中再传 `replaceFailedStartup: true`。允许显式纠正输入路径；服务端先确认旧任务没有实际执行证据，再在同一数据库事务内移除旧任务记录并原名创建新任务。替代任务的 subtask_spec 不带 `retryOf`，避免继续依赖失败任务不存在的快照。

具体约束和边界：

- 仅允许恢复同一 owner、父任务、项目 coordination scope 下的 failed / blocked / cancelled / interrupted 子任务。
- 仍有 active task_attempt、上下文操作、资源更新、未确认工具回执时拒绝恢复或替换。
- 存在 session_path、output、工具调用、非用户消息、已注册文件、后台作业等证据时，不按“未执行启动失败”删除。
- 已执行任务继续调用 `projectResumeBlock()` 检查原会话及未返回工具调用；不能通过重新派发绕过未确认操作。
- 恢复保留输入、隔离方式和只读属性。
- 替换会删除旧任务数据库记录及其通知；**没有递归删除旧工作目录**，也没有清理用户图纸。
- 旧的待投递失败通知被取消，已投递的父会话历史不重写。
- 父任务 `subtask_dispatch` 事件保存请求摘要和 taskIds。重复调用返回已有结果；替换后会更新旧回执指向新 taskId，兼容旧版本只靠 child row 实现的派发幂等。
- 仍保留旧 `superseded_by` / retryOf 读取逻辑，兼容历史新建补跑任务；没有批量迁移旧链条。
- `/tasks/:id/resume` 和普通 followup 仍限制直接操作项目子任务，恢复入口是主 Agent 的 `spawn_agents(retryOf=...)`。

验证：协调契约测试 11 项通过（含外层 test），相关真实 Pi 协作、项目自动恢复、独立子目录测试另 3 项通过；共 14 项。TypeScript `--noEmit` 通过，Skill quick_validate 通过。

## 已完成二：子任务执行时间

文件：

- `App/server/src/subtask-timing.ts`（新增）：从持久 state / execution / question 事件重建执行区间。
- `App/server/src/tasks.ts`：子任务 API 返回 `execution_timing`。
- `App/web/src/lib/subtask-timing.ts`（新增）、`App/web/src/lib/subtask-progress.ts`。
- `App/web/src/components/SubtaskActivity.vue`：显示 `执行 …`。
- `App/server/test/subtask-timing.test.mjs`。
- `App/web/tests/subtask-timing.test.mjs`、`App/web/tests/subtask-timing-ui.mjs`、`App/web/tests/subtask-timing-ui.cjs`、`App/web/tests/fixtures/subtask-timing.html`。

接口包含累计 `elapsedMs` 和当前执行起点 `runningSince`。队列、用户／协调问询、权限等待、自动恢复延时、中断间隔不累计；页面刷新后可从数据库事件恢复，不靠当前组件挂载时间。

此前验证：服务端 PGlite 内存计时测试 5 个场景；前端计时、子任务进度、响应时间共 13 项测试；真实 Vue 界面计时／暂停／恢复／刷新验证通过；TypeScript 和 vue-tsc 通过。

## 已完成三：Skill 内置人工核对 HTML

文件：

- `skills/terminal-strip/assets/review.html`
- `skills/terminal-strip/assets/review-core.js`
- `skills/terminal-strip/assets/review-app.js`
- `skills/terminal-strip/assets/review-xlsx.js`
- `skills/terminal-strip/scripts/build_review.py`
- `skills/terminal-strip/scripts/finalize_review.py`
- `skills/terminal-strip/references/human-review.md`
- 修改 `SKILL.md`、`references/output-contract.md`、`scripts/runtime.py`、`scripts/verify_delivery.py`。
- 测试：`scripts/test/terminal-review.test.py`、`scripts/test/terminal-review.test.mjs`、`scripts/test/terminal-review-ui.cjs`。

能力：内嵌原页 PNG 和标准 JSON 的单文件离线 HTML；原图与行／字段证据联动、旋转、纠错、备注、人工确认／存疑、框选补漏、删除恢复、撤销、整排漏项及顺序确认、保存／载入进度、下载 JSON + 真正 XLSX 的核对 ZIP。所有记录初始为人工未核对。浏览器 localStorage 只是尽力暂存；正式进度应下载 JSON。无 CDN、模型、账号 API 或自动文件回写。

规范业务 JSON 不注入人工 UI 状态；人工记录在 sidecar。`finalize_review` 验证原结果哈希后，将修改应用到新目录、保留原值及人工证据，再走标准 Schema 校验和 Excel 回读。禁止覆盖原成果。连接网络引用和非行级待复核问题不会因确认行而自动消失。

用法（从 Skill 目录执行）：

```text
python scripts/runtime.py run build_review --task-dir <完整原任务目录> --output <新HTML路径>
python scripts/runtime.py run finalize_review --review <核对JSON> --task-dir <完整原任务目录> --output-dir <新成果目录>
```

多份图可重复传 `--task-dir`；先读 `references/human-review.md`。生成器不覆盖已有 HTML。旧单页 PNG 包可显式 `--page-root`，严格按源哈希找页图，不按文件名猜测。内嵌多图可能超过 Zelos 8 MiB 预览限制，届时下载浏览器打开或按图拆分。

第一轮真实样例已经生成，5 份图、46 段端子排、505 行：

`C:\Users\zhouh\Desktop\端子排图测试-肇庆110千伏输变电工程\端子排识别成果\人工核对\端子排人工核对.html`

此前验证：13 项 Python、3 项 JS，以及浏览器核对修改／导出／导入与 finalize 往返通过。隔离打包产物在 `App/web/.qa/terminal-review/package-final/terminal-strip`；该旧隔离包是验证留档，**最新 Skill 源码和运行中的 builtin bundle 才包含本次恢复说明更新**。

本机可用依赖齐全的 Python：

`C:\Users\zhouh\.cache\zelos\terminal-tools\4fa4342c8a5deaf6\python\Scripts\python.exe`

## 第二轮识别：只读核对结论

不要混淆目录：

- 第一轮：`C:\Users\zhouh\Desktop\端子排图测试-肇庆110千伏输变电工程`
- 第二轮：`C:\Users\zhouh\Desktop\端子排图第二轮识别测试`

详细报告与可复现脚本（被 Git 忽略，本机仍在）：

- `App/web/.qa/second-round-audit/report.md`
- `App/web/.qa/second-round-audit/audit.py`
- `App/web/.qa/second-round-audit/audit-results.json`
- `App/web/.qa/second-round-audit/package-checks.json`
- `App/web/.qa/second-round-audit/page-and-zip-checks.json`

实际重新核对了原件及快照哈希，不是仅引用识别方的“校验通过”：

- 全部 43 个原文件哈希与预检一致：38 DWG、2 PDF、3 XML。
- 预检选中的 11 份端子排图（9 DWG、2 PDF）来源链全部一致，49 份子任务输入快照均匹配。
- 最终 123 段端子排、1,582 行、34 个结果内待复核项。
- 11 份汇总 JSON／Excel、7 个现有 ZIP 核心成果与选中的子任务一致；子任务交付清单 702 条文件记录全部校验通过。
- DWG 转换页和工作页 PNG 因重编码哈希不同，但 9 / 9 尺寸及逐像素内容完全一致。
- 13 个子任务目录，11 个有正式结果，2 个空目录；未发现其他未被选中的 terminal-result.json。
- 未逐行重新识别，没有确认识别准确率。所有交付清单 `recognition_accuracy_verified=false`。未重新逐图核验“非端子排图”的分类。

PDF-220B 失败链：

| 阶段 | taskId | 结论 |
|---|---|---|
| 首次派发失败 | `43c711ee-a1ab-4aba-b2c2-fd3dd239c15d` | 文件名漏“线路”，ENOENT；目录为空，没有输入快照或识别成果 |
| 补跑失败 | `9052eb53-6d25-4854-8b02-787574800979` | 缺旧任务快照；目录为空 |
| 新任务成功 | `e55e4db9-58f5-4071-98a5-7502144a9cee` | 正确原 PDF；226 行、25 项待复核；无 retryOf |

正确文件：`220kV线路智能组件柜端子排图.pdf`，实际 SHA-256：

`faaf0c6587f2b5c833e745dd79252dc2d2ff4d9fb1aeb13abdcd227fb3dc4c5d`

来源没有串图，但旧流程正式替代链不完整。父任务通过 coverage / record_chain 人工指定最终 taskId，`chain_cleared=false`。`inspection-log.md` 还记载过改变输入清单的 retryOf 请求被拒绝；未取得此轮逐条运行日志，不能声称精确调用先后已证实，也不能把文件状态当实时后端状态。

其他已有记录的问题（本轮未修改）：

- 左右字段映射不一致，例如 R0306-013 左=设备引用，R0306-025 左=出线；其他横排的上下转左右约定也有差别。
- 短接字段有留空+复核与填写对端号两种口径。PDF-220B 的 25 项主要是短接分组歧义。
- PDF-220B 图号 BA09271S… / A09271S… 待人工确认；这与文件哈希对应正确不矛盾。
- `delivery/<source_id>` 是精简复制，仍沿用完整任务的 manifest 路径，缺部分 raw/ 文件，页图改名；不能把精简目录直接称为完整可搬运验证包。完整任务目录、7 个已有 ZIP 的各自文件校验均通过。
- source-identity.json 原 DWG 键名因子任务而异，正式 result.document.source 对 DWG 指向转换 PNG；稳定自动追溯需结合 snapshot / conversion / identity，不能只读 result 的 source.name。

若后续用户要求修复这些数据，先读审计报告；当前只是发现，没有获指示重新识别、统一字段或批量修历史记录。

## 10 月 17 日 Docker 完全重装

- 旧 Docker Desktop 4.91.0 启动受 `sailor-ingest.sock` 重命名失败影响，正常重启未恢复。按用户明确要求，完整卸载后重新安装官方签名有效的 Docker Desktop 4.95.0.242831，安装器返回成功；新引擎版本 29.8.2。
- 完整备份位于 `C:\Users\zhouh\.zelos\backups\docker-reset-20261017-1750`：包含约 30.3 GB 原 Docker VHDX、独立导出的 `zelos-local-data.tar`、原容器配置和用户设置备份。VHDX 的源与副本 SHA-256 一致，记录在 `backup-verification.json`；tar 已通过列表读取和 SHA-256 校验。
- 使用 Ubuntu 中的 qemu-nbd 只读连接备份磁盘、以 `ro,noload` 挂载并导出 Zelos 数据卷，完成后已卸载和断开。保留 Ubuntu 发行版，未重置整个 WSL；Ubuntu 增装了用于提取备份的 qemu-utils。
- 旧 Docker 残留配置隔离到上述备份目录的 `old-docker-state`。未把旧 Docker 引擎配置或整张 VHDX 直接放回新安装；只恢复独立导出的 Zelos 数据和必需的容器参数。
- 新环境已成功重建 `zelos-app:local`（镜像摘要 `dc3a3e42596970e8072e5eacf7f1692b8e94d86ca89af9b38b1fd81f6274a6c5`）与 `zelos-runtime:0.1.0`（摘要 `615dba71f0014b35da7877f48f286b2d290906760ac694bc552a316313c6a541`）。执行镜像源码标记 `6c318ac5183a9f200e8051f7cd07cb69ed7fa7c68ddd5a04ef3a1c0fbe20d7f2` 与本次构建一致。
- 新建 `zelos-local-data`，从 tar 完整恢复后执行 `tar --compare`，退出码 0、无差异；记录于备份目录的 `restoration-verification.json`。原加密密钥和数据库一并恢复，未重新生成账号密钥。
- 按原参数创建 `zelos-app`：`node` 用户、附加组 0、`127.0.0.1:3100:3100`、`unless-stopped`、数据卷 `/app/zelos`、Docker Desktop 代理 socket `/var/run/docker.sock`；原环境参数从备份读取，未打印凭据。
- 最后请求执行 `docker start zelos-app` 及健康等待时，工具的自动审批检查拒绝了命令，唯一返回理由为 `blocked by policy`。之后只读核对容器仍为 `created`，没有绕过限制启动生产服务。**尚无本轮 `/api/health` 成功或桌面 `Window loaded` 证据，不能称容器/桌面重启完成。**
- 后续状态更新（18:22）：在用户询问原开发任务进度时重新只读检查，容器已为 `running healthy`，`/api/health` 返回 `{ok:true,service:"Zelos",version:"0.1.0"}`；`verify-backend-build.mjs` 核对 537 个文件一致；Zelos 主窗口进程存在且标题为 `Zelos · 你的 AI 工作伙伴`。该次启动发生在本助手被拒绝的工具调用之外；此记录取代上一项的待启动状态，但不代表真实图纸业务验收完成。
- 部署前补充了历史无原图清单项目的同一子任务恢复兼容：仍核对 owner、父任务、coordination scope，并由原恢复流程检查状态和输入；新派发仍强制登记原图。对应原图集成测试通过。Windows 桌面执行器回归 15/15 通过；首次从仓库根目录运行该测试导致 worker 相对路径错误并超时，停止该测试进程后从 `App/server/` 正确目录重跑通过。
- `.qa/docker-reset-20261017/verify-runtime.mjs` 使用受控夹具在全新 Docker 临时隔离容器执行可信校验器，19 个文件验证通过；未打开生产数据库或改写历史识别数据。

## 10 月 16 日部署与重启记录（历史）

2026-10-16 10:26 左右（北京时间）已执行完整构建、同步及重启：

1. `npm run build` 成功，包含 Vue／TypeScript、Pi 运行时校验、Skill 打包。
2. 先备份旧容器构建到 `.qa/restart-20261016/server-dist` 与 `.qa/restart-20261016/web`。
3. 停止 `zelos-app`，将 `App/server/dist/.` 复制至 `/app/server/dist/`，`App/web/dist/.` 至 `/app/web/`，再启动容器。未替换数据卷，未修改依赖。
4. 后端核验 **529 个文件完全一致**；本地／容器 package.json 和 package-lock.json 哈希一致。
5. HTTP 前端 index 与 18 个入口资源哈希一致。旧前端 hash 资源可能仍留在容器，但页面入口使用新构建。
6. 通过隐藏的 Node 启动器执行 `node scripts/launch.mjs --desktop`，重新打开桌面窗口。用户请求的是 Zelos 重启，不是 Windows 重启。
7. `/api/health` 返回 `{ok:true, service:"Zelos", version:"0.1.0"}`，容器 `running healthy`，桌面日志显示 `Window loaded (cloud)`。

当时运行方式（10 月 17 日已确认服务不通）：

- Docker 容器：`zelos-app`。
- 实际 API 与前端：`http://127.0.0.1:3100`（同一容器服务）。
- 容器数据卷：`zelos-local-data` → `/app/zelos`；数据库目录 `/app/zelos/data`。
- 容器后端：`/app/server/dist`；前端：`/app/web`。
- 源码桌面外壳：仓库 `node_modules/electron/dist/Zelos.exe`，由 `scripts/launch.mjs --desktop` 启动。
- 启动器给桌面传入 `ZELOS_SERVER_URL=http://127.0.0.1:3100`，覆盖设置文件中旧的 `http://127.0.0.1:3000`。
- `C:\Users\zhouh\.zelos\container-deployment.json` 记录了旧的 3000 / 5173 地址，不应以它为当前端口依据。
- 桌面与本机执行器使用源码；页面和服务端使用 Docker 内构建。**只启动桌面不会自动同步后端构建。**
- 用户本机 `.zelos/data` 和仓库 `App/server/data` 是历史数据位置，不能据此认为本轮 Docker 任务不在系统中。
- 日志：`C:\Users\zhouh\.zelos\logs\desktop.log`、`restart-*.out.log` / `.err.log`、`launch-desktop-*.log`；后端使用 `docker logs zelos-app`。

此次更新了内置 Skill bundle，未强制刷新旧任务已冻结的 Skill／资源快照。不要承诺现有已创建会话的提示词自动变成新版。

## 验证与操作命令

以下命令是参考，接手后不需要无变化重复跑全量测试。

```powershell
# 状态及运行构建一致性，只读
git status --short
node scripts/verify-backend-build.mjs
docker inspect zelos-app --format '{{.State.Status}} {{.State.Health.Status}}'
Invoke-RestMethod 'http://127.0.0.1:3100/api/health'

# 仅编译检查
node App/server/node_modules/typescript/bin/tsc -p App/server/tsconfig.json --noEmit

# HTML 核对逻辑
node --test scripts/test/terminal-review.test.mjs
& 'C:\Users\zhouh\.cache\zelos\terminal-tools\4fa4342c8a5deaf6\python\Scripts\python.exe' -X utf8 scripts/test/terminal-review.test.py

# Skill 校验
python -X utf8 'C:\Users\zhouh\.codex\skills\.system\skill-creator\scripts\quick_validate.py' skills/terminal-strip

# 第二轮只读审计；输出写入仓库 .qa，不写入测试目录
python -X utf8 App/web/.qa/second-round-audit/audit.py 'C:\Users\zhouh\Desktop\端子排图第二轮识别测试'
```

恢复测试使用独立编译和数据环境，留在：

`App/server/node_modules/.cache/zelos-subtask-recovery/`

该目录的 `dist`、`test`、`test-env.cjs` 是本次测试副本，不是维护源。修改源码后若复用此环境，先重新编译和复制测试，否则会测旧版本。在该目录中已通过：

```powershell
node --require ./test-env.cjs --test --test-concurrency=1 test/agent-coordination-contract.test.mjs
node --require ./test-env.cjs --test --test-concurrency=1 test/project-recovery.test.mjs test/subtask-workspace.test.mjs test/agent-coordination.test.mjs
```

测试 bootstrap 设置独立 ZELOS_HOME，具体测试为临时 DATA_DIR；没有使用运行中数据库。原本尝试在 `App/web/.qa/subtask-recovery` 建依赖 junction 失败，因此该处只有中间编译文件，**不要用它当已验证测试环境**。

## 10 月 16 日未提交文件基线

以下保留进入本轮前的文件基线，非 10 月 17 日完整清单。当前以 `git status --short` 和完整 diff 为准；新增模块见本文件开头，不能遗漏未跟踪源码和测试。

已跟踪且修改：

```text
App/server/src/agent-coordination.ts
App/server/src/agent-subtasks.ts
App/server/src/tasks.ts
App/server/test/agent-coordination-contract.test.mjs
skills/terminal-strip/SKILL.md
skills/terminal-strip/references/output-contract.md
skills/terminal-strip/references/project-coordination.md
skills/terminal-strip/scripts/runtime.py
skills/terminal-strip/scripts/verify_delivery.py
App/web/src/components/SubtaskActivity.vue
App/web/src/lib/subtask-progress.ts
```

新增未跟踪（本文件也尚未提交）：

```text
HANDOFF.md
scripts/test/terminal-review-ui.cjs
scripts/test/terminal-review.test.mjs
scripts/test/terminal-review.test.py
App/server/src/subtask-recovery.ts
App/server/src/subtask-timing.ts
App/server/test/subtask-timing.test.mjs
skills/terminal-strip/assets/review.html
skills/terminal-strip/assets/review-core.js
skills/terminal-strip/assets/review-app.js
skills/terminal-strip/assets/review-xlsx.js
skills/terminal-strip/references/human-review.md
skills/terminal-strip/scripts/build_review.py
skills/terminal-strip/scripts/finalize_review.py
App/web/src/lib/subtask-timing.ts
App/web/tests/fixtures/subtask-timing.html
App/web/tests/subtask-timing-ui.cjs
App/web/tests/subtask-timing-ui.mjs
App/web/tests/subtask-timing.test.mjs
```

`.qa/`、`App/web/.qa/`、node_modules、dist 都被忽略，审计与构建备份不随 Git 自动交接；需要跨机器传递时另行带走所需文件。

## 后续工作边界

- 继续范围限定 Zelos，XDTerminal 暂缓。Docker 重装、镜像重建和数据恢复已完成；18:22 已只读确认容器健康、3100 正常、后端构建一致及桌面主窗口进程存在。接下来按 TODO 补终态定向新运行和真实验收；不要把剩余整项标为已完成，也不要自动修历史识别数据。
- 若用户要求 commit / push，先看完整 diff，将上述三组关联源码和必要测试纳入；不要漏掉新增文件或只提交 tasks.ts。不要提交用户图纸、缓存、运行数据或密钥。
- **不允许用第二个 PGlite 实例打开运行中的数据目录。** 查状态优先走已有 API／UI／日志；离线数据库操作必须先停止对应拥有进程并确认实际数据位置。
- 不要打印 `.encryption-key`、container.env、登录凭据或完整用户设置。审计只需读取明确的非敏感字段。
- 搜索第二轮目录时排除 `.zelos` Skill 缓存，避免递归读出大量无关副本。
- Windows 后台启动器使用 `Start-Process -WindowStyle Hidden`；桌面客户端本身按用户请求正常显示。停止进程必须锁定 Zelos，不要影响 Codex、XDTerminal 或其他 Docker 容器。
- 用户偏好直接完成已授权工作，避免重复确认；长任务用中文简短更新。必要时明确区分“已改源码”“已通过测试”“已部署”“已修历史数据”，不能混称完成。
