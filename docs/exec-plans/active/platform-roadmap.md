# 平台与跨系统后续路线

## 接续摘要

- 2026-11-07用户安排：当前实现已提交并推送 `9988697`，清理交接与紧凑评分基线已保存；用户清理测试产物后开启新任务。恢复统一从[桌面计划清理后TODO](desktop-continuity.md#清理后-todo新任务按序接续)进入；ACC-02剩余短接/外线/电缆质量及从零复测继续待验。原始日志路径按历史证据理解，清理后使用原件和新隔离数据重新取证。

- 2026-11-06当前入口统一沿[桌面计划](desktop-continuity.md#接续摘要)：Windows新MCP/Hook/view_image安装及Linux独立容器已按各自版本实测；两原图质量与工具空转恢复继续推进。当前按普通任务执行，旧goal暂停及旧磁盘容量为历史现场。最新完整Pi230项零失败，空转恢复候选待安装复测；本表ACC-02/DOC-06沿桌面计划更新验收结论。

- 2026-11-05 D0 数字化插件已复用固定ReCAD/RePDF公开引擎，本机22项及独立能力包离线导入/共享缓存/完整PDF/重启通过；XDTerminal新资源已同步为58文件、摘要 `2ee8698d…0aa9f8fc`。实际安装/容器、首次环境与原图质量继续接续，旧数字化源目录删除被自动审批阻止。详细事实及后续统一在[桌面计划](desktop-continuity.md#接续摘要)，证据 `logs/d0-digitize-verification-20261105.json`。

- 2026-11-05 D0 接续完成旧默认核验/CAD bridge 退出和可选独立 HTTP MCP Compose；修复标准交付来源 document 字段与 CLI ServiceResources 注册遗漏。Pi226/226、真实HTTP双包、交付/CLI与发布回归通过；本切片详细版本、失败与复跑及后续数字化/安装/容器/原图验收集中于[桌面计划](desktop-continuity.md#接续摘要)，证据 `logs/d0-verifier-verification-20261105.json`。

- 最新交付要求（2026-11-05）：用户明确打包、容器随新资源与旧资源退出同步实施。D0/DOC-06 与 R1/R3 联动更新依赖/锁文件、能力目录、安装器、服务/执行镜像、独立新文档服务镜像及部署/升级流程；固定新 npm 依赖、文档启动适配及能力包依赖闭包已改，静态 schema 改为 Pi tools/list 动态发现并通过场景调用验证。旧桥接、业务资源及最终产物实测继续实施。合同见[打包设计](../../design/packaging.md#新文档资源迁移的交付合同2026-11-05)。
- 最新基线确认（2026-11-05）：用户明确场景 Skill/MCP/提示词/任务统一对齐 XDTerminal，使用新 ReCAD/RePDF MCP 并移除旧 CAD/PDF MCP 与重复处理入口，随后固定新基线完成遗留项。具体执行与退出清单集中在[桌面计划 D0](desktop-continuity.md#进度与剩余工作)，此处 DOC-06/ACC-02 沿用其结果；此前 mcp=[] 实测保留历史版本范围。
- 最新顺序（2026-11-05，替代上一轮发布后直接迁移安排）：XDTerminal 最新业务资源作为权威来源，先核对并对齐桌面测试配置，接续旧 ACC-02 质量修复/复测，再优先替换 XDTerminal；XDTrace 后续。审计确认核心共用、资源仍有差异，具体见[桌面一致性合同](../../design/xdterminal-service-deployment.md#桌面验证与-xdterminal-的一致性)与[桌面计划](desktop-continuity.md)。
- 当前现场更新：第十一轮临时运行目录已缺失，最后 report 无 finished，主/智能 running、保护 completed 属 09:15:19 快照；保留 logs 并整理现有成果后安排新数据复测。原 goal 保持 paused。此前“核对原数据库”接续以此现场更新为准。
- 端口调整已实现并验证：独立 ReCAD/RePDF REST 默认 18771/18772、HTTP MCP 18773/18774；XDTerminal 启动、客户端和部署默认已同步。双类型检查、12 次真实进程默认/CLI/env 覆盖、MCP 3 项、XD 配置 8 项通过，1 项启动回滚按原测试开关跳过；测试进程/目录已回收。npm 0.1.0 保留原已发布默认，本次源码端口更新待后续补丁发布；现有包可显式 --port 使用新端口。

- 目标与约束：按顺序完善独立服务接入；XDTerminal/XDTrace专用账号和Token，分别配置模型及调用方资源，沿HTTP传输。源码、本机进程、独立测试数据；固定Pi公开能力优先。SVC-01–05、INT-02本机闭环完成，当前接续ACC-02原图质量；桌面、SDMS实操与OPS沿下表。
- 最新用户约束（2026-11-05）：XDTerminal、XDTrace 各自已有 PDF/DWG 能力，服务接入复用调用方的解析/转换、资产、Skill 和按需提供的 MCP/环境入口。Zelos 负责通用 Agent 执行与资源接入；后续 INT/ACC/OPS 按调用方已有能力验收，桌面 PDF/CAD 插件归独立桌面需求。现行合同见 [能力归属](../../design/xdterminal-service-deployment.md#xdterminal--xdtrace-的-pdfdwg-能力归属)。
- 独立包切片已交付：统一代码/REST/MCP入口、双传输/双后端、Python准备、开源源码与npm分发完成。当前实施桌面 D0 资源对齐，接续 ACC-02 复测，再优先完成 DOC-06 的 XDTerminal 迁移；保留原模块逐项核验。用户已清除旧原生 goal，按普通任务继续。
- 当前切片（2026-11-05）：标准脚本接入已修复并验证。新增调用方Skill的run.mjs长路径启动器与prepare_project_input.py分包校验/整理；crop CLI开放strip-tile-size并接受已发布的layout 1.1，合并invalid返回非零退出码，像素佐证复用Pillow。A2A流程统一为观察→端子初合并→拓扑→最终合并→项目预检；Zelos/Pi源码、后端及依赖指纹保持。第十一轮drawings-pipeline已于本机08:43:36启动，session77772，主任务c9622c1f-ff82-489a-b9b7-2606e5a4befa；运行版本冻结，人工介入0。
- 当前运行接续（2026-11-05状态核对）：goal为paused，原session77772已返回Unknown process id，Windows进程查询也未发现drawings.mjs/drawings-pipeline验收进程。最后report观察时间为本机09:15:19：主任务c9622c1f-ff82-489a-b9b7-2606e5a4befa与智能9acf0b34-9e71-42a9-8a05-d432ab3f5736记录为running，保护70b740f5-092a-4632-ba14-faeff0605da7为completed；XD两页processing，finished与最终通过结论尚缺。此为最后快照，实际持久任务/attempt状态待查。两子已成功运行prepare_project_input（event1666/908），标准crop/merge仍待回执。本轮已确认该临时根目录缺失，接续改为核对 logs 保留的会话/成果与运行指纹，并以新隔离数据复测。最后报告磁盘剩余约4.81GiB。智能曾尝试创建C:/xdw联接并报错，收尾先核对实际链接及归属。
- 最新真实验收：第十轮drawings-dispatch于2026-11-05本机07:27:46–07:55:56完成，1689740ms，session37973退出0。主任务c0371f75-67ea-476b-ac60-61281315882c及两子均completed/full，5个attempt均finished；XD两页succeeded，Excel实际下载回读通过，interventions=[]。智能子任务沿原任务自主修订一次；主任务经Pi agent_before_settle触发一次completion_review后完成。final-review.json、terminal-state.json和excel-readback.json保存证据。
- 原图质量：保护244/244编号、38/40短接组/117个成员；4XD的17–19与20–21被合并。智能8个strip_name均拼入独立purpose，原严格身份评分0/226保留；按独立原图“代号+用途”对应后211/226编号、21/30组/50个成员，设备23/23、外线11/11、功能11/11。其余缺项含-X0(AC)的叉形标记混入编号、-X41重复13、-X61重复25及后续行错位。诊断单列intelligent-identity-diagnosis.json与intelligent-current-fields.json，原成果保持。
- 电缆质量：保护16/17出口、带位置标签8/13；智能16条电缆，编号15/18、编号+粗区域8/18、编号+自身出口线带1/18、去向2/18。独立18出口参考已查看原图与叠加图，横向±14原像素、沿线覆盖裁图；去向仅NFKC/空白/前导“至”规范化。第七/八轮线带1/18、1/18，去向7/18、5/18。模型建立参考，人工确认、精确箭头尖端、芯线和全图误检继续待验。
- 已修复：XD共用export_results.validate_result_semantics检查同排重复非空端子号，保留NFKC后的文字身份和各行原值；每个重复字段须有自身开放复核及相应状态。跨排同号、前导零和字母后缀按各自身份保留。补齐排代号与用途分列、叉标与编号分别取证。第十轮原稿回放检出4个重复字段，6份历次稿保持字节不变，identity-replay.json留证。
- 已验证版本：Zelos cb97e58、XD e1fe3b5加既有修改；Pi1.4.0/pi-code1.5.2。第十轮workspace-dispatch-live/finished全部运行指纹一致。运行结束后才修XD校验，Python76/76、交付/Skill/Pi19/19及增强独立包1/1通过（1项与19项重叠），identity-report.json；新Skill456435字节、checksum075d1bd62c9e5aaabdebe6a263911cfa927f5f634aab12687afd49c8c876c7aa，最终指纹workspace-identity-verified.json。Zelos运行代码保持，先前verify:pi、Pi221项、派发9项与生命周期26项继续保留版本范围。
- 开销与脚本：296次模型请求、172次本机命令；主/智能/保护缓存95.65%/97.07%/96.86%，平均首内容1.67/3.65/3.59秒，原生压缩0。Skill目录349、子任务末次Skill内容1766 Token为SDK估算，价格未配置。两子实际运行project_delivery组装/预检；merge_and_validate未见执行回执。Windows长路径、复制脚本路径与自建生成器仍有重复纠错，后续优先复用现有坐标合并能力。
- 下一动作：goal保持paused；先按 workspace-pipeline-live.json 整理第十一轮保留报告与成果，原临时目录已缺失；对齐桌面有效资源与任务合同后另建隔离数据复测。保持470编号、70组短接和35出口分母；检查新重复号门槛及标准crop/merge实际调用，复查-X41区域尾部、编号/短接和电缆坐标。当前本机Python136通过、1个旧本地样本缺失跳过，项目/恢复17通过、最终发布包/Pi3通过（重叠1）、HTTP合同v1–v4共4通过；新Skill471212字节，checksum b50996e36a17bc0388ca984c00605f3ec88ec7ae2b14d50ff6b35dcff8993b0d。真实保留输入21区域、25端子切片和23连接视图逐像素对照通过；这项为原图裁图诊断，新模型识别结果待复测。详见pipeline-report.json与[标准脚本接入修复](../../histories/desktop-pi-evolution.md#2026-11-05-acc-02-标准脚本接入修复)。随后接续调用方标准工具流程、芯线、四路排队/恢复及SDMS。
- 留证与磁盘：第十轮118次view_image及2次原生read、44份任务脚本、42份外部工作文件、90份必要输入、原生会话gzip已保存。更早8轮事件净回收1719100834字节，本轮6份事件379287358字节压缩为77723935字节后净回收301563423字节，均回解及SHA256复核；诊断工具支持同名gz。ALovrt递归清理被自动审批blocked by policy拒绝，838文件419087243字节保留，禁止换方式重试；C:/zdt/ae9b的10682722字节保留用于生成器诊断，旧受限目录同样保留。当前C盘约6.4GiB。未构建安装器/镜像，未提交/push。

## 独立服务接入实施顺序

目标：一个独立 Zelos 服务供 XDTerminal、XDTrace 分别调用，账号、模型和资源归属清晰，过程可查询、状态可恢复，继续复用 Pi 原生能力。设计正文见 [服务接入方案](../../design/xdterminal-service-deployment.md)；本表统一管理实现与验收状态。

优先级及依赖：SVC-01 → SVC-02 → SVC-03 → SVC-04 → SVC-05；随后 INT-01/INT-02 接通完整原件项目，再完成 ACC-02。OPS-01/02 在部署任务中接续。文件分析、HTTP 上传/下载、fileIds 与哈希校验为已确认基线。

| ID / 优先级 / 状态 | 当前基础与具体交付 | 依赖、代码入口与验收条件 |
|---|---|---|
| SVC-00 / P0 / [x] 文档完成 | 统一记录两账号方案、登录与 Token、模型文件/API、持久记录、工具位置、文件传输及实现差距；同步计划与导航 | 已回读现行文档并检查引用；当前能力和待设计字段分别标注 |
| SVC-01 / P0 / [x] 实现及本机验证 | `service:accounts ensure/list/issue/revoke`，稳定服务身份、密码哈希复用、凭证排他导出、事务失败回滚、旧数据和备份兼容 | CLI、HTTP 登录及模型保存、A2A 任务/文件隔离、轮换撤销和重启通过；部署账号在部署任务初始化。证据见上述实施记录 |
| SVC-02 / P0 / [x] 实现及本机验证 | 账号内命名配置快照、CAS 版本、默认选择、A2A `modelProfile`、任务加密配置绑定与子任务继承；保留现有文件/API 配置入口 | 两账号三配置经真实 Pi HTTP 夹具验证；覆盖文件/API 更新、父子选择、在途绑定、OAuth 刷新/撤权、重启与备份。源码、模型凭据及原生循环继续复用 Pi；真实供应商与图纸质量归 ACC |
| SVC-03 / P0 / [x] 实现及本机验证 | `/api/service-resources` 发布账号资源版本，A2A `resources:{name,revision}` 原子绑定；固定 Skill 文件、MCP 连接/schema、上下文与环境设置，沿 Pi 加载、权限、hooks、回执及取消机制执行 | 两账号隔离、旧版本及子任务、默认权限、入口失效/schema 漂移、撤权/重启/备份及真实 OAuth 夹具通过；执行入口为 cloud 独立目录/已登记工作空间和调用方 HTTP/stdio MCP。具体资源范围见服务方案第 5 节；真实环境及容器执行归 ACC/OPS |
| SVC-04 / P1 / [x] 实现及本机验证 | Bearer `/api/a2a/tasks/:id/activity`、持久发现顺序与字符串身份；主子任务工具摘要/耗时/错误/回执、模型分项与压缩指标；XD 原时间线接入和检查点恢复 | 最终服务端 38/38、XD 活动 11/11、跨服务交付 3/3；覆盖晚到小编号、分页/重复游标、撤销/跨账号、重启/备份；当前 Vue 组件展开与刷新 7 条无重复。真实供应商、SDMS 业务流程及多连接 PostgreSQL 故障验收接续 ACC/OPS |
| SVC-05 / P1 / [x] 实现及本机验证 | 活动故障时问题/答复继续，终态补取晚到回执，并发/元数据刷新复用观察；强制终止验证账号、配置快照、文件、消息、Pi JSONL 与在途回执；复用现有备份及关联新任务合同 | Zelos 36/36、XD 与两端 HTTP 21/21，当前 Vue 恢复/卸载实测；single 中断保持状态和待确认回执，等待问题沿原会话恢复；跨主机 PostgreSQL/容器卷与真实供应商由 OPS/ACC 验收，见上述 history |
| INT-01 / P1 / [ ] 三入口实现及本机闭环完成，SDMS实操待验收 | library/imports/直接PDF统一完整原件project；页接收、证据、屏柜、共享活动、取消/重试、旧20+1、失败清理与可迁移项目均有回归；执行租约保护终态日志和归档 | 依赖SVC-03；最终HTTP/Pi/RePDF、重启/新场站/复制及归档时序通过，详细结果见接续摘要；SDMS场站实操待连接恢复，真实供应商另归ACC |
| INT-02 / P1 / [x] 实现及本机闭环验证 | 持久答复、verified原件接收、rerunProject、版本/审核/选择历史、完整原件候选接收与复制来源留存；图纸界面选择/回退、重放/409和多问题/取消/补跑已实操 | 候选专项20/20、最终HTTP/Pi/RePDF项目1/1、Web构建及新候选界面通过；准备回滚、证据失败、取消/重启、独立审核、复制均有断言。真实供应商、真实原图质量和宿主接入接续ACC/INT-01 |
| ACC-02 / P1 / [ ] 第十轮自主执行与接收通过，质量修复继续 | 权限/引用修复真实验证；同任务返工、Pi原生完成核验、两页接收和Excel通过。新重复编号校验76项Python、19项服务/Skill及增强包通过 | 固定470编号、70组短接及35出口原图评分保留，补确定性合并与编号/连接质量后再真实复测；四路与部署沿后续计划 |

每个实施切片先核对 Pi 公开能力和当前源码，更新本表证据后再进入下一项。涉及 Pi 改造时运行 `pnpm run verify:pi`、`pnpm run test:pi`；其余使用受影响的本机协议与业务测试。完成判据包含实现、所测版本、命令/样本、结果和待复测项。

INT/ACC/OPS 的资源接入验收继续确认调用方 PDF/DWG 资产、Skill 及工具入口的归属、版本、可达性和授权；覆盖“调用方已准备资产、mcp为空”与实际需要工具时“调用方提供MCP入口”的流程。2026-11-05 已核对前者的现行代码与实测配置；XDTrace 实际入口及后者的专业工具联调随相应项目接入验收。

ACC-02 收尾切片已沿Pi公开agent_before_settle落地；正常完成、初次遗漏、成功核验后再执行命令、晚到子任务消息、明确blocked、未知回执、取消、输出截断、计划模式、在途子任务、扩展重建及持久化失败均有回归。字段切片继续沿同一原图分母，对照原始观察、逐字段来源位置、生成映射与主任务复核，保存全部失败轮次；新版本完整原件质量继续以实际运行验收。

大型文件按需加载、签名 URL、上传缓存失效恢复、数据保留周期与清理联动作为容量/生命周期增强，依据实际数据量、失败或磁盘指标排期；现阶段沿用已确认传输方案。开发中间文件使用隔离临时目录并回收。

## 共享文档能力实施计划

目标：独立发布 `zelos-recad`、`zelos-repdf`，各项目安装同一包即可使用代码调用、REST或MCP；Zelos可仅通过MCP接入。2026-11-05用户确认两个公开包和AGPL-3.0-or-later许可，替代此前六包布局。内部保持protocol、引擎、runtime与适配层分离，共用私有开发源码编入产物。设计见[共享文档能力](../../design/document-services-packages.md)。

| ID | 状态 | 当前交付与下一动作 |
| --- | --- | --- |
| DOC-00 | [x] 方案审核 | 两个包、双传输/双后端、统一服务、安装与许可合同已确定 |
| DOC-01-F | [x] 独立基础整理 | 从XDTrace工作区复制402/24文件，保留原改动；来源SHA256及原模块回归留证 |
| DOC-01 | [x] 包与工具合同 | zelos-recad/zelos-repdf 0.1.0；Node>=24.13.0，MCP SDK1.32.2、Zod4.6.7；schema复用与jobId幂等 |
| DOC-02 | [x] RePDF统一产物 | 编译JS、类型、WASM依赖、protocol/client/runtime/service/mcp子入口及统一CLI |
| DOC-03 | [x] 运行生命周期 | 共用DocumentStore/JobQueue、隔离worker、proper-lockfile目录独占、等待关闭及包外数据 |
| DOC-04 | [x] RePDF MCP及Windows验收 | 四种组合、六种专业操作、上传/下载/图片、取消及会话重建；Zelos/Pi真实客户端通过 |
| DOC-05 | [x] ReCAD MCP及Windows验收 | 四种组合、五种DXF操作、通用HTTP客户端；setup/doctor共用Python准备，原几何/字体/XREF回归94通过 |
| DOC-06 | [~] Zelos新连接器及动态发现已验，场景/交付迁移进行中 | 实际McpRuntime→pi-mcp完成双引擎×双传输渲染/图片；新默认连接采用协议发现，场景→Pi模型请求→HTTP调用及19项MCP专项通过。接续D0业务资源/任务合同/交付与XDTerminal优先替换 |
| DOC-07 | [x] 候选包验收 | Windows/Linux实际tarball、各八组合44操作、12项直接引擎/CLI/HTTP、严格类型消费者、随包源码重建及Zelos/Pi客户端通过 |
| DOC-08 | [x] npm发布与registry验收 | zelos-recad/zelos-repdf 0.1.0公开可安装；latest/next均为0.1.0，registry integrity与已测包一致，全新安装/运行/源码重建通过 |

### 当前实现与验证

- 每包提供统一命令serve/mcp/doctor/setup/run，保留原文件CLI和service别名。HTTP/stdio共享工具注册；local直接调用runtime，remote调用同一/client。服务、MCP与代码使用相同文档/任务/成果身份，无需额外维护ID映射。
- 专业工具由requestSchema派生，调用方在提交前生成并保存jobId；同ID同输入复用，冲突明确报错。MCP等待取消保留后台任务，job_cancel显式取消；状态和成果通过持久ID恢复。
- HTTP MCP每请求验证凭据、Host/Origin，同身份上传/下载。SDK管理POST/GET/DELETE及会话，最多64会话、默认30分钟空闲过期；专项发现被动GET流阻碍过期，已修复并回归。
- stdio使用显式input-root/output-root，realpath授权，stdout纯协议；工具错误用结构化回执。图片上限4MiB（Base64前）以兼容Zelos/Pi消息预算；大成果下载/导出。
- ReCAD本地启动复用或准备固定Python依赖；包外版本化环境带准备锁、失败清理和真实PDF/PNG探针。Python3.10+为系统前提，显式RECAD_PYTHON优先。新环境安装及二次复用实测通过。
- 许可由用户确认AGPL-3.0-or-later；主许可证、第三方清单、可编辑TypeScript/共享源码与重建入口随包提供。CAD保留字体许可证和LibreDWG源码、补丁、哈希及构建配方。

### 证据

- 独立来源与基础：[ReCAD](../../../../recad/tests/evidence/standalone-foundation/README.md)、[RePDF](../../../../repdf/tests/evidence/standalone-foundation/README.md)。原四包候选为历史阶段，见各自package-foundation证据。
- 当前：[ReCAD MCP验收](../../../../recad/tests/evidence/mcp/README.md)、[RePDF MCP验收](../../../../repdf/tests/evidence/mcp/README.md)。记录源码回归、八组合、Zelos/Pi、安装/源码重建、平台和最终npm回执。
- Windows回归ReCAD94/94、RePDF15/15；Windows registry MCP八组合48次操作（含4次CAD资源包），Linux八组合44次专业操作；实际Zelos/Pi四组合渲染/图片通过；等待取消、图片预算和会话过期专项3项通过。
- 新验证目录由创建它们的脚本核对归属后回收。既有自动审批拒绝目录继续保留，清单见package-foundation/blocked-cleanup.json与document-service-tooling/.tmp/retained.json；本轮旧构建和Linux下载142251740字节清理也被自动审批拒绝，见mcp/retained-builds.json。原ACC-02目标保持paused。

### 发布后接续

1. 先按桌面计划核对旧运行证据，以 XDTerminal 最新 Skill、提示词、工具、模型、输入和 v4 交付合同对齐桌面调试，再接续 ACC-02 原图复测。
2. 优先在 XDTerminal 固定已发布版本并切换可回退入口，完成真实 A2A 接收；XDTrace 后续。当前源码端口更新进入下一补丁发布，已发布 0.1.0 使用显式 --port。
3. 各自执行原件预处理、CAD几何/字体/XREF、成果接收与业务回归；确认后收拢原复制模块。
4. 完整主子任务资源继承、业务取消和原图识别沿INT/ACC接续；Pi公开SDK优先，本次未改Pi实现。
5. 容器部署按独立部署任务执行；本轮Windows与WSL原生进程验收。

## Pi 与长任务

| ID | 状态 / 待办 | 验收入口与条件 |
|---|---|---|
| P1 | 请求分项、原生压缩观测、分类公平调度和能力目录已实现；真实长任务策略与吞吐待验收 | 结合 D5/D6；对比成本、延迟、任务完整性、压缩后恢复与公平性 |
| P2 | 待完善会话恢复、输入/分支、端到端取消、撤权、工具回执及重载的组合故障验证 | 使用现有 Pi 生命周期；覆盖在途调用、一致性及失败回滚 |
| P3 | 模型配置与任务路由接续 SVC-02；候选能力和恢复策略待后续完善 | 复用 ModelRuntime 与原生重试；评估 MCP 生命周期及可选无状态共享 |
| P4 | 待评估持有完整 AgentSession 的独立 worker，以及 pi-durable、pi-env、Chord | 先记录公开能力、可删除的重复逻辑、嵌套回执、Windows 取消、迁移/回退条件 |
| P5 | 持续维护原生 Pi 对照与桌面/CLI/A2A 一致性；外部插件兼容样本待补 | `verify:pi`、`test:pi` 和真实使用；公开接口覆盖内部适配时迁移 |

## 跨系统与业务能力

| ID | 状态 / 待办 | 验收条件 |
|---|---|---|
| UI-01 | 待完善项目级任务与交付面板 | 显示原图、页/视图、当前尝试、校验状态、问题与文件版本，保留耗时和层级折叠 |
| INT-01 | 完整原件项目接入，按上方实施顺序跟踪 | 沿用文件分析与传输；原件聚合、页映射及新旧任务兼容 |
| INT-02 | 项目交付与问题答复，按上方实施顺序跟踪 | 来源/任务/文件版本、业务核验、关联补跑与复核 |
| ACC-01 | 真实多图纸与识别质量验收 | PDF/DWG、多页/布局、非端子图、模糊字段、关联原件；与桌面 D3–D6 接续 |
| ACC-02 | 独立服务真实接入验收，按上方实施顺序跟踪 | 两账号、同样本、过程查询、恢复和成果消费；容器及跨主机验证按部署任务安排 |
| CAD-01 | Zelos 自主使用/桌面插件待验证 DWG Unicode、多图框、可见纸空间视口、透视和非矩形裁剪 | 固定插件 DWG MCP 版本，逐原图核对解析警告、几何、图签及覆盖；XDTerminal/XDTrace 接入采用调用方已有能力，沿 INT/ACC 验收其资产与入口；已有第六轮来源部分缺失，结论按可回读证据使用 |
| PERF-01–03 | XDTerminal 四路配置、拓扑/批次优化、CLI 会话复用和增量计费待跨仓库核对 | 旧 TODO 记为已写入；后续在该仓库核对设置持久化、重启、隔离、真实收益、准确性与计费 |
| TRACE | XDTrace 真实自主识别及业务 A2A 联调待用户安排 | 保留独立原图评分、人工介入、状态/问题与成果接收；已有人工诊断续跑的取消决定按原条件保留 |

## 运行、发布与后续增强

| ID | 状态 / 待办 | 验收条件 |
|---|---|---|
| R1 | 本次新文档 MCP 迁移同步基础安装器、独立资源与容器交付；接续桌面 D0/D8 | 替换旧资源构建步骤，按需插件/引擎与精简基础程序；实际安装/容器启动、最终体积、离线依赖及安装/更新/卸载 |
| R2 | CLI npm 发布、PATH 注册和 XDTerminal/XDTrace 发现待发布安排 | 作用域账号授权、已验收 tarball、跨机器安装；旧记录为 ENEEDAUTH，届时重新核对 |
| R3 | 本次迁移同步桌面/CLI/服务/资源版本清单、升级清理与恢复 | 新基线资源版本与 npm integrity/镜像 digest 对应；旧桥接/依赖/配置退出，检查 ABI、worker/WASM、文件/图片、缓存与持久数据 |
| OPS-01/02 | Linux rootless/gVisor、可选 broker、解析器隔离与磁盘/inode 配额；远端 CI、GHCR/Release、第二主机恢复和正式域名待安排 | 独立部署目标；固定摘要、HTTPS、备份/回退、同样本与主机安全验收 |
| OPS-03 | 真实网站/MFA、正式 GitHub/Webhook、云端与本机断线、长期流连接/负载、Office 安装后转换预览待相应场景验收 | 使用实际账号、站点和执行环境，保留所测版本 |
| S1 | 跨机器授权重绑、Pi JSONL 图片对象化、工具注册表、跨表孤立对象回收、供应商/MCP/记忆文件持续同步待完善 | [存储后续设计](../../design/storage-evolution.md)，数据源、迁移与回退验证 |
| S2 | 2026-10-29 Chromium UnknownVizError 的历史环境问题待核对 | 2026-11-02 已有其他浏览器链路证据；后续按原复现输入确认对应问题状态 |
| RES-01 | 企业策略、additionalDirectories、其余 hook 事件、mcp_tool/once、frontmatter hooks 与资源增强待设计 | [资源合同](../../design/resources.md)、[Hooks](../../design/hooks.md)；嵌套/条件技能、命名空间、endpoint 去重和固定快照/热更新 |

旧 TODO 中失败迁移副本清理、旧 `.zelos/runtime` / `output/mcp` 的审批记录保存于归档；上轮本机历史数据清理另有 2026-11-02 记录。后续先核对当前库存、操作范围和来源，按当次用户安排处理。

## 已有单图接入基线

旧记录包含 XDTerminal 单图 8 排、226 个端子编号及 22 个连接字段抽样通过，同时保留短接复核项、Excel 下载中断和远端详细活动接入缺口。现阶段沿 [服务方案](../../design/xdterminal-service-deployment.md) 核对可用历史证据，再接续 INT/ACC；实际业务通过与程序实现分别记录。
