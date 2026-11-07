# 工具与团队

更新：2026-09-26。前后端源码分离，生产仍部署一个 NestJS/Fastify 应用，Pi 与调度器嵌入同一进程。

## 使用入口

- 侧栏“更多 → 工具工作台”：OCR、PDF、格式转换、Python/JavaScript/Shell、浏览器截图、图片、AI 语音、转写和视频作业。
- “设置 → 扩展服务”：默认搜索无需填写密钥，可选配 Tavily，以及 OpenAI 协议的图片、语音、转写、视频服务。填写真实模型 ID 和服务端 API 地址；密钥加密保存，接口仅返回是否存在密钥。
- “设置 → 团队协作”：创建团队、生成绑定邮箱且 7 天有效的单次邀请、接受邀请、调整角色、转移所有权、退出。邀请不自动发送邮件；公开注册关闭时，受邀人仍可凭邀请和匹配邮箱注册。
- 项目详情的共享入口：将个人项目共享给团队；所有者/管理员可管理共享，成员可编辑，viewer 只读。移除成员会撤销共享项目、资料与历史任务的访问权限，个人模型凭据不会共享。
- “设置 → 用量与记录”：仅展示供应商返回的 Token、趋势及调用明细，按本机日期和模型筛选，每页 10 条。不再记录任务次数、统计文件与工具作业用量，也不再记录账号操作；旧月任务额度配置不再生效。此页不是支付或费用账单。

## Pi 插件与右侧工作区

对话右侧通过“+”入口打开成果、变更、项目预览、子任务和当前插件声明的视图；助手主会话还提供已有浏览器的接管入口。标签支持拖动、Alt+方向键排序、中键关闭，以及独立查看子任务完整对话。变更视图可进入既有检查点与恢复流程。

插件使用 Pi 的工具、命令和事件总线，通过 `zelos.workspace.request/response` 声明视图并取得回执。HTML 成果沿用授权预览，可向宿主提出草稿，用户确认后追加到对话输入框。页面隐藏保留表单状态，关闭释放 iframe；浏览器隐藏保留执行与接管，关闭释放本标签持有的租约。开发合同和示例见 [插件工作区协议 v1](../../../docs/design/plugin-workspace-api.md)，实施及验收见 [完整计划](../../../docs/exec-plans/completed/2026-10-31-plugin-workspace.md)。

## 执行与限制

| 能力 | 实现与边界 |
| --- | --- |
| 搜索与网页阅读 | `pi-web-access@0.36.0` 官方 MCP 入口；默认 Exa → DuckDuckGo，也支持账号已保存的 Tavily；Markdown 正文、来源链接、多查询、时间/域名筛选和长文续读。仅公开 HTTP(S) 标准端口；DNS 校验并固定连接地址，逐次检查重定向，拒绝内网与元数据地址 |
| PDF / OCR | PDFKit 中文字体；本地 Tesseract 英文/简中；识别 90 秒、PDF 前 10 页、文本最多 20 万字符 |
| 代码 | 临时 Docker 容器，Python / JavaScript / Shell；无网络、只读根文件系统、非 root、限制 CPU/内存/进程；仅复制明确选择的输入，不挂载宿主文件 |
| 浏览器 | 容器内 Chromium；页面流量由后端代理校验；仅 GET，禁用 WebSocket/Service Worker/下载，不提供登录账号或表单提交；输出 PNG 和网页文字 |
| 转换 | LibreOffice，支持 DOC/DOCX、XLS/XLSX、PPT/PPTX 等匹配格式；生成 PDF 或现代 Office，复杂版式需复核 |
| 媒体 | 图片 PNG、语音 MP3、转写文本、异步视频 MP4；使用用户服务配置；仅提交所需内容和文件；未测试真实收费账号和内容生成质量 |

工具作业持久化，双并发，每账号最多 5 个待执行/运行作业；请求幂等键避免重复提交。代码与浏览器保留完整日志文件。取消会回收本地容器；已提交的媒体供应商任务可能继续运行和计费。重启后普通运行作业成为 interrupted；已持有供应商任务 ID 的视频只恢复查询，不重新提交生成。

### 联网扩展（2026-10-05）

采用 MIT 许可的 [pi-web-access](https://github.com/nicobailon/pi-web-access)，固定 npm 版本 0.36.0，通过其 `dist/mcp-cli.js` 和 Pi 官方 MCP 客户端接入，不复制第三方的检索/提取实现。2026-09-04 至 2026-10-03 的 npm 下载量：pi-web-access 590,591，donsetch 11,872，@demigodmode/pi-web-agent 3,116；在本次检查的九个相关包中领先。下载量包含自动化安装，不等于活跃用户数；数据可由 [npm 下载统计接口](https://api.npmjs.org/downloads/point/2026-09-04:2026-10-03/pi-web-access) 核对。

Agent 工具为 `web_search`、`fetch_content`、`get_search_content`，本机与云端会话均可用。首次正文输出最多 24,000 字符，余下内容保留在第三方缓存，用 responseId、offset/limit 或 findText 续读，不再直接丢弃长文尾部。旧 `search_web` / `read_webpage` 仅保留历史消息的显示名称；原 `/web/search`、`/web/read` API 地址保留，结果采用 MCP content/isError 结构。

每个账号/会话使用独立的子进程与临时配置/缓存，空闲 10 分钟、服务配置变化、取消或服务退出后关闭并清理；缓存丢失或过期时重新抓取。仅向该进程注入账号指定的搜索密钥，不继承全局 Pi 登录、模型或搜索密钥；禁用浏览器 Cookie、仓库克隆、视频理解、托管网页提取和任意代理参数。当前上游 MCP 的 PDF 提取只返回临时文件路径，因此 PDF 继续走 Zelos 文件阅读流程。简短页面可能被上游判定为正文不完整，动态/登录网页仍需浏览器；此类失败返回明确提示，不显示内部配置路径。

回归覆盖真实第三方 MCP 子进程、Tavily HTTP 参数与凭据、Markdown 提取、分页/查找、账号/会话隔离、内网及重定向阻断、取消与资源回收。默认免密搜索另做公开网络验收。

Agent 创建的媒体作业显示在原对话中，独立于文本输出持续更新；图片、视频和音频可直接预览，成果自动关联任务与项目。失败卡片根据回执显示“继续获取成果”或“重试此步骤”；无回执或主动选择“重新生成”时会先提示新请求可能再次计费。关闭页面不取消作业。只有任务作者可停止、重试和重新生成，共享成员可以查看。

“设置 → 记忆与进化”增加建议开关与审核列表。模型可根据当前任务用户明确表达的偏好提出建议，并附可核对的用户原话；用户可编辑内容和适用范围，确认前不会作为长期记忆使用。不后台扫描历史对话。

容器默认 60 秒、768 MB、1 CPU、128 进程。最多回传 20 个文件、总计 20 MB；不回传符号链接或覆盖输入。Docker 缺失或镜像不可用时，界面明确提示运行环境未就绪。

## 部署运行环境

开发机启动 Docker Desktop 后，在根目录运行：

```powershell
pnpm run image:build full
$env:SANDBOX_IMAGE = 'zelos-app:0.1.0-full'
pnpm run test:sandbox
```

若 Debian 默认镜像在当前网络不可达，可使用签名保持启用的镜像站：

```powershell
docker build --target full -f deploy/Dockerfile --build-arg DEBIAN_MIRROR=mirrors.aliyun.com -t zelos-app:0.1.0-full .
```

源码部署的 `deploy/compose.yaml` 已包含业务应用、PostgreSQL 和工具执行环境接入。在 Linux 上准备专用 rootless Docker daemon，按根目录 `.env.example` 配置 `DOCKER_SOCKET`、`DOCKER_GID` 与 `ZELOS_APP_IMAGE`。当前 Docker 客户端必须使用同一个 daemon，例如以下路径须与 `.env` 的 `DOCKER_SOCKET` 一致：

```sh
export DOCKER_HOST=unix:///run/user/1000/docker.sock
pnpm run deploy:source up -d --build
```

`pnpm run image:build` 构建统一的 `zelos-app:0.1.0`，服务与工具容器复用该镜像；内置 Python、浏览器及文档工具使用 `pnpm run image:build full`，并设置 `SANDBOX_IMAGE=zelos-app:0.1.0-full`。`DOCKER_GID` 是 socket 在 rootless 容器内映射后的组 ID，通常为 `0`，应用仍以非 root 运行。拥有 Docker socket 即拥有该 daemon 的控制权，因此不要连接承载无关敏感工作负载的 rootful daemon。临时执行容器不是第二套业务后端，不需要单独维护 Agent API。应用启动会清理同一数据目录标记下遗留的执行容器。

使用固定摘要发布镜像和 Caddy HTTPS 时，直接使用独立的 `deploy/compose.cloud.yml`，无需叠加上述配置，详见 [云端部署](../../../deploy/README.md)。

数据库、文件卷与 `ENCRYPTION_KEY` 必须一起备份。仅运行一个应用副本；当前没有跨实例队列租约。云服务器、域名、HTTPS、反向代理 SSE 和备份恢复演练需在实际部署环境验收。

已构建镜像后的隔离生产验证：先准备 `zelos-app:0.1.0` 与 `postgres:17-bookworm`，再运行 `pnpm run test:production`。脚本只创建随机名称的临时网络、容器和数据卷，检查标准 PostgreSQL、中文 PDF、Linux OCR、用量、重启保留与完整加密备份恢复，并自动清理。测试手动携带 Cookie，仅验证 Secure/HttpOnly 标记，不代替真实 HTTPS 浏览器验收。管理员操作见 [备份恢复](BACKUP.md)。

## 暂缓范围

按用户要求，第三方 OAuth、连接器、邮箱和消息渠道暂缓，页面显示暂缓状态，不创建授权或发送消息。商业支付/积分/奖励、浏览器内完整备份恢复界面尚未实现。已提供经用户确认的自动记忆建议和管理员离线完整备份；手动记忆和个人 JSON 导出继续可用。

MCP 通用工具接入已于 2026-09-29 实现，支持云端远程服务与本机执行器。OAuth 和具体业务连接器仍暂缓；范围与使用见 [MCP 工具接入](MCP.md)。
