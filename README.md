# Zelos

Vue 工作空间 + NestJS/Fastify 单体后端，Pi SDK 嵌入同一个进程。前后端源码独立，生产部署只有一个业务应用，不需要额外 Agent Worker 或 Redis。正式云端部署中，Docker 容器就是 Zelos 的服务端和执行环境：任务、账号、模型配置、工作空间和沙箱都由云端服务负责；桌面端是连接服务的客户端壳，不是云端服务本身。

Windows Electron 测试版：安装包位于 `release/`，执行 `npm run desktop:dist` 构建。双击启动内置服务，也支持连接云端；账号初始化、数据位置和测试方法见 [桌面版说明](desktop/README.md)。

桌面端支持两种部署模式。云端模式只连接远端 Zelos 根地址，关闭桌面不会停止云端任务；内置模式在 PC 上启动同一套服务端和本机执行环境，数据保存在本机，不需要连接云端。两种模式的账号、任务、模型配置和工作空间彼此独立，切换不会自动迁移数据。

已支持「云端 Agent 循环 + 本机工具执行」：桌面选择并授权本机目录，通过同一后端的 WSS 通道运行 Pi 原生文件、搜索和命令工具。执行位置、权限、断线恢复、成果传输和当前范围见 [本机执行器说明](web/docs/LOCAL-EXECUTOR.md)。

本机成果保留历史快照并显示文件差异；工具工作台的 PDF/OCR/文档转换/代码支持本机执行，定时任务支持绑定本机目录和离线等待。最新验证及剩余问题见 [功能审计与修复记录](web/qa/feature-audit-2026-09-28/README.md)。

## 本地启动

需要 Node.js 24+。在项目根目录运行：

Windows 可双击根目录 `start.cmd`，选择桌面版（默认）或网页版。也可运行 `npm run launch`；直接启动桌面版使用 `npm run desktop:dev`。启动器加载当前源码，运行配置和数据统一保存到 `%USERPROFILE%/.zelos`。首次升级自动复制唯一一份旧数据并保留原目录。页面修改自动更新，后端和 Electron 主进程修改后需重新启动。目录布局、加载优先级与迁移说明见 [运行配置](docs/runtime-configuration.md)。

启动器会等待服务就绪、复用已运行的开发服务，退出时只关闭本次启动的进程；启动日志位于 `~/.zelos/logs/launch-*.log`。已有打包版桌面窗口需先退出，再启动开发桌面。依赖缺失时，先运行 `npm ci` 和 `npm run setup`。

`start.cmd` / `npm run launch` 复用已有后端时不准备本机执行镜像。启动源码后端时检查镜像指纹，缺失或过期时提示显式运行 `npm run sandbox:build`，也可增加 `--build-runtime`，不再自动开始耗时编译。设置 `ZELOS_RELEASE_MANIFEST` 后按发布清单拉取固定摘要的镜像。Windows 可后台启动已安装的 Docker Desktop，Docker 不随 Zelos 退出而关闭。正式发版、CAD 依赖打包和部署步骤见 [版本打包与发布](docs/releases.md)。

```powershell
npm run setup
npm run dev
```

打开 http://127.0.0.1:5173/ 。前端将 `/api` 代理到 3100 端口。开发环境的 PGlite 数据库和本机目录工具不依赖 Docker；云端代码执行、预览和文档转换需要 Docker。上面的 `npm run dev` 只启动前后端；执行镜像通过发布清单拉取或显式开发构建准备。

1. 点击左下角「登录」，首次运行会创建第一个账号；后续公开注册默认关闭。
2. 在「设置 → 模型」填写接口协议、API 地址、模型 ID 和 API Key，保存后点击「测试连接」。支持 OpenAI Chat Completions、Responses 兼容接口与 Anthropic Messages。连接测试实际调用模型，通常最多 64 输出 token；Responses 最多 1024 token（包含推理），等待上限 90 秒，可能产生少量模型费用。
3. 创建项目、添加项目指令、上传 PDF / DOCX / XLSX / PPTX / 文本资料，然后发送任务。输入框支持最多 10 个附件，也可从资料库搜索选择；对话中可查看实时输出、工具执行、生成文件和失败原因。
4. 可要求生成原生 Word、Excel、PowerPoint；在任务页直接预览文字、下载可编辑原文件，或再次附加到任务。在「设置 → 记忆与进化」维护全局或项目记忆。

也可复制 `server/.env.example` 为 `server/.env`，用 `AGENT_*` 设置服务端默认模型。界面保存的个人配置优先于环境默认值。不要把真实密钥提交到版本库。

```powershell
npm run build
npm start
```

构建后的单个后端同时提供网页和 API：http://127.0.0.1:3100/ 。这是本地生产构建预览；正式生产设置 `NODE_ENV=production` 后必须配置标准 PostgreSQL，并通过 HTTPS 访问。

## 已实现

- 邮箱密码登录、HttpOnly 会话、退出登录、修改密码、一次性恢复码、账号数据隔离。
- 项目创建/编辑/删除、计划表/看板、留言、项目指令、项目文件。
- 任务入队、Pi 调用、SSE 实时输出与重连、工具记录、继续对话、停止、失败恢复、刷新恢复；持久计划、原生压缩/退避重试、运行中追加要求、预算与交付核验。
- 上传/下载、Markdown 文档编辑/预览、成果列表、收藏、文件删除。
- PDF / DOCX / XLSX / PPTX 内容提取与预览、预览内关键词高亮、Agent 分段读取与全文关键词检索；批量上传和多附件选择。
- 原生 DOCX（段落、列表、表格）、XLSX（多表、类型化单元格、求和公式）、PPTX（封面、内容页、演讲备注）生成；任务内预览与成果格式筛选。
- 长期记忆的增删改查、启停、全局/项目范围、账号隔离和导出；Agent 可按用户原话提出建议，经用户编辑确认后才载入后续任务。
- 后台媒体作业回到原对话，显示进度、图片/音视频预览和成果；保留供应商回执，从下载或保存步骤恢复，重新生成需确认。
- 管理员离线加密备份、完整性验证与恢复，覆盖数据库、文件、Pi 会话、生成回执和模型凭据；恢复到新环境后暂停计划与未完成作业。
- 单次/每天/工作日/每周多天/每月日期的定时任务，IANA 时区、未来五次预览、立即运行、启停和记录；调度失败独立暂停并提示原因。
- 自定义模型配置、加密请求头与 API Key、实际连接测试；主题、字体、个人信息、自定义指令、灵感收藏同步到账号。
- 服务端全局搜索任务标题和对话正文、项目描述/指令、PDF/Office/文本正文与文件名称，按当前权限分页；通知中心保留任务/作业完成失败消息、未读状态和跳转入口。
- 提示词技能/专家模板的保存、启用和停用；原生技能包按运行同步到本机，固定版本、参考文件读取和脚本逐次授权；账号记录导出。
- 本机 Office 同类格式转换/PDF 导出、PDF 与 Office 分页截图；文档引擎在桌面设置中按需下载，执行面板记录实际渲染页码。

Pi 当前开放 26 个受限工具，开启图片理解后增加 `view_image`。新增原生技能包、真实图片输入、持久编程工作空间、公共 npm 依赖安装、公开仓库源码导入、本地 Git、隔离预览与成果渲染检查。任务可读取附加资料、项目最近 20 份文件和本任务最近 20 份成果；代码在 Docker 中执行。工具详情包含输入、输出、增量日志、文件写入差异及历次执行。还支持历史消息编辑后分支重跑，以及 Agent 提问、保存等待和答复后继续。

文档支持文字提取，PDF / 图片 / 音视频可直接预览。扫描 PDF、PNG 和 JPEG 可进行本地中英文 OCR；Office 转换使用隔离环境内的 LibreOffice。Excel 预览不重算公式，复杂 Office 排版转换可能有差异。单文件上限 20 MB，更多限制见 [文档处理说明](web/docs/DOCUMENTS.md)。

用量页只展示模型返回的 Token 用量、趋势和调用明细，支持模型及日期筛选，每页 10 条。不再统计其他用量、记录账号操作或设置月任务额度；团队协作入口与相关接口已移除。

按当前要求暂缓第三方互联：OAuth、连接器、邮箱及消息渠道。搜索和图片/音视频模型配置保留，配置有效凭据后才能使用；已验证接口协议，尚未调用真实收费供应商。记忆建议由 Agent 在任务中提出，不扫描历史记录，未经确认不会长期保存。付费套餐/积分和浏览器内完整备份恢复界面尚未实现；完整备份通过管理员命令使用。详细状态见 [功能完成清单](web/docs/IMPLEMENTATION-STATUS.md)。

新增工具的配置、限制和隔离环境部署见 [工具与团队说明](web/docs/EXTENSIONS.md)。本地启用代码、浏览器和文档转换时，启动 Docker 并执行 `npm run sandbox:build`；普通对话、Office 生成、PDF 与 OCR 不需要此镜像。

## 生产部署

单个应用镜像包含网页、API、调度器与 Pi。PostgreSQL 是数据依赖；可以使用托管数据库，或通过 Compose 一并启动。

Compose 保留两个独立入口：`compose.yaml` 从源码构建应用，包含 PostgreSQL 与工具执行环境接入；`compose.cloud.yml` 使用固定摘要的发布镜像，并提供 Caddy HTTPS，见 [云端部署](deploy/README.md)。以下是源码部署步骤：

1. 在 Linux 上准备专用 rootless Docker daemon。将根目录 `.env.example` 复制为 `.env`，设置随机数据库密码、`ENCRYPTION_KEY`、真实 HTTPS 域名和 `DOCKER_SOCKET`；`DOCKER_GID` 使用 socket 在容器内的组 ID，通常为 `0`。
2. 生成加密密钥：`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`。将当前 Docker 客户端指向同一个 daemon，例如 `export DOCKER_HOST=unix:///run/user/1000/docker.sock`，其中路径须与 `.env` 的 `DOCKER_SOCKET` 一致。
3. 先执行 `npm run sandbox:build` 构建默认执行镜像，再执行 `docker compose up -d --build`。若设置了自定义 `SANDBOX_IMAGE`，需先在同一 daemon 中准备该镜像。
4. 将 HTTPS 反向代理转发到 `127.0.0.1:3100`，关闭 `/api/tasks/*/events` 的代理缓冲；流式连接超时至少 15 分钟。`WEB_ORIGINS` 填完整 HTTPS origin，不带路径。
5. 第一次对外开放前完成初始账号创建。公开注册保持关闭。

只运行 **一个 app 副本**。队列和定时器在此进程内运行，尚未实现跨实例租约。进程重启会将遗留 `running` 任务标记为 `interrupted`，由用户决定重新运行，避免自动重复副作用。

使用 `npm run backup -- create|verify|restore <归档路径>` 进行完整加密备份，需先停止应用并显式指定环境。具体命令、Compose 恢复流程及容量限制见 [备份与恢复](web/docs/BACKUP.md)。PGlite 是开发用独立数据库；切换 `DATABASE_URL` 不会自动迁移其数据。生产模式使用 Secure Cookie，纯 HTTP 无法维持登录。

## 验证

```powershell
npm test
npm run build
```

当前自动测试：前端 7 项、后端 96 项通过（计数含父测试），含 Responses 原生流式、工具回传、追问和错误脱敏。真实运行环境检查：`npm run test:sandbox` 7 项、`npm run test:workspaces` 9 项、`npm run test:render` 3 项通过。构建 `zelos-app:0.1.0` 并拉取 `postgres:17-bookworm` 后，可运行 `npm run test:production`，使用自动清理的临时环境检查镜像启动、任务工作空间卷挂载、PDF/OCR、搜索、通知、调度预览、重启持久化与完整加密备份恢复。已在本机 Docker 完成；正式云域名与 HTTPS 尚未部署。

后端集成测试使用临时数据库与本地模型协议服务器，**实际执行 Pi SDK**，覆盖 OpenAI Chat Completions、Responses 与 Anthropic Messages 三种协议，以及鉴权、归属校验、上传下载、工具生成文件、流式事件重放、追问、停止、错误、定时去重、重启中断和密码更新。不会调用收费模型。前端测试检查旧数据备份、服务端身份、提交失败、退出清理和异步账号切换。

使用已配置的真实模型验收（会调用供应商接口）：在 `server` 运行 `node --env-file=.env test/real-task.verify.mjs`，直接提交任务，验证文件生成、回读和同会话追问修改，不依赖连接测试通过。可用 `--model=模型ID` 临时指定模型、`--resume-once` 验证网关错误后的单次继续执行；这些参数不修改默认模型。脱敏报告和成果保存在 `web/qa/real-task/`，结果见 [Responses 实测记录](web/qa/RESPONSES-VERIFY.md)。

可选浏览器验收环境：在 `server` 运行 `node test/ui-server.mjs`，访问 http://127.0.0.1:3001/ 。仅此独立测试环境提供 `qa@zelos.test` / `Zelos-UI-test-only-2026` 和本地协议测试模型。它使用临时目录，不接触正式数据，不能作为生产启动方式。

文档流程验收：使用 `node test/ui-server.mjs --documents` 创建含 PDF / Word / Excel 样本的新临时环境。首页选择三份资料并输入包含「资料分析验收」的任务，即可通过本地协议模型驱动真实读取、检索和文件生成工具。

Office 流程验收：在独立测试环境发送包含「Office 成果验收」的任务，真实 Pi SDK 会生成三类二进制 Office 文件并回读 PPT。测试模型仅决定工具调用，文件内容由应用的实际生成与解析服务处理。

后台流程验收：运行 `node test/ui-server.mjs --workflow`，发送「任务流程验收：请生成一张项目封面。以后我的工作报告都请先列结论，再列依据和建议。」。本地媒体接口第一次下载故意失败，可在原任务验证“继续获取成果”与记忆编辑确认。这里的 PNG 是确定性测试图，不代表商业图片模型质量。

搜索、通知和调度的历史验收见 [记录](web/qa/ACTIVITY-VERIFY.md)，新增正文索引与 Agent 验收见 [本轮记录](web/qa/AGENT-VERIFY.md)。工作日仅指周一至周五；每月选择 29/30/31 日时，没有该日期的月份会跳过。全局搜索已索引受支持的 PDF、Office 与文本正文；扫描件需先 OCR，提取与索引有长度限制。

## 代码位置

独立 Agent 服务、A2A / ACP / PI 自有协议区别，以及 XDTerminal 的接入约定见 [A2A 与 XDTerminal 集成文档](docs/a2a-xdterminal-integration.md)。

界面视觉规范与组件分工见 [Zelos 视觉规范](web/docs/VISUAL-SYSTEM.md)，包含 sinos 风格标记、本地苹方、聊天与工具展示、动效及设计 token。

| 目录 | 内容 |
| --- | --- |
| `web/src/components` | 复用组件、shadcn-vue 控件、输入框、文件表格、文档编辑器、账号和模型设置 |
| `web/src/pages` | 页面组件 |
| `web/src/stores/zelos.ts` | Pinia 服务端状态与 UI 状态 |
| `web/src/lib/api.ts` | API 请求、错误与状态格式化 |
| `server/src` | Nest 控制器、认证、数据、项目、模型、文件、任务、Pi 和定时服务 |
| `~/.zelos/data` | 数据库、加密密钥、上传文件、Pi 会话与工作目录；旧 `server/data` 迁移后保留 |
| `server/test` | 集成测试、测试模型与验收资料 |
| `workbuddy-design-audit` | 历史界面调研和原版截图；保留来源名称 |

[架构说明](web/docs/ARCHITECTURE.md) · [设计 Token](web/design-tokens/README.md) · [功能完成清单](web/docs/IMPLEMENTATION-STATUS.md) · [备份恢复](web/docs/BACKUP.md) · [后台任务与记忆验收](web/qa/WORKFLOW-VERIFY.md) · [第一轮功能验收](web/qa/FUNCTIONAL-VERIFY.md) · [文档与多附件验收](web/qa/DOCUMENTS-VERIFY.md) · [Office 与记忆验收](web/qa/OFFICE-MEMORY-VERIFY.md)

Agent 执行与恢复说明见 [Agent 文档](web/docs/AGENT.md)，新增能力、实际测试与尚未完成项见 [Agent 能力扩展验收](web/qa/AGENT-EXPANSION-VERIFY.md)。可运行 `npm run test:workspaces` 和 `npm run test:render` 检查真实 Docker 环境。

MCP 通用工具接入已于 2026-09-29 实现，支持云端远程服务与本机执行器。OAuth 和具体业务连接器仍暂缓；范围与使用见 [MCP 工具接入](web/docs/MCP.md)。
