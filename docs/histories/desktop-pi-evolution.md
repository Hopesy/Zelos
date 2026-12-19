# 桌面、Pi 与插件演进记录

<a id="agent-research-20261219"></a>
## 2026-12-19 Agent 演进调研

基于 Zelos `78485ae` 工作区，核对 Pi 1.10.0、A2A 活动与用量、XDTerminal 真值基准和 XDTrace 既有运行证据。按用户要求整理为[《Zelos Agent 进化路线》](../design/agent-evolution.md)，收录技术调研、现场数据、架构图、六项能力、评测口径、阶段建议和资料来源。现场数字沿用各次验收记录，新增实验待验证。

<a id="antigravity-handoff-1216"></a>
## 2026-12-16 图纸泛化交接标签

用户确认将本次现场验收固定为对照版本，后续交由 Antigravity 开展泛化。两个仓库使用同名注释标签。

| 入口 | 用途 |
| --- | --- |
| `baseline/xd-office-wiring-20261216` | 对照已验收的运行源码。Zelos 0.1.2 对应 `f73848ca9ef2dda89a72ea44849ac0534cc1560d`，XDTerminal 1.0.38 对应构建 `a7323c` 与 Skill `b0fa037565a9` |
| `baseline/antigravity-20261216` | 完整工程交接。主分支后续工作以此为起点，保留现场版本与并行修改的区别 |

[原件复验](#office-solid-1216)使用已有模型回执，419.115 秒对应 22 页本地处理、取回观察与完整导出。泛化时在新样本上另测全新识别、缓存、重试、吞吐和标准准入。共享识别算法、原始业务资料及私有验收成果由 XDTerminal 维护。

<a id="office-solid-1216"></a>
## 2026-12-16 XDTerminal 短接与接地复验

用户认可沿整页标准准入方向继续。XD-OFFICE 空闲备份后安装 1.0.38 达梦新构建 `a7323c`，共用 Skill `b0fa037565a9`。Zelos 0.1.2、图纸 6 / 模型 20、原有配置和其他 8 个容器保持。两端空闲，直连与网关健康，原 54 批快照及描述哈希无变化。

20:48:07 至 20:55:06 在独立目录复用 v27 真实模型回执，阻止新增模型提交，耗时 419.115 秒。22 页首轮完成，2,880 个原图核对位置全部匹配，4,800 个字段值保持。21 组短接证据确认，45 个端口和 24 条连接的通用提示消除，校正其中 10 个端口侧别。另确认 1 处接地引线。端子免复核 958/960，标准准入 11 → 21 页，同柜所有图页通过 8 → 18 柜。第 22 页仍留 2 个原图重号提示。另 428 条补充提示保留。准入只统计独立成果。现场运行记录在本机 `.Zelos-temp/p0-1216-wiring-p4/`，私有交付详见 XDTerminal `dist/office-1.0.38-zelos-0.1.2/P0-20261216/短接与接地在线验收/`。新图实测及上游缓存观测仍待后续批次。

<a id="office-v27-20261216"></a>
## 2026-12-16 宿主图纸复核优化上线与实测

用户要求尽量减少人工复核，并授权直接上线。沿用现场 XDTerminal 1.0.38 达梦主程序分两步更新识别算法。业务空闲、两次完整备份及安装回退记录核对通过。最终宿主构建尾号 `9eae3e`、共享 Skill `c74ed27d50e5`、复读规则 v27。Zelos 0.1.2、原有服务与配置保持。原 54 个业务批次快照及描述哈希一致。

首次使用 v26 从原件全新识别 19 柜 22 页，历时 32 分 19 秒，22 页完成，图纸峰值 6、宿主模型与 Zelos 在途峰值 20。观察任务 362，SSE 错误 0。493 次请求含 131 次重试，6,463,506 输入、683,908 输出，缓存读写均为 0，估算 9.883046 美元。上游容量为 6，网关排队超时和限流 16 项单列，另有 4 项连接故障。现场结果有 100 行待核、5 个标注差异。定位到异侧引线阻断争议字段复读、带星号接点归属遗漏、远端未闭合重复标记线号及短支路证明缺口。

v27 复用相同观察账本，从原图再次走完 22 页。用时 7 分 10 秒，补读新增 6 个观察、7 条用量、66,642 Token，估算 0.076122 美元。只改变 5 个左线号，原图标注范围中端子号及两侧线号共 2,880 个位置全部一致。端子待核 3 行、20 页端子零待核。整页标准准入通过 11 页，69 个网络提示聚合为 21 组短接，独立原件核验支持全部 24 条连接及 45 个端口。另有 428 条补充提示。数据与用量按两阶段归档在本机 `.Zelos-temp/p0-1216-wiring-p2/`、`.Zelos-temp/p0-1216-wiring-p3/`，现场私有验收资料见 XDTerminal 的 `dist/office-1.0.38-zelos-0.1.2/P0-20261216/第二阶段在线验收/`。复验计时对应回执复用路径。完整新批次性能及跨图纸适用性另测。

<a id="office-p0-012-20261216"></a>
## 2026-12-16 XDTerminal 1.0.38 与 Zelos 0.1.2 原图复跑

沿用现场上一轮 19 柜 22 页，22 份 PDF、22 份转换证据和 22 份历史结果的 SHA-256 均已核对。重新从原 PDF 提取 67 排、960 行，与上轮核对表一致。宿主资源池为 6 / 20，Zelos 实例工作槽 20。用户明确上游网关并发为 6，网关并发排队与限流单列。模型在途数包括等待网关响应，按 1.5 秒采样观察。15:29:32 开始，测试脚本在同柜收尾期间重试遇到 409，于 15:34:45 退出。保留第 7 页和已提交的 68 个远端任务账本，等待在途任务结束，调整独立脚本的重试条件，15:38:45 续跑其余 21 页。

16:10:20 完成 22/22 页，耗时 40 分 48 秒，折算 32.4 页/小时，含脚本中断约 4 分钟和全程重试。单柜处理区间合并后的中位数约 282.4 秒，上轮 345.9 秒。两轮宿主版本和上游状态不同。原 54 个业务批次快照及描述哈希均一致。三账号空闲、容器健康、XDTerminal A2A ListTasks 复测通过。

364 个远端观察任务和 22 个上下文均已按 ID 关联。301 个成功。失败状态中 14 个属于网关并发排队超时或限流，按用户要求单列，另有 27 个连接超时、20 个 TLS 前连接重置、2 个连接关闭。626 次请求含 262 次重试，325 条账本用量为零。非缓存输入 5,111,113，缓存读取 484,535，输出 645,666，总计 6,241,314 Token，缓存读取占含缓存输入 8.66%，估算 8.3637 美元。

67 排 960 行的 Excel 和 JSON 回读一致。端子号 960/960、空白位 1056/1056、非空接线标识 844/864 与基准一致。上轮差异 60 个，本轮修正 45 个、仍有 15 个、新增 5 个。20 项均为右外列接点与内列线号混淆，涉及 7 柜，17 项所在行未标记。已逐一查看原图裁片。系统 577 个待复核项另计。现场私有交付目录 `XDTerminal/dist/office-1.0.38-zelos-0.1.2/P0-20261216/`，含可筛选报告、裁片、22 份 Excel 与 JSON、逐柜逐页及用量明细，原有标准保留。

<a id="office-wire-cause-012-20261216"></a>
### 右侧接线标识差异溯源

用户要求深挖源头。对照现场 XDTerminal 1.0.38，137 个识别脚本和 3 份相关提示词规范化换行后哈希相同。基于上述 22 页的切片、复读、拓扑、直接接线校核审计及终稿回放。17 个切片与复核后原值均正确，拓扑观察把外接点放进 `conductor.label`，`drawing_line_reconciliation.py` 的外侧标号覆盖逻辑将其写回并确认。此前的 `_printed_wire_pairs` 仅记录当前已取外列接点的冲突。第 12 页 TD 1/4/7 三处首读取错，第一份复读正确，另一份及恢复请求连接失败，保留冲突。沿用用户指定的网关条件归因口径。

按审计恢复校核前字段、保留现场网络，原校核复现 1,920 个左右值与复核标记。25 项同类正确对照里，保留单个同文证据框会导致 23 项转错。仅在 PDF 同行内外列与邻行物理证据吻合且原值为内列、候选值为外列时阻止覆盖，17 项保留正确值并转复核，其他字段未新增差异。离线 861/864 为该批实验值。另在原规则输出上重跑既有冲突检查，20 项均被标记。对照既有厂内代码被外接回路号替换的正向用例通过。独立脚本位于 XDTerminal `.xdterminal-temp/validation/zelos012-source-1216/`，图文证据及逐项表在本批交付目录下的 `溯源分析/`。现场算法与正式数据保持原样。

用户接受修复方案并要求验证、审核及固化约束。XDTerminal 工作区共用 Skill 已在初检和末次改值后审核线号归属，拓扑独立区分芯序、导线标号与接点。双读按排、行和真实来源接续，完整首读可用于补第二份。复查同步覆盖窄视野文字确认、短接组、断口与行复核收尾。两仓 AGENTS 已补充防回归约束。源码、独立 Skill 和 wheel 均用 22 页留存回执重新导出，核对 2880 个位置，17 处恢复原先正确线号并提示复核，25 处同类正确对照保持，剩余 3 处与同 PDF 的早期独立双读一致指向正确候选，仍保留本批待核状态。旧版现场成果与本地候选分开保存，未发起新模型调用或部署。具体证据在 XDTerminal 同批验收记录 `wire-guard-1216`。

按用户减少人工复核的要求，XDTerminal 共用 Skill 自动核实线号、同号印字及引线覆盖。相同回执下 147 行待核降至 74 行，82 个字段消除提示，3 处已知差异保留，13 页端子行零待核。证据和单独交付物见 XDTerminal 验收记录 `automatic-closure-1216`。

用户同意继续减少人工复核。XDTerminal 最新共用 Skill `8b5efdc37763` 经完整表格与功能说明复核，同批回放端子行待核降至 19 行，18 页端子行零待核，补齐 12 处说明，独立标注的 2880 个位置相较上一版保持一致。本机 OCR 使用原图重渲染和现有 PP-OCRv6 识别模型。未新增付费模型调用或现场变更。详见 XDTerminal 同批记录 `complete-table-1216`。

<a id="office-zelos-012-20261216"></a>
## 2026-12-16 XD-OFFICE 升级 Zelos 0.1.2

用户在预演后授权正式发布并仅升级 Zelos，保留配置和其他服务。[正式发布](https://github.com/Hopesy/Zelos/actions/runs/49741285829)由 `main` 的 `c4ae575` 触发，指定三层验证通过的 `f73848ca9ef2dda89a72ea44849ac0534cc1560d`。15:10:22 至 15:16:35 完成构建、复测和推送，`sha-<提交>` 与 `main` 均指向 `sha256:0abfc0aec88c2677c30956856742bbe9a035ef00ab9b70249de31318bedef781`。候选配置摘要与预演相同。首次从服务器拉取遇到 TLS 握手超时，按固定提交在线重试成功。

备份前后和切换前确认两端空闲，应用数据卷 `zelos-office_cloud-data`、数据库卷 `zelos-office_cloud-postgres` 保持原值。部署目录 `backups/before-f73848c-20261216/` 包含 `.env`、`version.env`、`previous.env`、PostgreSQL 备份（200,461,298 字节）及应用归档（1,097,594,880 字节、10,767 个条目）。备份目录和归档清单可读，5 个文件切换前后均已核对 SHA-256。已验证 `previous.env` 与原 `version.env` 一致，指向 0.1.0 的 `24b05ab`，原镜像仍在本机。

15:21:31 开始更新，局域网健康接口于 15:21:35 返回 0.1.2，采样中断约 4 秒，15:22:07 完成部署自检。容器内 5/5 通过，包含隔离 Shell / Node / Git，局域网 4/4 通过。仅重建 `zelos-server-app`，其余 8 个运行容器 ID 保持一致。`.env` 哈希一致。三个账号模型和端点一致，Responses、`gpt-6.1-terra`、low，实例工作槽 20，工具环境容量 4。XDTerminal 保持图纸 6、模型池 20，使用现有设置调用 A2A ListTasks 成功（65 ms）。本次仅做服务与接入验收。真实图纸及模型费用另按业务验证安排。操作入口见[部署手册](../design/service-deployment-runbook.md#windows-局域网在线更新)，采样记录见本机 `.Zelos-temp/office-012-1216/health-transition.log`。

<a id="ci-tiers-20261216"></a>
## 2026-12-16 三级检查与服务端预演

用户确认 main 实测、三个基础镜像公开、服务端仅预演。现行合同见[三级 CI 与服务端镜像发布](../design/ci-release.md)。`d1cc750` 的[依赖构建](https://github.com/Hopesy/Zelos/actions/runs/49731937525)成功。匿名读取 `deps-9f2c103a98a61f08b631` 的 GHCR 清单，core、graphics、drawing 摘要前缀为 `cbbe4854c0d2`、`81b6c74b6c79`、`def9c40a3081`。既有应用 main 为 `66fafa6bc73d`。

`b5d58cb` 本机 Pi、服务端编译、121 项快速测试、8 项 Web 测试、44 项发布合同与 actionlint 通过。首次运行识别出 Ubuntu 的 fdfind 是相对符号链接，`ade711c` 取实际可执行文件并校验版本，保留虚拟环境的 Python 链接。[首轮全量](https://github.com/Hopesy/Zelos/actions/runs/49733953898) 22 分 47 秒通过。

`4963ac4` 将隔离测试的账本放入一次性数据卷，`f73848c` 通过执行服务取运行中的容器 ID，校验连续命令、权限、暂停和恢复。保留原有非特权用户、隔离与断言。[快速检查](https://github.com/Hopesy/Zelos/actions/runs/49736531156) 1 分 06 秒，[服务端预演](https://github.com/Hopesy/Zelos/actions/runs/49736547335) 6 分 19 秒，按 Actions 创建至完成计。构建 92 秒，容器和 PostgreSQL 验证 40 秒，源码编译及服务回归 206 秒，255 项中 254 通过，PowerShell 平台用例跳过。候选 ID `sha256:4b51319843cc1ddf34b76aa13af87c5089a90784a3af28bc3b46467bccc7cbd6`，`publish=false`，发布任务跳过。复查 `zelos-app:main` 摘要保持 `sha256:66fafa6bc73db81d8d3c4216d0818c1c61b5465863a0259a6413e02f65a8a4e8`。本轮无现场部署。

同提交 `f73848c` 的[全量回归](https://github.com/Hopesy/Zelos/actions/runs/49736549503) 7 个作业通过，从触发至完成 21 分 18 秒，含 5 分 03 秒排队。四组 Linux 服务端测试共 1,545 项，1,465 通过、80 按条件跳过、0 失败、0 取消。四组均使用同一镜像 `sha256:6e069c1a2a341735a0e2faee95e1a233716bd61c25d18b5eea6dc96184425c3c`，每组系统安装包从 Ubuntu 源补取 2,907 kB / 147 MB，另计 GHCR 镜像传输。已保留旧分支，现行入口统一使用 main。随后独立 npm 工作流与文档提交 `c4ae575` 的[快速检查](https://github.com/Hopesy/Zelos/actions/runs/49737336913)和 [Windows 合同](https://github.com/Hopesy/Zelos/actions/runs/49737336955)通过。

<a id="npm-cli-011-20261216"></a>
## 2026-12-16 zelos-cli 正式首发与标签发布

用户选择公开包名 `zelos-cli`、命令 `zelos`，授权仅向 Hopesy/Zelos 的 main 推送发版相关内容。首发由 npm 维护者授权，后续由 [npm-cli.yml](https://github.com/Hopesy/Zelos/actions/workflows/npm-cli.yml) 运行，详见[发布合同](../design/packaging.md)。目标平台为 Windows x64 和 Node.js 24 及以上。

- [0.1.1](https://www.npmjs.com/package/zelos-cli/v/0.1.1) 于 14:02 获得受理回执，14:09 读到正式 latest。438 个文件，4,369,723 字节，SHA256 为 `6e420eb0c2fefe65847c33dd92b2cb4eadfcb6f7f2f804c99486028ac9350146`。官方 SHA512 与本机验收包一致。证据见 `.Zelos-temp/np/registry.json` 和 `integrity-2.log`。
- `c467045` 提交 CLI、统一 Agent、ACP、测试与发布流程。`7351d29` 修正 Windows 临时路径和版本断言，`6ce1102` 从源码复制场景清单并处理官方仓库连接中断。[干净构建及安装验收](https://github.com/Hopesy/Zelos/actions/runs/49732834800)通过。本机发布工具 42 项、安装版 CLI 25 项和 6 组生命周期检查通过，包括重装恢复和卸载保留数据。
- npm 已登记可信发布方 `Hopesy/Zelos` 的 `npm-cli.yml`，记录见 `.Zelos-temp/np/trust.json`。推送 `cli-v<版本>` 构建、验收、发行到 next、校验摘要并回装。成功后从同一提交推送 `cli-latest-v<版本>` 提升为 latest。手动触发只验收。独立标签保留原桌面与容器的发布节奏。
- 官方仓库独立安装后，版本、帮助、初始化与 XDTrace、XDTerminal、XDTag 本地工作区的命令发现通过。三仓适配保留在本地。XDTrace 两轮未缓存输入、缓存读取和输出分别为 60、40、20，见 `.Zelos-temp/ca/xu-registry011/totals.json`。采用实际进程、项目 Skill 和回环模型，17 页业务原图与 CAD 交付按调用方计划复验。
- 初次 XDTrace 并发验收有一处写入因共享存储扫描连续失效而终止，固定模型仍回答成功，按磁盘内容验收为 10/11，独立目录复跑为 11/11。见 `.Zelos-temp/ca/x11-registry011/4.jsonl`、`x11-registry011b/summary.json`。新用例在原代码上稳定复现第八次冲突。`aae62fc` 在取得写入许可前对计量冲突增加 15 秒错峰重试窗口，保留配额、取消和原有活动写入检查。存储 63 项通过，8 写入加 3 只读及全部 11 写入各通过 11/11，见 `.Zelos-temp/np/race-tests.log`、`.Zelos-temp/ca/x11-race-fixed/summary.json` 和 `x11-race-writers/summary.json`。
- 用户确认发布修复版并提升为 latest。版本提交 `c0b46d0` 的 `cli-v0.1.2` 与 `cli-latest-v0.1.2` 已推送。[发布](https://github.com/Hopesy/Zelos/actions/runs/49734273505)与[提升](https://github.com/Hopesy/Zelos/actions/runs/49736263624)最终均成功。首次提升返回 403，维护者在 Ego 完成二次验证后，npm 页面确认该工作流已启用 `Allow npm dist-tag` 且状态为 Valid。第二次提升已写入标签，立即查询时仍有传播延迟。重试后验收通过，官方查询 next 与 latest 均为 [0.1.2](https://www.npmjs.com/package/zelos-cli/v/0.1.2)。
- GitHub 归档 `release/zelos-cli-0.1.2.tgz` 共 438 个文件，4,369,778 字节，SHA256 为 `78c30e1e9a991e8b02ca90a847e109fa14870743d4c4da297ae57965a47add71`。两版 GitHub 产物仅存储实现和版本清单有变化。同版本机重构与 GitHub 对比均仅有 11 个文件换行差异。npm 的 SHA512 和验收包一致，有 SLSA 来源证明，记录见 `release/npm-verification.json`、`.Zelos-temp/np/registry012-next.json`、`registry012.json` 和 `integrity012.log`。首发原报告保存在 `release/npm-0.1.1/`。
- npm 的 next 与默认安装各使用全新独立前缀，命令、初始化及三个本地调用方发现通过。XDTrace 实际调用 next 包通过两轮用量核对以及 8 写入加 3 只读复核，默认安装包 11 写入全部落盘，见 `.Zelos-temp/ca/xu-test-next012/totals.json`、`x11-test-next012/summary.json`、`x11-registry012/summary.json`。本机原有全局安装保持原状。
- 0.1.2 发布相关测试 47 项通过。针对 npm 标签延迟，`c4ae575` 为后续提升作业加入发布归档下载与轮询校验，actionlint、20 项相关测试、真实 latest 归档核验及模拟标签延迟和摘要冲突通过。证据见 `.Zelos-temp/np/ci-promote-tests.log`、`delayed-latest.log`。下次实际发版复验该工作流调整。

<a id="cli-fixes-20261216"></a>
## 2026-12-16 CLI 任务树交互、恢复和 XDTrace 结算修复

用户确认修复[上轮审核发现](#cli-audit-20261216)。基线 Zelos `24b05ab`、XDTrace `755325a`，沿用两仓当前工作区与同一份 Agent 配置，保持 XDTrace 外层进程调度。现行协议见 [CLI 说明](../design/cli.md#子进程协议)。

| 项目 | 本机验证 |
| --- | --- |
| CLI-01 问答 | 同步委派和异步派发的子任务提问均以 3 退出，跨进程答复后回到原父任务并完成。并行双问题按指定 ID 答复，整批仅派发一次。单槽顺序委派中后继任务在前一任务完成后执行。孙任务提问、子任务命令授权、父任务继续均通过。 |
| CLI-02 回执 | 按整棵任务树查找待确认操作。相同工具调用 ID 的主任务与孙任务各保留独立事件。安装包实测子任务 PowerShell 等待超时，主任务返回子任务回执，按事件 ID 核对后退出 0，命令共执行一次。证据位于 `.Zelos-temp/cf/child-1/`。 |
| CLI-03 事件 | 补充根任务 ID、父任务 ID 和深度。XDTrace 回放四组实际流，覆盖两层后代，子任务消息和增量归属正确。 |
| CLI-04 用量 | 提供按供应商和模型计算的 `turn_usage`，保留累计 `usage`。XDTrace 两次调用汇总从 30/60/30 修正到与供应商夹具一致的 60/40/20，依次为未缓存输入、缓存读取、输出。 |
| CLI-05 导出 | 业务写入完成、正文导出失败时，最终 `result` 保留 completed 状态、正文和用量信息，单独返回导出错误，退出码 1。 |
| CLI-06 进程恢复 | 强制结束后立即恢复报告 `session_locked`，带 `--lock-wait 35` 等待后在原会话完成。超时从读取输入前开始计时。Windows 回执和会话文件使用现有原子写入及短暂占用重试。 |
| CLI-07 模型 | 显式配置文件和环境配置两条路径均已核对。答复和后续提示词选择模型 B 后，实际发包都切换至 B。 |

独立 npm 验收发现两项源码环境未暴露的运行依赖。Schema 校验保留共用逻辑，A2A 层负责转换协议错误。技能包 HTTP 控制器移出通用技能服务，CLI 包省略专属 HTTP 入口。使用仓库构建与验收脚本的隔离副本，仅调整仓库根及产物路径。保留 `release/` 现有内容，本轮包位于 `.Zelos-temp/cn/package/zelos-cli-0.1.0.tgz`，Pi 1.10.0，SHA256 `edf658f9cae9831813dae8a94e5b7370e72bd9c19514201d347d64371a077433`。

- `pnpm run verify:pi` 和 Pi 243 项、源码 CLI 28 项、任务协调等联合回归 37 项、分离控制器后服务回归 40 项通过，各组部分重叠。[XDTrace 接入记录](../../../XDTrace/docs/exec-plans/active/product-roadmap.md#ai-common-optimization)含 21 项测试与类型检查。源码和独立安装包分别运行 11 个真实 CLI 进程，均为 8 个写入、3 个只读裁图，11 个会话分离、Skill 加载完整、JSONL 事件序号连续，结果由调用方校验。使用回环模型及测试图，17 页原图识别和 CAD 交付质量留待真实业务对照。
- 新安装包在隔离中文路径下完成 25 项 CLI 测试和 6 组安装验收，包括离线搜索、重装后恢复原会话、卸载后保留共享设置与会话数据。验收清单位于 `.Zelos-temp/cn/package/npm-verification.json`，安装包大小 4,370,245 字节。XDTrace 续跑使用新版 `--lock-wait` 参数，接入时一同更新 CLI。
- 本机证据在 `.Zelos-temp/cf/` 的 `cli-final.log`、`integration-final.log`、`services-final.log`、`fix2/`、`tree1/`、`replay-fixed.json`、`check-lock/`，`.Zelos-temp/cp/` 的 `verify.log` 与 `pi.log`，以及 `.Zelos-temp/ca/` 的 `x11-fixed/summary.json`、`x11-installed/summary.json` 和 `xu-installed-3/totals.json`。

<a id="cli-audit-20261216"></a>
## 2026-12-16 Zelos CLI 对照 XDTrace 的 agy 路线审核

用户要求先审核 CLI。以[现行 agy 批次](#xdtrace-agy-20261216)为业务基准，核对 Zelos `24b05ab` 与 XDTrace `755325a` 的本机工作区。使用 Windows、Node 24.19.0、独立数据目录、回环 HTTP 模型夹具和测试图片。测试运行真实 CLI、Pi、项目工具及 XDTrace 的[本地调用入口](../../../XDTrace/apps/server/src/local-agent.ts#L40)。本轮只记录审核结论和证据，保留两仓业务实现与运行配置。

### 已验证的能力

- 经 XDTrace 预留的 CLI 分支同时启动 8 个写入进程和 3 个只读复核进程。11 个会话都加载指定 Skill、按序输出 JSONL、以 0 退出，宿主最终消息与各自的 `result.output` 一致。8 份候选文件内容和目录一一对应，3 个复核任务通过 `view_image` 裁图，夹具收到图像，复核目录无候选写入。单独强制请求 `write` 时 `plan` 拒绝该工具。复核依赖 Node 或 Python 查询辅助证据的环节需由宿主准备相应资料，见 [XDTrace 复核提示](../../../XDTrace/apps/server/src/execution/visual-review.ts#L39)。
- 测试共用一份 `agent-limits.json`，设 `maxChildren=0`、`maxConcurrency=1`。11 个进程都隐藏了创建工具，首批模型请求经同步等待后峰值为 11。配置值一致，每个 CLI 进程各自调度，跨进程并发由 XDTrace 控制。进程启动至 `session.started` 为 11.8–15.6 秒，整组启动至各自首次请求为 24.0–28.1 秒。该数据只衡量本机测试负载。
- [技能读取器](../../apps/server/src/workspace-skill-reader.ts#L81)会递归快照整个技能目录，单技能上限 4 MiB、512 个文件。直传 XDTrace 完整目录时按读取规则计 932 个文件、10,518,948 字节，先触发体积限制，写入与复核均退出 2。[现有清单提取逻辑](../../../XDTrace/apps/server/src/local-agent.ts#L28)只传 26 个文件、191,976 字节，跑通上述测试。保持该提取方式。
- `pnpm run test:cli` 初跑 ACP 授权遇到一次 Windows 回执重命名 `EPERM`。短目录及原目录各自复跑成功，全套复跑 26/26，另有原生配置与思考档位专项 2/2。保留该偶发记录，原因待查。

### 接入前的整改顺序

| 优先级与归属 | 审核结果 | 建议 |
| --- | --- | --- |
| 高，Zelos 子任务问答 | 主任务提问正常退出 3 且可答复。同步 `delegate_tasks` 与异步 `spawn_agents` 均收到子任务 `question`，两次都缺少 `input.required`，15 秒后退出 124。[轮询和答复](../../apps/server/src/cli/session.ts#L217)只处理根任务。待核对回执也只查询根任务，此项为静态核对。 | 按任务树收集待答问题与待核对回执，按任务及问题 ID 路由答复。验证多子任务同时提问、权限申请与取消。 |
| 高，XDTrace 用量与事件 | [用量收集](../../../XDTrace/packages/agent-runtime/src/usage.ts#L167)按次处理[会话累计值](../../apps/server/src/task-usage.ts#L17)，且再次扣除已单列的缓存。两轮真实进程返回的未缓存输入、缓存读取、输出共 60、40、20，经 `accumulateRunUsage` 得到 30、60、30。[事件归属](../../../XDTrace/packages/agent-runtime/src/agent-identity.ts#L35)回放将子任务文本识别为主消息。 | 按会话及模型结算增量，保留已拆分的缓存。用 `session.started.task_id` 标识根任务，单独处理其他任务事件。 |
| 中，Zelos 终态与恢复 | 文件已生效且状态为 completed，指定缺失目录的 `-o` 后[只返回 error 和退出码 2](../../apps/server/src/cli/main.ts#L70)。显式配置和环境变量两条路径中，`resume --answer --model fixture-b` 仍向旧模型 A 发包，同会话追加提示词可切换 B。 | 导出失败保留任务终态和会话标识。明确恢复原轮时的模型绑定，对延后生效的覆盖参数给出提示。 |
| 中，进程生命周期 | [任务超时](../../apps/server/src/cli/main.ts#L63)从会话启动事件起算。设置 1 秒时进程共运行 8.84 秒。[会话锁](../../apps/server/src/cli/session.ts#L53)过期时间 30 秒。强制终止后立即恢复退出 2，33 秒后原会话恢复成功。 | 保留宿主覆盖启动阶段的总时限，区分锁冲突和配置失败，恢复时采用有界等待。 |

本机证据在 `.Zelos-temp/ca/` 的 `x11/summary.json`、`skill.json`、`xu/totals.json`、`recover/summary.json`，以及 `.Zelos-temp/cli-audit-20261216/` 的 `check/summary.json`、`replay.json`、`cli-suite.log`、`cli-suite-retest.log` 和 `cli-model.log`。现有 `release/zelos-cli-0.1.0.tgz` 的摘要与本机清单一致，源版本 `2e0f546`、Pi 1.4.0。本轮验证的是 Pi 1.10.0 源码入口。后续先沿用 XDTrace 外层调度复验 17 页原图、实际模型、CAD 交付、用量与耗时，交付前验收同版发行包。开启图内子任务前补齐问答、事件归属与取消回收验证。

<a id="acp-stdio-20261216"></a>
## 2026-12-16 ACP v1 本机入口

用户在确认 A2A 生产接入进展后提出现在开始开发 ACP。Zelos 基线 `24b05ab`，XDTerminal 基线 `aa2d25c2`，使用两仓当前工作区，在 Zelos 源码实现 [ACP 本机接入](../design/cli.md#acp-本机接入)。固定 `@agentclientprotocol/sdk 2.15.0` 的 v1 稳定入口，复用 CLI 的本机配置、Pi、工作目录、工具授权及持久会话。CLI 发布依赖和安装验收脚本已纳入 ACP。

- [独立客户端回归](../../apps/server/test/cli-acp.test.mjs)通过真实 stdio 子进程和本地模型夹具完成图文、工作目录文件读取、增量消息、多轮历史、授权写入、跨会话隔离、授权中取消、并发拒绝、取消后续问及关闭。初测修正夹具的工具核验顺序与 SDK 会话关闭错误码。
- 直接使用 XDTerminal 工作区 [AgentProcess](../../../XDTerminal/apps/server/recognition/src/xdterminal/common/models/agent_process.py) 的 ACP 通道，通过进程环境指定本地 HTTP 模型夹具，客户端沿用服务端模型。项目内嵌数据目录触发第二个会话登记存储根失败，退出清理也受影响。改为按同一实例已登记的父根计算相对路径，保留执行器独占范围。[专项回归](../../apps/server/test/storage-owned-write.test.mjs)与三轮联调通过，首轮图片进入模型请求，第二轮保留首轮历史，第三轮独立，退出码 0。关闭后用 `zelos status` 回读已完成任务与第二轮文本。
- TypeScript、`pnpm run verify:pi` 通过。CLI 26/26、原生配置及思考等级 2/2、存储 32/32、A2A 服务及观察节点 19/19、发布合同 39/39 通过。测试数据及日志在 `.Zelos-temp/acp/`。本机未发现 Zed 安装，编辑器界面及真实上游模型待验。XDTerminal 正式入口仍走 A2A，当前交付为本地源码。

<a id="unified-agents-20261216"></a>
## 2026-12-16 统一 Agent 入口、共享调度与五项修复

基于 Zelos `24b05ab` 工作区，按[六步计划](../exec-plans/active/platform-roadmap.md#unified-agent-work)实施，保留并行开发的 ACP、CLI、存储和联调工作。配置及兼容读取规则见[统一子 Agent 配置](../design/agent-architecture.md#unified-agent-limits)。普通 A2A 省略模式或使用 `agent`，旧客户端继续沿用 `single/project`，观察节点维持无工具合同。CLI 与 A2A 完结快照共用任务树用量汇总。网页展示共享工作槽与委派限制。

| 原审核项 | 本机复验 |
|---|---|
| MA-01 主任务阻塞 | 模型截断后两项未完成工作均取消。同一工作空间的下一项独立任务完成。 |
| MA-02 外部答复 | `single`、`agent`、`project` 都查到子任务问题并接受答复，嵌套问题的列表、详情、原 ID 答复通过。 |
| MA-03 发布期间的终态 | 订阅依次收到 `SUBMITTED → WORKING → COMPLETED`。模拟写入失败时最终返回 `FAILED`，原检查和重试记录保留。 |
| MA-04 启动替换 | 旧任务删除前已复制模型与资源快照。校验版本、回执重放及多项事务回滚通过。 |
| MA-05 同步委派 | 使用同一队列。单槽执行四项的模型请求峰值为 1，主任务和四个子任务全部完成。 |

- 真实 Pi、隔离数据库、本地 HTTP 模型夹具。关闭派发并提交 12 个独立 A2A 请求，峰值 11，12 项完成，创建工具暴露次数 0。单槽下两层异步委派完成，孙任务读到父任务文件且创建工具已隐藏，11 次模型请求与任务树累计值一致。另验收累计创建上限 16 → 20、拒绝超限、坏配置保留上次有效值、删除文件恢复环境初值。全局槽 5 时同一父任务可运行 5 项。
- `pnpm run verify:pi` 通过，`pnpm run test:pi` 243 项通过。服务端 22 个文件联合回归 88 项通过，补充配置专项 2 项通过，Web 构建与 202 项回归通过。各组存在重叠。Pi 套件执行期间继续整理用量和调度逻辑，最终工作区另做编译、边界复核、受影响的联合回归和协议实测。最初存储夹具缺少 `ZELOS_TEST_TEMP`，补齐后通过。并行跑套件时单槽诊断脚本达到 33 秒时限，独立复跑完成。
- 本机证据位于 `.Zelos-temp/unified-agent-20261216/` 下的 `integrated.log`、`policy.log`、`test-pi.log`、`verify-pi-final.log`、`web-build.log`、`web-test.log`、`capacity.log`、`publish.log`、`probe.log` 和 `sync.log`。应用与部署数据沿用原状。待后续接入 XDTrace 后，按[agy 真实业务基准](#xdtrace-agy-20261216)对照 17 页识图、耗时、Token、区域合并和交付。

<a id="xdtrace-agy-20261216"></a>
## 2026-12-16 XDTrace 的 agy 调用方式与统一 Agent 能力评估

按用户要求对照 XDTrace 当前工作区（基线 `755325a`，含本机 MP01/MP02 改动）的 [agy CLI 启动参数](../../../XDTrace/apps/server/src/providers.ts#L445)、[批次依赖](../../../XDTrace/apps/server/src/batches.ts#L840)、[阶段调度](../../../XDTrace/apps/server/src/execution/agent-process.ts#L27)、[图内任务限制](../../../XDTrace/apps/agent/src/acceleration/subagent-mode.ts#L30) 与 [MP02 历史基准](../../../XDTrace/docs/exec-plans/active/2026-12-15-mp02-sub15min-token-and-readiness-plan.md)。本次评估对应 Zelos `24b05ab` 工作区的[统一配置目标](../design/agent-architecture.md#unified-agent-limits)。

- 只读核对 XDTrace `.xdtrace-temp/agy-110kv-bench/mp02-round-c/` 的运行库、进度日志及汇总，并复算交付 ZIP 摘要匹配。17 页、17 个页任务、25 条 Agent 调用用量记录，含 3 条零输出启动异常。22 次建立会话和 22 条结果，按非零输出计 2 次资料提取、6 次原理图识别、14 次复核。8 页由确定性流程生成骨架。原生子 Agent 事件为 0。配置并发 8，第 267.6 秒同时观察到 8 个绘图通道任务与 3 个复核任务。批次 927.01 秒完成，下载首字节 17.61 分钟，交付就绪项 109/110。以上是 agy 历史结果。
- 本轮 13 项定向回归通过，覆盖 agy 参数和流式协议夹具、波次依赖、重启接续、整页合并与分区退回、区域并发及子 Agent 启用条件。首次两项区域夹具遇到 Windows 路径长度限制，缩短测试目录后全组通过。证据位于 Zelos 本机 `.Zelos-temp/xdtrace-multi-agent-20261216/agy-round-c.json` 和 `agy-short.log`。
- 拟先把内部派发上限设为 0，以独立 Agent 复验这 17 页，核对页级结果、并发、耗时、Token 与交付包。单独验收同工作空间并行区域的隔离与合并。后续开启图内只读子任务时，验证只读、数量与嵌套限制、主任务退出联动和用量归集。Zelos 替换后的实际识别、吞吐和质量待真实接入验收。

<a id="multi-agent-audit-20261216"></a>
## 2026-12-16 多 Agent 调度、恢复与 A2A 终态审核

审核基线为 Zelos `24b05ab`。以下五项记录改造前的本机复现，后续修复和复验见[统一 Agent 实施记录](#unified-agents-20261216)。复现覆盖 Zelos 内部委派和 A2A 主子任务。XDTerminal 当前由调用方编排的独立观察节点另按[现场联调记录](#observation-20261215)评估。

| 优先级与问题 | 触发条件与观测 | 代码依据与建议验收 |
|---|---|---|
| P1 主任务失败后，子任务仍占用工作空间 | A2A 项目有两个子任务和一个工作槽。主模型返回 `finish_reason=length` 后，主任务进入 `blocked`，A2A 报 `FAILED`。一个子任务等待用户答复，另一个排队。首次答复被拒，同一工作空间的新任务经过四次调度仍在排队。 | [执行收尾](../../apps/server/src/agent-execution.ts#L700)、[可运行条件](../../apps/server/src/tasks.ts#L1154)、[子任务停止](../../apps/server/src/tasks.ts#L1372)。服务项目进入对外终态时，统一收回派发权、结束未完成子任务并释放工作空间。增加同工作空间后续任务实际启动的断言。 |
| P1 单任务内部派发产生的用户问题缺少答复路径 | 在绑定工作空间的 `single` 任务调用 `spawn_agents`，子任务调用 `ask_user`。主任务对外显示 `WORKING`，问题数为 0，提交真实 questionId 被拒。相同输入改为 `project` 后显示 `INPUT_REQUIRED`，问题数为 1，答复成功。 | [委派工具](../../apps/server/src/agent.ts#L760)、[问题投影](../../apps/server/src/a2a-service.ts#L285)、[答复校验](../../apps/server/src/a2a-service.ts#L161)。按实际协调关系选取待答子任务，统一 GetTask、ListTasks、订阅与答复的判定。 |
| P1 发布中出现两个相互冲突的终态 | 仅剩宿主标准目录发布检查，订阅从 `SUBMITTED` 开始。在 `project_output=publishing` 时查询与订阅均收到 `FAILED`，订阅结束。宿主成功发布后，同一 ID 查询返回 `COMPLETED`。 | [宿主发布](../../apps/server/src/tasks.ts#L249)、[终态覆盖](../../apps/server/src/tasks.ts#L284)、[订阅结束](../../apps/server/src/a2a-service.ts#L409)。对符合自动发布条件的任务保留处理中状态，分别验证发布成功和失败各只产生一个对外终态。 |
| P1 替换启动失败的任务丢失两类绑定 | 通过 A2A 创建含工作空间资源的项目，派发子任务，模拟进入会话前启动失败，再用 `retryOf + replaceFailedStartup` 原名替换。父任务、旧子任务的模型与资源绑定均存在，新 ID 的两条绑定均缺失。 | [删除旧任务](../../apps/server/src/subtask-recovery.ts#L80)触发外键级联删除，[复制绑定](../../apps/server/src/tasks.ts#L1037)仍从旧 ID 读取。应在删除前保存两类原快照，替换后核对版本、内容摘要及旧派发回执。 |
| P2 同步委派超出工作槽上限 | 将全局及该账号生效上限设为 1。`delegate_tasks` 并行派发四项，实测四个子任务的本地模型 HTTP 请求同时在途。 | [同步执行](../../apps/server/src/tasks.ts#L1065)按固定并发数直接启动，[异步调度](../../apps/server/src/tasks.ts#L1144)按全局及账号额度选择。同步委派也应经过统一调度，并验证单槽下父任务等待时能让出容量。 |

服务端构建、Pi 1.10.0 版本与适配检查通过。18 个测试文件共 73 项通过，含独立会话、四个工作槽与第五项接续、协调问答、取消、重启、原任务恢复及成果版本核验。额外复现使用真实 Pi 和本地 HTTP 模型夹具，启动替换直接设置启动失败状态，发布时序使用受控的执行返回值和真实数据库、发布目录及 A2A 订阅。未调用现场服务或商业模型做业务识别。过程证据保存在本机 `.Zelos-temp/multi-agent-audit-24b05ab/` 下的 `test.log`、`probe.log`、`publish.log` 及同名复现脚本。

<a id="observation-20261215"></a>
## 2026-12-15 XDTerminal 观察节点并发与接续

**12 月 16 日补充**。用户确认 XD-OFFICE 为测试环境。经用户逐项确认，删除 Zelos 的 4 份和 XDTerminal 的 14 份目录备份，另删除 XDTerminal 的单文件配置备份。两个备份根目录保留且内容为空，共计 2,838,411,869 字节。下文所述这些目录中的备份仅为历史记录。容器健康，应用数据、54 个业务批次、卷与安装器回退记录保持原状。

本次只对指定的 60 个字段进行两轮真实复读，10:16:45 至 10:18:12 共完成 28 个独立 A2A 任务，账本共 53,025 Token，估算 0.063833 美元。XDTerminal 工作区和独立 Skill 交付包已验证，现场镜像版本保持原样。候选资料见 XDTerminal 工作区 `dist/wire-review-20261216/`。

Zelos 工作区基线 `9b2ba7c`，XDTerminal 基线 `fa437b4c`。原生产版本 21:16 的两段监控记录显示 22/22 页、19/19 柜完成，19 个标准激活。后续功能在独立本地数据目录验证，生产批次用于确定改进目标。

- 同图 2 次、另图 1 次观察经 XDTerminal 客户端、Zelos HTTP、真实 Pi 及本地 Responses 测试服务完成。三次任务共上传同一内容一次，三次订阅，最终快照均有有效结果。同图请求的缓存标识一致，换图后变化。测试服务报告缓存读取为 0，线上节省量待实测。
- 使用本地模拟 Agent 及真实任务调度、文件、数据库和 HTTP 服务，50 个独立节点全部完成，峰值 50，同图 1 个上下文、1 次上传、50 次订阅，最终资源池和队列归零。浏览器核对“服务任务”下的统计及详情。另测同账号额度 1 时第二个任务排队，其他账号可继续执行，文件移除后排队任务自动接续。
- `pnpm run verify:pi` 和 `pnpm run test:pi` 通过。首次测试目录过深触发 Windows 路径断言，沿用项目临时目录下的短路径重跑，241/241 通过。A2A 与账号专项 21/21，Zelos Web 构建、XDTerminal 并发设置保存与当前账号运行统计实测通过。
- 发布复核补齐 Windows PowerShell 5.1 写出的 UTF-8 BOM 配额文件读取。第一次全量检查暴露存储准入测试仍使用旧的调度器夹具，改为使用正式的 `AgentLimits`，相关 3 项本地复测通过。源码 `f3beb97` 和夹具修订 `24b05ab` 已进入 main。复核后执行 Pi 依赖校验、39 项发布合同、20 项 A2A 与调度测试，再跑同图 50 并发和三次 Pi 调用，结果与前述一致。
- [执行合同](../design/xdterminal-service-deployment.md#账号配额与运行统计)。用户选择图纸 6、宿主模型池 20、Zelos 全局调度 20。三个调用账号沿用各自配置，共享全局上限。用户指定复跑原 19 柜 22 图，单独记录用量与原图复核。
- 12 月 15 日晚 `24b05ab` 的第 4 组 CI 下载 Ubuntu 软件包缓慢，重新触发同一提交的[完整业务检查](https://github.com/Hopesy/Zelos/actions/runs/49571001695)，6 组全部通过。[专用工作流](https://github.com/Hopesy/Zelos/actions/runs/49574360325)检出该提交并通过容器双角色和 PostgreSQL Agent 验证。`ghcr.io/hopesy/zelos-app` 的固定提交标签和 `main` 摘要均为 `sha256:66fafa6bc73db81d8d3c4216d0818c1c61b5465863a0259a6413e02f65a8a4e8`。
- XD-OFFICE 确认两端无在途业务、备份复核通过。原配置、PostgreSQL、应用数据存于部署目录 `backups/before-f3beb97-20261215`，目录名取自首个候选。执行在线更新，保留原数据库、数据卷与回退摘要。三个账号独立访问运行统计，全局上限 20，工具环境容量保持 4，模型与接入地址一致。内网 HTTP 四项检查及新版 XDTerminal 的 ListTasks 通过。
- 12 月 15 日 23:41:24 至 16 日 00:21:48，XDTerminal 达梦版 `fa378bd7` 首批完成 18 页，`aa2d25c2` 修复并发导入后补齐 4 页。原 19 柜 22 图经现场识别进程调用 Zelos，使用原 PDF 和转换证据并单独保存结果。峰值为 6 张图纸、20 个模型名额。含维护的总耗时 40 分 24 秒，按整批折算 32.7 页/小时。旧批完整业务流程耗时 74 分 01 秒，17.8 页/小时，处理范围、并发和上游负载均有差异。
- 317 个新 A2A 任务逐一匹配图页与用量账本，22 个上下文、317 次订阅、2 次流异常、1335 个附件引用、1146 次成功上传。394 次模型请求含 77 次重试，83 条用量为零。远端 6 个失败任务中，网关并发排队超时 3 个、连接重置 2 个、连接超时 1 个。复跑结束时两端空闲、三账号配置、正式 54 批图纸与宿主任务计数复核通过。
- 新批非缓存输入 5656960、缓存读取 27879、输出 630574，共 6315413 Token，估算 8.8112 美元。旧批同账号同时间窗 339 个观察任务共 7056418 Token，估算 9.6503 美元。缓存读占含缓存输入比由 0.81% 降至 0.49%，两批均只有两条记录有读取。复用上线，缓存收益尚待验证。原图复核和分柜明细位于 XDTerminal 工作区 `dist/office-1.0.37-aa2d25c2/P0-20261216/`，维持现场私有。

<a id="pi-four-20261215"></a>
## 2026-12-15 Pi 1.10 四处 CI 回归修复

基线为 `2e70a37`。用户要求修复四处业务回归并在完整 CI 通过后发布，更新前核实两端空闲。修复前后证据在 `.Zelos-temp/pi110-fix/`，发布与部署证据沿该目录留存。

- 图片测试沿用旧 OpenRouter 聊天响应，实际 SDK 返回 `Provider returned no images`。更新夹具并验证新端点、请求参数、图片逐字节回读、下载权限与用量。grep 只有一个结果时不再误报上限，增加确实存在后续匹配的用例。
- 插件按注册对象中的消息类型过滤和调用 Markdown 转换器。流式文本、自定义消息、终态、宽度与隐藏内容经真实插件进程复验。
- 11 MiB 历史压缩后的消息达到 1,063,020 字节，其中模型目录占 1,047,949 字节。按会话分块同步并复用目录后，增加模型注册与移除的场景，常规请求峰值 14,477 字节，历史和目录同步峰值 149,898 字节。未变更的历史与目录在下一次调用中复用。
- 本地四文件 10 项与发布合同 39 项通过。发布条件按实际构建 SHA 核对最新完整业务检查，保留镜像测试。见[现行接入合同](../design/pi-integration.md#110-行为回归与发布)。
- `cbadbc2` 的[业务检查](https://github.com/Hopesy/Zelos/actions/runs/49503683440)已通过上述四项。第 1 组另发现磁盘预留恢复偶发失败。文件时间比系统毫秒时间略新时，零冷却也会进入等待。通过设置超前的文件时间复现，改为仅在冷却时间为正时比较时间，保留默认 60 秒冷却和卷容量检查。修复后本机应急恢复套件 14/14 通过。

最终源码为 `ec143b0fb13d8dd6f7e0107c7e2e1ba9386f3177`。本机 `verify:pi`、`test:pi` 241/241 和 `test:release` 39/39 通过。[跨平台打包检查](https://github.com/Hopesy/Zelos/actions/runs/49503683556)覆盖 `cbadbc2`，后续磁盘修复未改动打包输入。[最终业务检查](https://github.com/Hopesy/Zelos/actions/runs/49506439757)六个任务全绿，四个服务端分组合计 1,449 项通过、80 项跳过、0 失败。发布分支 `e5e9dc6` 核对构建提交的业务检查后放行，[发布任务](https://github.com/Hopesy/Zelos/actions/runs/49509274539)双角色校验及五组 17 项 PostgreSQL / Agent 测试通过。GHCR 版本标签和 `main` 摘要一致，本机从该摘要启动隔离 HTTP、HTTPS 环境，验证登录 Cookie、容器内 HTTP A2A 发现、任务列表及文件授权读写。

```text
ghcr.io/hopesy/zelos-app@sha256:18fc384f9ea2d5577a2c052188e42a4c7a1c81120ca38f3ee4af16a00ed20760
```

XD-OFFICE 于 17:42 切换。停服前应用任务、排队和运行作业、XDTerminal 活跃图纸和运行任务均为 0。保存配置、PostgreSQL 备份和原应用卷归档至服务目录下的 `backups/pi110-ec143b0`，验证归档并回读 SHA-256。仅重建 Zelos 应用，约 34 秒恢复健康，数据库和 XDTerminal 1.0.37 容器 ID 保持一致。应用及执行环境固定至上述摘要，Pi 1.10.0，`previous.env` 保留 `4d742fc` 对应的上版摘要。原卷、3 个服务账号、3 个模型、3 份有效凭据和 16 条任务（14 完成、2 历史失败）均保留。

服务检查 5/5、局域网 4/4、XDTerminal 管理检查通过。两套网络独立，连接配置仍为版本 2、HTTP 3100，无额外 CA，原 3443 端口关闭。使用 XDTerminal 保存的服务连接列出 16 条任务，14 个 HTTP 成果均完整下载，抽样文件在切换前后摘要相同。现场复验沿用历史任务。证据见 `office-update.log`、`office-health.log`、`office-persistence.log`、`office-all-files.log` 和 `lan-final.log`。

<a id="office-http-live"></a>
## 2026-12-15 XD-OFFICE 升级与 XDTerminal 独立 HTTP 连接

用户在镜像发布后要求更新服务，去掉两端证书依赖，两个项目独立部署，仅在调用方设置服务地址。GitHub 主干提交 `432fea5` 后，首轮镜像验证发现插件重载测试引用开发目录。改为读取镜像内的 `dist/pi/contracts.mjs`，提交 `4d742fc3f7f9376ece210bf930ff371c20d06f3b`。[发布任务](https://github.com/Hopesy/Zelos/actions/runs/49496222755)双角色校验和五组 17 项 PostgreSQL / Agent 验收通过。GHCR 的 `main` 和 `sha-4d742fc3f7f9376ece210bf930ff371c20d06f3b` 指向同一制品。

```text
ghcr.io/hopesy/zelos-app@sha256:9bced71c45b879f094304299b4e5bd31edd6cab46b30d381772b05b26fe9408c
```

- 在两个本机隔离项目中使用新镜像分别验证 HTTP、HTTPS、登录 Cookie 和容器内 A2A 上传、下载及授权。正式服务器直接拉取期间，使用相同 GHCR 描述和哈希逐层验证的离线副本完成载入。随后正式机直接拉取也确认相同摘要。应用和工具执行均固定到该摘要，Pi 1.10.0。
- 两端空闲时备份服务配置、PostgreSQL、应用卷及 XDTerminal 原配置与专用 CA。原数据库容器保持在线。Zelos 的 `app` 和 `db` 继续使用原卷，应用在局域网 IPv4 的 3100 端口提供 HTTP。旧 edge 已移除，3443 端口关闭。XDTerminal 沿用原镜像、数据与工作卷，连接设置版本 1 → 2。移除附加 CA 后重建客户端服务，保留服务身份、专用凭据、并发 4、PaddleOCR 及账号默认模型和档位。
- 两个项目没有共享网络。管理脚本验收、服务端 5/5（含隔离执行）、局域网 4/4 通过。三个服务账号、模型配置、有效凭据数量均为 3。XDTerminal 从持久设置重新连接，ListTasks 读回 14 条历史任务（12 完成、2 失败），12 个文件地址均为新 HTTP 入口，抽取一份下载返回 200。环境与证据见 [操作说明](../design/service-deployment-runbook.md#windows-局域网在线更新)及 `.Zelos-temp/http-release/` 的 `publish2.log`、`snapshot/entries-image.json`、`live.log`、`after-live.log`、`lan-service.json`。
- [独立业务 CI](https://github.com/Hopesy/Zelos/actions/runs/49496208549)的 Web、桌面和服务端 2/4、3/4 通过。1/4、4/4 存在 Codemode 图片归档、grep 摘要、插件 Markdown 展示和大消息大小断言失败。该批问题与镜像发布验收分开记录。

<a id="office-server-names"></a>
## 2026-12-15 XD-OFFICE 服务分组统一

用户确认在 Docker Desktop 将两个主程序改为 `xdterminal-server`（app）和 `zelos-server`（app、db、edge），保留独立 OCR。首次预检发现另一操作更新了 XDTerminal 的运行配置，重新备份后保留 `XDTERMINAL_MEM_LIMIT=0`。确认两端无在途任务，再按新项目名重建。XDTerminal 同步更新当前安装记录及回退项目名，Zelos 的 Windows 部署显式使用原卷。旧分组下已停止的四个容器和空网络已清理，镜像、挂载、原数据卷与证书保持。两个项目各自的备份目录名为 `rename-server-20261215-1609`。

实际服务保留 HTTPS 与原镜像。四个容器均健康，14 条任务、3 个服务账号、3 个模型配置和 3 个有效凭据数量相同。XDTerminal 管理脚本 Verify、读取已保存凭据后的 ListTasks 和模型检查通过；Zelos 内部检查 6/6，局域网复验 4/4。证据在 `.Zelos-temp/xd-office-20261215/` 的 `name-live.log`、`after-rename.log`、`after-rename-lan.json`、`server-names.json`。本地 HTTP 与 HTTPS 模板分别通过新建项目和复用历史卷两种配置解析。

<a id="http-entry-20261215"></a>
## 2026-12-15 内部 HTTP 服务与独立镜像发布准备

用户在 Pi 升级后要求提交、推送及发布镜像，并先调整服务通信。沿 `2732984` 工作区将新装服务设为 HTTP，另保留 Caddy HTTPS 入口。应用接入 Docker 服务网络，数据库仍在项目私有网络。外部 Web、外部 A2A 与内部 A2A 独立配置，按请求选择已配置的入口生成链接，保留授权和来源约束。Windows 已部署的 TLS 入口沿用原协议。部署见 [操作说明](../design/service-deployment-runbook.md#内部-http-服务入口)。

前期两份文档引擎本地 tarball 在 Git 忽略范围，发布改用同版本 npm 正式包并重新校验。ReCAD 正式制品有线宽等实现更新，RePDF 差异在构建元数据。保留本机预发布包供历史复验。冻结安装、Web 与服务构建、A2A 官方客户端及内外同任务并发链接、服务与 CLI 合同 36 项、core Agent 交付、发布合同 38 项及数字化 Node 6 项、Python 16 项通过。日志位于 `.Zelos-temp/http-release/`。镜像发布和正在使用的 XD-OFFICE 配置切换分别执行。

<a id="office-ghcr-20261215"></a>
## 2026-12-15 XD-OFFICE 在线服务部署

用户指定经局域网 SSH 将 Zelos 服务端部署到 Windows Docker Desktop，并确认由 GitHub 当时的 main `273298459c7d1233749181c27e73da903b68340f` 构建 GHCR，仅允许公开本次新建的 `zelos-app`。该版 Pi 为 1.4.0。工作区内 DOC-11、审核和 Pi 1.10.0 改动均保留在开发机。分支 `codex/zelos-server-ghcr` 相对指定提交仅增加服务器工作流，主分支及桌面发布流程保持原状。

[首次构建](https://github.com/Hopesy/Zelos/actions/runs/49483428499)的 Agent 用例受 1 GiB 测试卷和 2 GiB 存储预留影响而排队。工作流在镜像构建后将验证进程的临时卷上限调整到 8 GiB，超过 6 GiB 恢复阈值。原镜像合同和用例断言保持。[复验及发布](https://github.com/Hopesy/Zelos/actions/runs/49483974599)通过镜像双角色与五组共 17 项 PostgreSQL/Agent 用例，含受控模型 A2A 交付、任务恢复、并发和 MCP。[GHCR](https://github.com/users/Hopesy/packages/container/package/zelos-app) 显示 Public，`main` 及 `sha-273298459c7d1233749181c27e73da903b68340f` 的镜像摘要均为 `sha256:187e3eeff94eb5481e7deb382d1a6ceff90d0d7cf3da122de526fa321ebd2122`。

运行入口和维护操作见[Windows 局域网在线更新](../design/service-deployment-runbook.md#windows-局域网在线更新)。部署证据保存在 `.Zelos-temp/xd-office-20261215/`。服务器使用独立项目 `zelos-office`，首次配置文件权限限定 Windows 运行账号和 SYSTEM。PostgreSQL 大层通过 SSH 临时缓存加速后，目标机又从官方仓库确认 `postgres:17-bookworm` 摘要并实际查询 17.12 数据库。

- 目标机直接从 GHCR 匿名拉取提交标签，慢速大层通过重新连接续传完成。启动前与 CI 校验完整摘要，应用和工具执行固定为同一镜像。服务器目录为运行账号下的 `.zelos-services/office`，仅在局域网 IPv4 的 3443 端口提供 HTTPS，应用和数据库端口留在内部网络。缓存容器与临时 SSH 转发已关闭。
- `install-live.log` 和 `lan-check.json` 分别记录 6/6 容器检查（含隔离 Shell、Node、Git 文件读写与 HTTPS 证书）和 4/4 局域网检查。执行 `update` 后 GHCR 的 `main` 摘要一致，6/6 复验通过，应用容器 ID 及启动时间均保持，见 `update.log`。
- 确认任务表为空后仅停止并重新启动该项目三个容器。应用、PostgreSQL、Caddy 均健康，证书 SHA-256 保持；三账号分别登录返回 201，A2A 1.0 ListTasks 返回 200，未授权请求返回 401，开放注册关闭。重启复查 6/6 和跨局域网 4/4 通过，见 `restart.log`、`after-restart.json`。使用 IP 作为 TLS servername 时 Node 24 检查脚本报告 DEP0123 提示，证书校验通过。
- 本次创建三个独立默认权限服务账号，首次凭据保存在目标机私有 `credentials/`。随后用户指定三个账号共用上游连接，使用 Responses 协议、默认模型 `gpt-6.1-terra` 和 `low` 思考档位。三账号原先均为空配置，逐一通过模型 API 保存，保留独立的 A2A 凭据。经各自 Token 发起账号默认配置的真实文本调用，XDTerminal、XDTrace、XDTag 分别在 5336、6291、4326 ms 内成功，测试请求档位均为 `low`，随后独立回读一致。证据见同一部署目录下的 `office-model-test.json` 和 `office-model-readback.json`。业务资源、真实图纸及调用方配置切换另行验收。

<a id="office-xdt-trial"></a>
### XDTerminal 正式容器切换与试用

按用户要求，XD-OFFICE 上 XDTerminal 1.0.36 新图纸任务已切换到 Zelos。首次按 IP 访问出现 TLS 握手错误，Caddy 增加默认 SNI，应用挂载公开 CA 并通过 Node 补充信任。前两轮上游模型请求超时，单独给 xdterminal-service 加入宿主机现有 HTTP 代理后，合成图预检 3/3。通过应用服务保存连接、加密 Token 和执行器，管理脚本重建时核对镜像及挂载保持，健康检查通过。

重建后读取保存的设置完成 X17 观察，任务 `5ca47b62-c813-4792-a522-69e6670edf34` 耗时 10.894 秒，模型回执 `gpt-6.1-terra`，思考档位 `low`。另用双侧接线合成 PDF 走完整识别及 Excel 导出，10 个 A2A 节点完成，耗时 233.902 秒。端子号 6/6、两侧线号 10/12；第 6 行原始证据含正确线号，模型填入接点代号，自动复核保留误选。见 [XDTerminal 记录](../../../XDTerminal/docs/histories/validation/2026-12-15-office-1.0.36.md#zelos-office)及上方部署证据目录中的 `xdt-observe.log`、`xdt-pdf.log`、`xdt-mapping.log` 和 `table-result.xlsx`。测试使用独立临时工作目录，正式图纸批次保持原状。

<a id="pi-upgrade-20261215"></a>
## 2026-12-15 Pi SDK 1.10.0 与 pi-code 1.10.3

用户在架构审核后确认升级。基于 `2732984` 及现有 DOC-11、架构修复工作区，服务端和独立执行环境从 Pi 1.4.0 升到 1.10.0，服务端 Hook 使用的 pi-code 从 1.5.2 升到 1.10.3。Node.js 24.19.0、pnpm 11.25.0。保留已有文档引擎依赖和交付资源。现行规则见 [Pi 接入合同](../design/pi-integration.md#pi-110)，上游依据见[官方更新记录](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/CHANGELOG.md)。

- 使用公开的 `createLocalBashOperations`，移除旧 Bash 适配和遗留编译文件，内部模块由 19 项减到 18 项。Windows Git Bash 从环境变量接收命令，Hook 标准输入继续承载事件。文件搜索按根目录匹配，达到指定条数时由 Pi 探测是否还有下一条。
- 版本检查覆盖新增的 `pi-schema`，移除上游已退出的 chord 版本覆盖。普通 JSON Schema 参数由 Pi 统一转换，审批和调用收到相同值。缓存通知使用新版分项设置，Pi 负责迁移旧开关。
- 首轮发现 Codemode 的工具说明入口变化，已迁移到基础 description。压缩取消用例改为一次读取已落库的重试状态，保留 API 取消和原始记录校验。插件回调、动态 MCP、CLI 项目工具首轮超时，定点复测通过，沿用原时限。
- 真实插件调用 `getPromptGuidelines` 在旧 worker 中报错，复现见 `loadout-red.log`。从现有注册工具快照恢复查询，复用原有插件回归覆盖说明存在和缺省两种情况。

本机构建 `0.1.0-81e10a300eaa`，使用独立数据、真实 Pi 和本地 HTTP 模型夹具。[验证日志](../../.Zelos-temp/pu/)按组保存，交叉覆盖分组记录。移除旧覆盖后首次离线校验缺少包元数据，联网冻结安装完成 1,291 条依赖检查，随后离线冻结安装通过。锁文件保持其余依赖分支原有的 cross-spawn 解析结果。

| 验证路径 | 结果与日志 |
| --- | --- |
| 冻结安装、版本与构建 | `frozen-registry.log`、`frozen-repeat.log`、`verify-final.log`、`verify-runtime.log`、`build-final.log` 通过。单独核查执行环境安装树、18 项适配和旧编译文件清理，8 个 Pi 包版本见 `dependency-check.json` |
| `pnpm run test:pi` | `pi-final.log` 231/231，含真实四路并行、第五项排队、原任务接续、取消保留成果及服务资源恢复 |
| 隔离插件与版本检查 | 整组回归后针对最终构建验证插件说明查询、进程回调、重载及版本漂移检查，`loadout-final.log` 16/16 |
| 工具参数、调用与限制 | `tools-final.log` 52/52 |
| pi-code 与项目 Hook | `hooks-final.log` 14/14，含长中文命令、事件标准输入、超时和取消 |
| A2A 与成果交付 | `a2a-final.log` 43/43，含官方客户端、服务重启、待答取消、结构化结果和下载 |
| 依赖与打包合同 | `tooling-final.log` 15/15 |
| CLI | `cli-final.log` 21/21，含项目 MCP、Hook、脚本、独立安装、会话接续和权限问答 |
| 输出恢复与存储维护 | 大输出保存中断用例首次触及 20 秒上限，串行复验约 3.3 秒。原时限 `storage-output-repeat.log` 18/18，另有清理 1/1，确认恢复保存时执行次数保持一次 |
| 本机执行与桌面通道 | `executor-final.log` 共 79 项，70 通过、5 失败、2 取消、2 跳过。Windows 长中文 heredoc、日志和进程树回收通过。150 秒父测试超时涉及自身及 6 个子场景，按原上限分组复测全部通过。见 `device-documents.log`、`device-jobs.log`、`device-revoke.log`、`device-skills.log`。完整复跑 `device-complete.log` 中 16 个子场景通过，父测试在收尾时超时。最终同一测试文件原时限完整复验 `device-final.log` 17/17，父测试约 115.5 秒。本机缺少 LibreOffice 引擎，跳过两项 Office 转换 |
| 数字化 | 复用执行器准备的同版私有运行环境运行 `node scripts/verify-digitization.mjs`，`digitize-final.log` 中 Node 6/6、Python 13/13 和 3/3，覆盖整份 PDF、CAD 处理、回执与恢复 |

此次交付保留在本地源码工作区。XD-OFFICE 已发布镜像使用独立基线，Pi 1.10.0 镜像、外部模型原图业务和调用方接收沿后续发布与验收任务推进。

<a id="audit-20261215"></a>
## 2026-12-15 架构与深层缺陷审核

用户要求全面审核架构和深层缺陷并修复。以 `2732984` 及现场已有 DOC-11 工作区为基线，沿任务提交、执行、取消、存储、成果查询与独立运行包追踪。保留原有文档服务升级和其他未提交工作。详细合同见[架构总览](../architecture.md#关键数据流)、[A2A](../design/xdterminal-service-deployment.md#4-会话工具记录与持久化)、[存储](../design/storage-layout.md#持续写入观测与剩余预留)和[运行环境](../design/document-services-packages.md#安装运行环境和许可)。

- 旧代码在重启后取消待答任务仍返回状态 6，预期为 5。主任务和当前子任务共用待答条件，取消先关闭派发，再保存终态。官方客户端已复验重启答复、取消、重复请求和状态分页。
- 重启换端口后文件链接沿用旧地址，临时读取错误会永久写成校验失败。现在按当前服务地址组装链接，读取失败保留重试机会，原文件身份和真实交付错误保持可追溯。
- 复现并修复共享扫描漏记退出前的 1,234 字节。Windows 整目录复制从两项超时恢复至原上限内，单组复测分别约 7.0 秒、5.7 秒。整根和共享账本迁移保留各阶段回读，验证 ACL、备用数据流、强杀接续和变更保护。
- 数字化运行包在隔离目录复现锁定依赖路径，按锁文件选择同版制品；镜像构建提供具名文档包上下文。图纸页面发布对 Windows 短时目录锁限次重试。桌面执行器测试夹具按真实应用声明 ES 模块。

证据在 [本轮目录](../../.Zelos-temp/audit-1215/)。`a2a-red.log`、`restart-red.log`、`storage-red.log` 记录修复前失败。最终前后端构建、Pi 依赖和架构检查通过。各组有交叉，按组记录。

| 验收路径 | 结果与日志 |
|---|---|
| A2A、交付、恢复、执行器 | `a2a-final.log` 66/66，含真实服务重启、下载及最终结算 |
| Pi 执行、资源与调度 | `execution.log` 87/87，使用真实 Pi 与本机 HTTP 模型夹具，四子任务并行、第五个排队、原任务恢复与取消保留成果 |
| 任务、权限与协调 | `final-service.log` 48/48 |
| 存储与迁移 | `storage-final.log` 121/122，通过项含两项原迁移超时及摘要计量。高负载下资源进程组先后两项触及 15 秒上限，`resources-final.log` 原时限重跑 4/4，另有清理 1/1。迁移独立组 `migration-retry.log` 11/11 和清理 1/1 |
| CLI、桌面、文档与调度 | `consumers.log` 121/124，失败为桌面夹具和 PDF 目录发布及其父测试，`consumers-retry.log` 相关组 21/21。真实 CLI 同目录并发、Electron 页面与设备回执通过 |
| Web 与设置 | `web.log` 202/202，`settings-520.log` 实测 520×780 弹窗通用、快捷键、关于及关闭，内部内容横向溢出 0，截图 `settings-0.png`、`settings-3.png`、`settings-10.png` |
| 构建、文档能力与数字化 | `tooling.log` 9/9；`document-capabilities.json` 实测两包独立渲染、导出与恢复；`prepare.log` 全新安装、`prepare-final.log` 使用本机依赖缓存离线准备，两次验收 `digitize.log` 和 `digitize-final.log` 均为 Node 6/6、Python 16/16 |

只读复审首次在 360 秒超时，聚焦三个核心文件的 Codex 单轮复审返回 0 项，见 `review-final.log`。后续重启取消由独立回归发现并复验。新环境需按清单提供两个被 Git 忽略的本地文档包。Docker 实机构建、外部服务和真实模型原图质量沿原计划验收。

<a id="monochrome-linear-ui-20261125"></a>
## 2026-11-25 全站 Linear 单色高对比视觉体系与暖琥珀提示色收口

围绕 Linear 单色高对比表面层级（浅色 `#141517` 墨黑 / `#ffffff` 画布 / `#f6f7f8` 侧栏；深色 `#f2f3f5` 瓷白 / `#16171a` 软石墨画布 / `#1c1d22` 浮起卡片 / `#121316` 侧栏）与克制的暖琥珀提示色（`--z-caution`：`#d95f2b` / `#f07a47`，专用于 `完全访问`、权限审批、人工核对、子任务待答复及容量/重启提示）完成十轮全站 UI 精修：覆盖输入区、命令面板（`Ctrl+K`）、执行流工具与差异卡片、上下文与子任务面板、右侧成果工作台与暗色语法高亮、扩展中心与 MCP 编辑器、云端助理、PDF/表格预览、全部设置分组与窄屏 `720px` 独立设置页响应式叠排，以及 Electron 原生标题栏配色同步。

前端 `vue-tsc -b && vite build` 构建、`pnpm --filter @zelos/web test`（共 202 项单测）及 `ego-browser` 浅深双主题全链路与移动端窄屏实机截图核验全部通过，自有组件旧品牌与旧背景令牌清零；现行视觉规范见 [VISUAL-SYSTEM](../../apps/web/docs/VISUAL-SYSTEM.md) 与 [界面与交付展示](../design/interface.md)。

<a id="architecture-capacity-20261124"></a>
## 2026-11-24 XDTerminal Skill容量配套发布

技能文件校验、目录选择、工作区快照和执行器共用512文件/4 MiB合同；单文件Base64有界，HTTP导入8 MiB，资源组合16 MiB上限保持。新增公开只读容量接口，原账号隔离、不可变资源绑定与摘要验证保留。25项导入/资源专项、服务构建通过。

镜像`zelos-app:architecture-capacity-20261124`（`ce23100776266ef3f97d98de948a1906a2412d70900fef8d7e488741c448fe2e`）已上线，6个运行模块一致，healthy。空闲窗口备份数据库120,412,399字节、应用卷514,397,519字节，位于`~/.zelos-services/local-a2a/backups/20261124-architecture-capacity/`；旧镜像和配置保持可回退。全部账号模型profile未变，实际deepseek-flash high/low为1.274/1.466秒。

调用方完整包以独立测试名称导入：1,041,461字节/72文件；增长样本2,721,468字节/73文件，全部内容按路径回读一致。两个测试包已停用，正式base@5及现有技能保持。调用方另完成真实CLI/A2A混合资源测量，以及固定模型回执驱动的真实Pi/A2A/云镜像执行。证据为`.Zelos-temp/architecture-fixes-20261124/`与[调用方验收](../../../XDTerminal/docs/histories/validation/2026-11-24-架构治理修复验收.md)。

<a id="sidebar-icon-rail-20261124"></a>
## 2026-11-24 侧边栏完整折叠单图标窄栏

按用户确认，将收起后的左侧栏升级为 52px 全高完整折叠单图标窄栏（`Sidebar.vue` `collapsed` 模式）：纵向依次保留「展开侧边栏、新建任务、搜索历史聊天记录」、细分隔线、「云端助理、扩展中心、定时任务、更多」以及底部吸附的「通知」和紧凑「个人中心 / 登录」头像入口，统一为 `36×36` 圆角按钮与右侧悬停胶囊提示。`NotificationMenu`、`AccountMenu` 与「更多」在窄栏模式下统一向右侧（`side="right"`）弹出，窄屏展开抽屉时使用占位窄栏保持单实例导航与焦点一致；现行规则见[浏览器与桌面导航](../design/interface.md#浏览器与桌面导航)。

前端 `vue-tsc -b && vite build` 构建、导航专项及新增 `apps/web/tests/sidebar-rail.test.mjs`（共 11 项用例）全部通过。真实浏览器实测核验收起后 `aside.sidebar-rail` 宽 `52px`、铺满整屏高度，9 个单图标按钮均为 `36×36`，浅深色主题、选中白卡、右侧悬停提示及右侧菜单浮层（`left = 53.6px`）均对齐无遮挡。

<a id="agent-panel-fixes-20261124"></a>
## 2026-11-24 调用方配置七项修复验收

云端表单发布先完整校验，再以单次事务写入默认及所有用途的固定profile；内容身份包含凭据，旧任务版本保持。新增稳定账号identity和各用途basePurposeProfiles，模型能力与执行复用ModelsService/Pi规则。本机CLI提供只读configuration能力/原生摘要查询，复用共享models及.env解析。调用方同时修复自动保存、账号作用域、旧文件依赖和原生认证来源。

13项配置/能力/profile/CLI专项及最终管理发布复测通过；调用方真实三CLI、Web/Ego、旧任务恢复及包验证通过。镜像`zelos-app:agent-panel-fixes-20261124`，ID `3ff1d3e035d7fed385635c2d7ac29db897ee08c68ce926cf92459c6b63cffab2`，9个运行模块一致，健康healthy。实际deepseek-flash high/low为2.117/1.068秒，回执档位一致，账号默认low与全部profile内容保持。备份目录`backups/20261124-agent-panel-fixes`，数据库/应用卷归档成功且可读。完整证据见`.Zelos-temp/agent-panel-fixes-20261124/`和[XDTerminal验收报告](../../../XDTerminal/.xdterminal-temp/agent-panel-fixes-20261124/验收报告.md)。

<a id="agent-panel-20261124"></a>
## 2026-11-24 调用方通用模型配置管理

为XDTerminal通用编辑与原生/自定义开关增加账号范围配置接口，复用ModelsService、Pi原生能力和profile加密存储。调用方提交默认及用途差异，服务直接转换并固定profile；相同内容复用引用，账号默认选择保持。关闭时捕获账号实际模型，测试返回模型、档位和耗时。CLI增加`credentials: native`，在同协议/地址下复用已有加密凭据，并保留配置快照和凭据轮换。

最终镜像`zelos-app:agent-panel-final-20261124`，镜像ID`052b9725778084252eec2b313b6e3e2e4780ecd9c450fd8ea9b9c5c81df0e040`。数据库及应用卷备份位于本机服务目录`backups/20261124-agent-panel-final`，四份部署模块与当前构建一致，健康状态healthy。13项管理/能力/profile/CLI专项通过，调用方真实CLI固定协议验证原生凭据轮换；最终实际high/low请求4.589/3.017秒，账号默认low保持。Pi边界/版本核验随构建通过。本轮复用Pi运行器，图纸内容算法沿调用方原任务维护。

调用方已迁移四入口，原配置与远端绑定保持，界面开关、用途、密钥、冲突和窄屏实际操作通过。证据在`.Zelos-temp/agent-panel-20261124/`及[XDTerminal验收报告](../../../XDTerminal/.xdterminal-temp/agent-panel-20261124/验收报告.md)。

<a id="native-thinking-20261124"></a>
## 2026-11-24 思考档位选择与生效一致性

用户要求解决Zelos声明medium、实际high的歧义。核对DeepSeek官方别名规则和Pi1.4.0后，将模型能力元数据集中在model-capabilities，设置、对话、API、CLI和新profile发布共用原生可选档位校验；执行构造复用同一来源。DeepSeek新选择使用low/high/max；旧固定profile和已有任务保留载荷与恢复身份。CLI有效配置校验前移到工作空间准备前，报错后同目录合法重试通过。现行规则见[思考档位合同](../design/pi-integration.md#native-thinking-levels)。

部署镜像`zelos-app:native-thinking-20261124`，sha256:8fafa73a6ef1d8431cbc71c4f1912d12541f3dc50b845e6d6ed0f01f89e00a71；备份数据库119,795,970字节、应用卷512,391,162字节，8个服务模块和Web入口摘要与测试构建一致。XDTerminal发布xdterminal-high@1，原8份profile保持；账号默认low及另外两个服务账号配置保持。调用方原生文件与远端revision5改引用high，low用途保持。

Pi完整231项、最终CLI5项、API/历史绑定专项、前端构建和ego-browser真实选择/保存/刷新通过。Pi发包检查确认low/high/max同名发送；正式接口拒绝medium并保持原默认。真实A2A high/low分别4.472/3.805秒，最终调用方CLI high为6.469秒，Schema、绑定摘要与实际档位回读通过。独立的同目录多CLI会话归属竞争登记技术债；图纸识别算法与质量后续沿XDTerminal原计划。详见[验收报告](../../.Zelos-temp/thinking-level-20261124/验收报告.md)。

<a id="native-configuration-20261124"></a>
## 2026-11-24 原生配置版本绑定与CLI观察入口

按XDTerminal配置统一任务实施，用户明确统一管理方式、保留各端原生格式。CLI的config/profile在会话内捕获，file/env凭据保持引用，配置事件分别记录原生摘要与实际任务覆盖身份；原生格式及默认共享models.json路径保持。新增observation-schema入口复用既有A2A观察、校验及成果发布，观察模式使用空工具集合，原生容量与实际档位随回执记录。CLI会话执行身份与共享存储身份分别绑定，既有owner/device核对继续生效。

服务端在既有model_profiles/task_model_bindings上增加账号内pin、不可变版本、提交revision/digest核对与回执。原生custom profile在相同协议和地址下轮换凭据，已绑定任务的模型参数保持；实际Pi HTTP请求、子任务、跨账号隔离及备份恢复通过。源码编译、CLI两轮配置冻结/凭据更新/显式覆盖、A2A观察及执行器归属检查均通过。

服务已部署 `zelos-app:native-config-20261124`，镜像sha256:75751516e1949a5d546e7c9d3039129e1b90bf980b82292de50432dca5df4f09。只更新核对过的六个服务模块，原工具执行镜像保持。切换前数据库93,131,068字节和应用卷411,457,833字节备份位于私有20261124-native-config目录；真实旧镜像为complex-agents-fix-v3-20261123。健康、三服务账号登录/A2A探测、原生配置及跨账号pin隔离通过。

同一真实12行裁片，CLI低档观察181.421秒、A2A固定版本观察93.833秒完成。原medium试验的实际映射为high，150秒截止时仍在输出，原流及失败回执保留。XDTerminal正式迁移、应用/独立固定证据交付及三端244行流程均完成。Zelos107个节点/模型请求全部完成，76次low、31次high，容量384000、工具0；配置回执版本全部匹配。宿主验收运行器中断后70个原taskId/messageId保持，总用时4327.459秒包含恢复间隔。内容评分为短接35/40、直接归属4/61、额外错误29、13处字段差异漏复核，沿调用方TD-17保留。Pi整套230项通过，1项目录长度断言在项目内短临时根复验通过。完成方案见[交付计划](../../../XDTerminal/docs/exec-plans/completed/agent-configuration-unification-20261124.md)。证据集中于 `.Zelos-temp/agent-config-unification-20261124/` 与对应XDTerminal目录。

## 2026-11-20 侧栏按钮统一迁移与浏览器菜单

用户先要求浏览器部署隐藏顶部桌面菜单，随后指定按钮放到搜索右侧，并要求直接移动原标题栏按钮。最终桌面与浏览器共用 `SidebarToggle`：侧栏展开时位于搜索右侧，收起时放在页面左上角 48px 窄导航栏；原标题栏按钮及分隔线已移除。桌面保留编辑/窗口/帮助/关于和原生窗口操作，浏览器从顶边进入工作区。折叠状态与 Ctrl/Cmd+B 使用同一处理函数，并在切换后恢复按钮焦点。移动抽屉、遮罩与成果面板统一读取实际标题栏占位；[现行导航合同](../design/interface.md#浏览器与桌面导航)。

版本为 `dad5e5f` 加保留工作区，本轮源码为 `AppShell.vue`、`Sidebar.vue`、`SidebarToggle.vue`、`theme.css`、`artifacts.css`。最终前端构建通过。ego-browser 实测搜索按钮右边界214px、折叠按钮左边界220px，浏览器标题栏节点为0；宽屏折叠/展开、焦点与快捷键、登录弹窗从顶边覆盖并隔离快捷键通过。390px窄屏抽屉与遮罩均从0px开始，折叠/重开、页面跳转收起、无横向溢出通过，浅深色截图已核对。真实 Electron 使用项目 preload 与原窗口外观模块，验证30px标题栏、搜索右侧唯一折叠按钮、既有访客草稿/登录隔离回归及430px抽屉30px占位通过。

证据集中于 `.Zelos-temp/browser-navigation-20261120/`：`build.log`、`browser-check.log`、`browser-wide.json`、`browser-mobile.json`、`desktop-verification.json`、`source-hashes.json`、截图及复现脚本。初轮窄屏脚本因CDP视口在轮次结束后恢复而未找到按钮，已将视口与操作放在同一轮；桌面夹具增加等待响应式侧栏隐藏及缺失的disconnect处理后复跑通过。最终浏览器预览保留供用户查看，隔离Electron已退出。

<a id="2026-11-20-xdtrace与xdtag生产接入"></a>
## 2026-11-20 XDTrace与XDTag生产接入

用户随后确认服务分工：独立后端由各项目提供业务服务与资源，在Zelos客户端执行时才加载对应服务的MCP。已将[现行规则](../design/xdterminal-service-deployment.md#服务提供与-mcp-加载)同步到AGENTS、协作指南、部署操作及两份活动计划。实际账号查询确认三套资源MCP均为空，见[查询回执](../../.Zelos-temp/service-integration-20261120/resource-mcp-check.json)；当前配置按用户确认沿用，替代助手此前把服务端MCP绑定列为接入缺项的判断。本次仅更新约定与验收口径。

用户要求继续其余接入，余额待恢复约束保持。XDTrace增加A2A生产执行器、任务归档和原截止时间、提交前日志、恢复/取消/问题答复，业务仍复用原Skill/Python/CAD核验。调用方镜像 `122ad696455b52c5` / `sha256:60cf6ea5287e2733bcf675e081a8b6858ccb3df3a7d047e22102e68f40647ed0`（1147672221字节）已发布到 `xdtrace-service` 的 `trace-cad@1`。14项回归、真实Linux CAD回读、真实HTTP/Pi/5次Skill调用/问题答复/原task恢复/本机候选核验通过，模型是确定性协议夹具；隔离设置页保存刷新通过。真实图纸与正式启动加载私有连接继续待验，正式队列人工暂停保持。

XDTag增加远端生产分轮与持久执行收尾，继续共用图片材料、提示、Schema、检查点和业务采纳。生产队列及设置已支持远端；固定 `default/tag-vision@1` 保存正式设置16→17，当前Claude/shadow保持。224项回归、真实HTTP/Pi生产检查点1、类型及隔离Web生产构建通过，实际账号鉴权和现有页面地址/Token回读通过。自动审批以 `blocked by policy` 拒绝启动隔离生产Web；新增模型配置与资源字段的完整页面验收待续，既有业务进程保持。

修复了Trace镜像遗漏共享符号策略、初始任意contextId被拒绝、Tag运行配置仍投影本地client/model；各失败与复测日志保留。Trace旧Codex恢复API夹具在新增公司发布前置条件失败，列独立待修。Zelos常驻core继续 `adf3710c…bc177a`，app/数据库健康；完整Pi231项沿11月19日未改变核心的证据。原图语义/完整业务验收待模型余额恢复。

源码指纹、运行包、阶段日志、调用方配置和收尾状态汇总于 [.Zelos-temp/service-integration-20261120/summary.json](../../.Zelos-temp/service-integration-20261120/summary.json)。项目内规则和证据分别写回[XDTrace](../../../XDTrace/docs/histories/2026-11-03-product-delivery.md#zelos-a2a-20261120)、[XDTag](../../../XDTag/docs/histories/agent-implementation.md#zelos-a2a-20261120)，接续沿唯一[平台TODO](../exec-plans/active/platform-roadmap.md#本轮本机部署与三项目接入)。

## 2026-11-20 输入框暂停与发送按钮

按用户提供的两张参考图更新 `Composer`：34px 圆形主按钮，发送用蓝底白色细线右箭头，暂停用深灰底红色 12px 圆角方块；继续使用既有发送、暂停、加载与草稿状态逻辑。外观统一在 `theme.css` 维护，实测发现 `visual-system.css` 的会话页旧规则覆盖颜色及尺寸，已移除重复定义。现行外观见[输入框合同](../design/interface.md#4-输入框与设置)。

验证基线为 `dad5e5f` 加保留工作区，本次源文件为 `Composer.vue`、`theme.css`、`visual-system.css`。最终 `pnpm --filter @zelos/web run build` 通过，既有 `composer-action.test.mjs` 3项通过。ego-browser 加载最终前端产物与独立本机后端夹具，检查两种主题的真实渲染（通过根主题属性切换）、34px尺寸与参考配色，实际发送消息后切换补充草稿/清空草稿，再点击暂停，持久消息回读与服务端 `cancelled` 状态均通过。截图捕获于排队可暂停状态。

本机证据目录为 `.Zelos-temp/composer-buttons-20261120/`：`verification.json`、`build.log`、`fixture.log`、`send-{light,dark}.png`、`stop-{light,dark}.png` 及复现脚本。初轮夹具从根目录启动时静态目录未定位，改用既有服务端工作目录后正常加载。测试空间已关闭，夹具通过原清理入口停止。本次交付为源码和前端构建产物。

## 2026-11-19 独立服务部署与三账号验收

### 调用方 Linux Skill 与常驻连接补验

XDTerminal 新增同源 Linux Python 镜像、带依赖哈希的锁文件和构建入口，复用现有业务脚本与云端 SkillRuntime。实际联调复现调用方运行包被内置包替代及根目录参数冲突；云端 Agent 改为选择本次已加载 Skill 的固定运行包，调用方命令在隔离任务目录执行。旧版 HTTP/Pi 用例失败，修复后协议夹具的实际 Docker 调用及组装/预检/失败保留两项通过（22.28秒）。部署实例三次真实 Skill 调用通过，Python3.11.2；64文件/683724字节，包摘要 `7a94042d…71932e`，镜像 `zelos-skill-terminal-strip:943f3b0ff63af753`（477013921字节）。

当前常驻 core 更新为 `zelos-app:service-20261119-24bd6371` / `sha256:adf3710c9bc82bfc12966e5675242033df793cffc3be83c5541201c783bc177a`，833818759字节，源码指纹 `24bd637173cea605d8edb1c59586bcd8cb62c2a6521e759036d2651883a2f3c2`。三账号基础资源现为第3版；XDTerminal 设置保存 `default` / `terminal-recognition@2`，配置第2版和鉴权连接回读通过。用户提供 SDMS 登录并授权后续自行登录；秘密仍在受限用户目录。用户随后确认余额尚未处理，继续其余接入，实际模型识别保留待验。

本段证据为 `.Zelos-temp/service-deployment-20261119/{source-cloud-binding.json,build-cloud-binding.log,deployed-skill-verification.json,terminal-resource.json,terminal-connection-final.json,running-service-check.json}`，XDTerminal 的 `.xdterminal-temp/service-deployment-20261119/skill-cloud-a2a-{before,after}.log`。下段三账号、备份与恢复完整验收沿其原镜像记录。`verify:pi` 与完整 Pi 231项全部通过（671.17秒），日志 `pi-cloud-full.log`。

XDTrace SDK1.3.0传输基础两项HTTP回归、类型检查和专用账号实际上传下载通过；XDTag模型/资源引用、恢复身份及实际账号检测51项通过，真实正确Token通过/错误Token被拒绝。二者秘密仅写入受限用户目录的预备连接文件，正式业务开关与数据保持。完整业务适配继续沿CALL-02/03，项目内主题与证据已分别写回。

### 首轮独立部署与备份验收

按用户确认，在本机 Docker Desktop 独立部署最新工作区，随后按 XDTerminal → XDTrace → XDTag 接续 A2A。Compose 项目 `zelos-a2a` 使用独立 app/数据库卷，服务为 `http://127.0.0.1:3110`；三个专用账号已初始化，模型配置各自保存，基础资源 `base` 第 2 版固定到当前执行镜像。现有 SDMS 服务保持运行。部署环境和凭据位于受限目录 `C:/Users/zhouh/.zelos-services/local-a2a/`，文档保留操作入口，秘密值留在本机。

最终镜像 `zelos-app:service-20261119-5b09cf71`，ID `sha256:32452d6cb3beab9a398588bc07a99564954388eef49b242e12ce3f4f4c77d633`，833815512 字节；源码 `dad5e5f` 加保留工作区，3528 个构建相关文件指纹 `5b09cf71d6f92e72a9059f1e44d0ce87f7a698ebc0a6157779f3677005e93f08`。各轮构建、失败记录和最终验收均保存在 `.Zelos-temp/service-deployment-20261119/`。

首次构建因大依赖包下载超时失败，构建增加可覆盖的 300000ms 下载时限并复用缓存。独立容器探针扩展至三个账号，登录会话复用修复探针自身触发登录频率限制；生产限制保持。备份实测发现 CLI 启动先写入空恢复目录、插件数据库停用状态被旧安装清单覆盖：分别复用只读环境解析和现有插件索引写入器修复。原 CLI 及插件列表回归均先复现失败，修复后备份/运行目录/账号插件 15 项通过；旧验收脚本也改用现行工作目录接口。

最终 `core-image-final.json` 验证两种镜像角色、70 张 PostgreSQL 表、三个服务账号、独立模型/资源、实际 Pi 文件写入/读取/交付、六向隔离、Token 轮换撤销、应用重启保留。`production-verification-final.log` 验证实际容器工作目录、插件安装/重启、文件与索引、助手/定时状态及加密 CLI 备份恢复。常驻实例 `running-service-check.json` 五项通过，含实际隔离 Shell/Node/Git。浏览器登录 `xdterminal-service` 后刷新回读账号及模型配置通过，截图为 `service-account-ui.png`。前序账号/模型/资源/A2A 27 项、部署工具 7 项通过，来源和阶段范围各自保留。

XDTerminal 客户端及交付基线 34 项通过；最新调用方 Skill 已导出 60 文件/667890 字节，实际客户端对常驻服务的发现、鉴权、上传下载及 SHA256 回读通过，记录在 XDTerminal 的 `.xdterminal-temp/service-deployment-20261119/`。真实模型预检和三个部署账号连接测试均返回供应商 HTTP 403 `INSUFFICIENT_BALANCE`；用户选择处理当前配置/余额后继续。Linux 图纸执行沿既有云端 Skill 镜像入口接续，业务完成状态继续由 [CALL-01–03](../exec-plans/active/platform-roadmap.md#本轮本机部署与三项目接入) 维护。

## 2026-11-19 原生工具接入与 helper 资源租约

用户明确继续接入搜索、Skill、本地stdio MCP并补齐helper资源登记/租约。本轮将原Shell规则收拢到`native-sandbox-policy.ts`，原专用模块及旧编译产物已退出。`nativeSandboxTool`集中派发范围，新增入口的合同使用`nativeProcess`以拒绝旧版仅支持Shell的执行器；搜索仍由原Pi工具/Windows glob处理，整个worker及rg/fd进入只读工作树。Skill固定运行包和依赖只读，工作/临时结果目录与资源协调日志分离；内部数字化核验透传相同宿主策略。

stdio MCP沿原Pi客户端、认证/目录/回执实现，受限runner与后代共享PSEC。程序路径在宿主按既有连接模板解析，专业文档资源在受限启动前准备。相同配置复用会话，策略变化关闭旧代次，文档数据命名空间独立于策略版本。真实RePDF在首次重建时暴露目录锁遗留，关闭顺序改为Pi正常结束stdio、有界等待、最终Job证明；随后原文档ID继续完成渲染。首次渲染参数50dpi低于已发布Schema的72dpi下限，按真实Schema修正夹具后通过。

helper由固定摘要与MIT许可证导入`capabilityCache/windows-sandbox/<sha256>`，复用发布锁、预算、资源登记、进程代次租约和GC。缓存可脱离原导入源使用，活动消费者共用同一版本；停止失败保留租约，最后一个Job确认退出后回收。共享路径提示包含该区域，发现/维护测试覆盖实际协调账本。Shell资源日志位于原受管命令日志，沿现有代次恢复机制释放，其他入口复用ProcessStorage。

分阶段：首轮新工具实测到达真实执行，租约夹具先使用了错误列名，再查询了父缓存协调目录；改为资源实际协调目录并保留底层断言。MCP显式env的测试字段名被既有密钥脱敏替换，改用独立字段名。新入口四项随后通过；最终原生工具/RePDF、完整MCP与存储发现组合17项通过91.35秒，清理1项通过；源码LocalExecutor实际依次执行搜索、Skill和stdio MCP单项通过27.54秒，清理通过。

消费者初轮33项中31通过、2失败（同一MCP初始化取消子项及其父项），其余原生Shell/强杀恢复、资源代次/跨协调目录恢复、Skill依赖、搜索和设备合同通过。旧夹具仅等待2秒时尚未到达Windows Job准入后的真实initialize；改为有界等待该协议事件，保持原30秒总时限，完整MCP8项在最终组合中通过。按未变化的源码范围复用其余通过证据，全部阶段记录在[正式证据](evidence/2026-11-19-native-tools-leases.json)。编译、`verify:pi`、真实源码三入口与RePDF均通过；本轮受控run回收，旧`st-awEAKM`保留，项目MXC进程检查为零。

本轮用户指定范围已验收。[现行合同](../design/sandbox.md#搜索skillstdio-mcp-与-helper-租约)、[唯一TODO](../exec-plans/active/platform-roadmap.md#接续摘要)已更新；后续为插件其余原生入口、ConPTY/常驻预览、完整保护对象和授权/网络恢复。helper网络分发/发布、Bash/MSYS和其他平台沿原条件执行；工作区原有改动保留。

## 2026-11-19 Windows PSEC PowerShell 原生策略

用户“下一步”后沿 SBX-03 接续。在 Windows 11 家庭版26200.9974上，固定微软`@microsoft/mxc-sdk@1.1.0`独立helper的实际探针返回PSEC可用、拒绝路径/枚举支持及无需DACL扩充。选择12.11MiB的x64执行器；原npm包完整性与helper SHA256均核对。受限令牌的ACL和网络配套保持备选条件。本轮源码使用宿主`ZELOS_MXC_EXECUTABLE`指定可信helper，按需资源交付与发布继续沿原计划。

新增`windows-sandbox.mjs`与`executor/shell-sandbox.ts`，复用原Job、Pi operations、命令日志、run授权、存储预算和强杀恢复。`shellSandbox`随工作区配置固定，宿主重建合同、执行端核对本地快照；旧协议与缺失/失配helper返回明确状态。命令的系统策略限制到获准工作目录/任务TEMP，输入及运行时只读，已有配置文件受到保护；宿主环境经过白名单，固定显式env继续生效。补齐worker就绪帧，使原生启动失败在提交用户命令之前返回。helper存放位置同时检查任务可写范围。

真实测试覆盖中文路径、正常写入、只读输入与旧`.zelos-input`、目录外及junction拒绝、已有硬链接准入拒绝/新越界硬链接系统拒绝、环境密钥过滤、子进程继承、本机回环/非回环TCP及命名管道、后台后代、取消、宿主强杀后的原Job恢复。组合17项通过92.97秒，普通Shell兼容7项通过62.23秒；源码TS worker单项通过15.02秒。最后受影响文件/运行时入口补验与各轮清理结果详见证据，避免累计重复统计。

首次原生集成出现测试TCP基线连接重置、PSEC引用缺失对象、祖先枚举权限覆盖工作根三个问题，均修正并保留阶段日志。Git Bash真实运行返回`NtCreateDirectoryObject(\\BaseNamedObjects\\msys-...) 0xC0000022`，对应微软[MXC #1061](https://github.com/microsoft/mxc/issues/1061)；当前原生Bash请求在派发前返回明确待适配状态，PowerShell保持系统策略。设备合同新测试首次将预期异常写成普通返回值，已修正断言并通过真实认证派发。原生/服务阶段与旧Shell阶段分别留证。

构建、`verify:pi`与源码入口通过；最后文件/源码补验3项、helper位置补验1项及无效配置固定快照2项通过，各自清理通过。Pi内部实现保持既有版本；25个不同用例按分阶段证据关联，回归重复次数单独记录。本轮受控测试目录均回收，中间包/DLL与独立试验夹具移入回收站，保留helper、许可证和日志；既有`st-awEAKM`保留。Windows已验证范围、全部初次失败、临时资源清理和下一动作见[证据](evidence/2026-11-19-windows-native-shell.json)、[现行合同](../design/sandbox.md#windows-原生-shell-文件与网络策略)与[唯一平台计划](../exec-plans/active/platform-roadmap.md#接续摘要)。搜索/Skill/stdio MCP、ConPTY、Bash兼容、helper能力资源与SBX-04保护对象/授权/联网恢复继续待完成，工作区既有改动保留。

## 2026-11-19 执行合同与实际后端能力

用户要求按原计划继续。SBX-01沿现有DeviceCall、settingsVersion、数据库fence、run-authority及存储生命周期实现合同v1：认证派发时重建归属与策略引用，执行前完整校验，持久回执同时保存合同摘要和状态。旧连接和旧完成回执显式适配；协商后缺失合同或重连降级拒绝执行，未确认的回执沿原ID核对，副作用保持一次。配置存在性统一复用`hasExecutionSettings`，补齐仅hookPolicy配置的固定版本。

能力查询通过真实Windows匿名Job的创建、KILL_ON_JOB_CLOSE设置、零成员查询和关闭，返回来源/时间及当前文件、网络、预算层。认证设备API和工作区capabilities返回固定投影；服务端沿既有Broker/Docker健康检查报告所选后端和配置策略，实际生产隔离仍由部署验收记录。Pi公开管线保持。

首次合同10项通过19.49秒；消费者45项通过226.13秒，最终配置补验11项通过19.34秒；服务健康协议2项通过2.83秒。完整Pi设备首轮15/17通过，末项直接构造的旧夹具缺少新协商合同，保留撤权断言并补齐合法合同后17/17通过144.96秒。尝试通过runner的`--pattern`缩小该嵌套测试时，Node匹配父测试并运行全部子项，按完整17项记录。

新增API的未登录/跨账号限制与Windows实际探测通过。真实Electron首轮登录导航被登录刷新覆盖，改为等待“已登录”再进入原独立设置页；最终HTTP/独立设置页1项通过26.89秒，已查看520px设备截图。中间普通设置弹窗截图发现裁切，保存到技术债；自动断言通过和视觉发现分别记录。受控run均回收，首次失败和过程文件保留`.Zelos-temp/sbx-contract-20261119/`，各组有效证据按源码范围复用。构建及`verify:pi`通过。

[协议正文](../design/sandbox.md#统一执行合同与能力报告)、[紧凑证据](evidence/2026-11-19-execution-contract.json)及[唯一TODO](../exec-plans/active/platform-roadmap.md#接续摘要)已更新。下一项为Windows受限令牌/MXC文件与网络策略，继续复用合同与进程所有权；Linux rootless/gVisor、硬配额及跨主机按目标环境接续。改动保留在原工作区。

## 2026-11-19 磁盘验收收尾与沙箱能力核对

用户要求从“磁盘治理验收收尾、已有功能直接沿用；沙箱演进逐项核实”接续。核对发现11月13日下午的累计指标、设备容量查询、CLI汇总及结构化回执已实现，原计划摘要尚未承接；本轮沿用这些代码并更新其合同、验收范围和下一动作。

历史设备回归停在10个子用例通过、文件级失败。本轮初次跑到完整链路，15/17通过，工作台脚本因临时目录继承仓库`type: module`而发生`require is not defined`。`runLocalJob`现将JavaScript写为`.cjs`；现有设备用例显式建立ESM父目录，验证CommonJS脚本、登记失败后重放、一次副作用、真实OCR/PDF及撤权。最终17/17通过（138.39秒），测试断言和150秒截止保持。

磁盘指标/设备/压力/队列及链接夹具24项通过（15.97秒）；原轮次释放、重启/迟到命令、共享能力与四真实上传进程组合35项通过（56.24秒）；Broker本机协议、角色挂载、网络代理和真实Pi权限继续/拒绝/取消29项通过（70.18秒）。源码Electron登录、容量等待、设备查询、恢复刷新及520px布局1项通过（21.56秒），已回看设备窄屏及恢复截图。四轮旧清理检查通过，峰值65341801字节（62.32MiB），各受控run回收；源码编译和`verify:pi`通过。本轮仅改宿主作业文件格式，Pi公开管线保持。

沙箱[能力与执行位置矩阵](../design/sandbox.md#2026-11-19-能力核对与接续)逐项列出已有归属/权限/回执、Broker及Windows Job基础；下一实现为SBX-01统一权限合同和实际后端能力报告，随后接Windows文件/网络系统策略。Linux rootless/gVisor、硬配额、第二主机、真实双卷及其他原平台项保留明确待验条件。当前工作区基线为`dad5e5f`，既有未提交改动完整保留；[紧凑证据](evidence/2026-11-19-disk-sandbox-audit.json)包含源码/日志摘要、初次失败与最终结果，唯一TODO沿[平台计划](../exec-plans/active/platform-roadmap.md#接续摘要)。

## 2026-11-18 桌面退出确认

根据用户的视觉反馈，将通用退出标题改为任务状态，保留统一图标、`Modal` 与按钮，后台继续/返回使用主按钮，退出使用中性次按钮。工作区确认卡在父窗口上叠加轻遮罩，托盘保留紧凑窗口。最终源码 Electron 实测覆盖工作区对齐（Windows 分数缩放允许 1 DIP 取整）、默认安全焦点、后台运行、托盘返回、Esc 和显式退出，已回看工作区与深色托盘预览。

内置服务通过专用父子进程通道统计退出影响，远端仍按账号与设备读取。访客空闲时直接退出，登出后仍保护启用的定时任务。用户要求复用项目控件：退出确认现从桌面随附的前端资源加载 `Modal` 和 `Button`，同一套主题、关闭入口、键盘焦点与风险操作样式覆盖浅色和深色。

独立数据目录的真实 Electron 验证：登录框中点击窗口关闭直接退出；有定时任务时关闭进入确认、选择后台进入托盘、从托盘退出时按 Esc 返回工作区、明确退出后进程结束。浅色和深色窗口截图已查看。前端构建通过；账号会话、桌面后端、恢复与打包清单等 28 项通过。

## 2026-11-18 登录弹窗与窗口操作

登录时区分工作区和原生窗口。真实源码 Electron 验证遮罩边界、草稿保留、四组后台快捷键与关闭后恢复，实际最小化/最大化及还原均通过。前端构建及账号会话 14 项通过。可复用检查见 `apps/web/tests/helpers/guest-login.cjs`。

## 2026-11-13 容量告警、服务队列等待与小体积闭环

沿既有DISK-07/08计划，抽出与事务准入共用的容量判断，提供卷阈值、共享在途预留、字节/文件缺口和恢复条件。账号API使用只读一致快照，保留当前账号归属；CLI新增`storage status --account`，在线GC保存回收后的真实statfs采样。桌面/Web展示容量状态、恢复条件与本账号等待任务入口。服务queued入口在claim前执行零增长预检，拒绝时持久等待、10秒复查，同原因事件去重；每轮32候选并复用同账号拒绝，取消与既有任务claim保持原锁语义。已失败、取消和执行结果不确定的任务沿原恢复入口。

基线16项及清理通过；共享账本/根状态26项及清理通过（7.59秒）；真实双布局HTTP、四上传进程及压力/队列18项及清理通过（33.51秒）。真实源码Electron登录、告警、等待任务、刷新恢复和520px布局1项及清理通过（28.14秒），三张截图已查看。既有真实Pi主子协调、项目恢复和任务管理用例通过；组合22项中一项原junction夹具创建首次EBUSY，最终24项定向组合与清理通过（31.81秒）。前端类型、后端编译及verify:pi通过；执行镜像静态闭包检查发现遗漏新增pressure模块，补入COPY清单后复验通过。本轮保持Pi公开管线，完整Pi沿受影响范围验证，安装器与容器构建按交付任务继续。

首次压力测试夹具误用了默认GiB卷阈值，修正独立小阈值；GUI首次提交与v-model更新同轮、第二次任务标题假设不符，分别按真实输入时序和prompt标题修正。GUI缺少持久模型配置触发同步404后，通过真实API补齐测试模型；设备执行通道沿headless夹具范围。本轮各run受128MiB/25000条目限制并回收，最高采样66257876字节，仅保留紧凑证据与截图。GitHub CLI未登录，上一全量CI结论待核。

当前源码为`dad5e5f`加本轮工作区，原`.codex/`保持；未提交或推送。后续为有界累计指标、执行设备容量状态/错误回执贯通及DISK-08完整组合；真实双卷/平台隔离沿原环境门槛。[现行合同](../design/storage-layout.md#容量状态恢复条件与排队准入)、[平台接续](../exec-plans/active/platform-roadmap.md#接续摘要)、[分阶段证据及指纹](evidence/2026-11-13-storage-pressure-queue.json)。

## 2026-11-11 整个 AgentHome 与桌面存储状态

按用户“整个AgentHome迁移和桌面状态展示，测试不要耗时太久，完成后接着往下推进”接续。新增relocate-home离线预演/执行，覆盖v3 SQLite和内置协调账本的整根同卷移动。源/目标目录外的意图与回执拦截待恢复启动及旧入口重建，真实进程在准备锁、移动后被强杀均可接续；替换目标与活动桌面/数据库/写入保持保护。全部SQLite scope、本机文件/会话路径、配置、CLI Skill列表、能力准备记录及指定环境字段同步重绑定，业务历史原文保持，原实例和引用保留。

桌面通用设置接入账号状态API，显示用量、额度、预留、引用及快照时间/过期提示；切换账号和卸载组件取消旧请求。本机应用/磁盘用量继续沿真实原生桥接。进一步补齐远程服务模式的桌面PID归属，完成实际源码Electron登录、刷新请求、520px布局和退出→整个测试home迁移→重新打开回读。UI使用本机协议服务；迁移双SQLite scope及broker重连由独立专项覆盖。原安装器与业务模型执行沿对应任务。

专项初轮3项因夹具使用普通SET search_path而失败，按既有SQLite适配的SET LOCAL入口及资源登记签名修正后3项通过。账号/根复制组合21项及清理通过（10.15秒）；增加准备阶段强杀、远程桌面归属及环境路径后19项及清理通过（10.34秒）；最后路径列表/指纹修订后13项及清理通过（21.72秒），包含双布局HTTP上传/账号隔离与备份。架构检查首次将SQL别名_row视为Pi内部成员，改为migration_row后通过；保持原Pi核心，完整Pi沿原分阶段证据复用。

Ego控制调用未返回，终止本轮两个CLI调用后改用项目源码Electron入口。UI初轮夹具将登录前账号按钮视为已登录，任务附件字段也需对齐fileIds；随后将被动v-model输入和提交分开，按桌面最小窗口设置明确覆盖520px测试。初期模型同步404由夹具缺少持久模型配置引起，补上实际API配置后通过；结束窗口时本机执行器连接回调保留退出日志，执行器业务验收沿原证据。截图回读确认账号卡片及换行，最终两次真实启动均通过。

本轮起点753f627加230项继承改动。受控测试最高采样44552656字节，每轮128MiB/25000条目；UI测试服务与桌面使用独立目录，结束后核对进程并回收运行数据，保留小型日志、截图与脚本。删除`.Zelos-temp/home-ui/vite-cache`被自动审批以`blocked by policy`拒绝，该缓存保持原位并停止重试。真实用户home与既有审批拒绝清理目标保持。详细失败、版本范围、清理与源码指纹见[紧凑证据](evidence/2026-11-11-agent-home-desktop-storage.json)。

现行合同在[整根迁移与状态](../design/storage-layout.md#整个-agenthome-迁移与桌面状态)、[CLI](../design/cli.md#统一存储与历史迁移)。真实双卷、整根跨卷、NTFS特殊元数据、外部数据库/协调账本及外部根协同迁移待继续；回收细目/设备告警和完整DISK/SBX沿[唯一平台TODO](../exec-plans/active/platform-roadmap.md#接续摘要)。

## 2026-11-11 持久对象任务引用与受管根复制

按用户“持久对象任务引用、失效根移除及跨卷迁移，测试不要耗时太久，完成后接着往下推进”继续。新增应用数据库任务/不可变文件版本关联；输入、历史附件、分支、子任务、项目来源/交付和成果在业务事务内保留引用。一次性分批补录旧记录，备份携带引用、恢复后补齐旧数据；最后任务引用释放前文件删除返回409，任务完成继续保留。后续按DISK-07补齐认证账号状态API及文件列表引用计数，实际HTTP验证未认证保护与双账号隔离。

受管根迁移增加目标卷校验复制：完整清单/SHA256、实例副本峰值与卷余量、分块续写、持久阶段、发布切换和逐项证明后的源清理。根/资源ID、引用/依赖/租约历史保持，迁移后生产者在原协调账本继续写入/登记。真实子进程强杀、取消、部分前缀恢复、发布与切换后中断、替换/新增哨兵、额度拒绝及CLI通过。缺失根先核对原卷和空闲/引用条件，事务移除登记并保存有界回执，文件保持原位。

首轮复制漏传卷测量时间，准入按未知测量拒绝；补齐后通过。SQLite旧版本夹具同时移除新增表，修正原版本模拟。两处HTTP夹具使用了尚无路由的文件DELETE地址，改为调用真实FilesService.remove并保留实际上传/状态HTTP验收。旧损坏交付夹具直接删文件被新增外键拦截，补上该拒绝断言，再显式构造旧缺失引用数据并核验交付降级；不完整交付补录跳过已缺失文件。各阶段失败与修正均保存在证据中。

最终API/复制/生产资源组合24项及清理1项通过（23.36秒），此前交付与恢复补验10项及清理1项通过（12.36秒）；旧目录升级9项沿已通过组合复用。后端编译、目录生成一致性、verify:pi与差异检查通过，完整Pi复用原分阶段证据。每轮128MiB/25000条目，最高采样17452239字节，受控run及匹配测试进程已回收；用户真实数据目录保持原位，既有审批拒绝的清理目标保持原状。基线753f627加继承的218项脏路径，最终源码指纹见[紧凑证据](evidence/2026-11-11-persistent-object-root-copy.json)。

当前主机只有可用C盘，以上复制由显式`--copy`实际执行。真实双卷、NTFS ACL/扩展流等文件系统专项、跨协调账本及整个AgentHome切换继续待验/实施；当前要求树外稳定home/协调账本。应用文件引用已覆盖本切片，跨表对象GC沿S1。长期合同写回[存储设计](../design/storage-layout.md#持久对象任务引用与跨卷复制)与[CLI](../design/cli.md#统一存储与历史迁移)，桌面状态与原DISK/SBX沿[唯一平台TODO](../exec-plans/active/platform-roadmap.md#接续摘要)推进。

## 2026-11-11 旧布局账号索引与受管目录迁移

按用户原TODO完成local/旧布局账号归属、来源目录重绑定及同卷受管根迁移/合并。数据库和可信工作区入口形成持久归属索引；账号对象与已确认项目分别计量，未知项目和共享资源保守收费，控制开销归实例。历史whole-home范围在空闲完整扫描后重建，其他桌面/设备来源保留；新增目录可与活动写入共存，70项目分批登记及父计量根下准入已验。

CLI relocate先保存迁移意图，再同卷rename并提交根路径。真实子进程在移动后被强杀，重新执行可恢复；原宿主存活、目标被替换及源路径重新创建均有保护断言。consolidate保持文件原位，转换账本坐标，保留资源/区域ID、引用、依赖、租约历史和来源索引，外键检查及最终GC通过。随后按TODO补齐storage status中的归属来源与待恢复迁移。当前范围为同实例、同协调账本且账本位于移动树之外；跨卷、跨协调、整个AgentHome和失效根移除接续计划。

初轮旧用量夹具遗漏既有应急预留，补齐其设置；local真实HTTP启动随后暴露旧项目事务内保存文件时的自等待，停止该测试进程后由受控入口回收，并让归属查询复用当前事务。修复后17项及清理通过。底层协议41项及清理通过；扩展依赖测试曾保留旧单引用断言，按直接引用加依赖边修正后9项及清理通过。最终组合27项及清理1项通过（26.94秒），父根路径换算进一步补验15项及清理1项通过（8.60秒）。编译、verify:pi和差异检查通过，完整Pi沿已有分阶段证据复用。

各轮128MiB/25000条目，最高采样25600935字节；测试自建run及相关进程回收，真实用户目录保持原位。基线753f627加原工作区212项变动，所有初轮失败/中止、补验范围与最终源码指纹保存在[紧凑证据](evidence/2026-11-11-account-index-root-migration.json)。长期规则写回[存储合同](../design/storage-layout.md#旧布局账号归属与目录迁移)与[CLI](../design/cli.md#统一存储与历史迁移)，下一步沿[唯一平台清单](../exec-plans/active/platform-roadmap.md#接续摘要)完成持久对象任务引用及后续迁移/API。

## 2026-11-11 更新暂存与进程代次资源回收

沿原TODO继续完成更新暂存和能力租约。桌面安装包、清单与助手复制到AgentHome/cache/updates，复制前按完整副本及固定元数据余量预留，流式长度/摘要复验后进入准备状态；取消和准备失败清理结算。持久launching意图与detached预留支持助手跨Electron退出，恢复须核对安装摘要、installed/rolled-back回执及助手PID退出；未知状态和替换目录保留。最后核对安装版路径，暂存/恢复统一使用桌面选定的resources/service，独立目录模块加载实测通过。

Windows Skill与MCP能力依赖租约绑定随机Job代次；协调目录日志先于获取落盘，正常结束及宿主强杀恢复均先确认OS零成员，再释放对应host/generation的完整依赖闭包，随后清理私有文件并结算。并行消费者、跨协调目录、损坏日志、失败停止及恢复重试通过；真实Skill退出租约归零，真实MCP两轮复用同会话，旧run释放保持新会话，最终释放后四个共享资源可GC。

首轮更新恢复暴露abandon后仍由当前PID持有预留，修复为保留状态时detach。资源初轮三处夹具假设沿现行停止/宿主互斥/附件结算合同校正。进一步并发实测复现共享目录登记使旧快照失效，旧消费者在时效窗口内误报workspace-bytes-measurement；新增独立用例在旧实现稳定失败，修复为每次检查先核对快照有效性并刷新，对并发纯计量失效进行有界重试。

最终核心26项及清理1项通过（25.87秒），受影响生产进程/插件消费者16项及清理1项通过（44.99秒），更新入口最后10项及清理1项通过（10.34秒）；三个最终选择合计46个不同业务/机制用例。编译、桌面语法、verify:pi与差异检查通过，完整Pi复用上轮对应范围。每轮128MiB/25000条目，阶段最高采样28603780字节；受控run和匹配测试进程均已回收，保留紧凑日志及源码指纹。此前自动审批拒绝的目标保持原状，本轮沿既有拒绝状态保留。

更新验收采用真实PowerShell助手与小型安装终态夹具；完整安装、GUI、目标/备份预算和生产硬配额继续随交付安排。MCP租约验收由宿主准备小型能力，运行真实客户端与Job进程；打包内置文档能力最终安装加载随交付验收。下一步为旧布局账号归属索引、持久对象任务关联、受管根迁移及状态API，完整DISK/SBX继续沿[唯一计划](../exec-plans/active/platform-roadmap.md#接续摘要)。[本轮紧凑证据](evidence/2026-11-11-update-resource-lifetimes.json)、[更新合同](../design/storage-layout.md#桌面更新暂存与助手恢复)、[租约合同](../design/storage-layout.md#按进程代次释放能力资源)。

## 2026-11-11 插件附件、企业模型与后续TEMP治理

按用户“按原TODO做插件附件和企业模型临时目录治理，测试不要耗时太久，完成后接着往下推进”接续。Windows两类worker使用持久Job代次和私有TEMP，企业HOME/认证缓存一并计量；双向wire附件按声明长度取得账号/工作区/任务预留，校验目录、同句柄内容和清理文件身份。强杀恢复确认Job退出后回收文件，并结清相同代次的中断附件预留；最终断言包含全部held余额归零。缓存WebSocket沿会话、凭据、网络及scope隔离复用。

继续完成codemode完整输出的预算接管、原子恢复记录、流式不可变副本和源身份/哈希核对；额度拒绝、源替换和重启恢复均保留可恢复结果，脚本副作用一次。数字化核验复用已有SkillRuntime与可信task scope，单独调用使用持久受管状态目录，真实源码Python核验和预留清理通过。固定Pi初次文本/图片溢出缺少公开目录/writer注入，保留为后续项；更新暂存已核对跨Electron退出的安装助手生命周期，下一切片按同一TODO处理。

完整Pi首轮231项：227通过、3失败、1项打包fd/rg依赖跳过，891.73秒。后续定位并修复独立测试目录继承旧布局账本、同根目录重复扫描冲突，以及源码运行URL含tsx查询参数；统一布局输出夹具改用正式storage路径。参数准备回归保持140次和原15秒截止，将无关全局目录收窄到两模型；最终该用例3.56秒，独立40MiB往返16.42秒通过。三处Pi失败分别经端到端、虚拟维护和参数准备用例补验通过，后续沿受影响范围复验。

核心组合37项及清理1项通过；附件代次结算修正后消费者27项及清理1项通过，最终专项17项及清理1项通过（23.62秒）。企业IAM/Vertex/代理/取消和WebSocket隔离亦有分阶段实测。所有run按128MiB/25000条目回收，最高采样43567864字节；编译、Pi架构/固定版本/worker依赖闭包检查及差异检查通过。本轮旧夹具公共协调账本的6个root均已缺失，5个普通写入PID均已退出；最后删除该账本、日志及记录脚本的命令被自动审批以`blocked by policy`拒绝，目标原样保留并列入清理例外。详细失败、纠正、范围和指纹见[紧凑证据](evidence/2026-11-11-plugin-temporary-budgets.json)。现行合同在[存储设计](../design/storage-layout.md#插件附件与企业模型私有目录)，下一动作回写[唯一平台清单](../exec-plans/active/platform-roadmap.md#接续摘要)。

## 2026-11-10 浏览器强杀恢复与完整资料预算

按用户优先顺序完成Windows浏览器强杀恢复与完整资料预算。页面/下载代次保存主进程创建时间、可执行文件、Windows会话与资料目录；恢复取得原预留后，通过进程句柄核对并停止匹配残留，确认退出再回收已完成及进行中的下载。另一资料目录进程、替换目录哨兵和持久站点数据均获保护。完整profile覆盖Cookie、localStorage、IndexedDB、CacheStorage和ServiceWorker，按账号共享体积/文件数预算；超额关闭页面及后台worker，重启回读保留数据。新资料采用短路径，旧资料原位复用。

实测否决额外Windows Job归属方案：Chromium原生网络沙箱发生子进程归属拒绝及服务反复崩溃，已完整撤回，现行使用创建时间、句柄和精确资料路径证明。真实CacheStorage暴露长路径失败，改为公开session.fromPath短路径；组合回归发现的目录重命名测量及并发关闭控制页竞争已修复。旧账户夹具补入既有应急预留，worker断言改为等待确认关闭事件，均保留失败与复跑范围。

最终浏览器专项10项及清理1项通过，专项21.30秒；桌面浏览器11项通过，真实HTTP→Pi→已认证worker→Electron/Vue侧栏1项及清理1项通过。合同、预算、执行及账户消费者与上述测试累计覆盖65个不同用例；真实UI轮早于独立worker控制页修正，该修正由最终桌面/浏览器专项覆盖。每轮128MiB/25000条目，最高采样73821611字节（70.4MiB），受控run及进程已回收；编译、verify:pi和差异检查通过。Pi核心保持原固定版本，完整Pi230通过/1依赖跳过沿原指纹记录复用。详见[紧凑证据](evidence/2026-11-10-browser-profile-recovery.json)与[现行合同](../design/storage-layout.md#浏览器强杀恢复与完整资料预算)。

其余TEMP入口已完成源码盘点，按插件wire附件/企业模型私有进程、codemode大输出、独立数字化核验、更新暂存接续，再处理按进程代次释放的能力资源租约。旧未记录生产者的下载与未登记目录保留并计量，身份补录/主动回收和Linux预算按[同一TODO](../exec-plans/active/platform-roadmap.md#接续摘要)继续；完整DISK/SBX保持进行中。

## 2026-11-10 浏览器下载预算与缓存治理

沿磁盘治理主线，Electron Main复用服务端存储账本，每个原始下载独立申请账号/工作区/任务预算；已知长度按声明准入，未知长度从256KiB滚动预留并每秒检查，完成原始文件持续占额度。保存时核验普通单链接文件、inode、长度与修改时间，工程发布继续沿原有预算和不可变快照。Pi固定1.4.0 / pi-code 1.5.2、原工具schema和调用管线保持。

真实Chromium首先暴露暂停期间已创建临时文件、准入拒绝路径rmdir的ENOTEMPTY覆盖预算错误，修正为登记目录并等待DownloadItem.done后清理。随后发现取消状态早于账目结算发布，改为清理结束后发布终态，原预算异常和清理异常分别保存。关闭页面等待下载、WebContents和在途操作；clear/dispose等待未完成的页面创建，清理失败保留重试对象。完成文件替换、目录替换、停止证明失败及缓存失败重试均有回归。

持久profile关闭HTTP缓存，首次打开和最后页面关闭清理HTTP/code cache；真实重启保留cookie/localStorage。已知700000字节在1MiB任务额度内完成，第二份被拒绝；未知长度增长和64MiB以上声明被取消，小文件随后成功。取消/关闭后预留归零，已完成下载可经LocalExecutor交付、快照和重复回执恢复。

浏览器/合同/工具输出组合30项通过，等大小替换夹具最初保留原副本引发总量检查，修正夹具后专项5项通过；增加缓存清理重试后最终6项及清理1项通过。完整HTTP任务→Pi→已认证桌面worker→Electron/Vue侧栏首轮触发深路径Skill安装失败，缩短受控夹具根后1项及清理1项通过，涵盖账号隔离、标签切换、接管、renderer刷新恢复和关闭。累计33个不同用例获得通过证据，分轮范围和失败原因详见[紧凑证据](evidence/2026-11-10-browser-download-budgets.json)。本轮无Pi核心改动，完整Pi沿上轮相应指纹证据保留。

本轮每次128MiB/25000条目，最高采样52053974字节（约49.6MiB），所有受控run回收；源码编译与差异检查通过。已更新[存储合同](../design/storage-layout.md#浏览器下载与缓存预算)、[浏览器合同](../design/browser-workspace.md#生命周期下载和呈现)和[唯一TODO](../exec-plans/active/platform-roadmap.md#接续摘要)。后续继续Electron强杀后的进程树证明与孤儿下载恢复、旧未登记下载导入、IndexedDB/ServiceWorker等完整profile预算，再接其余TEMP和能力资源租约；完整DISK/SBX保持进行中。

## 2026-11-10 Windows 外部进程持续预算

接续用户“继续”和磁盘治理优先目标，Office/Skill/MCP的Windows本机进程统一使用`ProcessStorage`，复用现有目录预留、共享计量和Windows Job后端。启动前保存Job/会话/账号/工作区/任务身份，运行中覆盖工程、私有TEMP、Skill可写环境及MCP文档目录，空闲MCP后台写入继续监测；退出确认和私有清理后结算，保留工程成果和持久文档。Pi客户端、工具发现/调用、认证、主循环与压缩继续沿固定1.4.0 / pi-code 1.5.2。

MCP沿原conversation键跨run复用，最新run负责释放归属，旧轮次释放保留新轮次会话；宿主释放等待同run在途工具和进程预算收尾。显式环境白名单继续生效，三个TEMP变量统一指向私有目录。Skill清理失败落盘`cleanup-pending`，保留原执行结果与终态，恢复后正确结算和更新状态。目录身份被替换时保护现场；scope父目录稳定计量，每次调用清除自身随机代次。

真实LibreOffice验收发现原新布局路径过深：同输入/引擎/安全profile在139字符私有根下生成PDF，171字符根下退出0但无输出。内部scope与UUID改用紧凑base64url，保留96位scope摘要与完整UUID，兼容旧十六进制恢复；Office等待整个Job自然退出。修复后DOCX/XLSX/PPTX转换、实际页图与PDF内容回读全部通过，原件字节保持。初期跨run重建MCP、旧池目录断言、崩溃夹具非原子发布和无可信回执的重放假设分别修正并保留失败记录。

Office及进程专项15项与清理1项通过；消费者/释放组合79项通过，一项旧authority夹具因等待顺序与新的释放收尾语义冲突挂起，仅停止已核验的该测试worker，runner继续其他用例并回收。修正夹具增加释放待收尾断言后，6项与清理1项通过（5项重叠）。HTTP/stdio/Pi/WebSocket、跨run复用、旧run释放保护、环境过滤、真实Shell及满盘回执均已覆盖。

完整Pi回归230项通过、零失败，1项打包fd/rg依赖检查跳过，622568.7608毫秒；峰值24025774字节，目录回收。随后复核空目录移除失败的重试窗口，新增回归先复现pending过早删除；修正为成功移除后解除待恢复记录，并让已恢复删除的旧bundle可幂等结束，最终定向回归与最新指纹单独保存在[阶段证据](evidence/2026-11-10-external-process-budgets.json)。完整Pi的对应模块旧指纹同时保留，后续定向验证覆盖最终清理变化。

本轮保持源码、本机进程、小型协议夹具；每run上限128MiB/25000条目。已更新[现行存储合同](../design/storage-layout.md#外部进程持续预算)、[沙箱接线](../design/sandbox.md#windows-shell-进程归属)及[唯一TODO](../exec-plans/active/platform-roadmap.md#接续摘要)。接续浏览器原始下载/缓存、其余系统TEMP消费者、按进程代次释放的能力租约与完整DISK/SBX；Linux本机归属及生产硬配额按对应环境验收。构建安装器、容器和Git提交沿用户后续安排。

## 2026-11-10 控制空间与满盘恢复

接续用户“开始下一步”和磁盘治理优先目标，完成 DISK-03 的控制空间/最小回执切片。SQLite、协调账本和执行器分别复用1MiB预留文件，逐块写入、同步并校验文件身份；压力时保留4KiB身份头，60秒冷却及默认6GiB卷余量恢复后在后续入口补充。协调账本状态公开应急状态；普通库存和既有范围预算计入实际占用，逻辑备份排除控制文件并在恢复位置重建。

修复SQLite FULL自动回滚后再次ROLLBACK覆盖原始异常；同事务后续SQL保持失败，broker等待rollback再接新事务。PostgreSQL 53100与文件系统额度错误统一为安全结构化错误，回滚次生错误保留初始cause。桌面开始回执失败时工具副作用为零，完成保存失败后尝试紧凑回执；连续失败仍返回EXECUTION_UNCERTAIN，原started在重启后继续保护同ID。数据库callback和工具均沿单次执行合同，Pi核心保持固定版本与原公开API。

验证先以真实SQLite小页数上限复现原回滚问题，再用四真实进程、真实文件rename故障注入、执行器重建/恢复和本地broker验收。首次夹具清理顺序使Windows仍打开的SQLite文件出现EBUSY，已改为关闭全部句柄后由受控runner回收。扩大回归64通过/7失败，暴露预算错误被误判未确认、1MiB控制文件影响两个小配额夹具及备份误收应急文件；实现修正并为夹具显式计入控制空间，保留原业务有效额度。后续29项与清理通过，补强专项14项与清理通过。

最终组合125项与清理1项通过，零失败/跳过，覆盖真实Windows Shell进程退出、设备释放、任务重启、HTTP上传和逻辑备份恢复。编译通过，verify:pi首次发现执行镜像模块清单遗漏，补入storage-emergency后通过；本轮保持源码验证，安装器/容器构建沿独立交付安排。最终峰值26025555字节（约24.8MiB），各run回收，未发现本轮遗留进程。最终源码/编译指纹、分阶段结果和测试边界见[控制空间证据](evidence/2026-11-10-storage-emergency.json)。

[现行合同](../design/storage-layout.md#控制空间与满盘恢复)及[唯一TODO](../exec-plans/active/platform-roadmap.md#接续摘要)已更新，下一切片为Office/MCP/Skill进程持续写入、系统temp和浏览器原始下载缓存；完整DISK/SBX持续进行。PostgreSQL本轮使用53100/rollback故障注入，远端数据卷实测、全盘填满与跨平台配额仍按部署条件验收。

## 2026-11-10 工具输出与压缩对象准入

接续磁盘优先目标，补齐上一轮运行轮次核验证据后，把桌面/CLI的Pi文件operations、文档生成与转换最终文件、浏览器下载、新旧附件导入接入统一空间预留和原子发布。替换前的版本校验、授权检查及成果快照继续保留。桌面和服务端文档MCP图片由各自宿主提供带账号/任务预算的发布器，整批预校验每张8MiB、总32MiB/32张，再逐文件发布；重试复用同内容。Pi会话、工具schema、压缩和重试实现保持原SDK。

gzip对象和快照引用按实际存储字节预留并复用相同内容；桌面认证账号提供计量范围，已有快照在额度压力下继续读取。文档Worker输入先准入，终止线程和清理副本后结算；取消可以在目录创建前结束。回执持久化整理了失败暂存文件的清理路径。共享对象逐任务引用和外部进程持续写入仍由后续生命周期工作接续。

初轮8项预算专项与清理通过；实际CLI、源码桌面、Shell、二进制Office/OCR、Chromium预览及发布器组合64通过、1项取消夹具失败，原因是目录提前省略后旧断言要求其存在。修订为检查缺失或空目录后，5项真实文档流程全部通过。新增兼容测试通过实际桌面MCP发布入口，并补服务端本地协议夹具核验账号/任务归属。最后预算与旧路径12项及清理1项通过。中途测试签名及服务夹具字段修订分别保存在[分阶段证据](evidence/2026-11-10-tool-output-admission.json)，完整Pi回归接续同一记录。

完整Pi回归228通过，1项依赖打包搜索程序跳过；重启旧夹具缺少设备派发回执，却要求创建释放队列，场景及父测试共2失败。依据现行原设备归属合同，为已派发运行补齐回执，同时增加未派发任务的封存与零队列断言。生产源码保持，最终重启/设备释放/真实文档/输出预算40项及清理1项全部通过；完整Pi套件未在夹具修订后重复运行。编译、verify:pi和差异检查通过。

本轮源码、编译指纹及清理记录沿该证据保存；全部run自动回收，消费者轮峰值25610091字节，Pi轮峰值21922735字节，最后组合峰值5441192字节。长期合同见[工具输出准入](../design/storage-layout.md#工具输出压缩对象与文档输入准入)，唯一TODO沿[平台路线](../exec-plans/active/platform-roadmap.md#接续摘要)。剩余重点为控制数据应急空间、Office/MCP/Skill进程持续预算、引用登记/回收及原DISK/SBX门槛。

## 2026-11-10 运行轮次核验与旧释放标记回收

接续磁盘优先目标，完成新版桌面与CLI的释放标记治理。服务端每任务保存一个被释放的当前run，沿原任务状态事务封存；每条Shell命令进入Pi operations前，通过现有认证设备通道或CLI嵌入入口核验当前pending、设备、task/run、停止请求与封存值。每次使用新随机请求ID，连接关闭使待核验请求结束，控制并发32项、单次10秒时限；长命令继续沿原执行时限合同。释放中断同run待核验、排队与在途Shell，进程树收尾继续复用原Job所有者。

新版生产释放流程新增本地标记文件为零；旧标记按每批128条目录入口、1秒调度预算迁移，远端确认受独立核验时限约束。确认归属并持久封存后，复核文件身份与内容再删除；链接、变化文件、确认失败和其他CLI schema历史保留。重连会重新扫描，关闭等待句柄释放。新worker要求服务端`runAuthority:1`；旧独立执行器文件标记兼容路径保留。SQLite及备份同步新增`execution_released_run_id`，保持Pi历史与原工具schema。

本机协议/回收/迁移26项通过；桌面/CLI/真实Pi/WebSocket/迁移组合52项、备份1项与清理1项通过。随后补齐迁移时激活已有清理位置、重连重新扫描及真实桌面启动迁移，用Shell/释放/核验/源码桌面46项与清理1项通过。最终核验失败结构化错误码接入Agent停止链，13项及清理1项补验通过，含真实Pi/WebSocket。连续1100次释放、本机标记0新增、执行器重启后旧命令无副作用、核验中取消、原设备后台停止、旧标记实际删除及账号/CLI归属保护均已覆盖。编译、verify:pi通过；[证据与最终源码/编译指纹](evidence/2026-11-10-run-authority-retention.json)。本轮测试最大观测25655436字节，约24.5MiB，自建run全部回收。

[现行协议合同](../design/sandbox.md#桌面运行轮次核验与旧标记回收)和[唯一TODO](../exec-plans/active/platform-roadmap.md#接续摘要)已更新。该切片完成后继续预览/转换/MCP/Skill输出预算、控制数据应急空间、状态接口与剩余DISK/SBX；完整目标持续进行。用户安装应用和真实数据保持，安装器/容器沿独立交付任务安排。

## 2026-11-10 原设备释放归属与派发清理容量

继续完整磁盘治理/沙箱目标，本轮先复现移交后的错误路由：原设备回执仍在，工作区指向新设备时，旧实现把释放请求发往新设备。现工具回执在派发前保存run及原设备；新旧回执混合时保留全部可能所有者，移交/撤权与释放登记同事务提交。任务派发先预留清理位置，每设备1024、每账号4096项，已有任务终态激活原位置；离线与未确认意图继续保留，原设备确认后释放容量。取消赢得事务时派发回滚，已完成回执继续可读。

真实源码桌面worker与WebSocket验收故意丢弃`revoke-workspace`，持久`release-run`仍返回原设备并停止后台Job。释放标记写入注入ENOSPC后，真实Job仍退出，持久化错误保留重试；恢复后标记补写成功。SQLite增量字段迁移、失败回滚和旧备份恢复均通过。Pi公开operations保持现有实现，新增能力集中在宿主执行/存储生命周期。

中途桌面验收发现宿主读取被误登记清理位置，已将准入收紧到当前任务轮次与Shell所有权，并保持交付、检查点和预览的操作身份。该轮Shell26项通过、桌面1项失败分别留证；后续真实Pi/WebSocket与修正桌面组合17项、备份/清理2项通过。最终生产代码的释放/迁移/回执/源码桌面组合23项、账号备份1项、清理1项通过，零跳过；编译、verify:pi通过。全量Pi/消费者保持前轮版本范围，按当前改动验证。[本轮证据与源码/编译指纹](evidence/2026-11-10-execution-dispatch-ownership.json)。各轮自建run回收，最大观测25379652字节，约24.2MiB。

本轮完成原设备路由、服务端清理准入与满盘停止切片。桌面标记有界保留及可信代次/派发时效、控制数据应急空间、其他进程预算和剩余DISK/SBX继续沿[唯一计划](../exec-plans/active/platform-roadmap.md#接续摘要)。[沙箱合同](../design/sandbox.md#windows-shell-进程归属)已写回；用户安装应用和真实数据保持。

## 2026-11-10 共享目录计量与桌面 Shell 持续预算

用户再次要求继续完整磁盘治理/沙箱目标并减少耗时。本轮优先修复已复现的重复计量：宿主160000字节与外部80000字节原先收费400000字节，schema 11改为同根一次完整库存投影到账号/工作区/任务，目录观察与普通写入差量各走自身口径，实际收费240000字节。观察值、scope快照和滚动窗口在同一revision事务发布；未知旧目录、普通活动写入者和被动扫描的保守保护保持。跨任务共享目录、完成顺序、截短、回执轮转、目录替换及高水位预留释放已验。

桌面生产Shell通过`executor/shell-storage.ts`登记工程、命令日志和temp三个目录，在Job启动前持久保存Job名、SessionId、账号/任务run及执行器身份。运行中采样预算，确认Windows整树退出及日志finally结束后结算；源码worker初始化先恢复旧宿主的Job和预留，再建立设备通道。真实三类1200000字节超额、强杀宿主、存活宿主保护、日志保留和结算确认丢失重试已验。Pi继续提供公开工具operations，源码和编译入口都已覆盖。

编译与verify:pi通过。共享计量44项+清理1项、生产生命周期51项+清理1项通过；完整消费者327项中326通过，唯一失败为原桌面测试只预期一个账号目录。诊断确认两台设备初始化时都登记到同一旧布局协调器，复跑改为精确核对两台设备路径及同一真实账号；最终源码接入/移交1项、备份1项和清理1项通过。最后生产代码的44项Shell/计量（含新增确认丢失重试）已通过，只有上述旧断言单独修正；全轮和复跑保持各自结果。峰值25621341字节（约24.4MiB），各受控run已回收。[本轮版本、用例及指纹](evidence/2026-11-10-desktop-shell-budgets.json)。本轮完整Pi未重复运行，前一轮完整Pi与复跑结论仍按原版本保留。

本切片完成，DISK/SBX全目标继续保留原门槛。释放队列/标记容量、设备移交旧执行归属、其他进程/输出预算、资源完整登记、账号状态接口与界面、文件/网络系统限制及分级授权仍待接续。[唯一计划](../exec-plans/active/platform-roadmap.md#接续摘要)、[存储合同](../design/storage-layout.md#常驻执行环境的预算生命周期)和[进程合同](../design/sandbox.md#windows-shell-进程归属)已同步。本轮使用本机小型夹具，用户安装应用及真实数据保持。

## 2026-11-10 桌面任务执行复用与持久释放

沿磁盘优先Goal，桌面Windows Shell按task/run/workspace/实际根目录复用一个Job和Pi worker，后续命令继续使用固定Pi公开operations、独立环境/超时及原始日志。空闲且没有后台后代时回收，进入新run时结束旧run；停止等待系统退出与日志落盘，失败保留所属group。源码worker缺少TypeScript加载器的问题由既有`nodeWorkerArgs`统一解决。

任务完成/失败/取消、等待取消、父任务失败取消子任务、永久删除和服务重启恢复，在各自状态事务登记`execution_releases`，随后经宿主控制协议发送准确run释放。执行器持久标记拒绝迟到命令；离线、旧协议和失败退避保留，确认停止后清除队列。删除后的父子释放意图及重连已验，普通waiting沿用原进程，Pi历史和业务文件继续保留。SQLite目录沿显式hash迁移链升级，备份兼容旧格式并清空本机待释放动作。

最终编译和生命周期74项、备份1项及清理1项通过，峰值25315203字节，自建run回收；包含真实源码桌面worker/WebSocket/TasksService/SQLite与后台进程停止。整轮Pi219通过、2失败、1打包搜索条件跳过：同一完成核验文件的子用例和文件因数据库返回`Data cannot be cloned, out of memory`各记一项失败。随后主机空闲物理内存750336KiB、虚拟余量3327332KiB；该文件独立16项与清理1项复跑全部通过，生产代码保持，内存泄漏因果尚未建立。verify:pi、服务器构建及SQLite目录检查通过，整轮与复跑分别记录。

此前组合曾暴露取消旧group退出竞态、测试相对路径及源码加载器问题，已修复；删除夹具按现有“先结束子任务”的保护规则修正。早期账号完整套件曾尝试缺失Docker镜像，受控入口现只选择账号备份用例，其余后端沿本机夹具。最终存储/消费者318项、备份1项、清理1项全部通过、零跳过，含完成核验再次通过和安装版fd/rg补验，峰值25306989字节、自建run回收；[本轮指纹与完整结果](evidence/2026-11-10-task-execution-release.json)。

最后补充停止确认丢失的故障回归：真实系统退出后注入一次确认丢失，group继续保留、迟到命令拒绝，重试确认后清除；最终执行器20项及清理1项通过，峰值5484358字节，自建run回收。生产源码保持完整组合版本。

Goal保持active。下一步优先共享工程/日志/temp观察归属与预算接线、Job身份持久登记/启动对账，释放队列/标记容量和设备移交归属一并审计；其余DISK/SBX沿[唯一计划](../exec-plans/active/platform-roadmap.md#接续摘要)。[执行合同](../design/sandbox.md#windows-shell-进程归属)与[存储合同](../design/storage-layout.md#常驻执行环境的预算生命周期)已同步，用户安装应用与数据保持。

## 2026-11-09 桌面执行恢复接口与账本组合验证

沿磁盘优先Goal补齐下一阶段基础：共享执行预算支持执行类别、持久上下文、可信目录准入回调及较小初始预留窗口，恢复发现覆盖同实例全部登记根。Windows进程后端支持预先生成随机Job名、查询本机SessionId及在原会话中恢复停止；同名Job启动拒绝用户代码，恢复由账本先核对旧宿主退出/交接并轮换token，再核对系统停止证明。

真实独立宿主与4096字节成果组合验收覆盖存活宿主保护、强杀后接管、错误SessionId停止失败保留、正确会话确认整树退出及按实际成果结算。外部工程测试复现旧式`.zelos/runtime/tasks`目录漏计量（0对12345字节），修复后桌面类别完整测量，服务端父任务既有独立子目录排除与scope汇总回归保持。初次组合夹具误用内部crash-reconciled outcome，按公开结算failed合同修正，生产结算枚举保持。

最终TypeScript编译通过；native-process-owner、storage-execution、storage-owned-write共32项及旧清理1项全部通过，峰值1712747字节（约1.63MiB），自建run已回收。Pi工具/operations与用户安装应用、账号数据保持；此前完整Pi及消费者结果按原版本记录。紧凑[证据](evidence/2026-11-09-desktop-execution-recovery.json)关联源码和编译指纹。

恢复基础与组合验收完成，LocalCommandLogs生产预算接线继续待做：工程/日志/temp多目录归属、同目录宿主和外部增长协调、执行代次复用、任务终态释放、启动恢复。现行[合同](../design/storage-layout.md#常驻执行环境的预算生命周期)与[唯一TODO](../exec-plans/active/platform-roadmap.md#接续摘要)已更新，Goal保持active。

## 2026-11-09 Windows Shell 进程归属与回收

接续磁盘优先Goal，为桌面持续写入预算补齐系统停止证明。Pi1.4.0公开`BashOperations.exec`继续负责命令、超时、退出码及输出，宿主以独立Windows Job Object管理执行树。worker挂起加入Job、宿主登记后才发送用户命令；分离子进程在主命令完成后仍受管理。调用取消、目录撤销和执行器关闭等待整树退出；宿主控制通道结束与owner异常退出触发回收。成员为零、输出结束及owner正常退出共同形成停止证明，堵塞控制管道5秒收尾保留未确认状态。

真实进程覆盖中文参数/环境、引号/空串/反斜杠、后台持续写入、启动前取消、宿主强杀、owner强杀、输出消费失败、堵塞stdin以及Windows退出码259。Pi worker同步写管道提供背压；约1.6MiB中文输出逐字节核对通过，原Pi截断、Shell错误回执及长Unicode heredoc保持。最终环境专项复现启动器多余`ELECTRON_RUN_AS_NODE=1`注入，确认桌面生产使用独立Node后移除；最后40项专项通过。

`verify:pi`初次发现执行环境清单漏带能力模块引用的存储依赖，补齐13文件闭包后通过。完整Pi首轮223通过/7失败/1跳过：任务恢复夹具缺少Config.dataDir，另有过长临时前缀和清理前执行器未关闭。修复夹具归属及关闭顺序；路径探索实际复现Python在280字符路径下打开失败，最终恢复原有绝对路径小于250的断言，使用`.Zelos-temp/st-*`短前缀并真实验证Python相邻模块导入。修复后的完整Pi230通过/1条件跳过，缺少打包fd资产的搜索项保留对应发布验收。

服务器构建、Pi架构/版本/执行模块闭包和最终编译通过；完整存储/消费者277项加旧维护1项全部通过。完整轮运行于最后环境注入修复前，最终40项专项覆盖受该行修改影响的进程、Shell、调度和Skill，证据分别记录范围。测试目录最高采样24652151字节（约23.5MiB），各轮自建目录和测试进程回收，保留约9KiB结构化证据，原先被拒清理目标保持。用户安装应用与`.zelos`数据保持；本轮采用源码和本机夹具。

Goal继续active。Shell工程/日志/temp持续预算、任务终态释放、Job持久身份和崩溃对账、每任务代次复用的启动成本，以及MCP/Skill/转换和系统文件/网络隔离沿同一TODO接续。当前轻量Shell每命令约1.5–2秒，复用策略纳入下一步。

[源码指纹、运行摘要和清理证据](evidence/2026-11-09-windows-shell-ownership.json)，[现行合同](../design/sandbox.md#windows-shell-进程归属)，[唯一TODO](../exec-plans/active/platform-roadmap.md#接续摘要)。

## 2026-11-09 检查点恢复与成果导出预算

接续磁盘优先Goal，检查点与标准导出接入共享预留、观测和发布器。可信多目录映射合并账号/工作区/任务贡献；空闲且无受管资源的旧计量根可原子合并到工程父根，操作回执和业务文件保持。旧入口相对路径转换、当前卷策略刷新、跨根过期测量与未知历史用量保守计量覆盖回归；资源根完整迁移、跨卷部署与系统硬配额继续沿TODO。

检查点先整体预留缺失blob与manifest，逐文件报告增长，最后复核源版本；恢复保留undo，为工程替换与恢复日志分别预留后才修改工程。共用替换发布器校验摘要、手工编辑和取消，恢复中断保留journal并按实际保留量结算。标准导出先预留完整缺失revision及固定入口暂存，项目锁串行发布；失败保留旧固定入口和已计量的部分文件，重试复用已有成果。服务端旧独立子任务保留原历史身份，计量归属父工作区。

中间完整轮239通过/1失败：新增短有效期用例在前一编译版本复现900000字节检查点在1MiB预算下被重复计量拒绝。补上逐blob增长观测后通过。共享发布器还修复独立预留signal遮蔽调用者取消的问题。初始测试夹具因SQLite句柄清理顺序中止一次，确认归属后仅结束该测试子进程，runner回收自建目录；夹具已改为先关闭账本，终态回执断言按现有token隐藏合同修正。

服务器构建、Pi版本/边界、SQLite目录与最终编译通过；最终39项专项及完整241项全部通过，零失败/取消/跳过。实际FileCheckpointService HTTP、桌面WebSocket worker、LocalExecutor导出、旧子任务与加密备份迁移均已验；完整回归覆盖CLI、上传、能力与文档消费者，模型和Docker/Broker沿本机协议夹具。测试目录峰值25155174字节（约24MiB），自建run回收、测试进程0，紧凑证据保留。自动审批以`blocked by policy`拒绝删除本轮三份日志及记录脚本，64344字节保留于`.Zelos-temp/`，具体文件列入证据与计划，未换方式重试。用户安装应用与数据保持，Goal继续active；下一项为桌面Shell/常驻预览与转换写入。

[源码指纹、运行摘要和清理证据](evidence/2026-11-09-storage-checkpoint-output.json)，[现行合同](../design/storage-layout.md#检查点成果导出与跨目录准入)，[唯一TODO](../exec-plans/active/platform-roadmap.md#接续摘要)。

## 2026-11-09 桌面快照预算与多目录归属

桌面LocalExecutor输入准备接入现有预算/不可变发布器，账号由主进程认证后传给真实worker；同一CLI home采用稳定本机存储身份，共享资源与独立会话数据库保持现有合同。layout 3沿私有输入目录，layout 1/2只登记外部工程的精确运行命名空间。schema 10持久保存同一scope的多个目录，新增路径使旧测量失效，父子路径合并、硬链接字节去重，账号独占目录冲突在回执读取前拒绝。旧schema的未知路径用量在局部扫描和宿主退出恢复时保守保留，完整迁移/重绑定继续列入TODO。

共享快照准备复用已有订阅者取消机制；全部取消时等待实际准备清理和结算。关闭初始化等待的回归先在前一编译版本复现：执行器提前返回关闭完成。修复将绑定等待纳入已跟踪调用，最终验证关闭等待结束后工具效果为零。常驻父环境的子目录排除补齐`.zelos/runtime/tasks`，与旧`.zelos-tasks`分别回归。

首次组合回归有四路准备间歇失败、旧扫描测试时序与测试清理句柄问题；后续目录变化做有界重试，测试保持持续写入观测，结束时等待执行器关闭。新取消夹具最初选择了同任务串行工具造成等待，改用独立读取订阅并在finally释放闸门。真实桌面集成夹具从仓库根执行时服务目录错误，已改为按测试文件位置解析。完整中间轮202通过/2失败，分别为桌面夹具路径和已复现关闭竞态；最终编译、45项专项及完整205项全部通过。

验收覆盖实际LocalExecutor工具/回执、真实桌面worker/API账号传递、CLI多进程并发/恢复/模型配置/取消、SQLite、源文件/快照哈希与空间预留；模型与Docker/Broker使用本机协议夹具。全轮峰值25155964字节（约24MiB），最终完整回归25138291字节，所有本轮run目录回收，最终测试进程查询为空。用户桌面安装应用与数据保持原状态，当前未生成安装器或容器。[完整证据及源码指纹](evidence/2026-11-09-storage-desktop-scopes.json)，[现行合同](../design/storage-layout.md#桌面快照与多目录归属)。

Goal继续active，下一步优先检查点创建/恢复与成果导出预算，再接桌面Shell/常驻预览、完整目录迁移及剩余DISK/SBX。原生系统隔离、硬配额和已安装Electron界面按各自验收门槛继续。本机测试账号已按用户要求改为`admin@zelos.com`并写根README，登录/账号查询验证沿本机账号更新切片记录。

## 2026-11-09 常驻执行预算与恢复

WorkspacesService已在启动环境前创建schema 9代次预留，命令返回后继续监测后台进程及预览服务；正常关闭先暂停再交接，重启取得同一预留并复核后恢复。真实宿主退出后可接管，存活宿主及未知所有权保持保护；停止失败保留预留和执行槽位，确认退出后按实际保留增长结算。预留滚动窗口按统一预算裁剪，旧512MiB命令期du监测退出，账号覆盖与默认值共用解析器。

父执行观测排除独立子任务目录，工作区范围汇总二者；预算计入链接入口而保持目标不遍历。结算确认失败支持同回执重试，停止后的环境代次登记回收。源码审查发现并发停止会重复释放容量槽位，新增回归在前一编译版本实测2次释放，修复后保持1次。

服务器构建、Pi边界/版本及SQLite目录检查通过；完整153项回归通过，随后修复编译与27项专项通过，再补停止失败保留实际子进程与槽位的13项执行/旧维护回归。文件、SQLite、子进程写入/退出及宿主退出真实运行；Docker/Broker和业务SQL为本机协议夹具，容器暂停/恢复、引擎故障及系统硬配额按部署安排验收。全轮峰值15958684字节，完整回归5404204字节，最终执行专项1692195字节，自建run目录自动回收。既有审批拒绝目标保留，本轮没有新的删除拒绝。[源码与完整测试记录](evidence/2026-11-09-storage-execution-lifecycle.json)，[现行合同](../design/storage-layout.md#常驻执行环境的预算生命周期)。

最后将宿主崩溃恢复的链接计费与活动预算扫描统一，编译与12项账本/旧维护回归通过，外部链接目标保留。Goal保持active，下一步接入桌面私有快照/外部工程范围及其他宿主写入预算，再推进剩余资源类别、状态接口与SBX。采样控制的突发越额和实际内核保障层保持分别验收；原用户桌面数据与安装应用继续保留。

## 2026-11-09 持续写入观测计量

账本升级schema 8，宿主预留新增真实落盘观测入口，记录实际增长、剩余额度及各范围扫描已包含的量，四层预算、终态与历史轮转复用共享差值算法。故障回归先复现未报告截短后扫描将已知500000字节计为0；修复为活动扫描保留较大账目基线，后续确认缩减再释放。观测超额保存实际占用并中止signal，旧schema升级保持资源与操作身份。

最终TypeScript编译、26项专项和完整142项回归通过；文件/SQLite、文档消费者、输入快照、上传/导入及项目交付真实运行。完整测试峰值21174264字节，本次run目录回收、相关测试进程归零。失去句柄的前次`run-qgcklj`残留0文件/0字节，自动审批以`blocked by policy`拒绝清理，已保留且未换方式重试。[源码、测试与清理证据](evidence/2026-11-09-storage-write-observations.json)，[现行计量合同](../design/storage-layout.md#持续写入观测与剩余预留)。Goal保持active，接续环境代次/所有权、后台写入监测与停止证明；本次完成计量基础，常驻环境生产调用仍待接入。

## 2026-11-09 子任务快照预算与恢复

用户恢复原生Goal后接续DISK/SBX完整范围。服务端Agent准备输入前按可信任务/工作区/账号范围预留，复制与回执复用共享不可变发布器；256KiB分块校验，准备锁串行化同任务调用，最后发布回执，按新增量结算。完整快照恢复复用；部分快照仅预留缺失内容，旧文件消失时在新暂存前追加；补跑始终核对上次快照。失败只清理本轮创建且内容匹配的文件。

完整存储/文档消费者/项目协调与交付134项通过。后续故障注入复现发布后解锁异常导致外层预留错误释放，现统一携带待对账标记并保留预留；结算回执失败同样覆盖。最终编译及23项专项通过，包含真实Agent.run+SQLite输入准备与超额拒绝、业务HTTP文件/工作区导入及逻辑恢复。模型启动为明确中止夹具，桌面快照行为回归通过，桌面私有预算和Linux descriptor-relative link待接续。[源码指纹、失败和通过证据](evidence/2026-11-09-storage-subtask-snapshots.json)，[合同](../design/storage-layout.md#子任务输入快照的准入与恢复)。

本轮峰值15716348字节，最终专项3059596字节，测试run目录和进程已回收；C盘现场42973995008字节可用。当前Goal保持active，下一动作是执行环境/代次预算、后台写入持续监测及512MiB配置统一，其余DISK/SBX仍沿完整计划。用户桌面测试账号及当前安装应用按本机使用保留。

## 2026-11-09 本机桌面测试账号更新

用户暂停磁盘治理 Goal 后要求打开桌面，并将测试账号改为 `admin@zelos.com`、指定测试密码写入根 [README](../../README.md#本机桌面测试账号)。已正常关闭现有安装版、通过本机数据库协调入口事务更新原“桌面自主验收”账号，保留账号 ID、模型配置和任务数据，清除旧登录会话并同步既有加密验收凭据引用。应用重启后，实际 `/api/auth/login` 返回201，`/api/auth/me` 返回200且账号身份一致；验证会话已退出，桌面保持打开供用户自行登录。本次使用本机 `.zelos` 数据及现有安装版，磁盘治理与沙箱 Goal 继续保持暂停，未提交的实现保留。

## 2026-11-08 工作区导入与可信范围预算

新增宿主scope入口，按可信账号/工作区/任务目录进入已有账本；工作区导入已在生产预留文件总量，成功提交后结算，失败回收本次新建目录及空项目父目录。独立子任务范围和同工作区争用已在协调入口验证，子任务快照及执行生命周期继续待接。旧命令512MiB监测保持，后续结合后台预览等持续写入者处理。

编译及最终11项专项通过；真实HTTP小文件工作区导入成功，1MiB工作区预算拒绝1.2MB输入并返回507，既有业务文件、工具诊断和逻辑恢复回归通过。首次新增HTTP夹具使用file字段而生产合同要求file_0，400发生在写入前；修正夹具后全部通过。目录提交失败为SQL协议故障注入，文件/账本实际运行。采样峰值3034876字节，run目录及进程回收，C盘现场31053570048字节可用。[源码与证据](evidence/2026-11-08-storage-workspace-import.json)，[合同](../design/storage-layout.md#工作区导入与可信任务范围)。Goal保持active，继续完整DISK/SBX清单。

## 2026-11-08 业务文件预算与校验发布

HTTP上传、FilesService成果保存、项目旧工作记录及统一布局工具资产沿putStoredFile进入账号/实例预算；底层不可变发布器与迁移CAS共用。跨进程同内容锁、原件复用、临时副本预留、文件句柄回读SHA256、原子链接及清理后结算均已接入。首个异步等待前固定内容摘要，阻止输入缓冲区变化形成错误对象地址。accounts按账号目录计量，local/旧布局按全home保守计量，完整归属索引接续。

HTTP507提供结构化预算原因和恢复动作；ENOSPC/EDQUOT/EFBIG映射为安全回执。逻辑备份排除主机协调账本并在新位置重新建立，持久对象保持；完整目录迁移索引重绑定继续待做。工具附件超预算或遇到已分类磁盘错误时，保留文字/结构化结果并写入安全占位诊断，省略失效附件链接；重复调用返回相同持久回执，真实HTTP回读通过。其他任务/检查点及数据库自身写满的应急处理继续待实现。[现行合同](../design/storage-layout.md#业务文件发布与账号准入)。

编译及完整107项通过；最终摘要固定、调用方及工具附件诊断/重放增强之后8项专项复验通过，集合有重叠。四进程400KB争用1MiB额度得到两成功/两预算拒绝；真实HTTP双账号上传/下载/404、工作记录转换、工具资产、逻辑恢复后新写入均通过。磁盘错误通过暂存写入后的故障注入核验，活动数据摘要保持。最高采样15716348字节，run目录和测试进程回收；之前被拒目标保持，现场C盘33309908992字节可用。[源码/运行证据](evidence/2026-11-08-storage-business-writes.json)。Goal保持active，继续任务/工作区预算、512MiB兼容、迁移重绑定与其余DISK/SBX。

## 2026-11-08 独立执行器与外置缓存发现

状态与在线维护共用固定五入口的只读发现，按协调账本去重、限定请求范围，共享账本其他项目保持。统一能力缓存路径解析，额外根参与同一4根/5秒批次及轮转；外置缓存释放/压力提示进入维护。缺失目录、junction和异常路径返回可见诊断。

两轮目录发现/维护/GC及能力集成分别31项、22项通过，后一轮覆盖最终压力提示修改，编译通过；测试集合有重叠。采样峰值1502674字节，run目录回收、测试进程无残留。先前被拒清理目标继续保留，C盘现场31286919168字节可用。[源码与证据](evidence/2026-11-08-storage-root-discovery.json)。下一切片接入业务写入预算，显式迁移重绑定与外部进程所有权继续沿同一Goal。

## 2026-11-08 协调元数据轮转

schema 7为终态资源增加时间戳，集中轮转过期空间预留回执、已释放租约与已删除/替代资源记录。回执移除前保持instance/account/workspace/task的用量增量，缺少测量的范围继续标为missing，活动与overdrawn回执保留。空间回执保留30天/准入上限20000，租约历史4096，资源墓碑2000；引用、活动消费者与删除清单优先保护。根/区域/用量scope分别设1024/4096/20000条准入上限；CLI和GC报告展示数量及轮转结果。[现行合同](../design/storage-layout.md#协调元数据的有界保留)。

专项32项先通过；随后编译与完整95项中94通过，schema6迁移夹具因SQLite空prototype与普通对象表示差异失败，各字段值一致。统一预期对象表示后，5项历史/升级专项及1项旧维护回归通过；完整回归后的生产代码保持，累计覆盖96场景。测试采样最高15716348字节（约15MiB），各run目录回收，结束后测试进程无残留。[源码与运行明细](evidence/2026-11-08-storage-history-retention.json)。Goal保持active，接续额外根发现/重绑定、其余写入准入、外部进程所有权及账号状态/SBX。

## 2026-11-08 常驻自动回收与旧维护协调

自动回收接入服务端与桌面执行器生命周期，以及任务结束、资源释放、插件卸载和预算压力提示。schema 6根维护锁和持久调度合并多进程请求；旧退出清理跳过已登记区域，新区域注册与旧维护互斥，服务保持数据库连接时可回收空闲登记缓存。关闭时中止并等待本批收尾，死进程锁在核实退出后接管。

最终`pnpm run test:storage-governance --consumers`编译及91项通过，覆盖真实长连接、四独立服务进程、强制退出、请求合并及实际服务/桌面生命周期。首次89/90中的报告读取时序已修正为等待完整批次，再复跑通过；业务实现沿相同回收合同。采样峰值2281795字节（约2.18MiB），运行目录自动回收，结束后本轮测试进程无残留。[版本与证据](evidence/2026-11-08-storage-automatic-maintenance.json)，[现行合同](../design/storage-layout.md#常驻自动维护与退出清理协调)。DISK-05新增完成两项，其他登记/准入/元数据有界保留及SBX继续，Goal保持active。

## 2026-11-08 能力发布与消费者生命周期

能力下载、归档、展开运行时及准备记录接入同一资源登记和依赖闭包。schema 5引入发布标记：准备锁、租约与GC共享发布互斥，同版本修复核对全部消费者并保留资源ID与依赖。文档/PDF/OCR Worker在终止确认后释放资源；MCP/Skill沿进程级external保护，后续接入进程树回收证明。

最终`pnpm run test:storage-governance --consumers`编译及84项通过，零失败/跳过；四消费者、真实Worker退出、真实发布者kill、schema4迁移和Office/PDF/OCR回归覆盖。测试采样峰值852466字节，运行目录自动回收，结束后进程查询无残留。保留前轮审批拒绝的脚本与三个空父目录。当前Goal保持active，接续自动GC与其他DISK/SBX项；[版本指纹与证据](evidence/2026-11-08-storage-capability-lifecycle.json)，[现行合同](../design/storage-layout.md#能力发布与消费者生命周期)。

## 2026-11-08 资源租约与可恢复在线回收

持续Goal沿DISK-04/05/07交付协调协议：资源/区域/版本/物理身份登记，持久引用与依赖闭包，四消费者独立租约及过期token隔离。回收与租约共用SQLite事务；到期仅核实本机主线程直接宿主退出后回收，外部进程树/Worker/未知设备保留租约。能力版本默认保留最新及一个回退版本。详细合同集中在[资源登记、租约与在线回收](../design/storage-layout.md#资源登记租约与在线回收)。

在线GC持久保存完整删除清单，原子移动到登记根下的回收目录，重新核验后逐项unlink及空目录rmdir；取消或条目/时间上限保存进度。普通占用以持久退避重试，路径/身份变化保留为changed。回收清单50000项/8MiB，单批默认256项/5秒，报告最多50份。CLI增加status及gc --online/--dry-run，通过已登记根读取预留、引用、租约、候选与最近结果；读取使用只读连接，默认AgentHome与模型凭据初始化继续跳过。

真实本机验收覆盖最后消费者释放、持久引用/依赖、两进程租约与GC竞争、Windows独占文件、取消/条目上限后继续、隔离后强制终止、移动或删除完成后缺失数据库回执、重建原路径、同大小改写、junction外部哨兵和未知新增文件保留。实际CLI在活动消费者存在时只回收空闲资源。报告分列本轮unlink逻辑字节、恢复时缺失项和statfs卷变化，物理回收量保持null；生产数据删除量0。

最终 `pnpm run test:storage-governance` 编译通过，60项组合及1项旧退出维护全部通过，零失败/跳过；测试临时预算128MiB、采样峰值263253字节（约257KiB），运行目录已回收。被测源码指纹、命令和剩余事项见[紧凑证据](evidence/2026-11-08-storage-resources-gc.json)。此前被自动审批拒绝清理的3890字节取证脚本继续保留；本轮删除 `.Zelos-temp/storage-gc`、`storage-resources`、`storage-governance` 三个空父目录的命令也被自动审批以 `blocked by policy` 拒绝，随后只读确认均为0个子项并保留，未尝试替代删除。测试进程查询无残留。

下一步将协调协议绑定到实际能力/MCP/Skill/文档Worker和预览/下载生命周期。接入时先统一准备修复与GC的发布互斥、等待外部进程树/Worker回收后释放、协调旧退出维护，再接启动/周期/压力触发与账号API。其余任务写入入口、账本历史轮转、根迁移与SBX依同一活动计划推进，Goal保持active。

## 2026-11-08 持续目标与资源写入预算

用户明确要求“不要停，设置个goal把所有的todo做完”，原生Goal已建立并保持active，覆盖平台DISK-01–08、SBX-01–05。沿首切片继续实现账号/文件数策略、分类保留与旧cleanup统一解析、共享资源峰值计算，以及同卷共享的宿主SQLite协调账本；完整合同见[分层策略与宿主协调账本](../design/storage-layout.md#分层策略与宿主协调账本)。

实际接入在线下载、离线导入、嵌入清单、准备记录与原生依赖展开：写入前预留、流式增长前追加、每秒卷检查、取消/失败暂存清理后结算；清理失败保留预留。四进程争用1MiB时两次400000字节预留成功、两次被拒；跨实例同卷、重复结算、宿主直接写入进程强制退出后的重新对账均通过。HTTP请求前拒绝超额下载，小压缩包的2MiB展开在1MiB策略下于发布前拒绝；测试使用独立本机数据。

资源锁并发问题在新增集成运行中暴露：不同资源共用proper-lockfile的目录键，首次出现 `updateTimeout` 异常；独立回归在旧版复现 `ERELEASED`。修复为每个资源的规范锁路径独立持有身份，相关14项通过，随后完整 `pnpm run test:storage-governance` 编译及45+1项全部通过，无失败/跳过。新增测试运行器监测128MiB/25000条目预算，本轮采样峰值140166字节，运行目录已回收。

[紧凑证据](evidence/2026-11-08-storage-reservations.json)保存源码指纹、命令、失败复现与最终验证。账号/任务其他写入入口、资源登记/租约/在线回收、账本轮转、迁移根重绑定与外部进程树/Worker所有权继续推进；平台硬配额和SBX按同一活动计划接续，Goal持续运行。

清理例外：自动审批审核拒绝了删除 `.Zelos-temp/storage-milestone/record.mjs` 的命令，仅返回 `blocked by policy`。3890字节取证脚本保留，未换方式删除；测试运行数据已回收。该例外随紧凑证据记录，其他实现继续。

## 2026-11-08 有界库存与预算评估首切片

用户要求按磁盘优先 TODO 开始实施。本轮基于 `753f627814222ace583dadea0f9765d26e310637` 加工作区变更，交付 `storage-inventory.mjs` 与 `storage-budget.mjs`，沿原CLI/迁移入口复用。检查命令现在直接扫描指定目录，修复此前先初始化默认AgentHome及模型配置的问题；迁移dry-run维持 `status=planned`，同时提供 `inspectionStatus`。无关用户配置和既有文档变更保持。

库存采用有界流式遍历，返回卷信息、逻辑/唯一文件大小、分类/归属线索、完整性与错误；Windows物理分配大小保持null。链接、junction、目录变化、硬链接、配置超限和敏感字段投影均有小型夹具。预算支持配置默认继承、非法字段校验、卷2/4/6GiB阈值、实例上限及恢复滞回；缺少账本时报告 `assessment-only/awaiting-reservation-ledger`。分层实际计费、写入准入、在线回收与系统硬配额继续沿[平台计划](../exec-plans/active/platform-roadmap.md#磁盘治理与沙箱演进实施顺序)实施。现行字段见[存储合同](../design/storage-layout.md#有界库存与预算评估)。

验证：TypeScript编译通过；库存/预算及真实CLI检查/迁移dry-run共17项通过，runtime-home4项、SQLite手动/自动退出清理1项通过，共22项、零失败/跳过。后端采用本机进程与独立小型夹具。本轮Pi接口保持原版本，模型业务复测、完整迁移压力测试、安装器及容器构建沿后续对应任务执行。

真实CLI在2026-11-08T09:23:54Z测得 `.zelos` 3557031374字节、23676文件，扫描22.769秒，complete/零错误；C盘可用42502807552字节（约39.58GiB）。其中缓存1619892630字节（1.51GiB）、部署资料1510788717字节（1.41GiB）、状态339633798字节。仓库release前序库存177985134字节（169.74MiB）；logs已为空，stage/根.qa缺失。现有真实gc dry-run候选为78份过期日志、1037495字节，生产数据实际删除量0。

源码SHA、命令、根目录测量、预算输出和测试临时文件清理结果统一保存在[紧凑证据](evidence/2026-11-08-storage-inventory-budget.json)。本轮过程脚本/报告与夹具位于 `.Zelos-temp/`，验证后回收，证据约9KiB；源码回归测试保留于正常测试目录。下一切片完成账号覆盖、清理配置统一投影、峰值预算与平台能力矩阵，再接入原子预留和首批写入入口。

## 2026-11-08 磁盘优先与沙箱演进计划

用户在核对 Codex/Grok 本地源码后确认吸收两者优点，并补充“先处理磁盘预算与自动回收放在 todo 前面”，当前要求继续完善详细 TODO。本轮将接受的架构决定与参考版本写入[沙箱专题](../design/sandbox.md#磁盘优先与参考设计吸收)，沿现有[平台计划](../exec-plans/active/platform-roadmap.md#磁盘治理与沙箱演进实施顺序)维护 DISK-01–08 和 SBX-01–05；桌面 D2/D8、S1、OPS 的相关工作引用同一清单。

代码基线为 `753f627814222ace583dadea0f9765d26e310637`，本轮只更新文档。核对现有本地 v3 SQLite 退出清理、插件持久清理队列、工作区 512 MiB 巡检与 30 分钟空闲容器回收，以及 Broker 清理确认；新增预算、在线回收、平台硬配额和原生沙箱保持待实现/待验状态。测试过程文件/脚本固定 `.Zelos-temp/`，规划单次新增测试数据上限 128 MiB，使用小阈值与故障注入，并要求结束时回读空间、清单和回收结果。

下一动作：DISK-01 只读库存与根目录归属核对，随后固定分层预算/保留配置、并发预留、租约和在线回收。Pi 主循环、历史、工具管线与重试继续复用公开能力；业务原图复测及安装器/容器构建沿对应任务安排。

文档核验：13个阶段、64项待办顺序检查通过；新增及改写的Markdown链接与锚点检查通过，`git diff --check`通过。运行源码、依赖与既有测试产物保持原状态，本轮检查在内存中执行。

## 2026-11-07 清理前收尾与恢复基线

用户要求尽快完成当前步骤并更新TODO，随后自行清理测试文件，清理完成后开启新任务。本轮完成当前实现的Git交付、最终报告核对、紧凑证据留存和清理交接；新模型识别、安装器/容器构建及业务复测沿[当前计划](../exec-plans/active/desktop-continuity.md#清理后-todo新任务按序接续)等待新任务接续。本轮仅读取产物并更新文档，删除由用户随后执行。

Zelos实现提交为 `998869784dca4a442e2b38cafc62b7352a0ec2ac`，远端 `main` 与本地一致；XDTerminal同源改动已包含在远端 `777d4cfc6d8b76d291d6cd98af40cfe08b46e110`。提交前 `verify:pi` 通过，常见凭据特征扫描及暂存格式检查通过。个人 `.codex/hooks.json` 保持本地配置。源码使用Pi1.4.0 / pi-code1.5.2、ReCAD/RePDF0.1.0；安装版仍为 `0.1.0-29fb916a7bd0`，其Skill为 `2ee8698d`，源码固定Skill为 `eaeacba2c45430e7df31555fbbdeb3186c587f9c0ec82c9df691439632e792f2`。

两原件位于 `C:/Users/zhouh/Desktop/zelos测试文件`，本轮逐字节SHA256复核一致，共739362字节（约0.71MiB），建议保留用于新任务复测：

| 原件 | 字节 | SHA256 |
| --- | ---: | --- |
| 220kV线路保护测控柜A端子排图.pdf | 312035 | `18be6f3534edc2a4ca2ae8228fe1a0e0ae219a04113460fd523bffe2f727928b` |
| 220kV线路智能组件柜端子排图.pdf | 427327 | `faaf0c6587f2b5c833e745dd79252dc2d2ff4d9fb1aeb13abdcd227fb3dc4c5d` |

清理前的[紧凑评分基线](evidence/2026-11-07-d3-cleanup-baseline.json)共54446字节，保存470行端子清单、70组短接、45项字段样本、18处智能出口参考、评分方法、原报告摘要及最终测量值。参考由模型按干净原图建立，原有“等待人工确认”状态保持；新结果仍须回看原图。原始大图、会话和任务成果继续位于旧日志目录，用户清理后从原件与新隔离任务重新生成。

最终报告 `logs/d3-coverage-repair-drawings-20261106/final-verification.json` 的SHA256为 `cf9db442479729a2cc3bd294202d9dc06acecbf5eaa10fa1946e87f6f12942df`。报告确认执行、同任务恢复、标准发布及XD实际接收/Excel244与226行通过；原图质量仍为待完成。两图编号470/470，保护短接40/40及122/122成员，智能22/30及52/68成员；智能设备23/23、功能11/11、外线0/11、出口位置8/18、去向5/18。最后覆盖轮保护电缆明确标签为8/13，右侧8个物理出口中3个落入参考区域，较前轮的标签覆盖出现回退，已补入TODO。两图结果保留 `needs_review`。

`-X0(AC)`剩余八组为1–2、3–4、5–6、7–8、10–11、12–13、14–15、16–17；原图圆点及连接线复核记录保留于紧凑基线。下一任务先完成这八组与表外线/电缆的共享规则修复，再从原件全新自主识别。固定验收分母为470行、70短接组、35物理出口；定向续跑与从零自主验收分别登记。

2026-11-07清理前只读磁盘清点如下。路径均相对于 `C:/Users/zhouh/Desktop/Zelos`，扫描跳过链接；这是当时文件逻辑大小。所列目录由用户清理，源码测试、夹具、文档、原件及账号/模型配置继续保留。

| 目录 | 大小 | 内容 |
| --- | ---: | --- |
| `logs/` | 3.165GiB，4401文件 | 验收日志、原生会话副本、渲染图、裁片与历轮成果 |
| `release/` | 1.411GiB，129文件 | 安装包、独立能力包及发布中间产物 |
| `apps/web/.qa/` | 0.155GiB，876文件 | Web界面验收数据 |
| `apps/desktop/.stage/` | 3.17MiB，7文件 | 桌面打包暂存残留 |
| `.qa/` | 0.62MiB，20文件 | 项目验收记录 |
| `apps/desktop/.qa/`、`apps/server/.qa/` | 合计6047字节 | 已回收profile后的少量记录 |
| `.tmp/` | 空 | 临时目录 |

以上合计5084057946字节（约4.73GiB）。当前用户TEMP目录内15项 `zelos-*` / `recad-*` / `repdf-*` 共约2.00MiB；本轮查询C盘可用26.54GiB。两条外部Junction `C:/xt2b9d05`、`C:/xtskill` 仍指向旧QA profile，属于目录链接，清理按链接本身处理；旧自动审批拒绝记录沿既有history保留，本轮未执行删除。当前进程清点未发现引用本仓库及对应测试目录的Node、Electron、Python或Zelos测试进程。

新任务恢复入口为 `AGENTS.md` → 当前桌面计划顶部。原件SHA与仓库Skill指纹核对后，按需恢复依赖及源码构建，使用 `pnpm run verify:pi` / 受影响专项核验；涉及Pi改造继续执行 `pnpm run test:pi`。已有可重复入口包括 `scripts/verify-desktop-source.mjs`、`apps/server/test/project-pi-lifecycle.test.mjs`、`apps/server/test/desktop-browser-continuity.test.mjs` 和 `scripts/score-terminal-sample.py`。真实图纸使用“图纸识别→完整识别”、`deepseek-flash`、全权限与独立数据，主/子任务及工具管线继续复用Pi；每轮保存新版本、参考、模型实测与交付摘要，阶段结束回收大体积临时数据。

## 2026-11-05 D0 首次环境、实际安装与个人 Hook 兼容

最终eaeacba2覆盖轮（2026-11-06）于19:30:01Z–19:48:00Z完成，17分58.187秒；470/470编号、保护40/40短接保持，智能18/30→22/30组、44/68→52/68成员，无多余连通分量。新增-X51 2–3、-X61 2–3、-X16 2–3、-2-4ZD 6–7来自已有完整curve_edge；-X0(AC)八组仍缺，独立复看intelligent-middle-all.png确认原图圆点与连接线，原分母保持。设备23/23、功能11/11、外线0/11、智能位置8/18和去向5/18。主任务自主发现保护子任务读取过期观察副本并走自建网络，沿retryOf退回原任务，最终共享merge/export产出并核验。双图真实XD接收与Excel244/226行通过，needs_review与原候选字节保持。

本轮增量96请求、input1942945/output144061/cacheRead48994560、缓存命中96.186%、首文本均值9868.52ms；180工具/6错误、3视觉观察、压缩0，模型价格未配置。标准messages一次定向续跑、人工业务候选修改0，原始自主轮与两次引导修订分别留证。`logs/d3-coverage-repair-drawings-20261106/final-verification.json`关联版本、评分、接收、观测与清理；513归档文件无损压缩后113039281字节（节省252770966字节），57个成果文件与93张观察源图全部核对摘要，早期覆盖图片从Pi原生工具回执按摘要恢复。共用profile d3-drawings-r7McNN已回收，C盘75.66GiB可用。自动审批拒绝移除C:/xt2b9d05、C:/xtskill两个外部junction（仅返回blocked by policy），保留链接并记录回执，未再尝试移除。当前源码eaeacba2，实际安装版仍29fb916a7bd0/2ee8698d。下一步集中剩余原图覆盖和从零自主复测，后续D6–D8按同一桌面计划。

2026-11-06原图续跑更新：61799a67轮于19:05:18Z–19:21:41Z完成，沿原三个ID与Pi会话，主任务自主恢复两子任务、核验并标准发布。保护短接由0/40提升至40/40组、122/122成员，无多余分量；两图编号470/470。智能仍18/30短接、设备23/23、功能11/11、外线0/11，电缆14对象对18物理出口、位置8/18、去向5/18。实际XDTerminal双图接收和Excel回读通过，原始候选字节保持needs_review。新增98模型请求、input1653776/output149488/cacheRead39783680、缓存命中96.009%、首文本均值9565.14ms；195工具/15错误、13视觉观察、压缩0。通过标准messages一次定向续跑，人工业务候选修改0；初始自主运行另存。证据`logs/d3-review-repair-drawings-20261106/`：comparison、source-recheck、xd-receiver-report、56成果文件及89张按摘要归档原图；1张早期裁片的覆盖情况原样保留，随后从Pi原生工具回执按摘要恢复，见visual-evidence-recovery。

进一步直接观察-X16的2–3短接，并核对原生路径object_index6624：该复合路径包含12段，外框跨越多行；临时检测脚本以整路径长度过滤，漏掉其中短线。现有prepare_connection_views已在vector-geometry保留正确curve_edge，原始lines子集则无对应项。只读证据`compound-geometry-audit.json`，业务候选保持原样。沿XDTerminal权威Skill补完整线段复用、空jumper独立发现、表外字段覆盖及物理出口清点指引，复用现有脚本与Pi流程；58文件648244字节、eaeacba2…632e792f2。源码构建/版本边界及3项场景消费者通过，`logs/d3-coverage-{build,consumers}-20261106.log`；同原ID/会话覆盖返工开始，`logs/d3-coverage-repair-drawings-20261106/`，最终质量及清理待回填。

按用户“按照计划进行，不要问我了”持续推进桌面主线。空白个人目录、移除RECAD_PYTHON并隐藏系统Python后复现独立ReCAD首次启动失败。沿既有能力下载、SHA256、缓存锁和解包路径，在独立CAD资源包内准备CPython3.12.10、PyMuPDF1.28.2和fonttools4.65.0，运行公开setup并通过公开--python参数交给zelos-recad0.1.0。显式调用方Python优先，基础程序继续按需加载独立包。

真实能力验收覆盖四路离线复用、隐藏系统Python、解释器损坏后恢复、PDF/DXF渲染、PNG及导出字节核对和关闭MCP后的作业恢复。ReCAD归档79410386字节（75.73MiB）、展开193472225字节/4491文件；RePDF12561586字节。证据为 `logs/d0-cold-recad-before-20261105.json`、`logs/d0-cold-document-capabilities-20261105.json`，专项暂存已清理；发布相关19/19通过。

内部基础安装器基线 `0.1.0-88efaaee2811` 实际安装到 `%LOCALAPPDATA%/Programs/Zelos`，171683949字节（163.73MiB），SHA256 `adc5a24806015d0a310d4cca2c4f8068618db921cc1115f4f75f2626af0267db`，未签名内部测试状态；展开667356944字节、27019文件逐项哈希通过。真实GUI观察首页、关于与扩展中心，桌面/服务/Web构建号一致，正常退出与后端回收通过，证据 `logs/d0-installed-ui-20261105.json` 及同名前缀截图。完整安装19项通过，包括五类能力导入、中英文OCR与DWG/PDF、隐藏Node/npm后的插件安装、真实Pi读写/Skill/文档任务、客户端模式、目录撤权和立即重启后的账号/文件/任务保留。`logs/d0-installed-desktop-20261105.json`保存测试结果和已清理profile。

首轮安装任务发现个人Claude配置的statusMessage、615秒timeout及新增事件被宿主严格Schema拒绝。原始失败和只读诊断保留。首次环境夹具随后使用accounts作用域隔离服务资源，Node执行器隔离个人目录，Electron保留Windows环境；覆盖USERPROFILE的启动实验记录在 `logs/d0-electron-environment-20261105.json`。

Hook源码修复复用固定pi-code的匹配/决策/模型runner和超时函数，补状态说明与字段路径诊断；Notification沿主任务完成时机记录idle_prompt，StopFailure在最终模型错误时记录一次，观察输出保持原任务结论。Elicitation配置完整保留并诊断待接入，MCP初始化能力和交互决策入口按当前实际合同处理。[Hook合同](../design/hooks.md#个人-claude-配置兼容2026-11-05)明确触发时机与后台期限。隔离专项首轮15项通过，包括真实CLI→MCP→脚本及模型失败回执。真实个人11项配置只读发现通过、原文件字节保持、执行次数0，见 `logs/d0-hooks-personal-20261105.json`。完整Pi回归及最终安装版本正在接续，当前安装器仍对应上述基线。

完整Pi226/226通过（608.71秒），最终Hook专项15/15（31.87秒）、发布相关19/19通过，日志 `logs/d0-hooks-pi-20261105.log`、`logs/d0-hooks-final-20261105.log`、`logs/d0-hooks-release-tests-20261105.log`。安装重建发现Typora进程持有旧展开目录default_app.asar；Windows Restart Manager返回PID24120。旧目录可移动内容保存到release/locked-win-unpacked-20261105，原路径剩被占用文件；沿release下独立候选目录继续打包。打包脚本增加显式输出/输入目录并限制到release中，安装清单仍对实际展开载荷核对。

Linux验收补充两个服务账号、独立模型、Token调用、实际文件成果、跨账号隔离与重启持久化探针；普通后端测试沿本机进程。容器交付将使用独立临时数据卷并在finally回收。下一动作与最终结果继续更新[桌面计划](../exec-plans/active/desktop-continuity.md)，其后承接两原件deepseek-flash质量复测及D5四路恢复。当前保留全部既有工作区改动，未提交或push。

Hook候选包 `0.1.0-4e53abfeaba5` 首次覆盖安装失败，旧卸载器退出2，GUI提示“Failed to uninstall old application files”。旧程序恢复，安装版本仍为88efaaee2811。诊断27045文件、67条长路径、独占读取未发现文件锁；同版本NSIS最小实验复现314字符路径目录判定/移动失败，扩展路径后通过，证据 `logs/d0-upgrade-failure-diagnostic-20261105.json`、`logs/d0-nsis-path-probe-20261105.json`。新增固定模板薄转换，升级使用新包卸载器，同时保留原移动/回滚和注册语义。实际NSIS中文深路径、占用回滚、普通删除及发布相关21/21通过，见 `logs/d0-upgrade-regression-20261105.log`。最终重建与实际覆盖安装接续中；成功后核对CLI注册恢复。

完整编译的保护宏先后暴露原工作目录优先和NSIS同名MultiUser模板问题。构建临时覆盖目录保留上游根模板，并用同一准备函数执行小型安装器编译回归；最终22/22通过，见 `logs/d0-upgrade-regression-final-20261105.log`。另一次压缩在发现Web资源尚未同步时主动取消，统一刷新前端/服务/桌面构建身份后重建；失败与取消日志保留。旧locked-win-unpacked副本已回收；win-unpacked及hooks-candidate各留110862字节被占用的default_app.asar，保留用户应用状态。

最终内部包 `0.1.0-b1d4ce81661d` 已从88efaaee2811实际覆盖安装，退出码0；171681950字节（163.73MiB）、SHA256 `c1578becd3494f528d8fddaa70db9c3f00c3e7be0ccc8761a4b41d7697688051`，展开667360073字节/27019文件，逐项大小和哈希通过。CLI注册文件与用户PATH恢复。安装版完整20项通过，新增项目Hook的statusMessage、615秒timeout、PreToolUse及Notification真实回执；文档/OCR/MCP、原生Skill、设备目录授权/撤权和重启持久化一并通过。证据 `logs/d0-upgrade-installed-20261105.json`、`logs/d0-hooks-installed-desktop-20261105.json`。真实GUI观察首页及关于，三处构建号一致，Alt+F4退出0、后端关闭、profile清理，见 `logs/d0-hooks-installed-ui-20261105.json`、`logs/d0-hooks-installed-ui-text-20261105.txt`。测试profile均清理，安装器临时目录自动回收；保留一份最终安装器、独立能力资源及已安装程序。当前接续Linux容器交付。

Linux core 容器交付已通过：851203477字节，镜像 `sha256:e9517c58…851f7`，runtimeSource `621083b9…74f6b`。包内Pi/插件/文件工具、生产PostgreSQL68表、Web/认证/A2A正常；两个专用服务账号分别绑定模型配置，实际Pi写文件/读取/完成任务、Token下载、跨账号隔离及重启后模型/任务/成果保留通过。首轮模型夹具使用HTTP触发生产HTTPS检查，改用临时CA和HTTPS模型服务后通过，生产策略保持；首轮失败及最终报告分别为 `logs/d0-core-container-first-20261105.json`、`logs/d0-core-container-20261105.json`。本轮所有core容器/卷已回收。独立文档容器继续验收；已纠正夹具的HTTP工具总数假设和CAD渲染DPI（协议最低300），保留各次失败记录。

两原图验收准备发现Windows资源目录发布偶发EPERM，失败发生在模型任务提交前，见 `logs/d3-installed-drawings-20261105/second-preparation-failure.json`。源码将能力归档/清单/目录/准备记录发布统一到有界、可取消的重命名；旧实现先复现3项缺口，修复后资源专项12/12通过，日志 `logs/d0-resource-lock-{before,after}-20261105.log`。原安装版重试资源导入后成功；新源码尚待进入下一安装构建，当前业务验收沿已安装b1d4ce81661d。另两项验收夹具问题已修：独立空服务home与项目/缓存分开，避免预置文件触发历史布局路径；增量观测改为SQLite只读WAL连接，保留服务独占broker。三次准备失败均未提交模型任务，日志及脱敏报告保留，首个失败profile和后续未使用服务账号profile已清理。

Linux独立文档容器最终通过：ReCAD764468241字节、RePDF468849839字节，固定npm0.1.0及integrity；18773/18774、HTTP分别13/14工具。认证/Origin、DWG/PDF上传、原件SHA、CAD三条LINE及坐标、PNG渲染/下载、客户端重连及服务重启后作业字节一致均已验证。全部本轮容器、卷、网络、builder、三镜像及BuildKit镜像清理完成，保留原有两个镜像。报告 `logs/d0-document-container-20261105.json`、`logs/d0-container-delivery-20261105.json` 明确保存core版本与Windows发布重试后源码版本；资源消费者及构建通过见 `logs/d0-resource-publication-verification-20261105.json`。

安装版两原图运行主任务 `e0b373bb-ddee-4946-a54b-17ff4b0ed55c`，三任务均实际deepseek-flash与58文件资源摘要 `2ee8698d…0aa9f8fc`。实测发现桌面替换云端工具时遗漏view_image，两个子任务收到工具不存在错误后绕行Python裁图。先用真实LocalExecutor及桌面工具目录复现2项失败，随后抽取单一图像工具定义与实现，接通既有设备传输、授权及回执；Windows超过300字符路径、精确像素/90度旋转/坐标回映、重启回放、越界/撤权、取消和视觉开关专项连同原图像回归44/44通过。日志 `logs/d3-view-image-{before,build,after}-20261105.log`；完整Pi与实际安装更新接续中。安装验收脚本增加provider实际图片字节及visual_observation检查，避免仅验证独立图像函数。当前自主基线仍使用b1d4ce81661d，未热替换运行程序；智能柜一次输出容量上限由父任务自行恢复，人工介入仍为0。保护柜已交付244行，初查拓扑边为0；最终质量沿固定470编号/70短接组/35出口评分，保留原始成果及待复核项。

该安装版自主运行于15:32:21 UTC收尾，含准备32分50秒，主子全部completed、项目交付completed、人工介入0。固定原图评分：保护244/244编号、0/40短接；智能226/226编号、8/8名称、30/30短接、68/68成员，设备/功能样本23/23和11/11、外线0/11。保护11个电缆对象缺17个物理出口对应；智能14个电缆对象对18出口的标识/位置/去向评分均0/18。原图直接复看确认保护ZD2–3、9–10与4Q1D1–9短接可见，智能左侧3E-121A至F及去向清晰；记录 `source-recheck.json`。原始候选、9项评分执行、摘要及来源哈希见同目录 `artifact-evidence.json`、`score-execution.json`；参考仍为模型依据原图建立，人工确认待安排。

XDTerminal实际 `receiveProjectPage` 与原Python校验/Excel导出/回读消费这两份未改动v4候选，244/226行均通过，保留needs_review。夹具将桌面MCP已有页资产按哈希冻结到XD输入合同，专业页数读取使用真实RePDF HTTP；本次为成果接收复放，网络A2A提交沿已有独立证据。结果、Excel、逐页接收回执见 `xd-receiver-report.json` 与 `xd-received/`，接收临时服务/目录已清理。

模型观测共349次请求：供应商input1645776、output361641、cacheRead54463872、cacheWrite0；分类逐轮保存system/toolSchema/skillCatalog/skillContent/history/images，首文本/首内容和耗时为宿主计时，原生压缩0次。价格尚未配置，未推算金额；见 `metrics.json`。完整Pi日志226项中225通过、搜索工具因stage已清理跳过1项，随后使用实际安装fd/rg复跑通过，见 `logs/d3-view-image-pi-20261105.log`、`logs/d3-view-image-search-20261105.log`。同源58文件复查通过。资源发布与图像工具候选b902b6fb9625构建中，安装与同输入对照接续。

图像工具及Windows资源发布修复已进入安装版 `0.1.0-b902b6fb9625`：覆盖安装退出0、27020文件逐项大小/SHA通过、CLI注册保留；171666490字节（163.71MiB），安装器SHA256 `a88b298b302a01474126689351b5735d2de9acef4934052a797a792e80ee2d5a`。完整21项安装验收通过，新增真实桌面工具→本机裁剪/90度旋转→Pi→provider图片字节及visual_observation映射；原Hook、文档/OCR/MCP、权限/撤权、退出/重启持久化覆盖。报告 `logs/d3-view-image-installed-20261105.json`、`logs/d3-view-image-installed-verification-20261105.json`，源码指纹及验证总表 `logs/d3-view-image-verification-20261105.json`。三个安装测试profile、stage/service与runtime已清理；新展开候选仅留110862字节被占用default_app.asar，见 `logs/d3-view-image-build-cleanup-20261105.json`。

旧原图profile归档128文件/91041297字节（含压缩原生会话、原始观察/脚本/单页PDF），核对已有成果摘要后清理；见原轮 `cleanup.json`。新版同原件/同模型/同58文件资源已于15:56 UTC开始对照复测，主任务 `6bc0ca7d-db49-4648-90c2-2c5fff793495`，证据 `logs/d3-image-view-drawings-20261105/`。两项安装修复已实测，业务质量继续等待原图对照结果。

2026-11-06接续对照复测：b902b6fb9625实际调用view_image36次，35次成功，一次源图超过2500万像素后模型自行改用局部。保护候选保持244/244编号，短接29/40组、92/122成员，5个额外连通分量；相比前版0/40有改善。直接复看原图确认4Q1D的14–15–15A与16–17之间、19–21/22–24/25–27之间有断口，候选错误合并。17个保护电缆出口匹配仍为0。原候选SHA256013a0312…e48b5b6经XDTerminal实际接收、Excel导出/回读通过，244行，保留needs_review。

智能子任务出现51次codemodule_placeholder及1次code未知工具错误，始终未形成caller-result；25分36秒时验收主动中止，人工介入1，主子最终均cancelled。保留中止前report快照及关闭后只读核对的terminal-state.json；本轮整体自主验收失败。共296次请求、供应商input1569132/output401012/cacheRead42361856，36次图像调用及52次未知工具错误按真实事件留证。单图与完整基线的差异为观察结果；缺失智能评分在comparison.json中保持null。证据集中于 `logs/d3-image-view-drawings-20261105/` 的comparison、source-recheck、tool-diagnosis-final、xd-receiver-report及原生会话；首次准备OCR缺少离线资源同样记录，后续资源准备按实际能力清单完善。

空转修复复用Pi1.4公开turn_end、getToolDefinition/getActiveToolNames：连续3轮均为原生未注册工具错误时提供实际工具目录，6轮仍持续则保存状态并沿既有执行失败/项目恢复衔接；注册工具、混合批次或正常回答重置计数。旧实现两项回归失败，修复后真实Pi完成/恢复专项15/15通过；补充扩展重建、注册工具错误、混合批次、取消和保存失败检查后运行完整Pi回归。生产源改动为agent-tool-recovery及Agent加载/状态薄适配，固定Pi版本和主循环保持。详见[恢复合同](../design/pi-integration.md#未注册工具连续空转恢复)，日志 `logs/d3-tool-recovery-{before,after,build,verify-pi,pi}-20261106.log`；新版安装与真实原图恢复继续接续。

空转修复完整Pi回归230项中229通过、0失败、1项fd/rg因已清理stage跳过；使用已安装executor-tools单独复跑1/1，verify:pi通过。原失败轮归档114文件/15019933字节并校验后清理独立profile，见同目录cleanup.json；原件、原候选和Excel保持。新增安装验收覆盖三轮提示后继续与六轮停止/成果保留两项。下一原图运行会额外导入现有OCR能力资源（48.70MB归档），补全先前可用工具的执行环境，差异写入importedCapabilities；Skill、原图、模型继续固定。

未知工具恢复已进入安装版`0.1.0-29fb916a7bd0`：覆盖升级退出0，27021文件大小/SHA与清单一致，CLI注册保留；完整实际安装23项通过。安装器171687494字节，SHA256 `8c60a89a082e3d739e949470309a9d03258fa01e36ab1e4d7f567fb706196f23`。两项新增验收经过实际桌面执行器与Pi协议，确认第三轮提示后继续、六轮持续失败后保留成果。报告 `logs/d3-tool-recovery-installed-20261106.json`、`logs/d3-tool-recovery-installed-verification-20261106.json`；测试profile、stage和新候选展开目录均回收，见 `logs/d3-tool-recovery-build-cleanup-20261106.json`。

新两原图于2026-11-05T16:51:51Z开始，主任务`3c842838-9bc1-4576-82b3-1c1e6660ff0b`，目录`logs/d3-tool-recovery-drawings-20261106/`。相同原件、deepseek-flash及58文件Skill，额外导入现有OCR包，共13个能力。当前独立profile为`apps/desktop/.qa/d3-drawings-xDCzqI`，自主识别与最终质量验收接续中。同时推进D5真实Pi与5份独立文本输入的四路/排队/恢复/问答/取消协议验收；并发顺序假设已修正，失败子任务恢复超时正在按实际工具回执定位。协议夹具与真实图纸质量分别留证。

D5本机生命周期专项最终3/3通过（64.74秒）：新增真实Pi/受控HTTP供应商/本机执行工作区的5文本输入验收，四个子任务挂起时主协调器仍响应，第五任务排队并自动补位；B经过六轮未知工具失败后由父任务调用spawn_agents恢复，ID、原生会话、输入快照与单次写入结果保持。父子提问/答复/处理确认完成；父取消后两份已完成结果保留，其余三任务取消，晚到消息被拒绝。服务强制终止重启另验证账号、固定资源、文件、Pi历史和不确定副作用保留。日志 `logs/d5-lifecycle-recovery-20261106.log`。新测试`project-pi-lifecycle.test.mjs`已纳入test:pi；源码生产行为沿当前安装版本。

测试诊断曾依次修正并发入队顺序假设、错误的诊断SQL列名，以及恢复调用漏传原inputFiles。实际失败回执为输入清单保护拒绝，见 `logs/d5-pi-lifecycle-receipt-20261106.log`；补齐参数后35.80秒通过，再与重启/恢复专项合跑通过。协议证据使用独立文本输入，真实图纸现有两份；四原件并发质量仍需额外独立原件。

两原图29fb轮最终于2026-11-05T17:22:39Z结束，总计1847658ms，主子全部completed、人工介入0。主任务自主发现保护结果缺少短接网络，沿retryOf/revisionReason恢复同一子任务修订后核验；未知工具恢复本轮触发0次。470/470编号、智能30/30组/68成员、保护6/40组/23/122成员，保护还有3个额外连通分量；前完整基线保护0/40，中止轮29/40，质量波动保持原分母。保护17对象对应17物理出口、13/13明确标签匹配，路径和芯线待核；智能设备23/23、外线0/11、功能0/11，6对象/18出口、位置0/18、去向3/18。4张干净原图直接复核确认4Q1D漏组、4XD断口误合并、智能功能误入left_line及出口坐标偏移；模型复核记录见同目录source-recheck.json，原候选保持。

两份候选由XDTerminal真实receiveProjectPage接收、Python导出Excel并回读通过，226/244行，needs_review，输入候选字节保持。此为成果接收复放，完整A2A提交沿独立证据。325次模型请求，供应商input1787212/output362593/cacheRead50858240，缓存命中96.605%，首文本平均6879.4ms，压缩0次；626次工具调用、46次错误、46次visual_observation。view_image仅1次且像素超限，其余观察包括原生read图像。来源为`logs/d3-tool-recovery-drawings-20261106/{report,comparison,metrics,xd-receiver-report}.json`。归档105文件/14146921字节并校验后回收独立profile；harness、原生会话和根目录临时脚本均已留证，cleanup.json记录路径与摘要。

D6实际调用Pi公开session.compact，对同一保护柜原生会话的独立副本比较keepRecentTokens=20000/40000。SDK上下文266863分别降至37049/58155，缩减86.12%/78.21%，摘要30.80/35.69秒；关闭活动工具后6项事实回忆两组均通过，工具执行0。源会话、成果保持，临时目录已回收。第二组摘要复用了供应商缓存，顺序影响用量；生产默认保留20k，完整任务继续执行对照待验。报告`logs/d6-native-compaction-20261106/report.json`，方法与后续条件写入[Pi压缩专题](../design/pi-integration.md#真实会话压缩保留量实验2026-11-06)。

原图暴露的确定性合同问题已从XDTerminal权威源修复：connection_network生成的review_queue路径使用真实数组索引，端子排/行/continuation节点的业务ID继续保留。旧实现两项路径断言失败，三项新增回归中的初始continuation夹具端点假设单独修正。Python84/84、Zelos场景/发现/交付4/4通过，同源58文件634837字节，摘要0c61f47d…fac4bb；日志`logs/d3-review-pointer-*-20261106.log`。此修复在原图29fb轮结束后进入源码，该轮安装版Skill仍为2ee8698d…0aa9f8fc。

随后补强共享MCP取证：import_mcp_pages在manifest绑定PDF、证据路径及SHA256，prepare_connection_views自动验证并离线读取。两项新增检查先在旧版失败；实际MCP回归进一步发现prepare的证据geometryIncluded=false，完整几何需沿现有page_evidence工具获取，且矩形四边原先未导出。现支持可选geometry作业回执、同原件/页码/字节验证、完整几何标志检查及rect_edge/源边索引；领域识别继续由原图视觉判断。真实PDF/MCP回归验证独立绘制矩形的4条边、离线读取及损坏拒绝；CAD夹具经核对只有1个TEXT实体，零几何为该夹具的合法结果。早期CAD环境选错Python缺少PyMuPDF，改用独立ReCAD现有解释器；失败与修正日志分别保存。最终真实双MCP链路4/4通过，日志`logs/d3-native-evidence-mcp-verified-20261106.log`。当前58文件641311字节，摘要77f678b4…3f6811；完整原图复测使用源码桌面及该固定Skill接续。

D7真实Electron新增组合验收复现四处问题：同源iframe观察遗漏、Shadow DOM更新后旧观察仍有效、跨进程frame缺少独立CDP会话，以及父层遮挡导致点击错误对象。BrowserCdp通过Electron公开debugger的iframe target自动连接、sessionId元素身份、逐frame隔离世界观察和ShadowRoot监听修复；点击用CDP四边形映射跨进程坐标，并逐层检查命中。支持跨域两层frame及CSS缩放/旋转，未读取的frame通过unavailableFrames留证。Pi公开工具与调用链保持。

完整`test:browser`25/25通过，最终frame去重调整专项7/7通过；包括真实Pi→HTTP→设备→Electron→持久事件、实际Vue侧栏折叠/接管/刷新、原生输入/下载、测试HttpOnly登录跨进程重启和账号隔离。20轮四页创建/释放每轮页面数归零，约15秒连续循环；另启动每轮间隔30秒的十分钟采样。实际侧栏截图已查看，表单保留、两个标签和接管状态可见。日志`logs/d7-browser-{continuity-before,cross-before,complete,final}-20261106.log`，证据`logs/d7-browser-continuity-20261106/`；较长采样在`logs/d7-browser-soak-20261106/`接续。真实业务网站与复杂编辑器待验，源码修复尚未进入29fb安装版。

D7扩展采样最终7/7通过（618.84秒）：20轮各4页、每轮间隔30秒，清理后的页面数全部0、宿主诊断进程数保持4；工作集336.46–342.99MiB，首次336.46、最终341.61MiB。原始采样与日志在`logs/d7-browser-soak-20261106/`及`logs/d7-browser-soak-20261106.log`。共享Skill最终105项Python、真实双MCP/场景/交付7项通过，同源校验通过；源码指纹和分组验证集中`logs/d3-d7-verification-20261106.json`。源码原图轮的主任务已自主读取干净裁片，发现电缆编号使用引线号、去向遗漏与已观察芯线未入网，沿两个原ID/会话发起定向返工；其最终业务评分与接收继续跟进。

77f678b4源码原图轮最终运行47分1.202秒，486请求，input2378263/output580051/cacheRead95994752，缓存命中97.5824%，首文本平均7164.73ms；800工具/78错误、68次view_image/2错误、77视觉观察、原生压缩0。两子任务completed；主任务交付阶段反复遇到源码核验摘要硬编码.js和文档worker缺少源码加载器，验收为宿主修复中止一次。旧实现2项真实复现失败；caller verifier按实际.ts/.js树读取摘要，文档线程在源码模式自行注册tsx，编译模式保持独立execArgv。源码/编译交付与Word、Excel、PPT、PDF、OCR回归11/11，build和Pi版本边界通过。新增`desktop-source-delivery.test.mjs`由既有test:desktop通配收录。

修复后通过普通resume/steer接口恢复原项目，测试会话仅在已停机的独立数据目录创建，用户账号与密码保持。18:49:05Z–18:51:46Z，161137ms、新增13次模型请求，主子全部completed，三个ID与原生session_path逐一一致；逐图核验、标准发布和汇总Excel实际生成/回读通过，两原候选SHA保持。恢复增量input63437/output15743/cacheRead4045312，单独计量，累计事件继续保留完整历史。原轮与恢复分别在`logs/d3-source-evidence-drawings-20261106/`、`logs/d3-source-recovery-drawings-20261106/`，启动源码指纹分别c83c46a4…afa71d和50ca81d2…01fc10。

独立评分沿470编号/70短接/35物理出口分母：编号470/470，保护短接0/40、智能18/30；智能设备23/23、功能11/11、外线0/11，14电缆对象/18出口、坐标8/18、去向5/18；保护17电缆对象、明确标签8/13。两张干净原图直接复核，保护ZD的2–3/9–10和4Q1D的1–9/11–12/14–15–15A均有可见连续线，行内已保存122条jumper观察，最终网络却有0条jumper边。智能26条边覆盖18组，另外12组继续待观察。原候选保持needs_review，详见source-recheck.json和各独立评分文件。

旧门禁下两份候选经真实XD接收/Excel244及226行回读通过。验收脚本最初将准备目录固定为work/source，保护实际为work/source-001；改为按原件身份查找唯一prepared-project后复验通过，初次失败回执保留。随后共享语义审计发现：merge端的拓扑复核记录未传播到字段/行/排/页；直接草稿的导出/接收重算拓扑时还丢弃了reviews。新增6项旧版失败复现；把JSON Pointer解析集中到terminal_common，共用topology_review_state派生状态要求，合并端只传播状态和证据、导出/组装/接收只读核验。上层继承原因复用最细字段的开放项，网络独立问题沿network→result_status传播。保留未解决项的成果仍可needs_review交付，原图业务值和边保持。

相关Python89/89、实际MCP/场景/源码交付13/13通过，合并到真实Excel的回归确认短接值保留、行显示需复核、原始响应字节保持。当前XD实际接收准确拒收旧保护候选缺失的短接复核记录，380条完整诊断保留；智能候选在新门禁下单独接收/Excel通过。共享58文件645697字节，摘要61799a67…4e99a25，同源检查通过，拓扑提示增加已有jumper逐组核对和断口检查；运行中的旧任务版本分别留证。定向返工在`logs/d3-review-repair-drawings-20261106/`，沿原主子任务、当前场景和资源选择重新验证与修订，明确记录为升级后的续跑；最终评分、接收和profile/junction回收继续跟进。

## 2026-11-05 D0 数字化插件复用已发布文档引擎

按用户“继续继续”接续主线任务2，将数字化插件的私有ReCAD worker和PDF输入处理迁到固定 `zelos-recad/zelos-repdf@0.1.0`。交互式工具继续由Pi MCP会话动态发现；确定性业务调用公开 `/runtime` worker和CAD `/bundle`，共享REST/MCP专业引擎，宿主沿既有SkillRuntime快照、租约、取消、哈希及不可变回执。CAD打印/回读、PDF页数/300 DPI灰度图/独立逐页重验完成替换；DXF/MCDESIGN重建、符号库、拓扑和视觉配准合同保留。`doctor` 执行真实包探针，返回ReCAD能力30与RePDF MuPDF.js1.28.1。规则见[数字化场景](../design/xdtrace-digitization-scene.md#当前运行方式)及[打包方案](../design/packaging.md#新文档资源迁移的交付合同2026-11-05)。

新增数字化私有npm锁，Python/npm准备缓存按锁摘要判断；运行资源索引及Docker上下文排除旧recad目录。真实CAD worker的输入/中间副本随调用回收，保留成果和作业回执。递归清理 `runtime/recad`、`vendor`、`scripts` 被自动审批以blocked by policy拒绝，源目录继续保留，退出发行装配。该拒绝及路径记录于 `logs/d0-digitize-retired-20261105.json`。

最终本机专项22项通过：宿主整份PDF、可信回执、幂等/篡改与取消恢复6项；既有交付/几何核验13项；独立PDF旋转/坐标像素/错页、CAD GROUP/端子/原生INSERT回读及打印分块3项。两页图形来自独立构造的PDF，CAD由ezdxf与既有交换夹具生成，专业回读与业务比较分别执行。入口 `pnpm run test:digitization`；日志 `logs/d0-digitize-integration-final-20261105.log`。

实际独立能力包通过离线导入、四个并发缓存消费者、LocalExecutor安装/运行、完整PDF与宿主回执、执行器重启复用；最终224051324字节（213.67MiB），展开635924665字节（606.47MiB），18508文件。源码摘要 `280f3a5d3be15d8a81c3854fff8f4e03d105804850371ec0f559ffdd652777e0`，归档SHA256 `3be561cd053663d00e274d9db2db11126775b2679086df80e2b6f065ecb089b1`。两次验证产生的归档、展开缓存及临时工作区均已清理；最终标准build恢复源码型dist并回收测试用私有依赖。详细证据为 `logs/d0-digitize-package-verification-20261105.json`。

同源收尾首次检查发现XDTerminal单文件变化：`CADDocument.scene`新增可选single_page参数。沿权威导出器同步并复查，58文件/634751字节，摘要 `2ee8698dc9b8e6fc123c34e250e3e863d51a7fb2324b7e93e73fe0f50aa9f8fc`。固定ReCAD0.1.0的默认scene合同继续使用；可选sheetMode等待独立包升级后接通。失败、同步及重验日志分别保留。Pi边界检查通过，完整Pi226项沿上一轮未改SDK/Agent模块的有效证据；本轮场景/MCP与桌面清单消费者12项通过，结果及工作区指纹集中于 `logs/d0-digitize-verification-20261105.json`。

后续：基础安装器GUI、首次环境和实际Linux容器；固定有效任务配置，以deepseek-flash对两原件复测，承接原分母质量、XDTerminal接收/Excel与四路恢复。当前数字化验收使用本机真实协议/专业引擎与合成业务夹具，模型视觉准确率按后续原图流程记录。未提交或push。

## 2026-11-05 D0 显式交付核验与独立 HTTP 部署

按用户“继续继续”接续主线任务2。识别交付沿现有场景/调用方固定 projectDelivery，移除 terminal-strip 默认 Python verifier 及 CAD bridge；通用请求/报告 Schema 独立为 delivery-verification，数字化沿原 SkillRuntime 和宿主回执核验。桌面/CLI 环境注入、旧 builtin 注册、旧 Skill 打包及旧真实识别脚本入口同步退出，增量构建清理旧 dist，安装清单检查新文档入口并拒绝旧资源。旧 Skill 的业务评分和算法源码及既有未提交改动保留。当前规则已回写[核验合同](../design/project-output.md#核验入口与合同选择)、[Agent 架构](../design/agent-architecture.md)、[CAD读取](../design/cad-mcp-migration.md)与[打包合同](../design/packaging.md)。

真实迁移回归发现两项运行缺口并修复：来源清单的 document(kind/pageCount) 未声明于标准交付 Schema，阻止新场景 JSON/ZIP/磁盘导出；CLI RuntimeModule 缺少 ServiceResources provider，阻止启动。项目集成测试改为当前声明合同和真实受控文件读取，继续验证原件/来源范围、账号归属、固定文件版本、失败撤销、父摘要刷新、晚到验收及执行 epoch。业务模型声明的对照算法继续独立回归，当前通用封装保留 Pi 实际请求来源与 unreported 状态。

HTTP配置复用已发布0.1.0 CLI的 --allowed-host/--allowed-origin，新增可选 compose.documents.yml 和环境模板，提供独立 Token、数据卷、18773/18774、回环端口与健康检查，并纳入部署ZIP。独立、源码叠加和云端叠加配置解析通过；真实两包CLI→Pi动态发现→上传/文档读取，及PDF作业/PNG下载哈希通过。源码专业包、npm版本和Pi传输实现保持原状。首轮HTTP夹具发现Node fetch会按URL派生Host，改用node:http核对代理Host，Pi继续使用标准URL传输。

验证：完整Pi226/226（718.66秒），随后CLI独立模块修复编译及verify:pi通过、真实CLI项目MCP/hook/脚本1/1通过；交付专项21项按首轮有效项与两组复跑收敛，数字化私有Python依赖准备后核验通过。发布/桌面清单16/16，HTTP2/2，Web类型检查与同源58文件/634677字节校验通过。消费者首轮22/26：旧A2A夹具触发默认cloud文档进程并因镜像缺失失败，归档恢复等待其准备；账号停用可选文档连接后A2A/归档10/10本机复跑通过，CLI遗漏单独修复并实测。原首轮日志保留，专业文档路径由新真实stdio/HTTP专项验收。

源码基于cb97e58及既有工作区改动，逐文件摘要、日志、清理与待验收项见 `logs/d0-verifier-verification-20261105.json`。本轮复制的数字化运行依赖已随后续标准构建回收，测试目录由各夹具收尾；未构建安装器或引擎镜像。接续数字化私有ReCAD/PDF资源迁移、首次准备/安装/独立Linux容器、新有效快照和两原件deepseek-flash复测，准确率与D5四路恢复保持原验收分母。

## 2026-11-05 D0 打包入口与新 MCP 真实探针

按用户“继续主线测试任务2”接续 D0。清理 deploy/execution-runtime 的 full Docker 阶段、compose.full、旧 prepare-document-mcp / prepare-cad-windows 和 CI full 构建；package-container、package-image、image:build 及构建参数只接受 core。构建摘要沿实际通用 worker 输入计算。core 容器验收沿 Node/Shell/协议夹具保留文件交换、隔离、取消和恢复；四项 Office/Chromium 容器检查由显式调用方工具环境启用，配置及待实测口径见[镜像合同](../design/container-profiles.md)。

桌面安装探针已从旧 inspect/dwg.* 改为新 MCP 的 tools/list、open_document、inspect/render、job_wait、read_artifact、job_status，沿既有 McpRuntime/Pi 官方客户端执行。安装验收修正五项独立资源导入、Node内置SQLite检查、文档依赖的能力包加载。新增 `pnpm run desktop:verify-documents`，使用实际独立基础依赖树与四个资源包，和安装版复用同一探针、同一输入生成器。

实际验证发现并修复三项问题：OCR 将传递依赖 tesseract.js-core 当成顶层依赖导致 pnpm 布局打包失败，改沿 tesseract.js 锁定依赖链收集；MCP job_wait 单次最大30000ms，探针改为有界分次等待；旧 ACadSharp DWG 样本触发新引擎完整性校验，保留其 DWG_DECODE/诊断回执检查，成功样本取 ReCAD 原创且有 AutoCAD 对照的 leaf.dwg。依据独立生成器核对3条LINE和(3,4)–(13,9)范围；来源、许可、摘要见[夹具说明](../../tests/tooling/fixtures/README.md)。

最终真实探针通过：四路并发资源准备和取消，中英文OCR，PDF/CAD动态工具目录、中文路径、几何/PNG非空内容、图片/导出逐字节核对、重复提交与关闭客户端后的作业恢复，以及旧DWG失败诊断。独立归档为ReCAD45.70MiB、RePDF11.98MiB、OCR46.45MiB、通用文档28.63MiB。ReCAD本轮使用显式测试Python，首次自动准备按安装器后续验证。日志 `logs/d0-desktop-document-probe-20261105.json` 保存资源manifest、工具列表、PNG摘要及回执。

core统一文件打包在Windows本机实际执行，两个角色均排除专业文档引擎与业务Skill，Nest图、native canvas和Pi worker适配加载通过；此结果对应宿主依赖闭包，Linux镜像启动另验。发布34/34、最终相关工具8/8、verify:pi、同源资源58文件校验通过。完整Pi首轮226项中224通过，图片用例在并行打包时触发45秒测试期限，连同父测试计2失败；无打包负载下原Codemode9/9通过（79.64秒，图片子用例23.16秒），生产Pi实现和截止配置保持。两份记录为 `logs/d0-packaging-pi-20261105.log` 与 `logs/d0-codemode-isolated-20261105.log`。

工作区基于 cb97e58 加既有未提交修改；本切片逐文件指纹、全部报告引用、失败诊断和清理状态集中于 `logs/d0-packaging-verification-20261105.json`。两组本轮打包暂存清空，结束时C盘可用约105.26GiB；先前审批拒绝路径保持。接续迁移旧 terminal-strip/CAD bridge 在兼容verifier与数字化插件中的引用，补HTTP受信任origin/Compose，再做基础安装器/独立容器及两原件deepseek-flash识别复测。

## 2026-11-05 D0 同源 Skill 按需 Python

按用户“开始下一步”接续桌面计划。Pi继续加载固定Skill并调度工具，宿主复用既有SkillRuntime和能力资源准备；新增resources声明运行依赖，MCP工具继续由tools/list动态发现。

XDTerminal exporter 生成运行索引和manifest，同源包58文件/634677字节，摘要 `d5aa4c06d0a155afca5345b224cc34a5dbf048d781c8556a907738b517172d45`。维护脚本从原pyproject/uv.lock提取三项基础业务依赖及闭包，固定Python.org CPython3.12.10和PyPI wheels。宿主登记嵌入清单后沿同一prepareCapability流程下载、校验、共享、解包和修复；Skill prepare核对版本/import并返回运行配置。现有run.mjs新增--runtime，调用方--python入口保持。构建保留权威字节，能力导出保持与在线准备相同摘要。

实际安装固定Skill后，首用在本机网络约13秒；10个归档共18,857,655字节（17.98MiB），展开497文件/39,399,891字节（37.57MiB）。断网并发复用、Pillow缓存损坏修复、裁图坐标与重叠、合并、Excel回读、显式调用方Python，以及离线导出→新缓存导入→运行通过。真实RePDF/ReCAD MCP→新Python页面导入和跨进程恢复4项通过。发现隔离模式忽略UTF8环境变量导致错误信息乱码后，加入显式-X utf8并复验。

verify:pi通过，完整Pi226/226（661.23秒）、能力准备/取消/恢复专项10项、Skill资源/离线导出2项、XDTerminal导出包集成1项通过。工作区与上游源码哈希、同源资源、验证日志及清理证据集中在 `logs/d0-python-verification-20261105.json`；详细日志为 `logs/d0-drawing-python-20261105.log`、`logs/d0-python-capability-regression-20261105.log`、`logs/d0-skill-runtime-resources-20261105.log`、`logs/d0-xd-skill-package-20261105.log`、`logs/d0-python-pi-20261105.log`。本轮临时下载、独立包、解包缓存和文档测试目录均回收。先前自动审批拒绝清理的两处目录及原记录保持。

当前受管归档为Windows x64，调用方环境入口适用于其他执行平台。真实模型识别质量、基础安装器及独立容器按D0后续验收；下一动作是旧桥接/verifier/数字化引用清理，以及部署受信任origin和Compose。现行合同见[按需Python](../design/scenario-plugins.md#同源图纸-skill-的-python-环境)。

## 2026-11-05 D0 同源业务资源、通用交付与独立能力包

本轮按用户“既然 MCP 解决了，按照之前计划继续”接续 D0。会话/工具/搜索继续使用固定 Pi1.4.0、pi-code1.5.2；沿既有 MCP 会话、Skill 资源加载和标准项目交付扩展宿主适配。

- MCP 状态按任务会话与连接签名派生稳定目录。引擎负责作业持久化；关闭整个客户端后，新客户端按原 jobId 查询、重放和读取相同图片，其他任务/root 保持隔离。
- XDTerminal 权威资源增加 source 输入路线，导出同一业务指令 builder 的两模式和同一 v4 Schema。Zelos同步43文件/557689字节，来源提交、逐文件 SHA256 和包摘要保存在 scene-library。`--check` 核对权威导出，遇到独立修改先要求合并；绘图场景通过 Pi 原有 Skill 加载实际资源。
- 新 MCP 原件转换→单页 PDF→prepare 导出在 importer 中逐阶段校验，复用 HTTP 的 page manifest、重叠视图、原生文字和 EvidencePage 几何适配。暂存发布成功后保留工作树，失败回收本次暂存。
- 场景插件声明 projectDelivery/deliveryTemplates。原件登记增加完整 document 范围，派发后随来源身份冻结；path 与 fileId 分别沿已有输入通道。桌面 LocalExecutor 与服务端共用通用 verifier，校验原件字节、完整封装范围、业务 Schema 和附件摘要，沿原标准交付归档。原质量分母和真实识别待复测状态保持。

验证：verify:pi通过，完整Pi224/224（594.98秒）；场景/交付专项18/18；真实双引擎MCP文件、图片、导入、篡改拒绝及恢复4/4；XDTerminal Python22项和真实隔离RePDF HTTP7项通过。两份独立插件实际构建→导入→解包→MCP渲染/读图/导出通过：RePDF11.98MiB（解包25.61MiB，2734文件），ReCAD45.70MiB（解包110.54MiB，3985文件）。这些体积对应独立文档能力闭包，基础安装器与引擎按需Python缓存另行记录。

证据集中在 `logs/d0-resource-alignment-verification-20261105.json`、`logs/d0-resource-alignment-pi-20261105.log`、`logs/d0-scene-contract-20261105.log`、`logs/d0-document-workflow-20261105.log`、`logs/d0-document-capabilities-20261105.json`。能力包解包/缓存/构建暂存已由本轮脚本清理；两处异常退出测试目录删除被自动审批以 `blocked by policy` 拒绝，保留 `%TEMP%/zelos-scene-delivery-cQjWMV` 与 `zelos-scene-delivery-WSBh7t`，各898128字节，共约1.71MiB。保持该拒绝记录，后续清理按新授权处理。

下一动作沿[桌面计划](../exec-plans/active/desktop-continuity.md)：新 Skill 按需 Python、旧 terminal-strip/CAD bridge 及发布/构建入口清理、部署受信任origin和Compose，随后基础安装器/独立容器验收与两原件模型复测。D0继续进行，完整安装和业务质量尚待后续实测。

本记录汇总 2026-10-30 至 11-01 的分析、修复与交付，并接续 2026-11-04 独立服务方案与计划整理。数字对应当时版本，后续状态见 [桌面计划](../exec-plans/active/desktop-continuity.md) 和 [平台路线](../exec-plans/active/platform-roadmap.md)。早期源文可从 Git 提交 `cb97e58ebb4574cdf2b5faf41e173b187f16e832` 的 `docs/` 路径追溯。

## desktop

10 月 31 日分析发现重启换端口后的会话恢复、执行器代理、构建身份、大文件下载与关闭窗口行为需要修正。内部包 `0.1.0-20f33d598d70` 已实现相对路由恢复、系统/手动/PAC 代理及 HTTP CONNECT/SOCKS5 回退、共享构建指纹、后台/退出选择、流式下载与 SHA256 校验。21 MiB 下载、取消和错误哈希有实测；38 项桌面、190 项 Web、29 项发布测试为当时结果。

Windows PowerShell 深层递归复制与 NSIS ZIP 解压曾失败。升级改用同父目录整体保留旧安装、独立 7-Zip 解压、隐藏辅助进程准备及失败回退；安装清单验证 46,561 文件，安装版功能 18 项通过。内部测试包采用当时的未签名策略，正式发布签名要求见 [打包合同](../design/packaging.md)。

## packaging

同日优化包 `0.1.0-67890d707295` 的安装器从 643.99 MiB 降至 485.41 MiB，清单载荷从 1,252.80 MiB 降至 1,194.51 MiB，文件从 46,561 降至 31,325；39 项桌面、30 项发布、展开版和安装版各 18 项验证通过。压缩实验 492.09 MiB/198.8 秒对应相同载荷的 7z/LZMA2 实验，和最终安装器分别记录。

11 月 1 日体积审计分别统计安装器压缩归因、文件清单和 Docker 报告值，采用 MiB=1,048,576 bytes。随后 core 镜像实测 Docker Size 811.49 MiB、压缩层192.99 MiB，PostgreSQL 初始化、HTTP/Web、账号路由、重启、Pi/Skill 和成果检查通过。当前精简基础程序与独立插件路线见 [打包](../design/packaging.md)，后续按需能力与发布网络验收留在活动计划。

## executor

本机执行层增加 FIFO 执行槽和等待上限，满载返回 EXECUTOR_BUSY；排队取消及时移除，绝对截止从进入调度开始计算，退出和回执保存完成后释放执行槽。关闭执行器统一清理并停止新调用。避免重复占槽、丢失取消和重启后回执冲突的行为由工具及执行器回归维护，合同见 [详细架构](../design/agent-architecture.md)。

## pi

10 月 31 日从 Pi1.3.0 升至1.4.0，pi-code继续使用已接入的1.5.2；对照 SDK 源码 `44d9fb5f6e553c425def5dcd7a61e904dd6d7794`、v1.4.0 标签与实际发布包。保持完整 AgentSession 主链及公开 API→官方扩展→薄适配→登记内部接口的复用顺序，内部合同为当时19模块/四组成员。

升级修复冷恢复工具停用状态、split-turn摘要指令、telemetry进程传输及摘要OAuth认证重入。之后通过公开 createModels/lazyStream 观察实际请求，原始账号认证、路由、参数和取消继续由 ModelRuntime 执行；请求观测与账务分别保存，防止重复入账。系统/schema/技能/历史/图片开销、原生压缩参数与结果、跨任务公平准入及统一能力目录沿公开 SDK 接入。真实长任务成本、吞吐及故障组合仍按平台计划验收。

PI-Desktop v0.21.0/`d2c9fc44087f24260521c66530c4f92c04790105` 的 Rust宿主+Node能力层用于源码对照；Zelos保留TypeScript服务、原生Pi会话、账号任务权限和A2A合同。当前实现与后续取舍见 [Pi接入](../design/pi-integration.md)。

## workspace

插件视图通过 Pi公开工具、命令、事件与生命周期进入 plugin-bridge，再由 WorkspaceViews核对来源、资源权限、任务/run/generation及回执。会话目录绑定 AgentSession并保留连续轮次声明；注册失败回滚，历史回放保持静默，旧generation清理保留新目录。P0–P5按 [已完成计划](../exec-plans/completed/2026-10-31-plugin-workspace.md) 交付。

当时最终 Pi146项、Web199项、定向后端9项、本机HTTP2项、发行包插件1项、浏览器夹具8项、展开版及安装版各18项通过，组间存在重叠。中间一轮测试读取旧dist，冻结源码重建后完成最终回归。内部包 `0.1.0-ea42152bba0e` 安装清单核验31,349文件。

浏览器借鉴 Electron Main持有真实页面、稳定tab身份、后台承载和CDP观察操作；页面执行与面板选择分别管理。保留账号任务权限、接管租约、观察版本和持久回执。真实网站登录、复杂页面及长期资源回收沿 [浏览器合同](../design/browser-workspace.md) 和当前计划推进。

## scenes

11月1日交付静态场景贡献、on-demand激活、固定插件revision恢复、独立能力及按需运行环境。四路调用共用准备，订阅取消独立，最后订阅退出停止；跨进程锁、缓存校验、重试与原子发布有回归。HTTP→Pi→插件worker→DeviceExecution→LocalExecutor实测产生proof.txt，并覆盖更新失败、旧任务恢复及账号隔离。

构建 `0.1.0-da47ba7fd066` 核验31,352文件、18项桌面运行及5项交付组合。浏览器截图接口超时，该轮采用真实组件DOM操作与页面快照。正式资源托管后的首次下载、断网更新和真实图纸四路长任务仍需相应验收，见 [场景计划](../exec-plans/completed/2026-11-01-scenario-plugins.md)。

## service

10月30日离线包 `zelos-app-offline-0.1.0-linux-amd64-20261030.zip` 大小376,677,707B，SHA256 `9f545b369781c89543ce26c1d695c300fba088e71c1a3288ebad2f9033b96f9b`。隔离部署、HTTPS/WSS/SSE、重建持久化及损坏包拒绝通过。后续按用户安排关闭本机测试服务、清理容器镜像，保留业务卷、配置和交付包。

真实图纸接入曾因旧drawings场景及terminal-strip加载失败而人工修复重提；草稿由接收端校验并确定性生成Excel、回读后形成正式结果。11项协议回归覆盖去重、答复、重启、取消、哈希和Schema；真实抽样连接22/22通过，全量接线及短接拓扑仍保留核对范围。人工选图、修复及续跑按联调介入记录，当前独立服务路线见 [部署设计](../design/xdterminal-service-deployment.md)。

### 2026-11-04 独立服务方案与计划整理

用户确认 XDTerminal、XDTrace 各使用专用账号和服务 Token，模型/资源分别配置，并认可现有文件分析与 HTTP 传输。源码核对覆盖 Zelos `cb97e58`、XDTerminal `e1fe3b5` 及已有工作区修改；当前 XDTerminal v2 由业务侧准备图像/文字，经 HTTP 上传到 Zelos，以 fileIds 提交任务，下载草稿和布局后本地核验并生成 Excel。两侧存储可独立部署，Zelos 内部执行环境挂载任务卷。

两仓库核对阶段执行 XDTerminal 客户端与 worker 单元回归 8 项通过，覆盖下载校验、响应丢失、重启、问题答复、取消与上传缓存。后续文档整理沿用这份证据，更新 [服务方案](../design/xdterminal-service-deployment.md)、[SVC/INT/ACC 实施 TODO](../exec-plans/active/platform-roadmap.md#独立服务接入实施顺序) 及架构/协作导航；完成内容与链接回读。本次交付为文档与计划，账号创建、命名模型配置、调用方资源绑定和详细活动接口保持待实施状态，真实模型及跨服务器容器联调待后续验收。

### 2026-11-04 SVC-01 服务账号管理

用户要求按顺序开始实施。基线 `cb97e58` 加既有工作区修改；新增离线 `service:accounts ensure/list/issue/revoke`，复用密码哈希、默认工作区与 A2AAuth，稳定服务名映射独立保存。凭证文件排他写入并持久化，事务失败保留可核对语义；普通注册和邮件规则保持原路径。新增 SQLite 两个已知版本的增量升级及旧备份兼容，恢复后凭证继续按既有规则全部撤销。

验证：TypeScript 编译通过；`service-accounts.test.mjs` 与 `sqlite-catalog-upgrade.test.mjs` 合计 5 项通过，包含真实 CLI、HTTP 账号模型隔离、A2A 任务/文件隔离、初始化/签发失败回滚、并发幂等、平滑轮换、撤销、重启和备份重签。模型执行使用本地协议夹具，实际供应商与图纸识别待 ACC。日志 `logs/service-accounts-final-20261104.log`。旧备份定向回归 `node --test --test-name-pattern='backup preserves account sources' apps/server/test/account-packages.test.mjs` 1 项通过，日志 `logs/service-accounts-backup-20261104.log`。

首次回归共 41 项，其中 32 项通过，9 项失败；日志 `logs/service-accounts-20261104.log`。A2A 10 子项、邮件认证 13 子项与原密码兼容通过。旧插件包全文件测试误触默认 Docker 路径，因镜像缺失导致插件用例失败；后续收敛到本机相关用例。另发现新增表的旧备份恢复白名单遗漏，已修复并用上述定向回归验证。测试临时目录均由测试清理；原有工作区修改保留。下一切片 SVC-02 沿 Pi 公开 ModelRuntime、CredentialStore 和模型目录补充宿主配置版本绑定。

### 2026-11-04 SVC-02 模型配置与任务版本

已核对安装的 Pi 1.4.0 公开 ModelRuntime、CredentialStore、原生 provider/模型目录和注册接口；沿用已有 ModelAccounts、模型配置文件及 subtaskModel 优先级。新增 `model_profiles` 保存账号内命名配置、版本和默认标记，管理 API 从当前有效文件/API 设置显式保存配置；CAS 版本冲突返回 409。A2A `modelProfile` 选择配置，`task_model_bindings` 加密保存提交时连接、模型选项、子任务默认及配置版本。现有 A2A 默认模型也在提交时绑定；普通会话选择命名默认时同样绑定。已绑定任务在继续、子任务、项目补跑、分支/插件会话操作和重启时沿用配置，A2A 元数据及运行快照记录版本。OAuth 保存账号凭据引用，继续使用 Pi 原生刷新及退出登录语义。

调用链复测使用独立账号、临时数据和 HTTP 模型夹具：同一实例的两账号/三份配置通过真实 Pi ModelRuntime 并发调用，核对 URL、模型 ID 和凭据；覆盖配置更新、文件导入、显式模型选择、父子默认/继承/覆盖、旧任务重启、加密数据与备份恢复。另通过原供应商账号测试验证命名配置下的真实 Agent 运行、OAuth 刷新、退出登录及备份。真实供应商和图纸质量按 ACC 验收。

验证与修正记录：

- 后端 TypeScript 编译及 SQLite catalog `--check` 通过，当前 65 表，已登记三条已知版本增量升级。
- `pnpm run verify:pi` 通过；`pnpm run test:pi` 完整执行 161 项，160 通过，1 项侧栏夹具读取个人 Claude hooks 导致失败。已将夹具 HOME/USERPROFILE 指向临时目录，并保留资源诊断；侧栏两项复测通过。日志 `logs/service-model-test-pi-20261104.log`、`logs/service-workspace-plugin-diagnostic-20261104.log`、`logs/service-model-regression-20261104.log`。
- 扩展相关回归 42 项，36 通过、6 失败（含父用例计数）：命名配置、OAuth、项目协调/补跑、插件会话切换及侧栏均通过；失败集中在历史导出与分享。导出使用未带 session_path 的任务投影重新计算目录，已修复为使用已校验的 snapshot.directory；分享夹具改用统一存储目录。随后历史接口 13/13 通过，日志 `logs/service-history-final-20261104.log`。
- 旧备份增量恢复 1/1 通过，日志 `logs/service-model-backup-20261104.log`。中间模型夹具曾有一次 settings HTTP 500，独立及后续包含文件导入的回归通过，保留 `logs/service-model-final-20261104.log` 原始记录；夹具子任务测试已按项目模式建立父任务。

本轮补丁保持 `cb97e58` 加既有工作区改动的接续方式，测试目录由夹具回收。下一切片为 SVC-03：调用方 Skill/MCP/环境入口的版本化声明、账号授权、任务绑定和生命周期；后续详细活动、跨仓库原件项目与真实识别按原计划顺序推进。

最终服务核心重跑 23/23 通过：`node --test --test-concurrency=1 apps/server/test/service-accounts.test.mjs apps/server/test/model-profiles.test.mjs apps/server/test/model-accounts.test.mjs apps/server/test/sqlite-catalog-upgrade.test.mjs apps/server/test/a2a.test.mjs`，日志 `logs/service-core-accepted-20261104.log`；`pnpm service:accounts --help` 的根脚本入口实际运行通过。最终 Pi 门禁日志 `logs/service-model-verify-pi-final-20261104.log`；25 份实现源码 SHA256、Node/Pi 版本存于 `logs/service-core-workspace-20261104.json`。本轮文档 115 个本地路径/章节引用检查通过，`git diff --check` 通过。SVC-01/02 现标记为实现及本机验证完成，后续接续 SVC-03。

### 2026-11-04 SVC-03 调用方资源配置与任务绑定

用户要求按顺序接续服务接入。沿用 Pi 1.4.0 公开 Skill 加载、ResourceLoader、MCP 扩展及现有执行/取消机制，新增账号范围 `service_resource_profiles` 和任务范围 `task_resource_bindings`。账号 Cookie 管理接口发布资源版本，A2A Token 以 `resources:{name,revision}` 引用；提交事务绑定加密快照，子任务、补跑和会话分支复制原绑定。当前合同和操作示例维护在 [服务接入方案](../design/xdterminal-service-deployment.md#5-工具执行与调用方资源)。

配置固定 Skill 文件、MCP 连接/工具目录、上下文和环境设置，并记录摘要及来源。调用方 MCP 沿用 HTTP/stdio；基础工具执行使用独立任务目录或已登记的同账号云端工作空间。授权在准备和每次执行前检查，整份配置撤销触发取消；准备阶段经过现有权限、hooks 与回执管线。MCP schema 变化、入口失效、配置撤权和基础运行时标识变化均返回可核对状态。普通会话和省略资源字段的 A2A 请求保留原加载路径。

真实本机调用链使用两个账号、独立测试数据、官方 A2A 客户端、实际 Pi AgentSession、HTTP 模型与 MCP/OAuth 夹具。确认资源隔离、旧任务版本、父子继承、环境设置固定、默认权限、目录漂移、连接失败、取消后重试、撤权和重新授权、静态凭据更新、OAuth 刷新、重启和备份恢复。快照密钥保持加密；普通重启保留授权，备份恢复沿原规则撤销 Token、停用 MCP，检查并启用后可继续读取绑定快照。

本轮修正的检查发现：发布用临时 scope 改为有效 UUID；测试按真实 `createApp(true,{headless:true})` 隔离队列；OAuth 刷新使用当前加密授权记录进行 CAS，同时核对任务的授权端点身份；撤权发生在远端工具产生结果之后时保留 `EXECUTION_UNCERTAIN`，由原回执机制接续核对。新增两个表纳入备份顺序、旧备份白名单和 SQLite 四条已知版本增量升级；catalog 现为 67 表。

验证证据：

- 完整 `pnpm run test:pi` 172/172 通过，日志 `logs/service-resources-test-pi-20261104.log`。随后 OAuth/权限/晚到撤权修复按最终源码执行定向回归，下方日志为最终依据。
- 服务账号、模型、A2A、项目补跑、插件会话操作及迁移回归 32/32，日志 `logs/service-resources-service-regression-20261104.log`。
- 最终资源/A2A/MCP OAuth/迁移回归 39/39，见 `logs/service-resources-accepted-20261104.log`；最终原生 codemode、动态 MCP 与场景 Skill 回归 10/10，见 `logs/service-resources-native-final-20261104.log`。
- 旧备份定向 1/1，日志 `logs/service-resources-backup-20261104.log`。TypeScript、catalog `--check` 和 `verify:pi` 通过，Pi 门禁见 `logs/service-resources-verify-pi-final-20261104.log`。

工作区继续基于 `cb97e58` 及既有未提交修改，源码指纹归档至 `logs/service-resources-workspace-20261104.json`。开发使用本机进程与隔离目录，资源/OAuth 新夹具隔离容器恢复钩子；临时目录在 finally 校验路径后回收。调用方真实环境、供应商、实际容器执行与图纸质量保留 ACC/OPS 验收。下一切片 SVC-04 从既有事件、工具回执及观测数据建立按账号授权的详细活动接口。

最终回读核对 27 份源码/测试/脚本指纹与 68 个文档路径/章节链接，`git diff --check` 通过。本轮测试进程及临时目录已退出/回收；Temp 中两份 11 月 1/2 日旧资源目录保留。结束时 C 盘可用约 22.22 GiB。

### 2026-11-04 SVC-04 详细活动与 XDTerminal 时间线

用户要求按既定服务计划继续。沿用 Pi 1.4.0 事件、请求观测和工具回执，在宿主新增 `GET /api/a2a/tasks/:id/activity` 与 `zelos.task-activity.v1`。接口按账号及 A2A 根任务关系授权，包含同协调组子任务；投影工具输入输出摘要、耗时、错误、回执、模型请求分项/缓存/延迟、压缩前后数量和资源版本。完整合同维护于 [服务接入方案](../design/xdterminal-service-deployment.md#svc-04-详细活动与续传)。

`a2a_activity` 只保存原 events 的顺序索引，在根任务行锁下发现尚未登记的已提交事件；支持 PostgreSQL 小编号事件晚提交的可见顺序。事件编号和活动序号均为十进制字符串，分页游标绑定根任务；终态快照继续提供活动入口，晚到回执沿活动历史读取。字段白名单、限长、敏感键与模型/资源/MCP/OAuth 凭据脱敏共同保护投影，原生会话与工具管线保持现有实现。新表已纳入备份及 SQLite 五条已知增量升级，当前 catalog 68 表。

XDTerminal 已接入同 Origin 的 Bearer 活动客户端，worker 将事件转换为既有 `logs/agent-events.jsonl`，`zelos-execution.json` 同时保存 `activityCursor/activityBytes`。先同步日志再推进检查点；重启处理未提交完整行、半行和丢失日志，重试复用原任务及游标。原 `/process/activity` 和前端时间线显示“Zelos 服务”、子任务标识、工具摘要/详情、回执、缓存命中与压缩指标。

联调修复了两项实际发现：Windows 文档锁在加锁前读取被其他进程锁定的字节，导致相同 PDF 并发准备失败；现改为取得锁后初始化，独立双进程回归先复现失败再通过。旧交付夹具将 PNG 尺寸直接用作 PDF 坐标尺寸，渲染器取整后尺寸有差异；夹具现从真实渲染 PDF 建立清单和裁剪，保留严格尺寸校验。活动投影也修正 `error:null` 的处理，成功事件保留正常状态展示。

本轮最终证据：

- 服务端 **38/38**：`a2a-activity`、`a2a-activity-sql`、`sqlite-catalog-upgrade`、`service-resources`、`a2a`，日志 `logs/a2a-activity-accepted-20261104.log`。覆盖实际 Pi AgentSession → HTTP MCP → 持久事件 → 活动 HTTP，账号隔离、脱敏、回执、并发观察者、分页重放、晚到事件、重启/备份及旧库升级。
- PostgreSQL 语法及 bigint 用 PGlite 的 PostgreSQL 引擎实际执行，超过 JavaScript 安全整数的身份保留，205 项分页及晚到旧编号通过。多连接 PostgreSQL 提交竞争的部署实测保留 OPS 验收范围。
- XDTerminal **11/11**：活动客户端/日志、worker 和原活动 API；日志 `logs/xd-activity-accepted-20261104.log`。Windows 文档锁 **1/1**，修复前后见 `logs/xd-document-lock-before-20261104.log`、`logs/xd-document-lock-after-20261104.log`。
- 两端本机 HTTP 与本机 RePDF 8072 交付 **3/3**：上传两份 PDF、并发转换、凭证轮换、XD 重启、活动持久接续、下载哈希、JSON/Excel/图页与复核证据、缺少 layout 的拒收；日志 `logs/xd-activity-integration-20261104.log`。模型执行业务使用确定性 Agent 夹具，真实识别质量继续按 ACC 验收。
- ego-browser 操作当前 `DrawingAgentActivity.vue`，使用上述真实 HTTP 联调保存的 7 条事件，在独立 Vite 页面检查工具详情展开、缓存 50%、首内容 25 ms、压缩 8000→1200、刷新身份一致及无重复；截图/断言 `logs/a2a-activity-ui-20261104.png`、`.json`，原数据 `logs/xd-activity-http-20261104.json`。该数字为夹具数据；实际 SDMS 入口与真实业务留在 ACC。
- TypeScript、catalog `--check`、Pi 门禁和两仓库 `git diff --check` 通过；Pi 门禁见 `logs/a2a-activity-verify-pi-20261104.log`。本轮原生 Pi 主循环未改动，沿用 SVC-03 全量结果并对受影响链路回归。

工作区基线 Zelos `cb97e58`、XDTerminal `e1fe3b5` 加各自既有修改，本轮指纹见 `logs/a2a-activity-workspace-20261104.json`。测试使用本机进程与隔离目录，容器恢复钩子在协议夹具中隔离；自建临时数据已回收，UI 服务已退出；自动审批以 `blocked by policy` 拒绝删除已核对的 `logs/activity-ui-cache`，该 13.3 MiB 缓存保留，C 盘可用约 20.9 GiB。下一切片 SVC-05：核对账号、模型/资源快照、Pi JSONL、活动游标和不确定回执的组合恢复，再继续完整原件项目和真实图纸验收。

### 2026-11-04 SVC-05 持久化与故障恢复组合

按用户“继续、按顺序完善”接续服务端目标，沿用固定 Pi 1.4.0 的 AgentSession、原生历史与工具管线。生产改动集中在 XDTerminal 的活动同步生命周期；新增 Zelos 独立进程故障夹具，复用真实账号、模型/资源快照、SQLite、A2A、Pi 和 HTTP MCP。当前恢复语义统一在 [服务接入方案](../design/xdterminal-service-deployment.md#svc-05-持久化与故障恢复)。

先通过失败回归确认活动连接故障阻塞问题答复、终态缺少晚到回执同步入口，修复记录见 `logs/service-recovery-xd-before-20261104.log` 与 `logs/service-recovery-xd-after-20261104.log`。现运行中的问题/答复继续沿原 taskId 处理，活动错误保留本地记录；终态由时间线按需补取，并发请求合并、权限与尝试身份先行校验、同步持有存储租约，重试/删除/关闭等待观察。进一步复现元数据刷新造成两次并发观察，失败证据 `logs/service-recovery-refresh-before-20261104.log`；现同一尝试保留观察和检查点写入链。

独立 Zelos 进程实际执行两个工具：首个取得完整回执，第二个在 HTTP MCP 已处理且响应挂起时被强制终止。重启后两个服务账号及 Token、模型配置 V1、资源 V1、输入文件 SHA256、消息、Pi JSONL 与工具回执一致；发布的 V2 留给新任务，原 single 任务保持中断并保留待确认回执。同批等待问题保存原 questionId，重启后重复答复仅持久一次，沿真实 Pi 原会话完成。模型和 MCP 响应使用确定性协议夹具，业务识别准确率留在 ACC。

最终证据：

- **Zelos 36/36**：重新编译后执行 `service-recovery.test.mjs`、`agent-durability.test.mjs`、`a2a.test.mjs`、`a2a-activity.test.mjs`，日志 `logs/service-recovery-zelos-accepted-20261104.log`。包含强制进程终止、原生输入/回执、账号隔离、活动游标、普通重启、备份导入及关联新任务；单独强制中断日志 `logs/service-recovery-hard-stop-20261104.log`。
- **XD 与两端 HTTP 21/21**：`zelos-worker`、`zelos-client`、`zelos-activity` 单元测试及 `drawing-activity`、`zelos-a2a`、`zelos-core-delivery` 集成测试；日志 `logs/service-recovery-xd-accepted-20261104.log`。确认活动故障/重启/晚到回执并发去重、元数据刷新、取消与完成竞争、真实 HTTP 下载中断后保留旧产物并原子重下，以及 RePDF 8072、JSON→Excel 回读。
- **真实组件操作**：ego-browser 空间 6 操作当前 `DrawingAgentActivity.vue` / `useDrawingActivity.js`，独立页面模拟活动中断及恢复；7 条历史加 1 条晚到回执，显示“已核对”，关闭时间线后 69 秒请求数仍为 18。证据 `logs/service-recovery-ui/result.json`、`recovered.png`；夹具和操作脚本在同目录。SDMS 宿主及真实业务接续 ACC。
- TypeScript、68 表 catalog `--check`、`verify:pi` 和两仓库 `git diff --check` 通过。Pi 门禁 `logs/service-recovery-verify-pi-20261104.log`；本轮复用原生运行时，未修改 Pi 主循环或内部兼容层。

工作区仍基于 Zelos `cb97e58`、XDTerminal `e1fe3b5` 加既有修改；49 份源码、测试、运行产物及文档指纹见 `logs/service-recovery-workspace-20261104.json`。所有新建服务进程及浏览器空间已退出；最终测试临时目录已回收。早期强制退出后两份残留 Temp 目录 `zelos-service-recovery-q2gtBB`、`zelos-service-recovery-sJ7Wob` 各约 1.99 MiB，自动审批以 `blocked by policy` 拒绝删除，按返回结果保留。原 UI 缓存继续复用，结束时 C 盘可用约 20.56 GiB。

SVC-05 标记为实现及本机验证完成；跨主机 PostgreSQL、容器卷及真实供应商保留 OPS/ACC。下一动作 INT-01：当前 `library-submissions.mjs` 按页构建批次、`zelos-drawing-worker.mjs` 按 job 提交 single；需要按完整原件归组并保存来源/转换哈希与页映射，再接入 Zelos 已有 project 与来源清单能力，沿用 HTTP 文件传输和历史 single 恢复。

### 2026-11-04 INT-01 完整原件输入与调用方项目交付基础

按用户“按顺序继续”接续。XDTerminal 图纸库新增 `xdterminal.project-input.v1`，选中一页仍保存该原件全部转换页/layout、原件/页/证明摘要、版本、libraryPageId 和选择状态；提交前核对实际 conversion 字节和原件/页关系，批次保留全部资产。新增完整原件分组函数，实际 batch/worker 切换留在下一段。修复响应丢失后重试重新读取可变图页的问题，现使用首次冻结的资产引用及文件名，历史无该清单的 submission 沿原路径恢复。

核对项目交付时发现现有端子合同要求服务端交付 Excel，而 XD v2 已在接收端生成/回读 Excel。采用固定的调用方 `projectDelivery` 声明与 `zelos.caller-output.v1`，合同维护在 [项目交付](../design/project-output.md#调用方项目交付)。提交时固定来源、页范围和数据 Schema；宿主沿原来源登记、独立子任务、核验事务、不可变文件、版本化清单和补跑实现。主、子会话继续复用 Pi 1.4.0，宿主派发时自动附上对应原件合同并保存初始消息；整项目完成检查覆盖所有声明来源。

核验读取原件实际字节、Schema 及附件大小/哈希，保存真实核验实现与合同摘要。交付明确记录 caller-declared 范围、schema-and-integrity 验证和 receiver-required 业务验证，人工准确性保持 pending。结果与附件使用原20 MiB文件读取规则，原件快照沿128 MiB输入容量；超过20 MiB的原件已纳入HTTP用例。标准项目 JSON、逐文件、ZIP及磁盘目录继续共用同一索引。

最终证据：

- **44/44 最终专项**：最终 TypeScript 重新编译及 Schema 导出后，在 `apps/server` 执行 `node --import ./test/helpers/no-container-bootstrap.mjs --test --test-concurrency=1 test/caller-delivery.test.mjs test/caller-project.test.mjs test/caller-project-pi.test.mjs test/project-contracts.test.mjs test/project-delivery.test.mjs test/project-output.test.mjs test/project-runs.test.mjs test/agent-coordination-contract.test.mjs test/a2a.test.mjs`；日志 `logs/caller-project-accepted-20261104.log`。Python 使用 XDTerminal 既有 `apps/server/recognition/.venv/Scripts/python.exe`。
- 新的真实 Pi 测试使用本机 HTTP 模型协议夹具，通过生产队列、来源登记、spawn_agents、原生 write、finish_task、宿主 verify_project_delivery 和项目输出完成两原件；其中一份三页、一份两页。验证三份原生 JSONL、工具回执、完成状态及标准成果。协议原件是确定性字节夹具，真实图纸质量继续 ACC。
- HTTP/数据库用例覆盖同内容别名、同名不同原件、漏登记来源、重复提交、错误 Schema、越界/重复附件、在途轮次变化、失败复核失效、重启/定向补跑及大原件快照。旧端子 JSON/Excel 核验、数字化输出、归档、权限及协作回归继续通过。
- **Pi 全量 174/174**：`pnpm run test:pi`，预加载本机测试的无容器启动钩子；日志 `logs/caller-project-test-pi-20261104.log`。其后最后增加合同自动继承、公共路径/Schema 和原件容量处理，受影响路径由上述最终44项重新验证。最终 `verify:pi` 见 `logs/caller-project-verify-pi-20261104.log`，固定 Pi 1.4.0 / pi-code 1.5.2；构建68表catalog检查通过。
- **XD 输入与 RePDF 8/8**：drawing-submissions、drawing-project-input单元及drawing-library集成测试，`REPDF_URL=http://127.0.0.1:8072`；日志 `logs/project-input-library-20261104.log`。包含真实两页PDF选一页仍保留全部转换资产、断线重试冻结、跨项目/版本/证明异常拒收。

工作区仍为 Zelos `cb97e58`、XDTerminal `e1fe3b5` 加既有修改，最终文件指纹见 `logs/caller-project-workspace-20261104.json`。本轮测试使用本机进程和隔离数据，无新增容器、安装器或依赖下载。默认 Python 缺少 openpyxl 的首次旧交付夹具失败后，改用现有 XD 环境通过；清理钩子已提前注册。自动审批以 `blocked by policy` 拒绝删除首次留下的空目录 `%TEMP%/zelos-project-delivery-PJXGb7`，按结果保留。

INT-01 继续实施：XD 远端 worker 尚为逐页 single。下一段按完整原件与同字节别名归组，处理20页业务批次/100附件容量，以新封装承载每页draft/layout，接入project身份与活动持久化、页级接收，并覆盖library/imports/直接PDF入口。随后INT-02处理多问题、部分交付与补跑，ACC-02验证真实供应商和图纸成果。

### 2026-11-04 INT-01 完整原件证据输入包

接续完整原件接入，确认多页图纸的高清视图数量会触及现有100附件限制。采用调用方显式 `inputBundles`、ZIP/清单/文件三级SHA256，以及任务目录中的确定性展开路径；完整原件单独保留，分包仍归原件子任务。长期合同统一在 [完整原件证据输入包](../design/xdterminal-service-deployment.md#完整原件证据输入包)。核对当前Pi公开 `createAgentSession`、`createReadToolDefinition` 后，继续沿现有原生工具和图像读取；宿主仅承担传输、授权与输入准备。

Zelos在任务创建前核对包的账号、引用、归档摘要、清单和容量；执行时流式核对实际展开文件，临时目录全部成功后原子发布。图片按原生read按需读取，任务目录保留展开文件，ZIP沿账号对象存储复用。每次恢复重查已展开文件，报告变化并保留现场；取消/失败回收未发布目录，下一次准备回收中断暂存。子任务仅准备其显式inputFileIds内的包，A2A定向补跑继承声明。

XD新增独立 `prepareZelosProjectInput`：校验原件、全部页PDF和转换证明，按原件SHA256归并别名，保留所有页/布局和各libraryPageId的选择/审核映射；冲突转换版本先报告。Python标准库生成确定性ZIP_STORED，按实际字节预算分包，流式读取与核验，冻结后重复准备复用同一包。现有single准备和worker继续兼容，project准备模块的实际worker接入保留下一切片。

验证与版本：

- **55/55最终专项**：在 `apps/server` 执行 `node --import ./test/helpers/no-container-bootstrap.mjs --test --test-concurrency=1 test/input-bundles.test.mjs test/input-bundles-xdterminal.test.mjs test/caller-delivery.test.mjs test/caller-project.test.mjs test/caller-project-pi.test.mjs test/project-contracts.test.mjs test/project-delivery.test.mjs test/project-output.test.mjs test/project-runs.test.mjs test/agent-coordination-contract.test.mjs test/a2a.test.mjs`，Python使用XD既有venv；日志 `logs/input-bundles-accepted-20261104.log`。覆盖140证据展开与恢复、清单/内容错误、路径/链接、取消中断清理、调用方合同和旧交付。
- **真实Pi协议流程**：生产队列派发两原件，每个子任务有120份文本加一张图像的证据包；原生read实际读取文字和图片，首次请求按路径输入，随后原生write、finish_task、宿主核验及项目发布通过。首次新增测试错误地要求read产生副作用回执，改为核对原生读取次数、真实provider内容和JSONL，最终通过；原有写入/核验回执继续检查。使用本机模型协议夹具，识别质量按ACC另验。
- **跨仓库实际包**：XD现有Python运行时生成145文件ZIP，Zelos校验清单、展开并读回中文内容，摘要一致；清单未携带调用方绝对文件路径。
- **XD20/20**：`zelos-worker`、`zelos-project-input`、`drawing-project-input`、`drawing-submissions`单元及`zelos-core-delivery`集成；日志 `logs/input-bundles-xd-regression-20261104.log`。沿本机RePDF8072、JSON→Excel回读、原single断线/取消/重启/活动恢复；两页同内容别名仅准备一次页证据，保留各自选择并冻结重复包。
- **Python8/8**：`python -m pytest tests/test_input_bundle.py -q`，日志 `logs/input-bundles-python-20261104.log`；覆盖确定性、容量分包、错误路径和冻结包损坏。
- **最新Pi全量174/174**：`pnpm run test:pi`，NODE_OPTIONS预加载本机无容器启动钩子，日志 `logs/input-bundles-test-pi-20261104.log`；`verify:pi`见 `logs/input-bundles-verify-pi-20261104.log`。固定Pi1.4.0 / pi-code1.5.2，TypeScript与68表catalog通过，两仓库diff检查通过。

工作区基线仍为Zelos `cb97e58`、XDTerminal `e1fe3b5`加各自既有修改，文件指纹见 `logs/input-bundles-workspace-20261104.json`。未新增依赖、容器或安装器。首次流式输出测试暴露FileHandle流关闭等待，已使用流自动关闭修复并通过取消/清理回归；中断留下的 `%TEMP%/zelos-input-bundles-epVbVu` 两文件共34,212字节，自动审批以 `blocked by policy` 拒绝删除后保留。最终专项临时目录已回收，测试进程已退出，用户已有RePDF服务保留；检查时C盘可用21.50 GiB。

INT-01继续：把已验证的准备模块接入project worker和上传缓存，固定message/task/context/活动身份，按完整原件组织业务批次，并按sourceId/taskId/fileId/version将每页draft/layout接回现有业务核验。同步处理取消、重试、library/imports/直接PDF；项目页核验调用remote_input需启用project模式。下一阶段INT-02和ACC的完成标准保持原计划。

### 2026-11-04 INT-01 项目 worker 与逐页业务接收

接续用户“继续吧继续吧”。本轮将 XD 图纸库新远端批次接入完整原件 project，复用 Zelos 当前 Pi 1.4.0 / pi-code 1.5.2 的队列、主子会话、原生工具、核验与项目输出。Zelos 运行源码沿上一轮版本，XD 的 single/project 适配共用一个 `zelos-execution-worker.mjs`；持久 message、上传缓存、查询、答复、取消、活动恢复和总并发持续复用。设计正文见 [服务接入合同](../design/xdterminal-service-deployment.md#7-完整原件与版本化交付合同) 与 [XD实现](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行)。

主要变化：

- 图纸库按原件 SHA256 完整归组，20页为参考容量，单原件全部页仍在一个业务批次。手动、自动和单原件重新识别统一支持1000个选中页；修复自动路径每500页切分造成同一完整原件重复项目的问题。
- 项目提交固定 `inputBundles/projectDelivery`，业务输入只携带来源与索引路径。每原件交付所有页的draft/layout；接收器核对来源、子任务、fileId/version/sha256、manifest revision和核验凭证，再执行每页输入、坐标、证据、Excel生成及回读。
- 页Job保存共享run/member/anchor身份，完整执行journal和活动沿anchor尝试目录复用。anchor重试后其余页继续读旧目录，并在同步前核对场站、batch、owner、页尝试；旧single与新project共享并发容量。
- 接收中断继续剩余页；业务校验与审核证据发布失败落在对应页，持久结果反馈到执行器。相同原件全部失败页可共同重试，成功与人工审核成果保留原版本。准备失败的资产尝试标记INTERRUPTED，后续沿真实尝试编号；新的snapshot与descriptor同事务保存。
- 修复实际联调发现的Windows长路径失败、成功页下载链接遗漏，以及UI取消后等待文案残留使重试按钮禁用的问题。界面明确显示“停止整个项目”“重试本原件”和影响范围。

最终验证：

- **33/33组合回归**：在XD根目录设置 `ZELOS_SOURCE=C:/Users/zhouh/Desktop/Zelos`、`REPDF_URL=http://127.0.0.1:8072`，执行 `node --test --test-concurrency=1`，文件为integration下的 `zelos-project-a2a`、`zelos-a2a`、`zelos-project-delivery`、`drawing-activity`，unit下的 `zelos-project-worker`、`zelos-worker`、`drawing-submissions`、`drawing-project-input`、`zelos-project-input`（均`.test.mjs`）。日志 `logs/project-worker-regression-20261104.log`，最终总耗时约101秒。
- **真实跨服务执行**：两份原件、三页PDF、独立服务账号和HTTP上传，经真实Pi主/子会话、read/write、来源登记、spawn/verify/finish、标准manifest下载进入XD业务校验。XD在子任务执行中重启，沿原taskId接续。最终用例分别注入一页坐标尺寸错误和另一页证据发布失败，两页都可同原件重试；新尝试准备中再注入失败，attempt2登记中断，后续第一失败页进入attempt3、第二失败页进入attempt2，三页全部成功。另一原件已审核成果及旧anchor活动保持原版本并可再次重启读取。模型响应为本机协议夹具，实际识别准确率继续ACC。
- **图纸库/RePDF 3/3**：`drawing-library.test.mjs`、`zelos-core-delivery.test.mjs`；日志 `logs/project-worker-library-20261104.log`。覆盖真实转换、冻结选择、来源版本、原件保留及JSON→Excel回读。
- **当前Web构建通过**：最终控件修复后执行 `npm run web:build`，日志 `logs/project-worker-web-build-20261104.log`。两仓库受影响文件 `git diff --check` 通过。
- **真实浏览器组件操作**：ego-browser空间7运行当前源码 `DrawingFile.vue` / `DrawingRemoteControls.vue`，以本机HTTP夹具连续执行重试、问题答复、项目取消、再重试和再次取消；核对questionId、project scope、状态切换，以及取消后重试按钮恢复可用。证据 `logs/project-worker-ui-20261104/result.json`、`controls.png`；可复现服务入口为XD `tools/tests/fixtures/project-controls-server.mjs`。按项目约定先访问SDMS `https://192.168.31.46:5173`，两次连接超时，场站宿主操作仍待复测。

工作区基线仍为Zelos `cb97e58`、XDTerminal `e1fe3b5`加既有修改，当前源码/构建/文档/证据指纹见 `logs/project-worker-workspace-20261104.json`。本轮沿源码、本机进程与隔离数据，无新增依赖、容器或安装器。新建测试目录由清理钩子回收，UI服务及浏览器空间已退出；用户已有RePDF8072继续运行。检查时C盘可用约21.7GiB；此前自动审批拒绝清理的旧目录保持原样。

INT-01继续保留未完成：目录预检imports、直接PDF入口统一projectInput和页Job映射，旧已保存20+1批次的显式恢复回归，以及SDMS场站实操。其后INT-02接多子问题、远端部分交付、rerunProject关联运行及审核版本切换，再进行ACC-02真实deepseek-flash图纸、两账号与四路排队验收。

### 2026-11-04 INT-01 目录预检直接上传与可迁移项目

继续用户目标，完成imports与直接PDF的新远端完整原件入口，复用上一切片的项目worker、原有RePDF/Recad转换、资产服务和业务接收器。Zelos运行源码与Pi版本沿用上一轮；主循环、主子会话、原生工具和交付核验继续由既有Pi集成承担。合同更新在 [服务接入](../design/xdterminal-service-deployment.md) 与 [XD接入设计](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行)。

落地内容：

- 统一转换资产准备：完整原件及全部页PDF/转换证明持久化，选中页映射业务Job。imports首次提交固定入口合同、选择顺序、确认状态和证明摘要；重投保留原batchId，未选页变更也能检出。旧保存提交与20+1分组沿原身份恢复。
- 直接PDF复用转换流水线，多页按原上传序号继承屏柜分配；转换完成后交由同一project worker。成功回收上传/转换暂存，发布中途失败主动清理本次无持有关系的资产。本地执行器继续原流程。
- 泛项目页与图纸库页统一发布审核证据。新建场站按原建档流程归档全部输入和尝试目录，同原件的多页屏柜关系正确汇总。
- 场站包复制映射source/input/conversion资产、图纸库页身份、共享anchor与runId；校验清单覆盖完整页、摘要、页Job和anchor归属。复制后原件、成果和活动可读，重启与再次导出通过。
- 实测发现新场站归档可能抢先移动仍在写入终态journal的目录。执行worker新增存储生命周期钩子，从运行开始持有场站/任务租约直到最终日志和业务事件保存结束；活动同步重载归档后的路径，项目组同步更新anchor与原件路径。

最终证据和实际范围：

- **最终完整项目流程1/1**：`logs/project-intake-project-final-20261104.log`，约168秒。XD根目录设置 `ZELOS_SOURCE=C:/Users/zhouh/Desktop/Zelos`、`REPDF_URL=http://127.0.0.1:8072`，执行 `node --test --test-concurrency=1 apps/server/api/tests/integration/zelos-project-a2a.test.mjs`。真实HTTP、Pi主子会话和原生read/write/spawn/verify/finish、RePDF转换、manifest下载、JSON→Excel及回读均实际运行，模型输出使用本机确定性HTTP夹具。
- 此流程保留上轮两原件三页、页失败/重试和审核保留验证，并增加直接上传、部分页imports、新建场站三条HTTP路径。验证预检重投、删除暂存后全部页证据可读、运行中重启沿原taskId、资产发布失败回收、多页屏柜分配，以及完整项目包复制/重启/再导出。受控暂停最后一次journal写入时，断言原目录仍被租约保护；释放后验证归档、当前活动查询及复制后活动。
- **扩展组合57项通过，1项可选大文件跳过**：`logs/project-intake-accepted-20261104.log`，包含单图/项目worker、imports、图纸库、上传配额、注册、归档、项目包、转换输入及旧20+1恢复。该次合计59项中的项目流程在未归档场站等待校验处失败，随后修正共享测试助手的null场站租约键并由上述最终1/1复验通过。生产归档保护和测试等待均按实际存储键核对，原资产归属断言保留。
- **当前single/活动定向5项通过**：`logs/project-intake-lifecycle-20261104.log` 内drawing-activity两项、zelos-a2a主用例及两个子检查；覆盖最后活动路径重载修改。该文件中的同一项目流程旧等待失败由最终1/1替代。初始43项通过/1项跳过见 `logs/project-intake-regression-20261104.log`；513MiB测试继续按默认条件跳过，日常限额与失败清理已测。
- 项目包安全测试还暴露既有照片任务可见成功早于存储租约释放的夹具竞争，已复用 `waitStationIdle`；缺失完整原件页资产的新增拒收测试通过。受影响源码与测试 `git diff --check` 通过。
- **SDMS实操待复测**：ego-browser空间8两次访问 `https://192.168.31.46:5173`，15秒和30秒均连接超时；记录 `logs/project-intake-browser-20261104/result.json`。空间8保留后续接续。当前切片修改服务入口与持久流程；前端控件源码沿上轮已构建/操作版本。

工作区基线仍为Zelos `cb97e58`、XDTerminal `e1fe3b5`加既有改动，当前源码、测试、文档与证据指纹为 `logs/project-intake-workspace-20261104.json`。沿本机进程、隔离数据和既有Python环境；测试目录由清理钩子回收，保留用户的RePDF8072。无新增容器、安装器或依赖下载，之前审批拒绝删除的目录保持原样。

下一切片INT-02：现有A2A已经按questionId定位同协调组子任务，并提供rerunProject；当前快照只投影一个问题，答复校验仍比对该当前问题。先复用Tasks.answer扩展多个子问题的投影/选择/幂等答复，再接已核验的部分manifest消费、定向关联补跑及成果/审核版本切换。SDMS场站实操和ACC-02真实供应商、真实图纸、两账号与四路验收继续按活动计划推进。

### 2026-11-04 INT-02 多问题与持久答复

按用户顺序推进，完成多子任务问题的服务端投影、XD持久队列与界面选择实现。复用现有 `Tasks.answer`、Pi `ask_user` 工具和原生会话恢复；本轮改动集中在A2A宿主适配与调用方队列，Pi内部及模型循环保持原实现。现行合同见 [多个子任务问题与持久答复](../design/xdterminal-service-deployment.md#多个子任务问题与持久答复)，业务侧见 [XD多问题选择](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行-多问题选择与断线答复)。

主要变化：

- `Task.metadata.questions` 投影当前主任务和同协调组有效直系子任务问题，保留taskTitle/sourceId；首问题兼容原字段。任一问题可独立答复，Tasks.answer的账号事务中再次检查取消与替代关系，保存原有幂等回执。
- XD以固定messageId保存每条待发答复，旧版单个answer原样迁移。先落盘后发送，一条连接失败时继续处理其他问题；WORKING/终态也重放待确认消息，取得已提交回执。明确拒绝按问题保存错误，可修正重交；取消后停止发送。
- 同项目各页共享anchor的问题/答复状态。Vue控件显示来源、支持选择问题、分别保留草稿与发送状态；服务夹具增加三问题与可控拒绝入口，供后续实际操作。

验证与版本：

- **修复前复现**：新 `a2a-questions.test.mjs` 在旧dist上暴露缺少全量投影、非首问题答复被拒绝、替代竞态仍接受答复；日志 `logs/a2a-questions-before-20261104.log`。该失败日志保留复现用途。
- **A2A 16/16**：服务端构建后，`node --import ./test/helpers/no-container-bootstrap.mjs --test test/a2a-questions.test.mjs test/a2a.test.mjs`；日志 `logs/multi-question-a2a-20261104.log`。真实HTTP/官方A2A客户端/数据库覆盖主问题与两子问题、非首条、并发重复、不同答复、跨项目、同协调组过滤、替代/取消竞态、服务重启、终态回执；原单问题、账号隔离、流式和备份回归保持通过。
- **XD 23/23**：根目录 `node --test apps/server/api/tests/unit/zelos-worker.test.mjs apps/server/api/tests/unit/zelos-project-worker.test.mjs apps/server/api/tests/unit/zelos-activity.test.mjs`；日志 `logs/multi-question-xd-20261104.log`。覆盖各页共享、两条持久答复、单条故障隔离、断线重启、终态响应丢失、错误更正、旧journal迁移、取消及既有活动恢复。
- **完整项目1/1**：`ZELOS_SOURCE=C:/Users/zhouh/Desktop/Zelos` 下运行 `node --test apps/server/api/tests/integration/zelos-project-a2a.test.mjs`；日志 `logs/multi-question-project-20261104.log`，约201秒。使用既有XD Python环境与RePDF8072。两原件的真实Pi子会话各调用ask_user；XD在运行及等待问题时分别重启，再从两个图页反序答复，核对各子会话用户消息与唯一question_answer。继续通过原read/write/spawn/verify/finish、manifest、逐页JSON/Excel、业务错误/证据失败/重试/审核保留，以及三入口、归档、项目包复制/重启/再导出。模型响应使用本机HTTP夹具；真实供应商识别质量保留ACC验收。
- **构建通过**：`pnpm --filter @zelos/server run build` 与XD `npm run web:build`，日志分别为 `logs/multi-question-build-20261104.log`、`logs/multi-question-web-build-20261104.log`。固定Pi1.4.0/pi-code1.5.2，边界、版本、TypeScript、68表catalog通过。原Pi174/174保留当时证据，本轮按宿主适配范围执行上述专项。
- **界面操作待验收**：恢复ego-browser空间8返回“task space not found: 8”，空间清单均为用户所有。按技能指南已询问新建验收空间，未操作这些用户空间；本轮未重访SDMS。诊断脚本和结果在 `logs/multi-question-browser-20261104/`。当前Vue源码构建通过，实际多问题切换/草稿保留/逐条错误恢复接续下一轮。

工作区基线Zelos `cb97e58`、XDTerminal `e1fe3b5`加既有修改，源码/产物/文档及日志指纹见 `logs/multi-question-workspace-20261104.json`。本机隔离测试数据随用例回收；用户RePDF8072保留。继续INT-02的部分manifest消费、已有rerunProject关联补跑和成果/审核版本切换；原生goal保持active。

### 2026-11-04 INT-02 部分成果关联补跑与成果版本目录

按用户顺序继续，复用服务端既有终态固定manifest与 `rerunProject`，补齐调用方接收、重试和版本留存。Zelos运行代码与固定Pi沿上轮版本，模型循环、工具、历史与恢复仍由Pi及已有宿主适配承担。长期合同见 [部分成果接收与关联补跑](../design/xdterminal-service-deployment.md#部分成果接收与关联补跑) 和 [XD成果版本目录](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行-成果版本目录与审核留存)。

落地内容：

- FAILED/CANCELED项目仍按固定manifest接收verified原件，各页继续执行原JSON、坐标、Excel回读及证据校验。其余页保留缺失/业务校验错误，成功页可下载及审核。
- 关联补跑沿原context、新messageId，选择目标原件及全部尚未核验的process/pending原件。服务端继承原模型、资源、文件和输入包，复用其他已核验成果；XD新建相关失败页尝试，保留成功及已审核页。补跑完整输入映射只在anchor journal保存，重投保持同一消息身份。
- 恢复和项目包复制同时解析/映射新旧anchor，校验场站、owner与batch归属；原件清单尚未形成时保留既有完整原件新提交恢复入口。Vue按钮改为“关联补跑”，说明所选原件、未核验原件及已完成成果的处理范围。
- 新 `result-versions.mjs` 在成果和复核证据归档完成后登记每次成功尝试，保留Excel、输入/转换、复核JSON/页图/自动复读、摘要及远端交付版本身份。同尝试重复接收幂等，审核按attempt与结果SHA256绑定；原执行descriptor继续负责当前执行。版本目录按需查询，凭据和运行日志沿原存储保存。
- 增加历史版本列表、Excel、原始业务JSON和页图的HTTP只读入口，逐项执行场站权限检查；重试失败后旧成功成果仍可读取。资产绑定随版本保留，项目包校验引用、任务/尝试、摘要和审核；复制时重映射本地身份，源审核保存在 `sourceReviewHistory`，新项目沿自身审核状态继续。

验证与独立依据：

- **部分成果/补跑39/39专项**：`logs/partial-rerun-regression-20261104.log`。XD根目录运行unit下 `zelos-worker`、`zelos-project-worker`、`zelos-activity`，integration下 `zelos-project-delivery`、`project-package-safety`（均`.test.mjs`）。覆盖失败/取消项目中的verified原件、审核/重启、同context补跑、原消息重投、无额外上传、输入只存journal、全部未核验原件选入及远端在途拒绝重跑。
- **部分成果完整联调1/1**：`logs/partial-rerun-project-verified-20261104.log`，约206秒。真实HTTP/Pi/RePDF流程先得到2成功页/1失败页，审核成功页、重启、关联补跑后3页成功；核对原projectRun、固定复用、仅新增1个子任务、原审核/成果身份、复制与旧活动。先前两次失败日志 `partial-rerun-project-20261104.log`、`partial-rerun-project-final-20261104.log` 分别对应夹具覆盖原rootId及复制审核的错误预期，均保留。依据XD `docs/design/acceptance-review.md` 的现行复制合同，测试改为新项目当前审核为空且原项目仍PASSED，原业务规则沿用。
- **版本/项目包19/19**：`logs/result-versions-package-final-20261104.log`。执行 `node --test --test-concurrency=1 apps/server/api/tests/integration/drawing-result-versions.test.mjs apps/server/api/tests/integration/project-package-safety.test.mjs apps/server/api/tests/integration/project-package.test.mjs`。真实HTTP/SQLite/资产存储验证2个成功版本后第3次失败、历史文件/证据/审核、重复接收、同版本替换拒绝、清理持有关系、项目复制/重启/再导出，以及跨账号对四类版本接口的403。缺失证据、混合尝试、伪造摘要及审核历史均拒收。初始版本测试在HTTP下载租约释放前导出失败，复用现有 `waitStationIdle` 等待释放后通过；原日志 `result-versions-initial-20261104.log` 留存。
- **worker/单图/审核32/32**：`logs/result-versions-workers-20261104.log`。执行 `node --test --test-concurrency=1`，unit下 `zelos-worker`、`zelos-project-worker`、`zelos-activity`，integration下 `zelos-a2a`、`drawing-review`、`zelos-project-delivery`。覆盖本轮managed成功归档钩子、单图远端接收、实际工作簿回读、现有审核及项目worker的恢复/答复/取消/关联补跑。
- **版本接入后的完整项目1/1**：`logs/result-versions-project-20261104.log`，约218秒。设置 `ZELOS_SOURCE=C:/Users/zhouh/Desktop/Zelos`、`XDTERMINAL_PYTHON=C:/Users/zhouh/Desktop/XDTerminal/apps/server/recognition/.venv/Scripts/python.exe`、`REPDF_URL=http://127.0.0.1:8072` 后运行 `node --test apps/server/api/tests/integration/zelos-project-a2a.test.mjs`。沿三入口、多问题、真实Pi工具、完整原件、部分成果、关联补跑、归档及复制测试，增加实际接收版本身份、审核与原图证据查询，以及复制来源审核断言。模型响应使用本机HTTP协议夹具；真实供应商及图纸准确率接ACC。
- **Web构建与代码检查**：关联补跑控件的 `npm run web:build` 通过，日志 `logs/partial-rerun-web-build-20261104.log`；后续版本目录改动位于后端。两仓库 `git diff --check` 通过。Pi174项和上轮多问题A2A16项保留原版本证据，本轮沿已验证Pi runtime执行相关集成。

工作区基线Zelos `cb97e58`、XDTerminal `e1fe3b5` 加既有改动，指纹 `logs/result-versions-workspace-20261104.json` 保存当前源码、构建、文档和日志SHA256。本机独立测试目录由用例清理，核对TEMP中的本轮 `xd-project-a2a-*`、`xd-result-versions-*` 已回收；用户RePDF8072保留。检查时C盘可用约20.0GiB。本轮沿源码进程运行，产物为小型日志及既有Web构建。

INT-02接续：显式成果版本选择/回退和选择历史；同原件补跑时为已有成功页登记新的候选成果，当前已审核选择继续保留；旧尝试按实际可回读文件和证明补登记。前端多问题/关联补跑实际操作仍等待此前新浏览器空间问题的用户回复，SDMS本轮未重访。随后推进ACC-02真实deepseek-flash、指定图纸、两账号与四路排队。原生goal保持active。

### 2026-11-05 INT-02 成果选择回退与界面验收

接续用户“继续吧继续吧”和上一轮后端已通过摘要，核对当前源码、后端日志及完整项目测试终态后，将版本选择接入图纸任务卡与右侧识别结果面板，并完成本机真实操作。Zelos运行源码、Pi1.4.0/pi-code1.5.2及现有主循环沿原版本；本切片复用XD资产、审核、标准发布与项目包服务。现行合同更新在 [XD版本目录](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行-成果版本目录与审核留存) 和 [服务接入](../design/xdterminal-service-deployment.md#调用方成果版本留存)。

实现与修复：

- 显式版本选择保存独立revision、操作者、原因、前后版本及requestId；并发选择和重复请求沿事务与幂等回执处理。下载、证据、人工验证和标准保存使用所选成果，原descriptor与执行快照保留最新尝试；过程、取消、补跑读取execution。
- 版本选择使旧核对表单失效；409保留草稿并提示重开。选定成果后，现有标准保持其已发布内容，重新核对并保存时通过原Python工作簿写入/回读流程更新标准及来源证明。项目复制保留来源审核/选择历史，映射本地版本身份。
- Vue版本面板提供版本、逐版下载、审核、来源历史、选择原因及切换记录；结果表按选择revision更新。提交冻结requestId及expectedRevision，响应丢失后刷新目录再重试仍复用原消息；409读取新目录，保留依据，下一次按新修订号提交。切页/卸载丢弃晚到请求响应，批次运行状态控制选择入口。
- 实操发现并修复：409后的父层刷新会清除冲突提示；关闭核对窗口时旧任务卡未刷新；异步取消已确认后仍保留等待提示，使关联补跑禁用。最终分别复验冲突提示与草稿、关闭刷新、两轮取消/补跑。

验证证据：

- **接续后端24/24**：`logs/result-selection-regression-20261105.log`，覆盖选择/回退、并发、请求重放、旧表单、实际标准入库、自动发布保护、项目包复制与来源历史。单独业务用例见 `logs/result-selection-business-20261105.log`。
- **接续完整项目1/1**：`logs/result-selection-project-20261105.log`，约237秒，实际HTTP/Pi主子工具/RePDF/manifest/JSON→Excel流程完成；模型响应为本机协议夹具。此轮恢复时已确认最终pass，沿原代码证据保留。
- **最终专项35/35**：XD根目录设置 `XDTERMINAL_PYTHON=C:/Users/zhouh/Desktop/XDTerminal/apps/server/recognition/.venv/Scripts/python.exe`，执行 `node --test --test-concurrency=1 apps/server/api/tests/integration/drawing-result-selection.test.mjs apps/server/api/tests/integration/drawing-result-versions.test.mjs apps/server/api/tests/unit/zelos-worker.test.mjs apps/server/api/tests/unit/zelos-project-worker.test.mjs`。日志 `logs/result-selection-ui-regression-20261105.log`，约14秒，包含新增selectionBlocked断言。
- **实际界面与业务保存**：ego-browser空间9操作当前完整Web应用和当前Vue结果面板，连接真实隔离HTTP/SQLite/资产服务。第三次执行失败后选择第一版，核对下载的精确字节；第二版字段222经原Python流程发布标准；回退第一版101后既有标准仍为222，再核对保存后标准更新为101。旧表单冲突保留编辑值；结果表切换101/222；响应丢失后立即重试及刷新列表后重试都保持同一请求、单条历史；409后仍保留错误和依据。390px布局无横向溢出。历史下载采用可区分字节夹具，实际生成/回读的工作簿来自标准发布流程，图纸质量继续ACC。
- **实际多问题控件**：当前DrawingFile/DrawingRemoteControls连接本机协议夹具，验证三问题的独立草稿、非首问题答复、拒绝后修正、选项答复；最终连续两轮取消/补跑，核对questionId和project scope回执。结果及截图 `logs/result-selection-ui-20261105/{result.json,controls-result.json,result-panel-final.png,result-panel-mobile.png,project-controls.png}`；分轮操作脚本保存于同目录。
- 可复现服务入口在XD `tools/tests/fixtures/result-selection-server.mjs`、`result-panel-server.mjs`、`project-controls-server.mjs`。前者输出真实隔离API地址及batchId，面板服务以这两项为参数。Web构建显式设置 `VITE_BASE_PATH=/`、`VITE_API_BASE=/api` 用于本机根路径，避免读取本机保存的SDMS挂载路径；当前构建通过，日志 `logs/result-selection-ui-build-20261105.log`。两仓库 `git diff --check` 通过。
- **SDMS宿主实操待验收**：先访问 `https://192.168.31.46:5173`，15秒连接超时，后续转本机专项。空间9验收结束后已关闭；三份本轮测试服务均已退出。真实供应商/真实图纸、两账号与四路仍沿ACC-02。

当前版本为Zelos `cb97e58`、XDTerminal `e1fe3b5`加既有修改，源码、构建、测试和证据指纹 `logs/result-selection-workspace-20261105.json`。本轮使用源码、本机进程和独立数据，保留用户已有服务。清理本轮 `%TEMP%/xd-result-selection-ui-xmwuHD` 时自动审批返回 `blocked by policy`，目录保留，未改用其他删除入口。其实际占用见同轮指纹的cleanup项。检查时C盘可用约19GiB。

下一切片仍为INT-02：完整原件补跑时将已有成功页的新结果登记候选版本，固定当前已审核选择；验证接收失败、取消、重启及项目复制。旧数据按实际可回读文件和证据补登记。完成后进入ACC-02指定deepseek-flash与桌面真实样本。原生goal保持active。

### 2026-11-05 INT-02 完整原件补跑候选成果

沿同一计划完成选中完整原件的全部业务页补跑。复用已有 `rerunProject`、资产尝试、managed worker、复核证据及成果版本目录；Pi模型主循环与工具管线沿原实现。成功页在补跑前按真实文件/证明归档并固定当前选择，新结果登记候选，保留旧审核。未选入补跑的其他原件继续固定复用。现行合同见 [部分成果与补跑](../design/xdterminal-service-deployment.md#部分成果接收与关联补跑) 和 [XD成果目录](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行-成果版本目录与审核留存)。

- 修复前worker回归暴露成功页遗漏，日志 `logs/result-candidates-before-20261105.log`。修复后worker、版本选择/读取与项目包组合20/20通过，`logs/result-candidates-regression-20261105.log`。
- 完整集成两轮通过。最终命令在XD根设置 `ZELOS_SOURCE=C:/Users/zhouh/Desktop/Zelos`、`XDTERMINAL_PYTHON=C:/Users/zhouh/Desktop/XDTerminal/apps/server/recognition/.venv/Scripts/python.exe`、`REPDF_URL=http://127.0.0.1:8072`，执行 `node --test --test-concurrency=1 apps/server/api/tests/integration/zelos-project-a2a.test.mjs`。最终日志 `logs/result-candidates-project-final-20261105.log`，1/1，约315秒；首轮 `logs/result-candidates-project-20261105.log` 约302秒。
- 最终流程覆盖：原件一页失败、另一页审核PASSED；准备候选中途预留失败后快照/descriptor/选择保持原值且预留尝试INTERRUPTED；补跑在途固定旧版并保留原下载；重启沿原远端任务接续；新证据发布失败保留旧选择与审核；取消后再次补跑；最终目录为旧attempt1与成功candidate4，候选无旧审核，显式采用再回退恢复原审核。项目复制保留候选文件、输入摘要及远端身份，源审核/三条选择事件归入来源历史。
- `DrawingResultVersions.vue`为最新未选版本显示“新候选”。ego-browser空间10操作当前源码面板与真实隔离HTTP/SQLite：第二版222→选用第一版101→确认第二版新候选标记→显式采用第二版222，API200且历史记录完整。证据 `logs/result-candidates-ui-20261105/{result.json,candidate-option.png,candidate-selected.png}`；截图已查看。UI文件为可区分字节夹具，完整集成沿真实Python/Excel/RePDF执行，模型响应为确定性协议夹具；真实供应商和识别质量接续ACC。
- 当前Web构建通过（显式 `VITE_BASE_PATH=/`、`VITE_API_BASE=/api`），日志 `logs/result-candidates-web-build-20261105.log`；两仓库 `git diff --check` 通过。测试fixtures新增可选最新成功版本及正常退出标记，测试空间10关闭、两测试服务结束，新临时目录 `xd-result-selection-ui-NV7aTO` 已由fixture正常回收；完整集成临时目录自动回收。前轮审批拒绝的目录继续保留原记录。

源码基线为Zelos `cb97e58`、XDTerminal `e1fe3b5`加既有修改，指纹 `logs/result-candidates-workspace-20261105.json`。检查时C盘剩余约18.6GiB。本轮按本机源码流程测试，沿用户当前无需历史数据的要求优先验收新数据，广义历史迁移按后续实际需要安排。下一步ACC-02核对deepseek-flash、调用方资源和两份原始PDF，推进专用账号无头调用与真实成果评分；四路排队仍需足够的独立原件。原生goal保持active。

### 2026-11-05 ACC-02 两账号真实模型与原件接入

已完成两个隔离专用账号的真实供应商冒烟。`logs/service-live-20261105/smoke.mjs` 沿本机已有配置读取deepseek-flash/openai-responses及凭据，创建独立服务数据与 `xdterminal-service`、`xdtrace-service`，各保存模型快照和独立Skill资源，通过Token并行提交；setup登录会话只用于配置，任务执行与活动使用Bearer。整个冒烟约34秒。

- 两账号各自执行read→write→read→publish_file→finish_task，JSON中的调用方及Skill独立标记完全匹配；每账号6轮真实模型请求。任务提交后将同名模型配置升级为revision2，当前任务绑定保持revision1。服务重启后任务completed且各58条活动仍可读，跨账号查询活动均404。
- 供应商用量与宿主计时见 `smoke-metrics.json`：Terminal未缓存输入11340、缓存读取32256、输出1322，按缓存/总输入计算命中约73.99%；Trace对应11461/32000/1298，命中约73.63%。平均首内容约1.37秒/1.46秒。系统、工具schema、Skill目录/正文、历史与图片逐轮估算保存，当前短任务图片0、压缩0。价格表为空，金额保留未计价。
- 完整脱敏事件与结果 `smoke-report.json`，执行日志 `smoke.log`。沿既有本机bootstrap跳过容器恢复，文件工具、Pi、HTTP与SQLite真实执行；本次覆盖原生文件工具。两个账号的临时服务及数据已回收，原用户配置保留。

随后通过当前XD HTTP上传两份指定原始PDF，原件SHA256与2026-11-02评分样本一致。真实主任务 `1544a8ed-4d4a-4696-817c-8539ed7ac9d1` 自主登记两process原件/两reference证据包并派发两个原件子任务。入口 `logs/service-live-20261105/drawings.mjs`，报告 `drawings/report.json`。使用独立数据目录、RePDF8072与XD现有Python环境；测试执行适配将cloud bash接到项目现有Pi localBashOperations，保留云端工具管线、日志和回执，本轮实际模型使用文件/codemode/图像等工具，bash实调用继续待验。本机适配及初始化分别记录，容器隔离继续OPS验收。全过程业务派发、图纸答复及结果编写由受测Agent自主推进。

第一轮于本机01:17–01:45完成，约27分33秒。两子任务与主任务completed，XD两页succeeded，实际生成、回读并下载两份Excel。保护柜13排176行、智能柜8排226行；原始候选、脱敏完整事件、已接收JSON/Excel及变换清单保存在 `logs/service-live-20261105/drawings/`，代码与构建指纹 `workspace.json`。

- `score.json` 沿既有独立原图观察基线并核对原件/证据图SHA256：35个抽样行保留33个，ZD6/7为可见备用端子却被省略。33个非空设备接点值均出现在另一侧字段；本轮按物理左右映射，角色精确分列0/35单独记录。ZD8项功能8/8。智能柜11组外部线号/功能各0/11，10个短接样本成员0/10；图面可见信息留空，候选以文字层缺失和图形待核对解释。全图检出率与17个电缆出口继续待验，保留原评分分母。
- `drawings-metrics.json` 保存逐轮系统、工具Schema、历史与图片估算、供应商用量、缓存和首内容计时；两子任务图片输入真实存在，首次运行无压缩。Skill正文随调用方prompt进入历史估算，因此本轮Skill独立分类为0，需按输入方式解读。金额因本机价格表为空保留未计价。
- 保护柜6条review路径包含外层 `/data/pages/0/draft`，XD解包后悬空，原Schema仍通过。`test_result_semantics.py` 修复前10个预期拒收用例失败、4个正常路径通过，证据 `semantics-before.log`。在现有 `validate_final_result` 增加JSON Pointer解析、所属页与排/行数核对；本地导出、远端接收继续共用它。最终定向39通过/1项旧本地基准缺失跳过，连接网络/打包兼容14通过，输入合同2通过；日志 `semantics-regression.log`、`semantics-compatibility.log`、`contract-regression.log`。`semantic-validation.json` 对原始未改候选准确报告6条错误，智能柜路径/计数通过。
- 调用方领域规则和项目prompt补齐可见备用行、文字层缺失时高清图取证、用途/功能分列和短接成员；复核路径从draft根定位。主任务读取覆盖说明及复核项，沿现有协作消息要求返工后再核验。Pi主循环、重试、历史与工具执行保持固定SDK实现。
- 修复后按同两份原件、同模型/配置启动新独立运行 `drawings-retest`，主任务 `a3e782b8-edbe-425a-9927-9bc1f43d5eaa`，批次 `87cc1d33c927435bb103f914a8ea3a54`，指纹 `workspace-retest.json`。原始候选和首轮证据保留；完整成果、评分及收尾结果继续在此节补写。完整协议项目回归同时运行，日志 `semantics-project-regression.log`。
- 首轮关键成果已逐文件哈希核对复制；临时根 `C:/Users/zhouh/AppData/Local/Temp/zelos-service-drawings-Sj2MP9` 共266970933字节，自动清理被审批以 `blocked by policy` 拒绝，已告知用户并保留目录。`drawings/cleanup-inventory.json` 保存清点。第二轮目录为 `zelos-service-drawings-syi7rA`，当前仍在运行。两仓库diff格式检查通过；运行和版本指纹分别留存，避免将源码修复等同于质量复测结论。
- 新校验器下的完整HTTP/Pi/RePDF项目回归1/1通过，约451秒，`semantics-project-regression.log`；涵盖逐页接收、重启、人工审核、部分结果及同原件补跑/候选选择。对应临时目录已由用例回收。
- 补充视觉探针直接复用现有 `createModelRuntime` 与Pi `streamSimple`，同模型与原始图像字节：随机印刷字符和算式读取正确；同一真实-X17局部图只问三条线号时，在low推理下约3.85秒准确返回A111/B111/C111。宽泛六行/短接问题在high推理下分别耗尽2500/8192输出额度，两次均无最终文本；证据分别为 `vision-probe.json`、`vision-probe-expanded.json`、`vision-probe-focused.json`。探针独立于业务任务，其结果未写入候选；各自临时目录已回收。
- 进一步直接查看四张干净原页裁图，逐排核实保护柜全部印刷编号：13排244行，含4Q1D、4Q2D各一个独立15A行。新基准 `source-review/protection-coverage-baseline.json` 保留输入、页图和裁图摘要、字面编号列表及“先见候选后核图”的观察条件；既有35行字段样本继续保留。首轮逐项对照缺68行；第二轮当前242行恢复备用端子，剩余两个15A被放入连接字段，短接仍待改进。
- 为下一轮准备的领域规则明确字母后缀/插入编号的独立行锚点，以及沿连续跨行桥接线记录端子成员。调用方prompt也明确经codemode看图时使用Pi已有 `image(part)` 转交图像块；SDK1.4.0 `pi-codemode/README.md`提供该公开能力，当前日志中有嵌套图像调用只输出路径文本的实例。指纹 `workspace-next-quality-final.json` 记录这组后续改动；正在运行的第二轮继续使用已冻结的 `workspace-retest.json` 版本，后续资源改动待新任务验收。

#### 第二轮终态与来源合同修复

第二轮于本机02:12:59结束，约24分6秒。主/子任务均completed；XD两页failed，来源校验指出模型把整份原件的SHA256填入draft.document.source。外层逐页inputSha256正确：保护柜页 `e541d84ff22f2d2be80affc9f6efb889b2c0af6e8edb3d4072743856222c5ba6`，智能柜页 `6984cddaf5d630d8f9227e393001bb6c16c918d666578e62db8a0e978c618858`。两原始候选、事件、最终report、score与metrics保留在drawings-retest目录及同级汇总文件；进程已退出，测试根保留用于诊断。

- 保护13排242行、智能8排226行。固定35行全部出现，33个非空设备接点任一侧33/33；ZD功能8/8，智能柜11组线号任一侧11/11、功能11/11；短接成员0/10。保护全部原图编号覆盖242/244，缺4Q1D与4Q2D的15A。字段物理左右与旧角色样本的方向差异继续单列，17个电缆出口及全图字段准确率仍待核对。
- 来源修复落在XD调用方合同与接收器：新 `xdterminal.drawing-project-result.v2` 的draft省略document，接收器根据冻结页manifest组装规范来源；实际PDF摘要/字节数、准备资产和冻结manifest摘要逐层核对。保留caller-page、规范草稿、project-page-receipt；来源回执进入原metrics/成果版本目录。旧v1严格校验，新任务冻结resultSchemaVersion，关联补跑继承原版本。Schema从37160字符降为36436字符，继续支持1000页及Zelos64KiB限制。
- 采用确定性来源组装的依据：调用方已持有且验证页身份，模型重复抄写造成实际两页拒收；逐页const展开会随页数增长。业务版本化和现有manifest足以完成该切片，Zelos与Pi主循环保持原实现。现行规则写入两仓库原服务接入专题。
- `source-identity-regression.log`：13/13，覆盖v1/v2实际Python/RePDF/Excel回读、v1错误SHA拒收、v2模型注入document拒收、冻结manifest变更拒收、1000页Schema、worker重启和两合同补跑继承。命令在XD根设置原Python与RePDF8072，运行integration/zelos-project-delivery和unit/zelos-project-worker。
- `source-identity-replay.mjs` 对两份真实失败候选做隔离回放：原v1稳定复现SHA拒收；候选副本按v2移除document后，原识别字段通过新接收器，242/226行实际导出与回读通过。原始候选字节哈希保持一致。证据 `source-identity-replay/report.json` 与各页JSON/Excel；这组属于离线合同适配验证，真实新任务另验收。回放临时根已自动回收。
- 完整HTTP/Pi/RePDF项目回归1/1通过，约301秒，`source-identity-project-regression.log`，覆盖重启、审核、部分成果、关联补跑与候选选择/复制。新真实运行 `drawings-v2` 已启动，主任务 `6a40bf5d-0cfe-4a7b-b2cb-6fc2d927935a`、批次 `3b79d490439f42d8a463b8f7d00ab12a`，同两份原件、deepseek-flash/high和独立账号数据；指纹 `workspace-source-identity.json`，exec session48104。领域规则包含字母编号、图形短接与Pi image转交。监测器改为按事件id增量取样并保存原始JSONL，另记录采样耗时；性能改善以本轮观测为准。
- 当前运行中补充核查Pi源码：原生read的outputSchema/structuredContent直接返回图像块；宿主view_image缺少outputSchema时，Pi codemode toScriptValue只返回文字说明。`agent-codemode.test.mjs`新增实际provider图像断言，修复前稳定报invalid image output，其余7项子用例通过；证据 `image-forwarding-before.log`。源码已添加view_image结构化图像声明和脚本说明，调用方prompt分别说明read图像块与MCP content；verify:pi和noEmit类型检查通过，当前真实运行结束后构建及Pi全量待执行。
- 再直接查看ZD与-X17干净原图，保存四组短接成员及两侧位置观察 `source-review/connection-observations.json`；该观察已知旧候选，第三轮候选尚未参与字段判读。沿当前XD竖向两侧合同，第二轮设备接点33项与外部线号11项的字段方向44/44；旧角色分列精确结果原样保留，score增加当前合同的独立比较。短接原始字符串与观察成员组分开记录，待逐项核验。

#### 第三轮真实终态与图片转交

第三轮本机02:27:07–02:42:55结束，947642ms。主/子任务均completed，XD两页succeeded，真实JSON→Excel→回读和版本证据、页图下载通过；`drawings-v2/report.json` 的passed对应交付链。保护柜13排244行，独立原图编号基准244/244，无缺失/多余/重复；智能柜8排226行。主任务自主发现保护柜初稿left_line整列空及部分等分行框，沿retryOf/revisionReason要求原子任务修订；最终保护柜115项复核、智能柜4项复核。没有人工业务代答或改写候选。

- 固定35行全部出现，33个非空设备接点在当前XD物理侧字段33/33，ZD功能8/8。智能柜11组外线和功能文字被合写进left_line，function_text省略，两类精确分列均0/11；第二轮各11/11保留，反映实际波动。
- 短接共16行非空；四组固定观察中智能柜7-8-9和16-17-18分别仅在首行保存完整成员，保护柜ZD2-3和9-10仍缺失。旧逐行字面评分含PE，仍为0/10；组级检出、每成员填写与接地含义分别核对。两原件均省略connection_network，17个电缆出口待完成。原始字节、score与semantic-validation保留，语义结构检查两份通过。
- 143次真实模型请求（主31、智能57、保护55）；缓存命中约93.57%、95.73%、95.42%，平均首内容1.51/1.85/1.67秒，压缩事件均0。94次增量采样合计10.282秒，平均约109ms。价格未配置，金额未计价；Skill正文随调用方prompt进入历史估算。期间有独立协议回归/探针运行，耗时只记录本轮观测。证据 `drawings-v2-metrics.json`、`drawings-v2-metrics-summary.json`。
- 第三轮退出后已构建图片适配，原生read与view_image经Pi公开image()转交的专项通过，下一provider请求包含两张字节精确一致的PNG，文本无图片base64。verify:pi、类型检查通过；全量Pi回归 `image-forwarding-pi-regression.log` 继续收尾。第三轮启动指纹保持 `workspace-source-identity.json`，后续适配的真实冒烟和工作区指纹独立登记。

图片适配最终验证：`pnpm run test:pi` 175/175通过，520863ms，exec22893退出0；沿无容器bootstrap执行。`image-tool-smoke.mjs` 使用独立服务账号、工作空间、资源声明和Token，仅把probe.png路径交给任务；真实Pi codemode嵌套view_image转交像素，deepseek-flash/low读出随机字符D5079C99及算式结果71，写入、读回、发布和完成均通过，5轮约20秒。后四次模型请求图片估算均1372，报告 `image-tool-smoke/report.json` 保留原图摘要、请求指标和脱敏事件。当前工作区及构建指纹 `workspace-image-forwarding-v3.json`。

#### v3显式功能字段与第四轮复测

第三轮功能分列退化的可执行改动集中在XD调用方合同：新增v3要求每行显式function_text，复用已有可空fieldValue、证据和复核规则；连接编号与功能独立填写，短接每成员附已确认组关系。局部图和工具批次仍由模型自主选择，按连接/功能及桥接两个焦点复看。Zelos沿既有调用方Schema核验反馈；XD接收也复用同一按版本缓存的Schema，逐页校验只处理本页。通用本地结果格式保留原可选字段，v1/v2补跑继续继承原版本。

- `explicit-fields-regression.log` 15/15：三合同实际Python/RePDF/Excel回读、v3缺字段拒收/合法null接受、v2兼容、1000页固定Schema、三版本补跑与重启。v3序列化Schema36990字节。
- `explicit-fields-replay.json`：两份第三轮原始候选按v2均通过，副本仅改版本标签后准确检出智能柜202行function_text缺省；保护柜0项省略。原始文件哈希保持一致，该证据说明结构反馈效果，识别值正确性沿原图评分。
- 第四轮 `drawings-v3` 使用同两原件、deepseek-flash/high和新图片适配，主任务 `5f26b615-81e2-4719-a9f5-f394f6ad39aa`；exec82898进行中，完整项目回归exec80435并行。输入、实际版本及每轮事件分别保留，等待终态后补评分。
- 两已结束实测的诊断输入/回执/草稿已复制约54MiB并逐文件哈希核对，清单在各自 `retained-diagnostics.json`。本次删除第二轮syi7rA、第三轮tghABn和图片冒烟tnwWEL的临时目录被自动审批以blocked by policy拒绝，已告知用户并保留；前两目录合计504114550字节。此前被拒绝目录保持原状态。普通测试临时根由测试自身正常回收；当前C盘约14.8GiB可用。

第四轮最终于本机03:10:07完成，983646ms（16分24秒），主任务和两子任务completed，批次 `832407cf4c714ef2bf595737ae3023e0` 两页succeeded。`drawings-v3/report.json`、原始caller-result、正式接收版本、Excel/回读及页图齐全；两原件语义结构检查通过。主任务自主沿原子任务续修：保护柜要求复查图形桥接；智能柜修正复核候选空字符串。识别与业务修订全程由受测Agent执行。

- 保护柜13排244/244印刷编号，无缺失、额外或重复；智能柜8排226行。复核项分别11条和5条。
- 智能柜strip_name把标识与用途合写（`-X17 TA引线`）。原固定标识评分原样保留在score.json：首组严格定位12/35行，扩展组4/19行。直接查看干净原图确认该组合标题对应-X17及用途TA引线后，额外保存 `header-context-review.json`：35/35样本行、33/33非空设备接点、ZD功能8/8、智能功能11/11；该附加统计明确记录看过候选后的原图对应，不改候选或严格评分。11个智能外部线号仍留空，0/11。
- 智能柜7-8-9和16-17-18两组在全部6个成员行写入组关系；保护柜ZD2-3、9-10仍为空。关系级评分2/4组完整、6/10成员，旧含PE后缀的字面评分保持0/10；接地语义单独核查。两原件都没有connection_network，17个电缆出口待完成。
- 146次模型请求：主44、智能54、保护48；缓存命中约93.87%、95.93%、95.21%，平均首内容1.88/2.96/2.93秒，压缩0。97次采样合计17.625秒。智能子任务发生大量分页read/JSON完整回读（482次工具结束记录），后续结合Pi原生文件/命令能力优化；完整请求分项在 `drawings-v3-metrics.json`，价格继续未计价。并行协议测试/探针存在，耗时保留本轮观测口径。
- 完整HTTP/Pi/RePDF项目回归最终1/1通过，355412ms，`explicit-fields-project-regression.log`、exec80435退出0。API所用AJV8.20.0显式加入生产依赖和锁文件（原环境已安装相同版本）；包声明、锁定、实装三方核对一致，增量只增加两行声明。最终两仓库格式检查通过，指纹 `workspace-v3-verified.json` 增加依赖清单摘要。
- `vision-probe-focused-jumpers.json` 对同源-X17的两个已知区域做独立诊断，使用Pi公开streamSimple、同模型/low、2500输出上限；两张355像素宽裁图分别约4.45/4.38秒正确读出7-8-9和16-17-18。记录源图SHA256、像素裁剪框、图像SHA256与区域选择条件；没有把探针答案写入业务任务。探针临时根已正常回收。原宽图低推理探针曾耗尽输出预算，该结果为聚焦取证提供依据。
- 下一切片：按已核对的Pi公开read参数能力，验证view_image可追溯像素裁剪的薄扩展，供Agent自主选择局部；继续外线、ZD桥接及标识/用途分列，随后落实电缆网络清点。当前裁剪参数尚未实现。第四轮测试进程已退出，临时根 `C:/Users/zhouh/AppData/Local/Temp/zelos-service-drawings-dJGGci` 约312MB仍保留用于下一切片取证；此前审批拒绝目录继续保持原状态。本轮未提交或push。

#### 可追溯裁剪与第五轮完整原件验收

2026-11-05接续实现view_image可选region。已核对固定Pi公开read只提供path/offset/limit，整图缩放通过ReadToolOptions适配；局部像素提取集中在现有visionImage，主循环、工具执行、权限和取消沿Pi公开接口。坐标以应用EXIF方向后的解码图为准；整数框严格校验，原分辨率裁为PNG，源/裁图SHA256和imageToSource写入结构化结果及持久visual_observation。原有20MB/25M像素限制沿用，整图preserve保留原始字节。

- `image-crop-pixels-regression.log` 16/16：非均匀像素逐字节、原图摘要与回映、JPEG EXIF orientation6、12种非法区域和取消。旧构建的失败记录保留于image-crop-before.log。
- `image-crop-codemode-final.log` 9/9：原生read、整图view_image和局部裁图均到达下一实际provider请求，核对图片像素、文本元数据和持久来源；权限、取消、MCP、脚本状态等既有场景保持通过。早期测试修正了字符串content收集以及固定轮数等待导致的超时串扰；当前按45秒墙钟deadline等待，超时主动取消该夹具任务，父测试180秒。生产等待策略保持原实现。
- `image-crop-live/report.json` 为真实deepseek-flash/low的A2A/Pi运行，任务01d4c43b-a50a-4ef4-9043-a4644553feae，51.420秒、8次模型请求。给定干净-X17局部图后，模型自主8次选择裁剪区域，三行外线/设备/功能9字段和两组短接6成员通过。原核验器按JSON.stringify比较区域且只接受裁图，误报模型附加的整图上下文证据；`image-crop-live-review.mjs` 按字段值与全部真实回执只读重查，保留至少2份裁图要求，7份提交裁图及整图证据匹配。原report/候选字节保留，修正及摘要在review.json；该测试从已知端子排区域开始，完整原件自主发现另验。临时根zelos-image-crop-live-UHJafl已由测试回收。
- XD调用方复用已交付的原分辨率重叠视图，提示加入view_image裁剪、视图到原页坐标链、表外引出线、标识/用途分列和完整短接成员。观察记录保存visual-review.json，现有evidence/source_response可关联，结果Schema仍为v3。17项输入准备/三版本实际Python-RePDF-Excel接收/重启/补跑通过，日志image-crop-xd-regression.log。
- 第五轮drawings-crop于本机03:31启动，同两份原始PDF、deepseek-flash、高推理和独立服务账号；主任务b06ed4ee-16ce-4060-bd5f-a123ccc59661，批次28c6d82fcf76470b98a2bf7d9cd2f6ec，exec16128。工作区及构建指纹workspace-image-crop-v3.json，测试根zelos-service-drawings-aDCCCU；新工具和提示以本轮最终字段、图像回执及接收成果验收。Pi全量exec56934运行中，verify:pi已经通过；首次命令的Windows ESM路径写法报错在加载测试前结束，改为file URL后启动，原日志保留。

当前现行规则已写回Pi专题与XD接入专题；源码、本机流程和隔离测试约束继续沿用。下一步等待完整交付并按固定分母评分，随后接续17个电缆出口、四路原件与真实恢复。

运行中补充核查：第五轮保护子任务尝试裁剪完整4961×7016页图，触发既有25M像素输入限制；高清视图裁剪继续可用。进一步核对项目输入准备代码，project模式会把prepared.local_files连同files一起打包，因此完整页PNG实际在包内；此前依据remote_input单层清单推断“仅视图被传送”的判断已修正。当前工具限制与真实输入能力差异作为后续取证体验项登记，优先使用已提供高清视图及明确尺寸。

同时发现此前本机测试夹具只替换WorkspacesService.run，cloudExecutionStatus仍返回不可用，Bash工具在运行时被隐藏。新增测试专用local-process-workspace夹具同时提供可用性与本机进程适配，并过滤其余依赖容器的扩展工具；命令继续沿Pi原生Bash定义、localBashOperations、宿主日志和回执处理。初次接通实际输出暴露夹具使用stream代替channel的错误，已修正。local-process-workspace.test.mjs通过实际Pi HTTP循环处理超过50KiB的3000条JSON、生成4498500求和结果、回读及发布下载；日志local-process-workspace-final.log。drawings.mjs后续运行已接入该夹具并记录实际命令次数，第五轮保留启动时的原脚本快照与运行环境。

裁剪版本Pi首轮全量174/175通过（587905ms），唯一失败是executor-admission等待PowerShell子进程启动的5秒轮询超时；独立复核5/5通过，真实取消用例约1.29秒。已将该启动等待改为20秒墙钟上限并在命令提前终止时立即报错，其余取消、进程回收、排队零副作用断言保留；定向再次5/5通过。最终完整Pi回归exec77141运行中，日志image-crop-pi-final.log。保护子任务触及模型单次输出上限后，主Agent已自主恢复并继续分段交付，人工未代答业务内容。

第五轮最终于本机03:50:54完成，1188468ms（19分48秒），主任务与两子任务completed，XD两页succeeded，JSON语义校验、正式版本、Excel导出与回读均通过。主任务自主处理输出容量中断、要求保护柜回看图形短接并补回一行漏项，修正智能柜附件相对路径后重新核验；report.interventions为空。原候选、接收成果、视觉记录与事件保存在drawings-crop，评分摘要acceptance-summary.json。

- 保护柜13排244/244印刷编号，无缺失、额外、重复；智能柜8排226行。固定35行样本全部出现，按现行XD两侧合同设备33/33、外线11/11；ZD功能8/8、智能功能11/11。-X17标识与TA引线用途分别存入strip_name/purpose。原始字面/旧侧字段评分继续保存，四组成员集合评分独立记录。
- 短接四组全部完整、10/10成员：ZD2-3、9-10，以及-X17的7-8-9、16-17-18；再次查看两张干净原图确认连续连接与成员位置。不同分隔符和PE后缀的旧字面评分仍为0/10，当前原始结果中-GND位于对应行function_text。全图其他短接及误检尚待逐图核查；两份继续缺connection_network，17个物理电缆出口接续下一切片。
- 74条view_image成功回执包含48次局部裁剪，源图SHA256、整数范围及回映矩阵逐条通过检查。42份必要源图/清单（5689009字节）已另存visual-input并记录来源；约26.9MiB的90份原件/冻结输入/页回执/规范草稿保存在diagnostic-input，清单逐字节哈希验证。
- 245次模型请求：主109、保护76、智能60；缓存命中96.51%/95.87%/96.32%，平均首内容1.45/1.86/1.43秒，压缩0，金额继续未计价。总工具结束记录357/252/121。质量比第四轮改善，耗时增加204822ms、请求增加99次；下一对照使用已接通的Pi原生Bash和大型JSON程序核验，沿相同原图分母衡量成本与质量。
- 最终Pi回归175/175通过（544767ms，image-crop-pi-final.log，exec77141退出0），verify:pi、16项图像、17项XD、1项实际本机Bash流水线及两仓库diff格式检查通过。首轮失败及修正证据原样保留。收尾指纹workspace-image-crop-verified.json新增定向测试哈希；与本轮启动指纹的后端源码/构建完全一致，只有XD大型JSON提示与后续测试harness改变，差异清单workspace-image-crop-version-comparison.json；该后续增量的完整原件实测待进行。
- 两轮测试进程均退出。删除新根C:/Users/zhouh/AppData/Local/Temp/zelos-service-drawings-aDCCCU再次被自动审批以blocked by policy拒绝，360216489字节（343.53MiB）保留，未改用其他删除方式；记录drawings-crop/cleanup.json。既有被拒绝目录保持原状态，普通图像/Bash测试临时根已回收；C盘约12.7GiB可用。本轮未构建安装器/镜像，未提交或push。

接续：先用真实可用的本机Bash执行适配完成同原件成本对照，保持本轮固定字段/短接分母；随后完善电缆网络及17出口、全图字段与误检验收，再接续四路独立原件和故障恢复。当前目标继续active。

## 2026-11-05 ACC-02 本机Bash与完整网络合同

本轮继续用户按顺序完善目标，沿Pi原生Bash、现有主子任务及调用方Schema生命周期。第六轮drawings-bash于本机04:00:58启动，批次70c10c8761b34118a9cffa2f3e7642ab、主任务64c41854-7d5a-46d8-9d62-2cd7b7a1383e；启动指纹workspace-bash-live.json、运行快照drawings-bash/harness.mjs。同两原件、deepseek-flash/high，使用独立账号与本机数据目录zelos-service-drawings-6kwBLS，运行中保持v3合同。实际Bash调用和工具回执已确认，完整终态与评分继续接续。

执行中定位测试适配的/work全局替换会破坏./work相对路径及真实绝对路径末尾/work；5条已观察失败保存drawings-bash/local-path-failures.json。localWorkspaceCommand改为匹配独立绝对/work路径段；相对路径、真实路径和/work-copy保持各自意义。两项回归包含真实Pi/Bash处理超过50KiB数据、绝对/相对路径、发布下载，通过local-process-path-regression.log。当前真实运行沿启动时实现完成，成本比较保留此夹具故障条件。

电缆缺项的合同原因：原v3只强制function_text，connection_network仍为可选，真实主Agent曾主动缩减网络范围。XD的新项目合同提升为v4，沿现有v1.1网络数据结构要求connection_network、connectivity与topology_valid；原件各侧出口、物理位置、重复标签、路由/电气边、远端节点和未知芯线复核复用现行领域规则。自主观察在visual-review.json保存区域、出口与cable_id对应。v1–v3在途接收和关联补跑继续使用原版本。规则已写回XD接入专题；后端Pi主循环及工具实现沿原代码。

新增反例进一步检出接收端仅验证结构、缺少现有validate_network调用：错误远端节点归属曾通过导出。共用validate_final_result现接入原网络语义检查，并补网络ID唯一性/有效页码校验，保留原始草稿。有效电缆与芯线待复核状态可交付；悬空端点、芯线及证据引用返回错误。失败证据network-v4-delivery-retest.log与修复后测试同时保留。

- 19项Node输入/四版本实际RePDF-Python-Excel接收/恢复和关联补跑通过：network-v4-contract-final.log。非空电缆清单及待复核状态经过正式Excel导出和回读；1000页固定Schema继续小于64KiB。
- 65项Python最终语义、草稿、Skill管线、网络与跨视图附件/拼接回归通过：network-v4-python-final.log。首次命令引用一个不存在的测试文件，未执行用例，原日志network-v4-python.log保留。
- 2项本机Bash路径及实际Pi会话专项通过；verify:pi通过，当前代码/构建与依赖指纹workspace-network-v4-verified.json。完整HTTP/Pi项目v4流程1/1通过（389711.9ms），覆盖逐页接收、重启、审核和原件补跑，日志network-v4-project-a2a.log。
- 重新直接查看17出口的左右干净原图，仍为左9、右8；固定分母及原图摘要沿final-cable-score.json。新增v4的真实网络及17出口验收待完成，当前Bash对照仍按启动时v3处理。

当前未构建安装器或镜像，两仓库既有改动保留，尚未提交或push；早先被拒绝清理的目录继续保留。下一步完成第六轮终态、固定字段/短接评分与真实接收，再用修正后的本机执行适配验收v4电缆网络。

第六轮于本机04:28:53完成，1674398ms（27分54秒），主任务与两子任务completed、XD两页succeeded；两份最终JSON语义校验、成果版本、Excel导出与回读通过。保护13排244/244印刷编号、智能8排226行；固定设备33/33、外线11/11、ZD功能8/8、智能功能11/11、四组短接10/10成员，编号无缺失/额外/重复。证据drawings-bash/{report,score,semantic-validation,acceptance-summary}.json。两份仍未交付connection_network，cable-exit-score.json单列此缺口。

- 主Agent自行修复调用方validation字段，随后发现表外引出编号只存观察记录、交付字段与复核缺项，沿原子任务续修。全部业务派发、返工和核验自主执行，interventions为空。
- 279次请求：主108、智能68、保护103；98次实际本机命令。缓存命中96.44%/96.22%/96.93%，平均首内容1.63/3.39/2.64秒，压缩0，价格未配置继续保留未计价。比第五轮多34次请求和485930ms。原路径转换故障及扩大表外线复核均影响此轮时间，提速结论继续待独立对照。
- view_image有10条成功观察、5次region裁剪，源图/范围/回映通过，证据visual-input-evidence.json；Pi原生read另有100条图片观察，其中59次读取Agent脚本生成图。两张被覆盖的旧montage图片从账号不可变对象存储恢复，全部100份原生read输入字节匹配各自回执SHA256，证据read-image-evidence.json。41份生成脚本和相关记录已留存agent-scripts；生成图到原页的逐图变换核对仍待验，和输入字节追溯分别记录。
- 90份必要输入/草稿/页回执28728344字节，41份Agent脚本190945字节，原生read图像7226258字节；清单分别在retained-diagnostics、agent-script-evidence及read-image-evidence。工具图像留存按内容摘要复用。
- 当前后端源码/构建/依赖与运行启动完全相同。运行中XD新版本的JS模块在该进程仍保持启动时v3；接收器调用新增的Python最终网络校验，但该轮无network成果，新增分支未执行。完整差异在workspace-bash-version-comparison.json；新v4运行采用workspace-network-v4-live.json，包含对电缆束标签、远端去向和直接接线编号的分列说明。
- 删除第六轮新临时根C:/Users/zhouh/AppData/Local/Temp/zelos-service-drawings-6kwBLS被自动审批以blocked by policy拒绝，375125345字节（357.7MiB）保留，未改换方式重试；drawings-bash/cleanup.json保存原因。C盘约11.1GiB可用，普通专项测试已自行回收。

第七轮drawings-network于本机04:33:01启动，当前运行中：主任务a2d4c4d9-641f-46d0-aa26-687ccf6ea40c；子任务6a9159c2-581e-4569-8d7e-9526301c9cf6、1dbfbecd-c6df-4064-ba29-cc87bb41020f；批次b772c72f20194d579a660faa81fbeb51；独立根zelos-service-drawings-RtXyC5；exec55427、drawings-network-live.log。同两原件、deepseek-flash/high、v4网络必交付与修正后的/work适配。继续等待完整终态，再评分既有字段/短接与17物理出口（左右9/8、13个无歧义标签，4个DC标签保留2/Z复核条件），逐项核对网络及来源图。当前目标active，后续四路、全图误检和部署事项保持原顺序。

## 2026-11-05 ACC-02 第七轮终态与执行目录图像旋转修复

第七轮drawings-network在本机04:33:01–04:56:23结束，1402066ms（23分22秒）；exec55427退出0。主任务a2d4c4d9-641f-46d0-aa26-687ccf6ea40c，两子6a9159c2与1dbfbecd分别处理智能/保护原件，v4合同、deepseek-flash/high、默认四路实际两路。两子completed、XD两页succeeded，正式JSON语义、Excel导出与回读通过，interventions为空。主任务最终blocked，执行与交付分别记录如下。

- 保护柜13排244/244编号，智能8排226行；固定设备33/33、ZD功能8/8。智能外线和function_text各0/11，字段内容显示功能文字误入left_line，外部编号缺失；第五/六轮通过的字段样本本轮退步，原图分母保持。原结果与score.json、acceptance-summary.json均保留。
- 保护柜首次形成17电缆网络：左右9/8，13个无歧义标签全部匹配。主Agent发现初稿17个label全空后自主要求原子任务修订，最终label与去向均有内容；4个DC相关2/Z字形继续复核。原图两张干净出口局部再次直接查看，排列与标签核对一致。remote_endpoint位于对应出口走廊，精确路线与端点落点继续核查；保护柜conductors仍为空。智能16电缆/16导体。单项出口与标签结论沿cable-exit-score.json，全图拓扑和误检保持待验。
- 原短接评分只识别简短成员列表，对本轮“短接组 X17-J1: 7,8,9”及“JMP-L-01: ZD:2,ZD:3”等文本计0/10。补充按terminal_ref解析真实行、对jumper边计算连通分量，与原图既有四组比较，4/4组和10/10成员通过，无额外成员；network-jumper-review.json单列，保留原评分。其他40组等完整图范围继续待验。
- 主任务两次finish_task均成功，最后一次后又执行Bash、ack_agent_message及Bash，完成核验随新操作失效，模型随后仅答复。现有结束门槛将状态保留为blocked；标准manifest deliveryStatus=complete且两份已核验成果已接收。terminal-state-review.json保存时间线。下一项为沿Pi公开prompt/follow-up补有限次收尾核验恢复；文件、子任务及不确定回执检查继续保留。
- 235次供应商请求：主85、智能62、保护88；88次本机命令。缓存命中95.72%/95.69%/96.55%，平均首内容1.47/2.16/1.40秒，原生压缩0，价格未配置。相对第六轮减少44请求和272332ms，但质量字段和网络范围同时变化，后续成本对照继续记录这些条件。
- 86条view_image回执含18裁剪、54条Agent生成图观察；72份视觉来源6792380字节已留存，原生read另2条图片873134字节。90份诊断输入28453018字节、任务内16份脚本112163字节、C:/zwork外部36份脚本/小图203503字节均哈希核对。external-generator-review.json确认实际观察的lbl-left-wide.png共843900像素全白，原rot2.js循环上界缺少裁剪偏移且旋转映射错误；后续自主修正版单独保留。生成图字节可追溯与源页变换正确性分别记录。

修复一：第六轮的/work替换收窄后仍会破坏JavaScript中的base+"/work/decode.js"。生产WorkspacesService新增shellWorkingDirectory作为执行传输的目录来源，云端返回/work；测试夹具返回真实任务目录，Pi Bash描述和执行器共用它，命令字节原样传递。沿createBashToolDefinition、localBashOperations、现有输出worker、日志、回执和取消能力。实际Pi回归覆盖heredoc、路径拼接、相对/绝对路径、超过50KiB的3000条记录求和4498500、后续请求、发布下载及适配恢复。

修复二：核对固定Pi公开read/resizeImage后，在既有view_image薄适配增加rotate:0|90|180|270。使用现有canvas，按EXIF显示帧裁剪再旋转，整数矩阵保留像素；region、rotation、源/输出摘要和imageToSource进入Pi结构化图片与visual_observation。源图2500万像素限制沿用，大页优先已提供高清视图。30项像素、全部角度、EXIF、非法输入、取消检查，以及实际provider请求收到整图/裁图/旋转裁图的精确像素回归通过。

- 完整pnpm run test:pi 209/209通过（387964.3287ms，shell-rotation-pi-regression.log，exec24917退出0），新增30项图像及4项Bash/本机流程纳入必跑套件。verify:pi、TypeScript无输出检查和diff格式检查通过。
- 真实image-rotation-live专项通过（exec32696退出0）：同原图两张干净局部分别预旋转90/270度，deepseek-flash/low自主选角度及观察区域；17次view_image中15次旋转，14次模型请求，79355ms。17出口、13个明确标签、实际图像回执矩阵与源SHA、JSON发布下载一致。保留原2/Z不确定范围；这是明确局部输入的图像能力验收，整原件发现和字段复测接续后续运行。独立临时目录已回收。
- 第七轮运行时保持workspace-network-v4-live.json；退出后才构建修复，当前workspace-shell-rotation-verified.json。差异workspace-shell-rotation-version-comparison.json显示五个后端源码与对应构建、测试脚本改变，XD业务源码保持同版，依赖版本一致。新功能全原件自主验收仍待收尾/字段问题处理后执行。
- 删除C:/zwork时自动审批返回blocked by policy，203503字节保留，未尝试其他删除方法。第七轮独立根RtXyC5有549文件、325432227字节，继续用于状态与字段复现，未发起删除；drawings-network/cleanup.json记录。先前被拒绝目录保持原状。当前C盘约9.8GiB可用，未构建安装器或镜像，未提交或push。

下一顺序：主任务完成核验后的操作恢复 → 智能柜字段角色/外线回归 → 新执行目录与旋转版本完整原件复测 → 芯线、全图误检、四路排队与恢复。goal继续active，新增能力与实际质量缺项均写入同一平台计划。

最终复核补齐系统提示中的执行目录：原系统文字仍固定为/work，现与工具描述和传输共用shellWorkingDirectory，并在真实Pi协议测试中断言provider收到的系统提示。重新执行完整test:pi，209/209通过（423215.2322ms，shell-rotation-pi-final.log，exec25557退出0）；verify:pi再次通过。最终指纹workspace-shell-rotation-final.json，与真实旋转专项版本仅有agent目录系统提示及其测试断言差异，图像实现保持相同；workspace-shell-rotation-final-comparison.json保存该差异。所有本轮测试进程均已结束。

## 2026-11-05 ACC-02 原生完成核验恢复与字段错误定位

接续第七轮主任务blocked问题，进一步核对源码和Pi1.4公开能力后确认：AgentCheckpoint已用agent_before_settle返回continue与隐藏custom message执行一次自动核验，旧verificationRequested标志在本轮后续成功核验和操作之后仍保持已使用。已采用原生扩展修改，取代上轮拟用额外prompt/follow-up收尾循环的方案，合同见[Pi专题](../design/pi-integration.md#完成核验与原生接续)。

- AgentExecution维护每轮最多两次completionReview，记录requested/exhausted及attempt，资源扩展重建保留计数。主循环、消息投影和工具执行继续由Pi管理；明确终态、工具主动终止、输出截断、压缩恢复失败、计划模式沿既有处理。在途子任务进入协调等待，不确定回执进入操作核对，取消信号继续贯通。finish_task的文件、计划、项目与子任务门槛保留。
- 实际Pi+本机Bash+数据库+HTTP协议测试先复现旧故障：首次自动核验成功后追加Bash，最终blocked；completion-review-before.log保留失败。修复后两次原生隐藏核验消息完成同一任务，原文件发布一次，磁盘与HTTP下载SHA256一致，命令只执行预期次数。另覆盖晚到子任务交付与ack的一次投递/处理、持续遗漏的两次上限、明确blocked、未知回执、取消、截断、只读计划、活动子任务、失败检查、扩展重建和保存故障。
- 新专项12/12通过（47804.7978ms，completion-review-targeted.log），已加入test:pi。最终完整Pi221/221通过（524414.6061ms，completion-review-pi.log，exec25129退出0）；verify:pi和相关diff格式检查通过。额外生命周期25/25通过（106030.3651ms，completion-review-lifecycle-final.log，exec37560退出0），覆盖原生重试、压缩、输入队列、取消、重启与收尾。
- 额外生命周期首轮19/25，复查23/25，原日志分别为completion-review-lifecycle.log和completion-review-lifecycle-recheck.log。原因包括旧摘要夹具预期从较小输出预算增长，而Pi1.4直接请求model.maxTokens；现在实际provider请求与当前SDK模型上限逐项对照，低预算摘要增长由model-summary.test.mjs继续覆盖。另修正压缩开始事件的异步持久化等待，测试失败后的挂起请求在下一场景前取消，避免占用队列影响后续场景。失败日志保持原样。
- 最新指纹workspace-completion-review-verified.json，前一保存workspace-completion-review-final.json，二者代码/构建/测试相同。相对workspace-shell-rotation-final.json的变化见workspace-completion-review-comparison.json：运行模块为AgentCheckpoint、AgentExecution及包测试入口；agent.ts经历编辑恢复后源码字节有差异，对应编译模块保持相同。XD业务源码、识别Python及Skill摘要均保持同版。依赖版本继续Pi1.4.0/pi-code1.5.2。
- 智能柜字段诊断已直接重看干净intelligent-x17-wide.png，并读取第七轮原生会话、首次rows-a.txt工具输入与gen-core.js。子任务收到明确function_text/连接编号分列要求；首次观察记录将“220kV线路A套保护电流A相”等写入left位置，并遗漏外部引线编号。脚本按left/right/func位置映射到left_line/right_line/function_text，最终-X17的60行功能字段全空，其他排有功能值。说明错误出现在观察归属，后续映射保持了原错误；Schema与引用检查照常通过。field-role-diagnosis.json保存来源摘要、指令摘录、前三行输入/输出及逐排统计，原成果和0/11评分保持原样。
- 本轮使用源码、本机进程和独立测试目录，普通夹具临时目录已自动回收。全部测试进程已结束，C盘约9.3GiB可用；既有受限删除目录保留，本轮未再次发起其清理。未构建安装器/镜像，未提交/push。

下一切片：在调用方完善合并表头、表外引线和逐字段来源的观察与最终复核，保持原始11行分母；随后用完整原件自主复测当前收尾、执行目录、旋转与字段改造。真实供应商的新完整原件质量验收仍待执行，芯线、全图误检及四路排队/恢复沿现有计划继续。goal保持active。

## 2026-11-05 ACC-02 字段复核与整页短接基线

XDTerminal的zelos-input.mjs沿single/project共用visualDetailGuidance完善字段观察：合并表头和共享大格按实际文字/引线区分功能与去向，表外直接线号、装置接点及电缆标签各自取证；原始观察优先明确键名JSON，显式记录中间列映射。field_role_review按排保存表头/业务侧映射、引线范围、功能依据及实际字段非空统计，主任务据此要求原子任务核查空值异常与错列。view_image的region、rotation和四角回映沿现有工具能力，v4成果Schema保持现行合同。项目worker与真实RePDF/Python/Excel交付17/17通过（29576ms），日志field-role-xd-tests.log。

第八轮drawings-field-role于本机05:49:52启动：exec1273、主任务44770825-8165-477e-b6a8-cc25ac1659e4、批次9f3f09ef8c1a42bea21742c3aa699ee5，临时根zelos-service-drawings-KakhRI，指纹workspace-field-role-live.json。同两份完整原PDF、deepseek-flash/high、v4网络合同，仅读取观察。夹具现同时等待XD业务页与主任务终态，分别记录deliveryPassed、executionPassed；每次持久快照保存磁盘余量，低于2GiB进入取消。运行中曾发生长路径命令启动、无效字段访问、图像容量/范围和输出截断，Agent沿原会话自行调整；终态与质量继续待验。

等待期间补齐独立原图复核。智能柜从保留的4961×7016干净300DPI原页裁出五张局部，逐排直接查看全部编号和竖线/接点；source-index、页PDF、渲染图及裁图SHA256核对，来源链在source-review/intelligent-review-input.json。首次准备脚本受Windows长路径影响，加入显式长路径前缀后生成成功，裁图共约1.36MiB。模型建立的参考保留已知旧轮次统计及当前局部进度条件，人工确认仍待安排。

- 智能柜8排226个可见编号、30组短接68成员，参考intelligent-coverage-baseline.json；-X17的55–58共有四个接点，-X16的2–3和4–6、8–9和10–11分别有可见间隙。
- 保护柜沿既有244编号参考，重新直接查看四张干净局部，补齐40组短接122成员，参考protection-network-baseline.json；两处14/15/15A包含插入行。
- 新score-terminal-review.mjs按网络terminal_ref计算全部短接连通分量，同时检查缺失、额外组、跨排成员、重复行和悬空端点。回查第七轮：保护244/244编号、40/40组、122/122成员；智能226/226编号、25/30组、57/68成员，缺少-X51的28–29，-X16两对相邻组被合并成2–6及8–11。证据分别为drawings-network/protection-review-score.json和intelligent-review-score.json。旧四组抽样及字面评分保持原样，新增整页范围单列。

下一动作：接续第八轮完整终态，沿固定字段样本、全部470编号和70组短接评分；核对17电缆出口、旋转来源、字段审计、完成恢复、供应商用量和首内容延迟。当前源码与运行指纹保持同版，独立参考材料仅供运行后的评价。未构建安装器或镜像，未提交/push。

第八轮最终于本机06:20:58结束，1866522ms（31分6秒），exec1273退出0；主子任务均completed、XD两页succeeded、原版语义/Excel回读通过，interventions为空。主任务自然finish_task完成，completion_review事件0；两个子任务各一次length输出由主任务沿原会话自主续跑，自动收尾扩展分支继续沿此前专项结果。

- 固定设备33/33、保护编号244/244、ZD功能6/8；智能8排226行，-X61误写第二个-X51，唯一排名/编号匹配136/226；外线和功能仍各0/11。整页短接保护2/40组/4成员，智能18/30组/43成员；原四组抽样仍4/4、10/10。智能排名重复影响严格短接身份匹配，全部原值保留在score及两个review-score中。
- 保护电缆17条，按原出口带坐标左7/9、右7/8，带位置标签匹配10/13；两个左出口与最后一个右出口落在参考带之外，最后标签读成3E-133C，原参考3E-135C，继续回原图核对。保护6导体、智能14电缆/26导体；精确路径和归属仍待验。
- 原图与生成脚本复核：保护work/build_rows.js的GROUPS保存每列起点，内层每排重新let y=g.y，导致不同排重复使用顶端行位置。JUMPER仅保留ZD两组，其余部分按过宽的ambiguous_grouping处理；原几何/Schema声明均通过。这些错误和评分失败均保留。
- XD共用export_results.validate_result_semantics新增最终排/行矩形验证，复用既有validate_bbox，并对同页完全相同行框返回双Pointer错误。原草稿保持原样。新增测试初次日志含7项真实缺口复现及1项fixture置信度格式错误；修正fixture后最终75/75通过（8650ms，geometry-final.log），17项Node worker/实际交付通过（39426ms，geometry-xd-tests.log）。geometry-before.log与geometry-after.log保存原失败。第八轮保护原稿复验160项重复坐标错误、智能稿0；第七轮两稿均0，详见geometry-validation.json和geometry-report.json。
- 267次请求、119次本机命令。主/智能/保护缓存95.59%/96.99%/96.74%，平均首内容2.39/6.91/3.32秒，原生压缩0，未计价。相对第七轮多32请求和464456ms；字段、拓扑与返工范围也变化，收益按这些条件对照。本轮Skill分类估算为0，现有调用主要依赖内嵌业务提示与输入附件；下一切片核对已实现资源快照与调用方Skill脚本接入，以复用确定性生成/预检减少重复造脚本。
- 94次view_image、16裁剪、34生成图输入；78份图像15329353字节、2次原生read的2图873134字节、90份必要输入28643850字节、15份Agent脚本203135字节均留存。3份原生会话30408583字节gzip保存18642042字节并回解校验。生成图到原图的逐图坐标核对继续待验；留证清单随run保存。
- workspace-field-role-live/finished比较全部运行源码、构建、Skill、依赖相同，差异报告workspace-field-role-version-comparison.json。结束后才修改XD几何校验、测试与质量门槛；最终工作区workspace-geometry-final.json，Zelos Pi执行代码保持原版，既有221项及生命周期25项继续有效。未构建安装器/镜像，未提交/push。
- 清理当前独立根zelos-service-drawings-KakhRI被自动审批以blocked by policy拒绝，614文件404584791字节继续保留，未改换方式重试；cleanup.json记录。此前受限目录保持原状，当前全部测试进程已结束，C盘约7.4GiB可用。

下一步沿现有资源合同复用调用方Skill生成/预检能力，修正排起点、排名、合并表头与短接的原图观察，再复测完整原件。当前goal保持active，真实质量缺项继续列在ACC-02。

## 2026-11-05 ACC-02 调用方 Skill 接入与预检

按用户“继续”接续当前资源复用切片。确认Zelos现有service-resources、Skill包发布、Pi公开loadSkills/ResourceLoader和工具执行已齐备；XD此前single/project仅发送裸model，缺少modelProfile和resources。此次生产变更集中在XD调用适配与业务Skill，Zelos Agent主循环、工具管线和Pi内部适配保持本轮开始版本。

- 设置/API/部署变量新增模型配置与资源固定版本，严格校验名称/版本，沿原加密Token及CAS保存；旧客户端省略字段保留已有引用，显式清空恢复默认选择。single/project共用zelosTaskOptions，完整请求随既有journal持久化，重连保持原消息；关联补跑沿rerunProject继承。设置页面展示模型配置、模型ID、资源名/版本，并继续自动保存、错误保留和冲突恢复。
- buildZelosSkillPackage直接打包调用方既有Skill源码，附加remoteProjectDrawingContract生成的同一Schema；导出CLI输出新JSON，经既有账号Cookie管理API发布。最终36文件453427字节（约443KiB），checksum=439fe0d62f6b3a48c774361ea67d569c469db77e9d854e9e88a1969f560ca516。Python 3.11/3.12及Pillow/openpyxl/jsonschema或MCP入口继续由调用方执行环境提供。
- project_delivery.py组装逐页draft/layout并复用export_results.validate_result_semantics校验，核对来源、完整页范围和既有Schema；失败保留输入与先前交付，报告Pointer和Schema摘要。实际Pi执行暴露Windows长缓存路径的Python文件打开及同目录导入问题；新增run.py轻量入口保留扩展路径并运行原脚本。失败日志resource-skill-a2a/second/third保留，最终实际执行通过。
- prepared-input工作流说明上传输入复用、分包路径、调用方环境与原脚本生成/预检步骤。canonical layout/tile补充独立排起点、各标题取证、桥接断口和合并大格功能归属，原图识别收益列入下一轮。drawing harness已更新为启动时发布并绑定Skill资源与live-drawings模型配置；新drawings-skill运行尚未启动，旧运行副本保持原样。

验证证据统一在`logs/service-live-20261105/`：

| 验证 | 结果与范围 |
|---|---|
| 设置、公开引用、single/project持久重放及便携Skill包 | resource-final-regressions.log，35/35通过，5540ms；含加密/旧客户端、非法引用、显式清空、断线/重启、包独立执行、来源不符与重复行框失败保护 |
| 最终Skill包与真实Pi/A2A | resource-final-skill-verification.log，2/2通过；包测试与上行35项有重叠。独立账号实际发布、模型/资源绑定、Pi Skill读取、Python组装及活动观测通过；协议模型夹具，实际HTTP/Pi/Python执行 |
| 最终Pi运行观测 | 任务6bb9285a-e05a-43c8-94ce-b202ec189070，5次请求、1次本机命令，Skill目录最大349、内容最大1766 Token，来源Pi SDK估算；实际供应商成本/识别质量继续由下一轮验证 |
| 原稿回放 | resource-preflight-replay.json：第七轮两稿和第八轮智能稿本次Schema/语义检查通过，第八轮保护稿检出160处重复行框；四份原稿SHA256保持不变。原排名/字段/短接失败评分继续保留 |
| 设置UI | resource-settings-ui-direct.log，自动保存、连接测试、失败/部分保存、冲突、刷新及窄屏通过；Ego实际填写3个引用字段、保存、刷新后选回图纸页签并读取持久值，resource-ui-verified.json/png |
| Web构建 | 首次使用已保存/xdterminal/部署路径，直连夹具资源404；显式使用根路径构建后专项通过。最终resource-web-final-build.log恢复/xdterminal/，index-BZs8N8aT.js；Help文案更新已包含 |

工作区最终指纹`workspace-caller-skill-final.json`保存两仓库HEAD、Zelos源码/构建、XD API/Python/Skill、依赖、相关测试、UI和最终index。汇总`resource-report.json`。设计说明写入XD同一Zelos接入专题与Zelos服务接入方案，TODO更新两仓库现有计划并回读。未提交/push，未构建安装器/镜像。

清理：本轮独立UI进程27012已停止、Ego空间11已关闭；清理`C:/Users/zhouh/AppData/Local/Temp/xd-resource-settings-ui-WQOaEs`被自动审批以blocked by policy拒绝，6文件1425880字节保留，未改换方式重试。此前受限目录仍保留。C盘约6.46GiB可用，其余本轮测试临时目录由测试退出清理。下一动作是新drawings-skill完整两原件自主复测，沿470编号、70组短接和固定字段分母评分，核对Skill实际读取、生成/预检使用及成本。goal保持active。


## 2026-11-05 ACC-02 派发合同与权限预检

第九轮drawings-skill使用deepseek-flash、两份完整原PDF及调用方Skill资源版本1，于本机07:05:25–07:14:22运行。主任务30b3a521-07bf-4f53-9534-7e03b9ce7d33，保护子任务bfd30539-03f7-4c6f-b02d-298552bb986a，智能子任务b56212ce-c65d-452e-abb9-ddfe27210601。主子三会话都绑定相同资源摘要并产生Skill读取回执；原件与证据包派发曾重复携带未登记物化路径和复制的Skill文件，模型自主改用inputFileIds后派发成功。保护任务同时误设readOnly=true，在plan模式结束且没有成果，核验失败；retryOf保持原权限，重派改变权限被拒。验收控制器据此主动停止，介入原因保存在stop-reason.json，未代写业务成果。最终数据库主任务/智能子任务cancelled、保护子任务completed、activeAttempts=0，完整识别未评分。

本轮98次已记录请求、33次本机命令；主/保护/智能缓存95.08%/88.55%/91.67%，首内容均值1.44/1.18/1.53秒，压缩0。Skill目录SDK估算349 Token，主/智能末次Skill内容1766 Token；保护的末次内容归类为0，工具读取与实际请求归类分别保留。原始价格未配置。启动/结束workspace-skill-live.json与workspace-skill-finished.json所有指纹字段一致。证据见logs/service-live-20261105/drawings-skill/failure-review.json、原生会话gzip及drawings-skill-metrics.json。

修复沿宿主派发合同：带调用方成果合同或图纸场景的完整原件子任务，创建前检查有效权限；readOnly、只读Agent角色和父任务plan与成果写入冲突时，整组事务回滚。普通只读分析及原任务恢复权限仍沿既有规则。材料错误反馈具体inputFiles/inputFileIds，并说明登记引用、附件物化和资源继承；工具Schema、XD项目提示与Skill prepared-input同步。Windows Python从任务根目录启动，长证据路径通过参数/扩展绝对路径传入。Pi主循环、资源加载及工具管线继续复用固定公开能力。

旧实现回归先复现只读派发被接受及错误缺少路径，保留dispatch-red.log；修复后派发、HTTP项目及真实Pi纠参交付9/9通过。真实Pi收到只读错误后修正批次，仅生成两个可写子任务并完成核验；普通只读分析保留plan权限。恢复、资源与收尾26/26通过；调用方独立包/Pi/Python2/2通过，新包454073字节、checksum44d8e47b6d567e2f4b1c89fcaa689a5c6a6acdf235b189b1a286b7a3e6022ace。全套Pi回归和下一轮完整原件状态接续平台路线。

干净原图复看确认保护右侧底部标签为3E-135C，原参考和13标签分母保持不变，证据source-review/protection-c17-rereview.json，人工确认仍待安排。第九轮六份原始事件日志经gzip回解与SHA256核对后移除重复原文件，139170035字节降为31160292字节；原生会话另保留2803607字节。o5poRY临时目录清理被自动审批blocked by policy拒绝，456文件184229521字节保留并登记，沿原路径保存，不换方式重试。

最终verify:pi通过，完整Pi回归221/221，耗时440224.8361ms；与26项生命周期套件部分重叠。额外调用部署构建核验脚本时，其默认Docker检查因服务未运行退出，失败日志dispatch-backend-verification.log保留；本轮实际测试和验收沿本机进程，构建身份使用backendManifest本机文件摘要。第十轮drawings-dispatch于本机07:27:46启动，session37973，主c0371f75-67ea-476b-ac60-61281315882c，batch cec1a5962bce41dcaa73b07a132ead78，独立root ALovrt；启动指纹workspace-dispatch-live.json，状态接续平台路线。

第十轮运行期间独立补充智能柜电缆参考：从保留的4961×7016干净原页（SHA256 9f7e32a7…fa92）查看整页及4张原分辨率旋转裁图，直接读得18个箭头出口：3E-121A–F六个，DC-2203A–D及AC-2204/AC-2203六个，3E-124A/B两个，下部3E-171B/A与3E-117A/B四个。观察前已知旧电缆计数，尚未读取第十轮识别成果；模型建立参考，人工确认待安排。证据为source-review/intelligent-exit-crop-manifest.json与intelligent-cable-baseline.json。回查第七/八轮分别记录16/14条电缆，编号存在16/18、14/18，编号与粗区域同时匹配8/18、14/18。模型标签含规格，严格全文0/18评分保持原文件，并以独立identifier检查记录编号存在；该检查覆盖原图编号和粗区域，芯线、精确出口位置、规格及去向文字继续待验。新旧两种评分文件均保留。

随后逐条标定18条出口线的中心位置，横向取±14原像素、沿线覆盖相应原裁图，逆旋转回原页，参考intelligent-cable-position-baseline.json。直接查看叠加预览intelligent-exit-band-review.png，18个框均覆盖相应出口线。score-intelligent-cable-positions.mjs以编号唯一、一个remote_endpoint及其自身线带为判据，第七/八轮分别1/18、1/18；粗区域评分继续保留。这项检查量化编号与出口线的对应位置，沿线方向接受裁图范围内的点，精确箭头尖端、芯线和完整路由另行核验。原成果字节保持，当前第十轮成果仍待完成后对照。

接续直接查看上述4张干净原分辨率旋转图，逐条抄录18个出口去向。intelligent-cable-destination-baseline.json保存原图SHA256、完整原文和建立条件；本次尚未查看第十轮去向成果，原生文字查询未提供匹配文字，人工确认待安排。score-intelligent-cable-destinations.mjs仅做NFKC、去空白与前导“至”规范化，保留电压、线路名、A/B、Ⅰ/Ⅱ段及屏号逐字检查。第七/八轮7/18、5/18，缺项包括错误线路名、直流Ⅰ/Ⅱ段颠倒、电度表屏号遗漏及未生成的出口，原成果与旧评分保留。

磁盘维护补充：已结束的drawings、v2、v3、retest、bash、crop、network、field-role共42份事件文件进行gzip无损压缩，逐份回解比对长度与SHA256，随后再次核对原件/压缩件摘要并移除原文件。2138236661字节压缩为419135827字节，净回收1719100834字节；historical-event-archives.json和各轮event-archives.json记录文件、摘要与删除结果。历史事件通过同名.json.gz/.jsonl.gz回读；成果、原图和评分保持原位。当前运行根ALovrt与此前受限目录保留，C盘约6.65GiB可用。


## 2026-11-05 ACC-02 第十轮实测与端子身份校验

第十轮drawings-dispatch于本机07:27:46–07:55:56完成，1689740ms；session37973退出0。两份完整原PDF、deepseek-flash、调用方固定Skill454073字节沿原配置执行。主任务c0371f75-67ea-476b-ac60-61281315882c及两子均completed/full，数据库5个执行attempt均finished；XD两页succeeded，下载的244行与226行Excel按逐单元格、顺序、工作表及打印配置回读通过。interventions=[]，执行与接收通过，原图质量继续待修。证据统一在logs/service-live-20261105/drawings-dispatch/final-review.json、terminal-state.json、excel-readback.json。

两个子任务都实际执行了调用方project_delivery.py的组装和最终预检，Schema摘要一致；未见merge_and_validate命令回执，行和网络仍来自Agent自建生成器。主任务在原图复核时发现智能稿的visual-review统计过期，沿retryOf恢复同一子任务修订记录，最终附件哈希同步。主任务原生agent_before_settle产生一次completion_review/requested（attempt1，event23901），后续finish_task成功。末次codemode在finish_task成功后对不存在的字段调用slice而报错；持久终态、attempt收尾和接收端均完成，原错误回执保留。

| 原图项目 | 第十轮观察 | 保留条件与差异 |
|---|---|---|
| 保护编号 | 244/244 | 严格排名称及编号匹配 |
| 保护短接 | 38/40组、117/122成员 | 4XD的17–19与20–21误合并为17–21，原40组分母保持 |
| 智能编号 | 严格名称匹配0/226；独立身份诊断211/226 | 8个strip_name均拼入对应purpose；补充诊断只接受原图代号加独立观察的用途且purpose本身相符，原严格评分与原稿保持 |
| 智能短接 | 独立身份诊断21/30组、50/68成员 | -X0(AC)叉标进入编号；-X41重复13、-X61重复25及后续错位影响完整对应 |
| 智能字段 | 设备23/23、外线11/11、功能11/11 | 沿现行竖排左右侧合同；旧角色式right_line评分0/11单列保留，当前外线字段为left_line |
| 保护电缆 | 16/17出口、带位置标签8/13 | 左侧缺1出口；原标签及坐标参考保持 |
| 智能电缆 | 16条，编号15/18，编号+粗区域8/18，编号+自身线带1/18，去向2/18 | 标签全文0/18另存，部分值混入规格；精确箭头尖端、芯线与全路由继续待验 |

所有参考来自Codex对干净原图的直接观察，建立条件和SHA256随参考保存，人工确认待安排。完整字段及身份诊断位于intelligent-identity-diagnosis.json、intelligent-current-fields.json；新诊断隔离名称拼接对评分的影响，原严格分母和成果字节均保留。

开销：296次模型请求、172次本机命令；主/智能/保护缓存命中95.65%/97.07%/96.86%，平均首内容1.67/3.65/3.59秒，原生压缩0。Skill目录349 Token，两个子任务末次Skill内容1766 Token，分类沿SDK估算；供应商使用量与宿主计时分别留在drawings-dispatch-metrics.json，价格未配置。118次view_image、2次原生read、44份任务脚本558426字节、42份外部工作文件4020860字节、90份必要输入29241536字节及3份原生会话gzip21237735字节均已保留。运行起止workspace-dispatch-live/finished全字段指纹一致。

运行结束后修复XD共用语义校验：同排重复非空端子号按NFKC及首尾空白比较；每个对应terminal_no须保留复核状态、ambiguous_grouping/manual_review_required以及指向自身的开放复核。原图确有同号的物理行仍可保留待复核；跨排同号、前导零、字母后缀按独立身份处理。校验只报告精确JSON Pointer，保持原稿及已发布版本。同步领域说明中的排代号/用途分列、叉形标记/编号分别取证。

- 旧实现先复现6项实际缺口；初始全角测试误用“１”对照夹具“001”，修为“００１”后验证规范化。identity-before.log和identity-python.log保留原失败。
- 最终Python76/76通过（9.08秒），覆盖直接稿、最终交付、规范化、逐字段开放复核、已关闭/错目标/其他原因、跨排同号与前导零/后缀。identity-python-final.log。
- 真实Pi资源发布/加载/Python、本机HTTP交付v1–v4及worker恢复19/19通过（48401ms），identity-xd.log。独立发布包再补重复号导致组装失败、旧发布字节保留的断言，增强包1/1通过（4944ms），identity-package-final.log；该项与19项重叠。
- 6份历史原稿回放保持字节不变：第十轮智能检出4个重复字段，保护0；第七轮两稿0，第八轮智能0、保护沿已有160项重复坐标错误。identity-replay.json。
- 新Skill456435字节，checksum075d1bd62c9e5aaabdebe6a263911cfa927f5f634aab12687afd49c8c876c7aa；identity-report.json保存源码/测试摘要，workspace-identity-verified.json保存最终工作区。Zelos运行代码保持，既有verify:pi、221项Pi及派发/生命周期检查保留其版本范围。新门槛完整原件供应商复测待执行。

本轮早期8轮与第十轮事件均gzip、回解校验长度/SHA256后删除重复原文件，合计净回收2020664257字节（约1.88GiB）；诊断读取支持同名gz，旧评分与原始内容保持。递归清理ALovrt被自动审批以blocked by policy拒绝，838文件419087243字节保留；C:/zdt/ae9b为75文件10682722字节，保留用于生成器回查。此前受限目录保留。当前C盘约6.4GiB，未构建安装器/镜像，未提交/push。

下一动作：定位完整原件流程跳过标准crop/merge的原因，沿调用方Skill和固定Pi工具链复用确定性坐标合并；修复编号/短接与电缆坐标问题后沿固定470编号、70组短接和35出口再次自主复测。四路排队/恢复、芯线、全图误检和SDMS实操继续沿同一平台计划，goal保持active。


## 2026-11-05 ACC-02 标准脚本接入修复

本切片接续第十轮，核对两子任务原生回执后确认都读取过工作流：智能通过Bash event1075，保护通过read event1091。两子均运行project_delivery，crop/merge未见实际回执；长路径读取失败、自建生成器和复制/改Schema路径的记录保留于`standard-pipeline-diagnosis.json`。A2A提示同时含直接最终网络与脚本观察两种路径，当前统一推荐后者。

调用方Skill新增`run.mjs`保持原脚本/Schema位置并直接启动Python，`prepare_project_input.py`逐文件校验分包/页身份并生成独立工作树。裁图CLI开放既有strip_tile_size，兼容现行layout 1.1；主要文件入口支持Windows长路径，合并invalid返回1并打印精确错误位置，保留无效草稿。拓扑像素佐证用已有Pillow替代隐含NumPy依赖，阈值和判定保持。观察链明确先合并端子索引、再拓扑取证与最终合并；单局部响应可使用view_normalized由脚本逆旋转。Pi主循环/历史/工具/压缩保持，Zelos源码和实际后端对比workspace-identity-verified无变化。

验证与证据位于`logs/service-live-20261105/`：

- 最终Python136通过、1项旧本地完整识别样本缺失跳过，`pipeline-python-verified.log`，含7项实际RePDF HTTP；覆盖分包/路径/摘要/页身份、首尾分块、0/90/180/270回映、合并/复核/导出和原稿保护。较早120项包含8项重复收集，最终已改成模块引用消除重复。
- 项目及恢复17/17通过，`pipeline-a2a.log`；完整HTTP/Pi项目实际覆盖重启、答复、同原件补跑、候选、复制和部分交付，耗时357260ms。该组含1项Skill/Pi加载，后续以最终包重跑。
- 最终发布包/Pi3/3，`pipeline-package-verified.log`：超过300字符中文空格目录、分包整理到Excel的完整脚本链通过；通过import guard主动拒绝NumPy与XD应用导入。Pi工具链加载并启动run.mjs/Python，5次夹具模型请求、1次命令，Skill目录349/正文1800Token为SDK估算。
- HTTP合同v1–v4交付4项通过，`pipeline-xd.log`；该早期命令的2项跨服务测试因ZELOS_SOURCE未设置跳过，之后已设置环境并在pipeline-a2a.log完成。
- 第十轮保留输入通过现行脚本：智能8区/11切片/9连接视图，保护13区/14切片/14连接视图，原图共48视图逐像素对照及原输入SHA通过，`pipeline-real-input.json`、`pipeline-pixel-check.json`。这次为保留原图/布局的确定性诊断，模型识别质量沿原分母另行复测。
- 干净原图扩展局部确认第十轮-X41布局末端截入第20行，编号20处于框外。`pipeline-boundary-review.json`与`pipeline-x41-boundary-context.png`保留来源与观察；原布局、原稿及旧评分保持。工作流补首末单元与相邻排标题核对，再按真实源图修正范围。

最终运行指纹`workspace-pipeline-live.json`；Skill38文件471212字节，checksum `b50996e36a17bc0388ca984c00605f3ec88ec7ae2b14d50ff6b35dcff8993b0d`，测试文件哈希与汇总见`pipeline-report.json`。C盘约5.94GiB，继续使用本机进程和隔离数据，既有受限清理目录保持。本切片未构建安装器/镜像、未提交/push。下一动作以deepseek-flash运行第十一轮drawings-pipeline完整两原件，冻结运行版本，维持470编号、70组短接及35出口分母。

第十一轮已于本机08:43:36启动，session77772；08:55:01两子仍在持续运行，主任务等待，人工介入0，运行版本及Skill checksum与验证版一致。两子已成功执行标准分包整理（event1666/908）；智能初次传完整脚本路径、自行修正，以及保护自写NumPy脚本的加载错误均保留。新的完整识别、crop/merge调用覆盖与质量评分待运行结束，详见pipeline-progress.json，恢复时先接续该活跃进程。

## 2026-11-05 调用方 PDF/DWG 能力归属与接续状态

用户明确：XDTerminal、XDTrace 各自已有 PDF/DWG 能力，接入时由各调用项目提供和维护其实现、资产及按需工具入口。沿既有A2A约定，调用方提供Skill、MCP及执行环境，Zelos负责Pi会话、资源绑定、权限、调度、持久过程与交付。规则写回[服务接入方案](../design/xdterminal-service-deployment.md#xdterminal--xdtrace-的-pdfdwg-能力归属)、[仓库长期约定](../REPO_COLLAB_GUIDE.md)与[资源设计](../design/resources.md#6-pdfcad-连接器与-skill)，INT/ACC/OPS采用调用方能力验收，CAD-01按Zelos自主使用/桌面插件跟踪。

源码只读核对：Zelos `McpService.available` 对绑定资源任务直接使用快照MCP清单，`AgentResources.snapshot/prepare`读取固定资源及Skill；XDTerminal `zelos-project-input.mjs`准备原件与转换资产，`zelos-input.mjs`明确调用方承担专业转换和Excel导出，真实验收脚本`logs/service-live-20261105/drawings.mjs`使用调用方Skill及`mcp: []`。XDTrace具体入口随实际接入核对。本轮修改为文档与计划，运行代码保持，已回读内容和检查文内链接。

状态纠正：原生goal查询为paused；session77772已返回Unknown process id，Windows node进程查询无drawings.mjs/drawings-pipeline匹配。第十一轮report最后观察为本机09:15:19，保护子任务completed、主任务与智能子任务running，XD两页processing，最终finished及通过结论缺失。这些为报告快照，持久任务与attempt真实状态待查，暂保留数据根zelos-service-drawings-1WqpfR和全部证据。此状态更新替代上节“恢复时先接续活跃进程”的安排；用户恢复后先核对数据库、Pi会话及成果，再决定接续方式。[平台计划](../exec-plans/active/platform-roadmap.md)和[桌面入口](../exec-plans/active/desktop-continuity.md)已同步。

## 2026-11-05 ReCAD/RePDF包与双传输MCP方案审核

用户提出共享npm包与MCP，并明确HTTP与本地stdio同时支持，要求重新审核并给出详细计划。本轮交付[专题设计](../design/document-services-packages.md)和同一[平台计划DOC-00–08](../exec-plans/active/platform-roadmap.md#共享文档能力实施计划)，原ACC-02运行目标保持paused。双传输同时进入首版完成标准，替代上一轮将远程HTTP后移的建议。

核对两项目core/protocol包配置、PDF/CAD操作、上传/作业/成果接口、worker启动、取消、数据存储和鉴权。选定src/service/protocol/scripts及顶层配置中，ReCAD90文件、RePDF15文件，两项目各只有service/main.ts默认端口差异；测试/字体/WASM完整资源比较列入DOC-01。现有包private且导出TS、worker依赖tsx、本地file依赖，以及ReCAD的Python/字体资源均写入产物迁移检查。

方案为六个公开包，MCP两种传输共用工具处理器，local/remote后端独立配置；本地stdio直接使用core门面与隔离worker，HTTP采用Streamable HTTP。长任务、流式文件、来源/坐标证据、结果大小、访问范围、磁盘配额、版本与回退均有合同及阶段验收。首版按服务身份使用独立配置/数据根/凭据，共享多身份部署的授权条件单列。

实施顺序为来源/合同→RePDF产物与运行门面→RePDF双传输→ReCAD包与双传输→XDTerminal/XDTrace及Pi接入→跨平台候选验收→发布。验收矩阵为两引擎×两传输×两后端共八种组合，包含独立tarball安装和实际业务回读。源码审核和文档回读/链接检查完成；本轮运行代码、依赖、验收数据及外部发布保持原状态。

## 2026-11-05 ReCAD/RePDF独立模块基础整理

按用户最新要求，从XDTrace/apps复制两个模块至桌面recad和repdf，同步完成基础整理。来源HEAD为234ee53e0c9650c39be5a7126370a0ada8442df9，连同当时工作区修改复制；ReCAD402文件63433916字节，RePDF24文件139453字节，复制及收尾均逐文件SHA256核对，426项来源变化为0。排除node_modules、虚拟环境及运行缓存；原业务代码保留。

两模块将文档、作业、存储和成果核验从HTTP层迁至src/runtime，并提供createRecadRuntime/createRepdfRuntime，HTTP和本地直接调用共用。ReCAD主入口拆为流程编排、渲染、资源加载和参数/IO，字节哈希及原子写入集中；RePDF公共哈希集中，已确认无用函数及CAD内部bundle包装清除，保留公开导出。依赖边界由新鲜Node进程主动拒绝引擎/HTTP框架的测试验证。独立启动、架构及旧版本说明同步更新，测试临时目录固定模块内。

基线ReCAD89/89、RePDF10/10；整理后类型检查（含noUnused）及ReCAD91/91、RePDF12/12全部通过，零失败/跳过。新增真实本地处理、持久成果重开、幂等、关闭及加载边界测试。默认完整套件包含既有HTTP、CAD/PDF引擎与冻结参考；200MiB容量专项、Linux、npm产物及MCP在后续阶段验收。环境为Windows、Node24.19.0、npm11.17.0，ReCAD独立Python3.14.7。

证据：[ReCAD基础验证](../../../recad/tests/evidence/standalone-foundation/README.md)、[RePDF基础验证](../../../repdf/tests/evidence/standalone-foundation/README.md)，各目录保存source-manifest、verification、基线/最终日志及cleanup。独立环境保留，源码/有效资源与node_modules/Python分别计量。约10.3MiB本轮临时文件删除遭自动审批拒绝，返回blocked by policy；未重试绕过，具体目录和大小留存。当前Zelos项目hook按既有desktop-continuity入口核对为unchanged。

[专题设计](../design/document-services-packages.md)将初始单workspace建议更新为用户指定的两个桌面目录，[平台计划](../exec-plans/active/platform-roadmap.md#共享文档能力实施计划)新增并完成DOC-01-F。下一步冻结发布合同、实例锁及包外数据根，同步准备两模块JS/类型产物，再接共用MCP传输；首版HTTP/stdio要求保持。原ACC-02 goal保持paused。

本切片收尾补充：两个service/main.ts分别以临时数据根、随机端口和测试Token实际启动，真实HTTP验证401鉴权、health、ready及capabilities通过，进程已退出；ReCAD能力30、RePDF能力2，服务探针保存各自service-smoke.json。相关文档108个本地文件链接检查通过，最终来源SHA复核仍为426项无变化。

## 2026-11-05 ReCAD/RePDF候选包与运行生命周期

按用户“开始下一阶段”的要求，继续在桌面recad/repdf实施。目录独占复用proper-lockfile4.1.2，10秒心跳/60秒过期；进入队列恢复前锁定真实数据路径，关闭时等待上传、作业、探针及PDF成果流收尾。跨进程争用、关闭后访问、初始化失败与过期锁恢复有回归。默认数据使用env-paths3.0.0的包外用户目录，显式DATA_DIR/Python继续优先。

两个protocol/core候选均生成ESM JS、声明、exports/bin和精确直接生产依赖，worker按JS运行，tsx归开发依赖。CAD脚本、字体、WASM、对应源码及许可证保持安装布局。共用构建/所有权测试由桌面document-service-tooling私有开发包维护。CAD运行成果接口将bytes规范为数值长度、buffer保存内容，HTTP字节保持。严格消费者编译暴露公开字体配置对上游SHX声明的耦合，已将字体策略值类型独立，保留原类型重导出。

ReCAD94/94、RePDF15/15默认完整测试及类型检查通过；类型分离后CAD运行接口5项复验通过。四个实际tgz在源码外全新目录安装，另建Python环境按安装包requirements准备；12项专业操作、两CLI、两服务入口与真实HTTP提交/下载通过，PDF使用编译后protocol client。Node模块解析限定安装目录，tsx导入拒绝；protocol轻量安装仅含两协议包与Zod。TypeScript6.0.3严格NodeNext消费者通过，skipLibCheck保持false。可选Dockerfile同步为消费tgz和启动JS，仅做配方更新，Linux/容器随部署验收。

最终tarball：recad-protocol12164字节、recad-core31838161字节、repdf-protocol5654字节、repdf-core21905字节。详细integrity、源码哈希和产物证据见[ReCAD包基础](../../../recad/tests/evidence/package-foundation/README.md)、[RePDF包基础](../../../repdf/tests/evidence/package-foundation/README.md)。成功验收环境已自动回收；两份失败准备目录的补充删除遭自动审批blocked by policy拒绝，284475465字节保留，路径列于blocked-cleanup.json；验证工具登记保留名单。当前C盘约116.75GiB。

平台DOC-02/03及DOC-05候选包子项已完成；下一步核对官方MCP SDK/Zod兼容版本，复用runtime和协议客户端实现同一工具处理器与stdio/Streamable HTTP，再补CAD客户端和local/remote矩阵。正式npm发布、调用项目迁移、Linux和原ACC-02各沿既有状态，原goal保持paused。

## 2026-11-05 ReCAD/RePDF 统一 npm 与 MCP

用户确认公开两个包zelos-recad/zelos-repdf，替代六包分发；AGPL-3.0-or-later开源发布。内部protocol、引擎、runtime、REST和MCP分层，共用传输/客户端/CLI源码维护于document-service-tooling并编入包。

官方MCP SDK1.32.2与Zod4.6.7；统一serve/mcp/doctor/setup/run。双传输×双后端共八组合，后台持久jobId、文件SHA256、图片、取消/恢复复用现有runtime。ReCAD包外Python准备、锁、失败清理与探针共用；对应TypeScript与共享源码、依赖/字体许可证及LibreDWG源码补丁随包交付，可独立重建。

验证：ReCAD94/RePDF15原回归；Windows/Linux各八组合44次专业操作；实际tarball独立安装、新Python准备/二次复用、12项专业操作、CLI/HTTP、严格NodeNext类型、随包源码重建；Zelos现有McpRuntime→Pi MCP1.4.0四组合渲染/图片。等待取消、图片消息预算和HTTP会话过期专项3项通过。实际发现并修复Python版本字段覆盖路径、被动GET流阻止会话过期。Pi实现保持。

最终候选：zelos-recad0.1.0压缩32033268字节、解包59864711字节；zelos-repdf0.1.0压缩72589字节、解包283545字节，生产依赖另计。npm首次认证E403后，用户启用2FA并完成浏览器验证。两包0.1.0已公开发布，latest/next均为0.1.0；ReCAD经过npm staged审核后公开。registry两包integrity与候选一致，干净安装、48次MCP操作（含4次CAD资源包）、Zelos/Pi4组合、12项专业操作、严格类型和源码重建通过。当前状态见[平台DOC](../exec-plans/active/platform-roadmap.md#共享文档能力实施计划)，证据见[ReCAD](../../../recad/tests/evidence/mcp/README.md)、[RePDF](../../../repdf/tests/evidence/mcp/README.md)。

新Windows/WSL验收目录已回收。旧四包构建及Linux工具下载清理被自动审批blocked by policy拒绝，142251740字节保留，确切目录见两模块retained-builds.json；历史拒绝目录保持。业务项目正式迁移沿DOC-06后续实施。

## 2026-11-05 桌面一致性审计与文档服务端口

用户将后续顺序明确为 XDTerminal 最新业务资源→桌面验证→优先替换 XDTerminal，并追问旧修复。源码确认 desktop-entry/createApp、普通任务 API 和 A2A 共用 TasksService→AgentService→Pi；实际任务资源与合同仍有差异。两目录按 rg 忽略规则共 20 个同路径文件，16 个 SHA256 不同；XDTerminal 另有 18 个路径。此前 prepared-assets 真实验收为 mcp=[]。本轮未运行新的图纸 Agent 识别，资源对齐留在原计划，依据见 `logs/service-live-20261105/desktop-parity-audit.json` 及[服务设计](../design/xdterminal-service-deployment.md#桌面验证与-xdterminal-的一致性)。

用户随后确认整套场景的 Skill/MCP/提示词/任务对齐 XDTerminal，旧 CAD/PDF MCP 退出，统一使用新 ReCAD/RePDF MCP，再用新基线完成遗留任务。本次将确认写入现行设计及桌面 D0，明确调用方工具说明同步、旧注册/配置/重复适配清理、业务脚本保留和基线指纹要求；此项为实施安排确认，资源迁移与新原图验收继续按 D0→D3 推进。

用户进一步将打包和容器纳入同次迁移。核对确认 server/execution-runtime 仍声明旧 dwg-mcp-server、prepare-document-capabilities 仍生成旧 cad/pdf-connector，Docker full 分支仍准备旧桥接及工具环境。已将安装器、能力包、依赖/锁文件、镜像/Compose、独立引擎容器、升级清理和最终产物实测写入[现行打包合同](../design/packaging.md#新文档资源迁移的交付合同2026-11-05)及 D0/R1/R3；当前为范围与入口核对，相关迁移及新构建验收待实施。保留精简基础程序和独立按需资源，功能回归使用本机，交付阶段实际验证安装器与容器并及时清理本轮中间产物。

遗留 ACC-02 保留：编号/排身份、短接、电缆出口/去向及完整网络，标准脚本已修但实际模型使用待复测；D5–D8 与 SDMS 实操仍按原表。第十一轮报告引用临时目录已不存在，最后快照为09:15:19且无finished。C:/xdw为指向重复C:/C:/路径的残留Junction，本轮保留。记录更新为整理保留证据后新隔离数据复测，原paused goal保持。

按用户追加要求调整独立服务源码 CLI：ReCAD/RePDF REST 18771/18772、HTTP MCP 18773/18774。默认分配集中于共用命令解析，各引擎声明端口，CLI/env覆盖与stdio保持；XDTerminal现有启动、调用及部署模板同步。两模块类型检查通过；实际本机12次启动验证默认、--port 0覆盖环境和环境PORT=0，REST readiness/capabilities与MCP协商/listTools通过；MCP原专项3通过，XD配置8通过、原开关控制的回滚1项跳过。首轮验证复用被Windows终止的进程数据根触发实例锁，验收改为每次独立数据根后全部通过。证据见[ReCAD端口](../../../recad/tests/evidence/mcp/ports.json)、[RePDF端口](../../../repdf/tests/evidence/mcp/ports.json)。测试进程与自建临时目录已回收；既有8072进程保持。已发布npm0.1.0维持原内容，新默认的补丁发布待后续，当前安装可显式指定端口。

## 2026-11-05 新文档 MCP 与协议发现

D0 开始实施。server/execution-runtime 固定依赖 zelos-recad/zelos-repdf 0.1.0，替换旧 DWG MCP/anymd；宿主文档虚拟命令解析 npm 包公开入口，沿原 Pi MCP 客户端启动 stdio local，并限定输入及输出目录。能力包准备脚本改为相应 npm 依赖闭包，基础程序排除列表同步。执行镜像补齐 document-service-packages 源文件依赖，verify:pi 通过。

用户追问“生成工具目录”的必要性后，核对现有 Pi tools/list、list_changed 通知与宿主缓存。删除文档静态 schema 文件及本轮新增生成脚本；连接声明只保留启动方式、说明与版本。场景选中连接在现有 connect_workspace_mcp 授权流程内动态发现，交由 Pi 官方 MCP 扩展、Tool Search、Codemode 注册和调用。账号迁移清除旧预置 schema，保留连接 ID、启用状态和工具隐藏规则，发现时核对授权版本。

本机验证：后端构建与 verify:pi 通过；两包真实 Unicode PDF/DXF 输入、渲染、图片/导出、相同 jobId 重放和输入目录隔离通过。新增 mcp-scene-discovery 覆盖空目录首次发现、服务端 schema 更新、任务快照、排除/计划模式、旧连接迁移、版本变化，以及实际场景→Pi 首次模型 schema→HTTP 工具调用闭环。mcp.test 与 harness-dynamic-mcp 合计19项通过，覆盖桌面 WebSocket、HTTP、权限、Codemode、取消及回收；完整 Pi 套件结果保存 logs/mcp-discovery-pi-20261105.log。

收尾：完整 Pi 回归221/221通过，零失败/跳过，耗时624秒；新增场景发现测试已单独通过并加入后续 test:pi。所有后端验收使用本机进程及协议夹具，统一无容器 bootstrap。所测源码摘要与测试结果见 logs/mcp-discovery-verification-20261105.json。

本轮自建测试目录已由测试收尾回收，C 盘核对约113.44GiB可用。未生成安装器或镜像。后续沿原 D0 继续：新作业目录跨 MCP 进程恢复、XDTerminal 业务资源与 v4 合同统一、旧 CAD 桥接退出、能力包实际裁剪/运行以及安装器/容器交付验收。[当前发现合同](../design/document-services-packages.md#zelos-的-mcp-工具发现)与[桌面计划](../exec-plans/active/desktop-continuity.md)已回写。

## 2026-11-11 整根复制、协调账本与回收细目

用户要求沿TODO完成整根跨卷、外部协调账本迁移及回收细目，短测后继续。整根/协调目录现在按设备自动选复制，也支持单卷`--copy`；完整哈希、Windows DACL/备用流、目标回读、源逐项回收和树外日志共同支持强杀恢复。SQLite事务内发布冻结保护已有句柄；共享账本下只重绑定当前移动树，保留其他实例。账号API增加过滤后的候选/保留/待恢复细目与逐项实际unlink回执，桌面显示原因、近期结果及B/KB大小。

最终迁移10项及清理1项通过（26.91秒），协调/回收/实际CLI补验4项及清理1项通过（8.10秒）；此前组合18项及清理1项（32.00秒），账本/GC/HTTP消费者33项及清理1项（47.36秒）按代码影响范围复用。真实源码Electron登录、刷新两次请求、记录展开、原生存储并列及520px布局实测；前后端类型检查、Pi公开边界及执行镜像依赖清单通过。修复过程包含PowerShell模块路径、经典.NET备用流读取及目录时间API兼容问题；执行镜像补齐迁移门禁模块后复验通过。

使用独立小夹具，最高采样51706382字节，全部受控run已回收，真实用户目录保持。UI backend/profile及进程已回收；自动审批以`blocked by policy`拒绝删除本轮三处UI缓存，原样保留并停止重试。只有C卷可用，真实双卷和特殊文件系统组合保留待验；外部PostgreSQL/独立DATA_DIR、设备/卷告警与完整DISK/SBX沿原计划。[分阶段证据与源码指纹](evidence/2026-11-11-home-copy-coordinator-recovery.json)、[现行合同](../design/storage-layout.md#整个-agenthome-迁移与桌面状态)。

## 2026-11-11 GitHub CI 修复

用户要求解决连续提交的GitHub CI失败。直接读取[13a07ee打包运行](https://github.com/Hopesy/Zelos/actions/runs/42972750596)、[业务运行](https://github.com/Hopesy/Zelos/actions/runs/42972750601)及[9988697历史业务运行](https://github.com/Hopesy/Zelos/actions/runs/42350163269)：Ubuntu GNU tar读取ZIP失败；构建要求的v2运行索引被通用.gitignore规则排除；Windows desktop job运行测试前缺少dist构建，临时路径还混用RUNNER~1与runneradmin。

第一阶段改用平台对应ZIP清单工具，纳入固定checksum对应的12文件运行索引；CI统一规范化独立TEMP/账号/测试夹具目录，desktop先构建，server分片显式传入ZELOS_TEST_TEMP。重复分支运行取消旧代次，Docker上下文排除测试目录。新增三项合同回归，本机test:release 37项与完整pnpm run build通过。真实Actions结果接续核对，原业务与打包断言保持执行。

3d943fc真实Actions的Linux打包及Web检查通过；Windows继续暴露tar中文参数编码、临时JS继承根type=module、换行链接外框中心落在空白及首次进程身份查询超时。第二阶段Windows ZIP改用.NET Unicode API，tar.gz通过Node文件流传输；夹具边界显式定义package.json，新增CommonJS/ESM及中文成员回读。换行链接已在旧实现复现，修复后原生点击及遮挡拒绝通过。Windows身份查询复用同一SessionId API并省去无关C#编译，宿主模块按PowerShell自身路径导入。发布37项、桌面/进程19项通过（44.28秒，保留此前循环证据）；Linux分片已进入业务测试，仍有待定位失败，下一轮使用即时TAP诊断并限制单文件等待。

8f27d89真实Windows桌面和Web通过；Windows Server tar崩溃，tar.gz进一步改用锁定的tar 7.5.22（既有依赖版本），发布37项再次通过。Linux即时日志确认长socket路径造成启动超时、执行镜像遗漏父目录CJS模块、Chromium抢先建下载目录、取消后的访问顺序及旧夹具路径/默认连接版本问题。已补齐镜像闭包校验与对应合同；Windows专属浏览器/进程预算纳入Windows job，通用用例继续跨平台执行。源码tsc、verify:pi、存储/业务16项（19.14秒）、扩展交互6项（36.23秒）通过。一次完整构建在本机低内存时esbuild VirtualAlloc失败，随后定向编译通过；远程构建与最终分片结果继续验收。

7b694e6的[双平台打包全部通过](https://github.com/Hopesy/Zelos/actions/runs/42977544180)，[完整业务分片](https://github.com/Hopesy/Zelos/actions/runs/42977544263)暴露此前被构建问题遮住的旧夹具。第四阶段按现行SQLite/历史PGlite、插件显式选择、任务runId及持久文件引用合同修订夹具；CI提供Openbox、独立LibreOffice、锁定Skill依赖与同一Python虚拟环境，临时目录移到RUNNER_TEMP下的.Zelos-temp以隔离Git祖先。真实缺陷包括同根并发登记的事务外读取、工作空间附件提前写入任务引用，以及取消全部模型时未发布空选择；均保留原回归判据。模型配置允许服务明确提交空modelIds并保留加密凭据，普通配置入口维持原校验。

第四阶段本机tsc/语法/差异检查、CI合同3项通过；存储等首组40/41通过（86.60秒），资源桩修正后由后续组合补验；模型/搜索49项通过（43.33秒），附件/会话维护/资源设置11项通过（96.00秒）。旧数据库全链在本机负载下达到120秒限时；桌面长链本机缺少Pillow且旧手工runId触发释放保护，已按诊断补齐夹具，交由完整Linux CI复验。当前保留远端最终验收项，详细过程日志位于.Zelos-temp/ci-repair。

c2e63f4的[打包检查](https://github.com/Hopesy/Zelos/actions/runs/42982615973)、[业务检查中的Windows桌面与Web](https://github.com/Hopesy/Zelos/actions/runs/42982615974)通过；四个Linux分片完整收齐，剩余为Calc依赖、数字化插件私有Python缺失、大历史桩rows遗漏、磁盘控制预留压力及工作台运行权限回归。工作台现按持久作业核对账号、设备、工作空间和running状态，沿稳定call ID重试；真实登记失败复现与单次副作用/OCR/PDF补验通过。CI调用Skill锁定依赖setup入口，提供Calc并清理临时Runner预装SDK，测试前要求8 GiB余量且前后报告磁盘；原6 GiB恢复阈值保留。桌面项目传输夹具改为12份小附件与PNG，保持完整SHA/归档/交付合同断言。

收尾本机tsc、运行权限与CI合同17项通过（4.19秒）；真实SDK及工作台链3项通过（28.21秒）；旧数据库对话迁移7项通过（94.32秒），大历史1项通过（6.90秒），空模型配置凭据保留1项通过（1.43秒）。先前完整桌面链15项已通过，本轮针对余下工作台用例及其前置数据补验。最终Actions待收齐。

8c806bc的[打包](https://github.com/Hopesy/Zelos/actions/runs/42986258927)全绿；[业务](https://github.com/Hopesy/Zelos/actions/runs/42986258961)Windows 99项、Web 203项及Linux第2/3分片全过，第1分片Node 314通过/46跳过。第2分片恢复363项，测试前后均约23 GiB可用，关闭此前控制空间压力故障。剩余两点：第1分片后置Python长路径夹具把384字节UTF-8放进单目录名；第4分片数字化引擎source.json按原字节固定，而Git将来源CRLF转为LF。

最终补齐多级Unicode长路径，持续覆盖超过260字符；数字化runtime/来源快照设为保留字节，445份文件恢复原始行尾，忽略行尾差异为空。1508份暂存运行文件全部匹配既有索引，checksum仍为280f3a5d3be15d8a81c3854fff8f4e03d105804850371ec0f559ffdd652777e0；两份来源索引109项新增干净检出回归。Python交付19、审查17、评分9、预检5共50项通过（15.54秒），CI合同4项通过（1.18秒），真实数字化宿主1项通过（56.43秒）。CI把四组Python短检查前移至服务端长回归之前，并统一UID/TEMP后完整收集每组结果；.gitattributes纳入业务与打包触发范围。原始业务算法与固定摘要保持，最终Actions继续核对。

3445516双平台打包、Web、Linux四分片和Python50项均通过（服务端1384通过、67项条件跳过）。Windows额外存储测试捕获Chromium done/页面销毁后空目录删除ENOTEMPTY竞争；旧实现两项专项复现失败。修复为最多10次空目录删除，每次重核身份，25–225ms有界等待，目录替换立即保留。补验浏览器下载、真实强杀恢复、完整资料预算12项及清理1项全过（51.41秒+2.61秒），峰值57638036字节，独立run已回收。修复后两项专项亦通过（0.63秒）；固定资源445文件行尾修复与1508份摘要验证继续保留。

8fd18a0的真实Actions桌面101项、Web203项及服务端第2/3/4片全部通过，第1片仅PDF渲染测试的收尾hook报ENOTEMPTY。PDF业务断言通过，夹具删除目录前遗漏关闭LocalExecutor，后台维护可能继续写入。核对同类实例后统一修正13份夹具：关闭执行器及重启实例、等待后台维护，再回收目录；嵌套测试使用自身清理hook。短测14个实际用例通过，另1个无匹配文件报告通过、1个打包搜索用例按环境跳过；搜索缺fd与Office独立入口缺失各1项保留环境诊断，已配置依赖的完整Linux CI继续验收。两组本机运行75.81秒及25.48秒，部分并行；原有业务断言保留。

最终实现6e745dd的[Business checks](https://github.com/Hopesy/Zelos/actions/runs/42997385101)6/6成功：Windows桌面75项及原生专项26项、Web200项及同步CLI合同3项全部通过；285份服务端测试文件由四片完整执行，分别316/363/334/373项通过，共1386项通过、67项按平台条件跳过、0失败/取消；Python四组50项通过。PDF渲染及清理在Linux实际通过。第3片首次原生窗口截图为空及Chromium UnknownVizError，保留job130444754230的失败日志；同一提交仅重跑该分片并开启诊断，job130453277511的334项通过，两项图形捕获实际成功。该轮重跑事实单列，图形异常具体触发条件保留原始诊断供后续复现定位。

3445516的[Packaging checks](https://github.com/Hopesy/Zelos/actions/runs/42990409921)Ubuntu与Windows均成功。后续变更仅浏览器空目录回收、执行器夹具及文档，已核对差异清单，打包输入保持；正式证据明确记录打包与业务各自提交及复用范围。最终原始日志逐一核对提交身份，重跑日志同时保留原始任务ID和attempt，详见[验收证据](evidence/2026-11-11-github-ci-repair.json)。本轮CI目标验收完成，源码已推送main；收尾仅更新合同、接续摘要与证据，原本机.codex/hooks.json保留。

用户随后要求继续解决偶发图形捕获，短测后提交并push。核对Electron 44.4.5源码及既有记录：捕获会返回未就绪表面、空图像与UnknownVizError，原网页/预览仅捕获一次，原生窗口固定等待300ms后也仅枚举一次。新增共用捕获入口，只对明确图像失败有界重试和重绘；保留取消、目标销毁、整体截止、原始错误及次数。原生窗口按精确来源身份等待，Linux显示入口先等待Openbox就绪并保留诊断，新增手动Graphics checks快速复验。旧代码2项定向检查失败；修复后捕获/打包13项通过（8.97秒），原浏览器Agent/预览4项通过（60.73秒）。真实Windows Electron在注入一次故障后又产生一次原生UnknownVizError，第三次捕获成功；两份预览与含子视图的原生窗口均按真实图像像素验证。Linux短测继续验收，详细日志及图像位于.Zelos-temp/ci-capture。

4d113e0已推送，双平台打包通过。首次独立Linux图形短测在业务测试前捕获Openbox首次连接显示失败，而紧接着的X查询可成功连接；该状态此前由静默后台启动掩盖。显示入口继续补齐独占Xvfb、`-noreset`及X连接探针，再启动和等待窗口管理器，原始显示日志保留。此修正按独立图形短测复验，完整业务运行保持独立状态记录。

最终a807e3e的[Graphics checks](https://github.com/Hopesy/Zelos/actions/runs/43007340598)12/12通过，0跳过/失败/取消，实际测试32.15秒；原浏览器Agent与双视口预览链路一并执行。[Packaging checks](https://github.com/Hopesy/Zelos/actions/runs/43007338704)Ubuntu/Windows均通过。本机捕获/打包13项、原链路4项、CI合同4项共21项通过，实际测试合计70.92秒；Windows runner上真实捕获用例另有2.49秒通过证据，该旧job后续随新版提交取消，仅保留已通过用例范围。已查看原生浏览器整窗截图，标签、子页面及接管输入完整。按用户短测约束完成本轮验收，[全量业务CI](https://github.com/Hopesy/Zelos/actions/runs/43007338679)在收尾时仍执行，正式证据单列其状态快照。实现与记录推送main；源码指纹、原生失败及恢复、图像摘要和各运行版本见[图形捕获证据](evidence/2026-11-11-graphics-capture-recovery.json)。
## 2026-11-22 XDTerminal 容器全流程与服务恢复
<a id="xdterminal-full-20261122"></a>

用户授权开启真实图纸和容器独立服务测试、自主修复服务端，并指定 `deepseek-flash`。当前 `xdterminal-service/default` 从旧模型改为该模型，配置revision2，真实连通测试3286ms通过。实际三行图像A2A节点16.066秒交付正确JSON；等待中断后接续同一taskId和取消终态均通过。

上传HTTP500定位到持久卷重新挂载后 `st_dev` 从2112变2096，inode502896及实际命名卷保持；存储账本新增FSID，在身份匹配且无活动写入、租约、迁移和回收时刷新设备编号及资源物理信息，保持操作与引用历史并使计量重新测量。旧部署离线备份保存于受限服务目录后，一次性核对并登记FSID。Windows输入包发布改为复用既有短暂占用重试，同时保持Linux受约束文件操作；XDTerminal扩展整项目HTTP/Pi场景214.179秒通过。补齐`agent_retry`的A2A投影与调用方活动事件，保留脱敏错误、次数和退避时间。

回归日志：`.Zelos-temp/xdterminal-full-20261122/`。存储/解包24项、存储资源/发布20项、Linux挂载1项、活动API/SQL9项、部署6项及最终调用方日志/节点18项通过，分别统计。完整容器验证发现新模块漏入工具镜像，补齐清单后`verify:pi`及整包验证通过，涵盖应用/工具、三账号隔离、持久化重启与成果读取。最终服务已切换 `zelos-app:service-20261122-verified` / `sha256:3b483d70c00e2549cec5d7870af31af725a38720b82a584cda3eed1746f20b75`，源码摘要 `412b0b298258e3d2abbbbedf0e9d5119cdbc8c772b700eb1cce696d0a52c75a7`。工具镜像独立固定为原已验版本，三账号原资源保持兼容；XDTerminal节点资源更新`base@5`，应用设置revision3已保存和重启回读。正式部署5项检查及最终真实节点恢复/取消通过。额外Windows整目录复制出现既有超时，移除本轮改动的隔离基线同样重现，沿技术债维护。

完整图纸结果：8排82行26边，结构/坐标/证据/Excel校验和HTTP成果回读通过；82行字段一致，71YD用途与JD三组短接侧别保留差异。全程4195.98秒，含一次1小时等待上限后的同批次接续；54个远端任务49完成、5连接错误失败，内部模型请求728次。候选镜像的工具依赖问题、模型多轮取证和连接重试均保留证据；最终修复版本的完整耗时尚待单独测量。正式默认模型保持本轮整图验证的`default@2`，原生协议仅完成对照小节点并单列profile。下一步围绕调用方TD-17的明确差异和慢节点定点处理，报告在XDTerminal `.xdterminal-temp/zelos-full-20261122/验收报告.md`。

## 观察节点执行约束与耗时验证（2026-11-23）
<a id="observation-node-20261123"></a>

用户再次授权直接修改Zelos，解决观察节点沿通用任务执行、重复装包与临时编写算法的问题。A2A新增通用`executionMode=observation`，复用Pi公开`noTools: all`与空工具选择、原生会话/历史/重试/取消/日志。模型直接收到图片、提示和结果Schema，返回JSON；宿主复用Schema校验及FilesService保存、核验、登记交付，失效响应保留原生记录。调用方继续管理整图算法与后续流程。

真实同输入/同Schema/同档位对照：1QD medium由421.820秒/26次模型请求降至165.433秒/1次，13行字段与既有核验基线一致；JD连接low由290.426秒/22次降至84.632秒/1次，工具调用均0，JD侧别仍有原开放差异。首次密集JSON触及16K输出上限，独立32K配置复测通过后发布为`deepseek-flash/default@3`，协议仍为Anthropic兼容路径。最终默认配置下三行图正确、同任务接续及取消通过，活动回读toolCount=0。

服务镜像`zelos-app:observation-20261123`已部署，ID `sha256:0f2e700810c0df1fb85021a5ef60a87f2b32444cd0d67cc00dec980b9183d418`。工具镜像维持`zelos-app:service-20261119-24bd6371`；正式部署5项及XDTerminal8070重启健康通过。编译、Pi边界、4项观察模式、20项A2A兼容、调用方8项节点回归、独立ZIP/wheel/sdist均通过。Pi大回归首次228/231，三项失败最终均定点复验通过。Windows长路径夹具使用较短的测试目录后通过，异步后台投递单独复验通过；虚拟模型分支摘要两次出现计量冲突，最终当前代码独立复验、旧镜像Linux/Windows对照均通过。首轮计量并发冲突沿技术债观察，保留各轮日志。

证据：`.Zelos-temp/observation-node-20261123/`和XDTerminal `.xdterminal-temp/zelos-observation-20261123/验收报告.md`。新整图总耗时及71YD用途/JD侧别沿调用方TD-17接续。

## XDTerminal整图耗时实测（2026-11-23）
<a id="xdterminal-full-20261123"></a>

用户要求测量完整Zelos图纸识别耗时。本轮使用同一PRSC53原件和转换页、全新隔离任务、关闭结果缓存，保持`observation`服务镜像、`deepseek-flash/default@3`及32K输出预算，采用正式4并发。原件准备至成果生成1215.612秒（20分15.6秒），提交后识别1212.577秒；上轮2并发且含宿主接续的诊断运行4195.98秒，本轮减少约71%。调用方418份源码前后摘要一致。

41个远端任务中39成功、2次证据source常量Schema失败后由宿主重试完成；48次内部模型请求含7次连接/传输错误，工具调用与依赖安装均0，实际档位29 low/12 medium。8排82行26边，行字段及排用途与基线一致，硬校验、重启回读和HTTP下载核验通过。JD三组短接端点为right—left、基线left—left；宿主响应目录首次创建前有4次本地重试，全部计入时间。调用方TD-17/18分别记录内容/Schema反馈和目录时序。

证据：XDTerminal `.xdterminal-temp/zelos-full-20261123/验收报告.md`及`round-1/verification.json`、`comparison.json`、`remote-audit.json`、`metrics.json`、`readback.json`。本轮保持已验证服务镜像和默认配置，测试隔离服务已关闭，正式服务持续运行。
