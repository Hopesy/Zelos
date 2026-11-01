# XDTerminal 容器 HTTPS 联调记录

更新：2026-10-30（北京时间）。本记录区分部署检查、受控协议回归和真实图纸运行。

## 当前 Windows Docker Desktop 交付

包路径为 `release/zelos-app-offline-0.1.0-linux-amd64-20261030.zip`，376,677,707 B（约 377 MB），SHA256 为 `9f545b369781c89543ce26c1d695c300fba088e71c1a3288ebad2f9033b96f9b`。解压到安装目录后，根目录为 `runtime/`、`.env.example`、`install.cmd`、`README.md`，双击 `install.cmd` 安装；也可运行 `install.cmd verify-files` 检查固定文件。应用镜像已从当前源码重建，包含 Web 的“服务任务”分组；包内 README 同步补充查看入口。

## 服务任务分组重新交付（2026-10-30）

- 应用镜像 ID：`sha256:d903feb22dd178e3c2c46a39778c4f4a206476f085d109fff39e935cdd4c293f`；统一用于服务与工具执行。PostgreSQL、Caddy 版本保持已验收版本。
- 新镜像内 15 项 Agent 回归通过，覆盖实际 Pi/A2A 协议执行、成果交付、4 个子任务并行、恢复、MCP、hooks 和插件热加载，测试采用受控模型响应。
- 新 ZIP 实际解压、镜像导入、Windows/Bash 校验与重复初始化通过；隔离 Compose 部署六项服务检查通过，HTTPS、WSS 双向通信及重连、SSE 持续分段响应、执行容器分组、重建后的账号/文件/CA 保留及损坏包拒绝通过。
- 浏览器登录新容器的测试账号，确认“服务任务”与“历史任务”分组分别显示；展开服务任务后，详情、完成状态与消息正文显示正确。此步骤使用受控 A2A 来源数据库记录；本轮验收聚焦镜像交付与界面分组，真实图纸识别记录见下文。
- 验收证据：`logs/service-tasks-20261030/image-agent-tests.log`、`offline-verification.log`、`offline-container-verified.json`、`container-browser-verification.json` 与 `container-service-tasks.jpg`。测试结束后，临时部署的容器、网络和数据卷已回收。

## 本机 Docker 清理（2026-10-29）

按用户安排，后端交付到其他服务器。本机测试服务已关闭，本机 Docker 的 4 个容器、12 个镜像身份和构建缓存已清空；`https://localhost:8443` 为先前测试地址。5 个业务数据卷、部署配置、备份和最终离线包继续保留，离线包 SHA256 校验通过。

常规路径 `C:\Users\zhouh\AppData\Local\Docker\wsl\disk\docker_data.vhdx` 已压缩，文件从 79,422,291,968 B 降至 12,690,915,328 B，实际归还约 66.7 GB。重启复核仍使用同一数据盘，5 个数据卷的逐文件内容摘要前后一致，镜像、容器与构建缓存均为 0；复核后关闭 Docker Desktop。清理及复核记录保存在 `logs/docker-local-cleanup-20261029-*`。以下服务启动命令用于按需恢复本机测试；目标服务器安装按包内 README 执行。

## 本机部署验收记录：统一分组与重新交付（2026-10-29 16:20）

- 此轮验收使用旧版 tar.gz 封装，SHA256 为 `1d9a2f647e8511f667de59dbe3231b2ff8311fb29b3cc2169cf22b7328620851`；该旧产物已清理，同一镜像内容随后由 2026-10-29 ZIP 包交付。
- 当前目录：`C:\Users\zhouh\.zelos\deployments\zelos\zelos-offline`；Compose 组名 `zelos`，app、db、edge 和按需创建的工具容器归入同一组。应用和执行使用 `zelos-app:offline-51b60862e19c7d45`。
- 服务地址继续为 `https://localhost:8443`，维护端口为 `http://127.0.0.1:3110`。沿用原四个 `zelos-xdterminal-lab_*` 数据卷、账号、模型配置和内部 CA。升级前后 4 个历史任务、4 个成果文件下载哈希一致，原根证书 SHA256 保持一致。
- 清理完成 24 个旧版及本轮中间测试镜像身份；当前 `zelos-app` 的版本、源码和离线标签共用一个镜像 ID。XDTerminal、XDTrace 镜像以及原业务卷保留。
- 最终版实际 A2A 任务 `271009a2-9425-4f95-8503-779c7a05f90f` 已完成并下载 `storage-proof.json`，39 字节，SHA256 为 `fa8c2a81f56eb5ac60d422129c695f58df56bc64072811ee784e87e9e361c51b`；其执行容器已核对属于 `zelos` 组。该小任务验证模型、工具与成果链路；真实图纸评分继续引用下文记录。
- 最终离线包、HTTPS/WSS/SSE、容器重建持久化、12 项分组回归、15 项 Agent 回归全部通过，315 个后端运行文件与源码构建结果一致。汇总证据：`logs/server-deploy-20261029-final-acceptance.json`。

按需恢复本机测试及检查：

```powershell
& "$env:USERPROFILE\.zelos\deployments\zelos\zelos-offline\deploy.ps1" up
& "$env:USERPROFILE\.zelos\deployments\zelos\zelos-offline\deploy.ps1" check
$env:NODE_EXTRA_CA_CERTS = "$env:USERPROFILE\.zelos\deployments\zelos\zelos-offline\certs\zelos-root.crt"
```

分组调整前的数据库、应用卷及证书备份保存在 `C:\Users\zhouh\.zelos\deployments\xdterminal-lab\backups\before-group-20261029`。旧部署目录继续保留。以下为先前的真实图纸联调记录，目录和镜像 ID 对应当时版本。

## 先前部署与复用

- 使用离线包 `zelos-offline-0.1.0-linux-amd64-20261028T114348Z.tar.gz`，SHA256 `ac1e86f868163adf4bde165a7374401e5894ab4842441c959a71419fe0e6102a`。
- 部署目录：`C:\Users\zhouh\.zelos\deployments\xdterminal-lab\zelos-offline`。
- Compose 项目：`zelos-xdterminal-lab`。Zelos HTTPS 地址 `https://localhost:8443`，本机维护端口 `http://127.0.0.1:3110`；XDTerminal 为 `http://127.0.0.1:8070`。
- 应用与按需执行容器使用 `zelos-app:offline-7ac174e826529689`，镜像 ID `sha256:7ac174e826529689d5664f93c44089fda4e857074e6f319be6845011a17e83bb`。PostgreSQL 和 Caddy 使用包内镜像。原有 `zelos-local-data` 卷保留。
- 当前配置：Agent 并发 4，执行环境容量 5。模型沿用本机配置 `deepseek-flash` / `openai-responses`，本次模型连接测试通过。
- 包内 `deploy.ps1 up` 的 6 项检查通过：API/数据库、Web 资源、账号接口、A2A、真实 Shell/Node/Git 执行、HTTPS 代理与证书。

重复启动和检查：

```powershell
& "$env:USERPROFILE\.zelos\deployments\xdterminal-lab\zelos-offline\deploy.ps1" up
& "$env:USERPROFILE\.zelos\deployments\xdterminal-lab\zelos-offline\deploy.ps1" check
```

XDTerminal 的 Node 进程通过 `NODE_EXTRA_CA_CERTS` 信任本部署的内部 CA。重启 XDTerminal 时继续设置此变量：

```powershell
$env:NODE_EXTRA_CA_CERTS = "$env:USERPROFILE\.zelos\deployments\xdterminal-lab\zelos-offline\certs\zelos-root.crt"
# 在 XDTerminal 仓库根目录执行。已运行时先使用标准 stop 入口，等待在途任务结束。
node tools/launch/xdterminal.mjs start
```

连接设置已切为 `drawingExecutor=zelos`、`baseUrl=https://localhost:8443`、并发 4，模型留空使用服务账号默认配置。账号与凭证保存在部署目录的上一级私有配置中；XDTerminal 的服务凭证由现有设置存储加密保存。CA 文件 SHA256 为 `47524410e64a82ac02ca7a228b73a02b4a1c6e2f74fa8bedf66013a1370c660f`。

## 实际发现及接入修改

1. 初次打开工作台出现“请先登录”：运行中的 XDTerminal 后端早于当前前端。通过标准停止入口停机，备份数据库到 XDTerminal `Data/backups/pre-zelos-https-20261029.sqlite`，再启动当前代码后恢复。
2. 通过 computer use 建立项目 `端子排图zelos测试-容器HTTPS-20261029`（`XD-8D73C1E69DCC`），从用户指定目录上传 `220kV线路智能组件柜端子排图.pdf`，点击“导入并识别”。
3. 首次 A2A 任务 `7e710a80-a95f-4a77-a2e3-46edd618ec70` 到达容器，因旧适配器选择 `drawings` 场景而失败，错误为“场景必需技能 terminal-strip 加载失败”。
4. 修改 XDTerminal 接入：由业务侧生成 300 DPI 图页、总览图、重叠高清视图、原生文字及坐标；通过 `xdterminal.drawing-input.v2` 输入合同和业务提示交给通用 Agent。Zelos 保留完整 Agent 执行能力。
5. Agent 交付 `terminal-result.draft.json` 与 `layout.json`。草稿的 `validation.excel_consistent` 为 `null`；XDTerminal 检查来源、图页、坐标、证据和 Schema，确定性生成 Excel 并回读后写出最终 `terminal-result.json`。原 PDF、原始页图和转换清单继续由 XDTerminal 保存。
6. 历史持久化消息沿用原合同；新任务采用 v2。上传缓存同时区分内容哈希与文件名，转换资产在接续和接收时复核哈希。

相关 XDTerminal 文件：`zelos-input.mjs`、`zelos-drawing-worker.mjs`、`zelos-delivery.mjs`，以及 `xdterminal/drawing/remote_input.py`、`remote_result.py`。

## 回归与真实图纸验收

11 项针对性与协议回归通过，覆盖：提交响应丢失去重、断线答复、重启接续、取消与重试、同内容不同名称视图、错误来源/下载哈希拦截、草稿 Schema 与接收端 Excel 回读。使用真实 Zelos API 和受控 Agent 的集成回归通过，含重启后成果接收和缺少布局文件的拒收。

真实复测通过 computer use 点击“继续任务”，远端任务 ID `ad998742-4bfc-458a-9506-feb74b544dc8`。本次初始人工操作选择一张图，期间进行了适配器修复及重新提交；应计入联调介入记录。运行中的识别内容与成果由 Agent 自主生成。

用户原 PDF SHA256：`faaf0c6587f2b5c833e745dd79252dc2d2ff4d9fb1aeb13abdcd227fb3dc4c5d`。XDTerminal 图纸库生成的本次任务 PDF SHA256：`3707f7d3b1c3959d2f56aaf89f3a0df31e87c42597bf37e9d723c8aae28cdaa2`；交付核验使用后者。图纸为 1 页，渲染后 4961 × 7016 像素。原图独立清点的端子排为 `-X17`、`-1-4ZD`、`-2-4ZD`、`-X0(AC)`、`-X41`、`-X51`、`-X61`、`-X16`，对应 60、10、10、25、20、45、45、11 行，合计 8 排、226 行。

### 已完成的实际结果

- 09:13:04 开始远端执行，09:28:08 Zelos 返回 `TASK_STATE_COMPLETED`。XDTerminal 页面显示全流程约 15 分 19 秒，成果已接收，8 排、226 行、36 行待复核。
- 原图独立基准核对：检出 8/8 排，端子编号 226/226；缺失、额外编号、重复编号均为 0。
- 22 项连接字段抽样核对通过 22/22。全量连接字段和短接拓扑继续逐项验收。
- `result_status=needs_review`，开放复核项 38 条：`-X0(AC)` 的 25 行、`-X16` 的 11 行及两条排级复核；主要涉及母排竖线和 X 标记下的短接分组。
- 最终 JSON 的 Schema、坐标、证据、复核队列、拓扑结构和 Excel 一致性校验全部通过；错误和警告列表为空。结构校验结果与上述业务复核项分别保留。
- 通过 HTTPS 再次查询 A2A 完成态，并逐一核对远端草稿、布局文件与 XDTerminal 已接收文件的 SHA256，一致。
- Agent 在执行容器运行 Node、Shell 和图像裁剪，自行安装 sharp/Ajv 并修正草稿；识别内容和结果文件的人工修改为 0 次。此次识别使用在线模型与软件仓库。

| 文件 | SHA256 |
| --- | --- |
| 远端草稿 / 接收原稿 `terminal-result.draft.json` | `acadac7b71f9eedc877585a33950baf50934052e7299b7a2ab9ca98af3d5152d` |
| `layout.json` | `04184718e2aa2a3c3ecb9aa9ba5d23b3f1985a2c57667dbebe994e8bcf4c255c` |
| XDTerminal 最终 `terminal-result.json` | `f3ad3aac611c7e5da142e38dd20e32d62b068161f7514f7b181cfa4481251e5c` |
| XDTerminal `terminal-result.xlsx`（26,206 字节） | `e7e26b455483efd7f20560c2879696294ef2dbf37913863e6134d36751c4a2f5` |

成果保存在 XDTerminal 的 `Data/assets/accounts/web-workspace_8095ae3f9810/端子排图zelos测试-容器HTTPS-202610_P76TJS8VJ/任务/T58DEPJAN00/attempt-001/artifacts/`。项目 ID 为 `XD-8D73C1E69DCC`，batch/job 为 `270728e734654f4489ee4ef455c1918e` / `06913faabd6348f3a451d84b9aaee5a6`。

### 下载复测阻塞与后续

computer use 已打开“查看成果”，随后点击“下载 Excel”时，8070 返回连接拒绝。XDTerminal 生命周期日志显示，09:28:42 另一个正在进行的 SDMS 数据库迁移任务通过标准入口停止服务，09:30:00 以 SQL Server 启动；随后 `192.168.31.46:1433` 连接超时，调度租约丢失，09:31:05 服务退出。保留该任务的新数据库选择。

09:34 再查 Zelos app、PostgreSQL、Caddy 均健康，A2A 完成态和交付哈希保持一致。浏览器 Excel 下载列为待复测；已生成的 Excel 文件与接收端回读检查通过。浏览器进入连接错误页后，页面状态读取也被 URL 策略阻止，因此本轮尚缺成功页截图。原始旧适配器失败截图保留，标明对应首次失败。

恢复 SQL Server 和 XDTerminal 后，从 `http://127.0.0.1:8070/drawing?projectId=XD-8D73C1E69DCC` 打开现有成果，补测下载并保存成功截图；复用已完成的识别任务。远端 Agent 详细工具活动尚待映射到 XDTerminal 的活动面板。

截图、运行快照和独立评分记录保存在 `logs/xdterminal-https-20261029/`：`ground-truth.json`、`accuracy-report.json`、`a2a-completed-task.json` 和 `delivery-verification.json`。完整项目自主清点、4 个子 Agent 持续排队识别，以及 Linux 主机部署仍按后续验收安排执行。
