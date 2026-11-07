# 桌面、Pi 与插件演进记录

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

接续用户“继续吧继续吧”。本轮将 XD 图纸库新远端批次接入完整原件 project，复用 Zelos 当前 Pi 1.4.0 / pi-code 1.5.2 的队列、主子会话、原生工具、核验与项目输出。Zelos 运行源码沿上一轮版本，XD 的 single/project 适配共用一个 `zelos-execution-worker.mjs`；持久 message、上传缓存、查询、答复、取消、活动恢复和总并发持续复用。设计正文见 [服务接入合同](../design/xdterminal-service-deployment.md#7-完整原件与版本化交付合同) 与 [XD实现](../../../XDTerminal/docs/design/zelos-agent-integration.md)。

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

继续用户目标，完成imports与直接PDF的新远端完整原件入口，复用上一切片的项目worker、原有RePDF/Recad转换、资产服务和业务接收器。Zelos运行源码与Pi版本沿用上一轮；主循环、主子会话、原生工具和交付核验继续由既有Pi集成承担。合同更新在 [服务接入](../design/xdterminal-service-deployment.md) 与 [XD接入设计](../../../XDTerminal/docs/design/zelos-agent-integration.md)。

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

按用户顺序推进，完成多子任务问题的服务端投影、XD持久队列与界面选择实现。复用现有 `Tasks.answer`、Pi `ask_user` 工具和原生会话恢复；本轮改动集中在A2A宿主适配与调用方队列，Pi内部及模型循环保持原实现。现行合同见 [多个子任务问题与持久答复](../design/xdterminal-service-deployment.md#多个子任务问题与持久答复)，业务侧见 [XD多问题选择](../../../XDTerminal/docs/design/zelos-agent-integration.md#多问题选择与断线答复)。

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

按用户顺序继续，复用服务端既有终态固定manifest与 `rerunProject`，补齐调用方接收、重试和版本留存。Zelos运行代码与固定Pi沿上轮版本，模型循环、工具、历史与恢复仍由Pi及已有宿主适配承担。长期合同见 [部分成果接收与关联补跑](../design/xdterminal-service-deployment.md#部分成果接收与关联补跑) 和 [XD成果版本目录](../../../XDTerminal/docs/design/zelos-agent-integration.md#成果版本目录与审核留存)。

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

接续用户“继续吧继续吧”和上一轮后端已通过摘要，核对当前源码、后端日志及完整项目测试终态后，将版本选择接入图纸任务卡与右侧识别结果面板，并完成本机真实操作。Zelos运行源码、Pi1.4.0/pi-code1.5.2及现有主循环沿原版本；本切片复用XD资产、审核、标准发布与项目包服务。现行合同更新在 [XD版本目录](../../../XDTerminal/docs/design/zelos-agent-integration.md#成果版本目录与审核留存) 和 [服务接入](../design/xdterminal-service-deployment.md#调用方成果版本留存)。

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

沿同一计划完成选中完整原件的全部业务页补跑。复用已有 `rerunProject`、资产尝试、managed worker、复核证据及成果版本目录；Pi模型主循环与工具管线沿原实现。成功页在补跑前按真实文件/证明归档并固定当前选择，新结果登记候选，保留旧审核。未选入补跑的其他原件继续固定复用。现行合同见 [部分成果与补跑](../design/xdterminal-service-deployment.md#部分成果接收与关联补跑) 和 [XD成果目录](../../../XDTerminal/docs/design/zelos-agent-integration.md#成果版本目录与审核留存)。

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
