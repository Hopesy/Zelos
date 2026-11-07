# XDTrace 数字化图纸场景

2026-10-21。Zelos 新增 **办公 → 数字化图纸**（`digitize-drawings`），包含完整数字化、筛选与准备、复核成果三个模板。完整数字化模板 ID 为 `digitize`。

## 执行链路

Zelos 主任务清点和登记全部原件（含单张原图），按整份文件派发独立子任务，默认同时执行 4 个。同一 PDF 的全部页保持同一任务归属，逐页形成识别参数。Zelos Agent 负责识图、选符号、绘制参数、连接判断、问题协调、修正和图片验收；`digitize-drawing` 内置技能使用随发行版固定的 XDTrace Python 工具快照。Recad 提供独立 CAD 读取、打印和几何核验。

固定流程为：原件预检 → 技能预检 → run_skill inspect/prepare → workflow prepare/build/submit → pipeline → 整图与功能区域对照查看 → acceptance.json → digitization-result.json → 宿主 verify_project_delivery → 标准项目交付。

## 当前运行方式

`skills/digitize-drawing/runtime/` 封装固定 XDTrace 业务算法、Python 依赖锁和 163 类/1275 变体符号库。2026-11-05 起，专业引擎由私有 `package.json/package-lock.json` 固定为 `zelos-recad/zelos-repdf@0.1.0`，15 个字体来自固定 ReCAD 包。原私有 ReCAD 源码退出运行包和 Docker 构建上下文。

Agent 交互式文档工具沿 Pi MCP 会话与 `tools/list`；数字化 `run_skill` 内的确定性流程使用两包公开 `/runtime` worker，CAD 资源沿公开 `/bundle` 解码。这样业务脚本复用 MCP/HTTP 背后的同一专业实现，主循环和工具发现继续由 Pi 管理。宿主已有 SkillRuntime 负责租约、输入快照、调用身份、取消及不可变回执，适配器保留业务作业回执并核对源文件和产物哈希。这里的 worker 回执使用 `execution=zelos-recad/public-worker`，MCP 作业身份继续由独立服务管理。

原件 PDF 的页数、300 DPI 灰度转图、CAD 打印后的输入转图和交付时逐页独立重验都使用 RePDF。业务绘图重建、DXF/MCDESIGN 往返、符号库、拓扑及配准/裁图/文字核对继续沿 XDTrace 算法；PyMuPDF 仍供这些业务检查及 ReCAD 自身的打印检查使用。`doctor` 实际执行两包公开就绪探针，能力版本来自已安装包。字体位置按固定发布包的 `src/` 与 `assets/fonts` 布局解析，包版本及目标目录同时核验。

Zelos 提供通用 `run_skill`、声明参数/路径校验、版本校验、持久化回执、取消、进程树/容器回收和租约。业务命令声明在技能 `runtime.json`。轻量提示包与独立运行包分别发布，符号库和运行依赖位于技能专属目录。旧 `runtime/recad`、scripts/vendor 源目录递归删除被自动审批策略拒绝，当前保留现场；资源索引、发行包和 Docker 上下文均排除旧引擎，原版本通过 Git 追溯。后续清理沿桌面计划记录。

桌面使用随技能复制的独立 Python 解释器、site-packages 和 Node modules。后端使用 `zelos-skill-digitize-drawing:<版本摘要>` 镜像；每次调用创建网络关闭、根目录只读的隔离容器。主服务使用 Node 进行通用调度。托管执行服务通过 `ZELOS_SKILL_IMAGES` 显式登记允许的技能镜像，并核对固定镜像 ID 与版本标签。

运行包按插件需求独立准备：`pnpm run build` 生成资源索引与轻量包；桌面打包调用 `scripts/prepare-skill-runtimes.mjs`，按 Python requirements 与 npm lock 摘要检查准备版本。`compress-skill-runtimes` 与 `prepare-skill-capabilities` 输出独立能力资源，基础程序沿现有缓存/离线导入机制按需加载。单独容器交付时沿 `node scripts/build-skill-runtimes.mjs`；Dockerfile 安装相同 npm 锁与业务 Python。运行中的任务调用 doctor 验证就绪。

本机专项入口为 `pnpm run test:digitization`：宿主整份 PDF/回执/重复调用/篡改/取消恢复，以及独立 PDF 页像素、旋转、错页、GROUP/端子/原生 INSERT 回读与打印分块。实际安装版 GUI、Linux 容器和模型识图按[桌面计划](../exec-plans/active/desktop-continuity.md)另行留证。

测试启动：选择真实图纸目录、模型及完全权限，进入“日常办公 → 数字化图纸 → 完整数字化”。主任务自动预检、登记原件、按完整原件派发默认 4 个子任务，完成交付并汇总。XDTrace 后端后续通过 A2A 调用相同服务链路。

## 交付合同

单原件入口是 `deliverables/digitization-result.json`（`format=zelos.digitized-drawing.v1`）。索引保存原件 SHA256、字节数、kind、pageCount 和全部 units。每个 unit 指向识别 PNG、转换回执以及同一轮的 DXF、MCDESIGN JSON、CAD PDF、核验报告、视觉证据和 acceptance.json。

宿主根据子任务场景选择核验器，校验原件、PDF 全部页及实际转图像素、当前成果哈希、CAD/交换核验、图片对照覆盖和模型实际看图记录。宿主还用内置 XDTrace 核验算法验证单 JSON、在内存中重放并与实际 DXF 比较几何和导线；算法及 Schema 的来源版本、逐文件哈希保存在技能 `runtime/engine/source.json`。通过后固定完整文件版本；人工准确性复核保持 pending。

项目入口沿用 `deliverables/<主任务ID>/manifest.json`，API、逐文件下载、ZIP 和磁盘目录使用同一文件索引与 SHA256。数字化的 `drawings[]` 项包含 `format=zelos.digitized-drawing.v1`、directory 和 result，result 指向逐页索引。端子排场景继续保留原 JSON/Excel 字段。

## 历史验证与待办（以下记录对应先前版本）

已实现：场景入口与模板、内置技能装载、本机/云端场景上下文、整原件派发与技能继承、XDTrace 固定工具适配、逐页交付核验、项目 JSON/ZIP 合同。

基础验证覆盖：前后端构建、技能结构、场景/API/实际模型请求、源文件派发、项目清单与 ZIP、错误页像素、漏页、旧 DXF、旧验收、路径越界和缺少宿主查看回执。

首次场景实现结果：服务端 14 项、前端场景 3 项、Python 交付与快照 8 项，共 25 项定向检查通过；前后端构建与技能结构检查通过。六项流程修复后的验证与部署结果见下文。

本机工具链冒烟记录：两页合成 PDF 已完成全页转图；快照含 163 个符号家族、1275 个变体、1438 个文件。第 1 页已完成 prepare/build/submit、MCDESIGN 导出与复建、Recad CAD/字体/打印核验，以及宿主内置算法的独立几何比较。证据为 `.qa/digitize-smoke-20261021-112253/summary.json`。该小样的图片验收和真实识别准确率分别记录为 not_run、not_evaluated。

环境预检发现原 XDTrace 虚拟环境写入失败；已创建 `~/.cache/zelos/digitize-drawing/141c35d22fcfb005/` 专用环境，沿用 XDTrace 已安装版本约束。当前依赖、写入、163 个符号、15 个字体和 Recad 能力版本 21 检查通过。原 XDTrace 工具源码保持原有内容。

真实图纸的识别准确率、子任务持续推进、完整自主交付，以及 XDTrace 业务侧 A2A 提交/接收联调，安排在后续真实测试中验收。当前 CAD 转图适配范围为 Model；其他有效布局与视图需要补齐覆盖后再验收整份原件。

2026-10-21 首次部署记录：`zelos-app:digitize-drawings-20261021` 容器通过健康检查，继续使用 `zelos-local-data` 数据卷和原有运行配置。572 个后端文件、已安装桌面的 285 个服务文件、362 个前端文件逐文件比对通过。已安装程序正常关闭后更新并重启，执行器加载新模块，桌面首页显示“数字化图纸”。旧容器 `zelos-app-before-digitize-20261021` 保持停止状态，供回退使用。

从已安装的技能包解包，并按桌面执行器的环境变量白名单运行 doctor，Python 依赖、目录写入、163 个符号、15 个字体和 Recad 能力版本 21 检查通过。证据为 `.qa/digitize-deploy-20261021/deployment.json`、`runtime-verification.json` 和 `desktop-verification.json`。本轮仅更新与核对环境；真实图纸任务由用户启动。

## 本轮六项流程修复（2026-10-21）

1. 生产脚本与交付校验共用 XDTrace 当前工作树快照（source.json 保留 Git 版本和逐文件哈希），支持 XDTRACE_SYMBOL、INSERT 隐藏属性、真实 GROUP 和扩展字体信息。
2. digitize_drawing 在任务目录之外冻结输入、运行固定代码并生成可信回执，服务端保存 digitization_receipt；交付核对原件、转换、CAD 服务作业、原生打印、报告和全部证据的固定哈希。任意修改需要新一轮核验。
3. 完整数字化的单张原图也走登记、子任务、宿主核验和标准项目交付；finish_task 与终态落库均校验。筛选及复核模板沿用各自范围。
4. 视觉验收采用回路/连接/端子编号/设备型号/功能文字范围；regionScopes 明确功能或纯装饰区域及免验依据，checkedRegions 覆盖全部区域，宿主核对整图和功能区域实际查看回执。
5. acceptance 严格核对状态、阶段、摘要与问题长度、区域引用；passed 省略 restartStage 且无 major，needs_revision 提供阶段和问题。
6. Recad owner 在提交前持久化；取消终止 Python 进程树，断线、退出和重启处理遗留 owner，取消待确认时暂缓同任务重试。相同输入和输出哈希的已完成调用复用可信回执。

合成流程验证：两页 PDF 的完整链路已通过宿主核验（137 个文件、4 个真实 Recad 作业），重复调用复用回执，替换打印 PDF 被拒绝；CAD inspect/prepare 的 2 个作业通过，改写 inspection 被拒绝；GROUP 和原生 INSERT 两个样例均通过真实 Recad 读回、几何及拓扑核验。上述验收 JSON 和查看哈希由测试夹具提供，真实模型视觉判断与业务图纸准确率留待用户测试。证据在 `.qa/digitize-fixes-20261021/`。

修复后回归：服务端与桌面 52 项、Python 13 项、前端场景 3 项，共 68 项定向检查通过；`pnpm run build` 通过。54 个固定工具文件逐项匹配 XDTrace 当前工作树，来源 Git 版本为 `48e2908c4a1f87e98263ccb2d2f8158cf9222e50`。端子排兼容检查使用既有受控 Python 环境运行通过。

修复后部署：运行容器使用 `zelos-app:digitize-flow-fixes-20261021`，健康检查通过；576 个后端文件、已安装桌面的 287 个服务文件、362 个前端文件均与构建产物比对通过。桌面 app.asar 的 21 个文件完成核对，本轮更新执行器退出等待逻辑。数据卷与原运行配置保留，停止的 `zelos-app-before-digitize-fixes-20261021` 供回退使用。

已安装桌面正常重启，新执行器连接 `127.0.0.1:3100`。界面已核对完整数字化、筛选与准备、复核成果三个模板，以及 digitize-drawing 技能和 PDF/CAD 工具。安装包内技能预检确认依赖、工作目录、163 个符号、15 个字体和 Recad 能力版本 21 就绪。部署、预检、连接和测试证据分别保存为 `.qa/digitize-fixes-20261021/deployment.json`、`runtime-verification.json`、`desktop-verification.json`、`tests.json`。

下一步由用户选择真实图纸目录、模型及完全权限，启动“日常办公 → 数字化图纸 → 完整数字化”；按原图核对识别准确率、全部页/视图覆盖、子任务自主推进及最终交付。

## Skill 独立运行包验证（2026-10-21）

- Windows：两页 PDF 的完整交付通过，163 个文件、4 次 Recad 作业；CAD inspect/prepare 的 2 次作业通过；两个 GROUP/INSERT 样例通过原生读回、几何和拓扑检查。改写打印文件和 inspection 均被拒绝，重复 pipeline 复用回执。
- Linux 后端：在独立测试数据卷中逐页执行 prepare/build/submit/pipeline，两页交付及 CAD inspect/prepare 全部通过，共 163 个交付文件、6 次 Recad 作业。测试配置了无效外部 Recad 地址与 XDTrace 路径。
- 托管执行：应用容器无 Docker socket，通过执行服务运行 skill doctor 和 PDF prepare，未登记镜像被拒绝。
- 取消/恢复：原子更新租约，读取时保留最近一次有效值；取消回收进程树，重启清理持久化遗留进程。清理待确认时保留状态并继续恢复。
- 桌面 WebSocket 集成 17 项通过，含真实 run_skill 调用；数字化与版本/路径/进程回收定向 9 项通过；Python 13 项、前端场景 3 项通过。场景/API/交付与 ZIP 回归通过，构建及 skill 结构检查通过。

测试证据：`.qa/current-skill-qa.txt` 指向本轮 Windows 完整记录；`.qa/skill-linux-result.json`、`.qa/skill-native-properties-result.json` 保存 Linux 和原生对象结果。验收 JSON 与图片查看哈希由合成测试夹具提供，真实模型识别准确率和无人介入自主推进继续由真实图纸测试验收。


## 子 Agent 模型配置与部署（2026-10-22）

当前运行服务为 `zelos-app:subtask-models-20261022-r2`，数据卷沿用 `zelos-local-data`；后端 2190 个文件、已安装桌面服务 14428 个文件与构建产物逐项匹配，健康检查通过。桌面执行器加载安装目录中的新版模块。

账号子任务默认配置为 provider `zelos`、model `deepseek-v4-pro`，继续使用原 DeepSeek 地址、API 协议和 Key；主任务保留 `deepseek-flash`。供应商模型目录返回的 Pro 实际 ID 为 `deepseek-v4-pro`。字段选择优先级为派发参数 → Agent 角色 → 账号默认配置 → 父任务，恢复和启动失败替换保留原选择。独立 Key 尚未配置，当前供应商账号级配额继续共享。

实际主任务 `0d42d105-b9eb-4d1f-af9d-b7df016e872d` 使用 Flash，省略模型与供应商派发参数；子任务 `229ff457-3633-4108-ab66-986dce05f868` 自动采用 Pro，状态 completed，输出 `ZELOS_CHILD_PRO_OK`。模型配置、供应商凭证隔离、恢复及 A2A 等定向回归 34 项通过；增加账号默认配置后的定向回归 14 项通过。

已安装技能 doctor 确认 Python 依赖、163 类符号、15 个字体与 Recad 能力版本 21 就绪，两页合成 PDF prepare 通过。Pro 文字探针通过；合成图片读字探针回复“I can't read the image.”，图片读取检查未通过。Pro 的看图识别能力仍需解决和验收，真实图纸准确率及完整自主交付保持待验收。

证据目录：`.qa/subtask-models-deploy-20261022/`，包含部署、模型配置、实际父子任务与已安装技能检查记录。
