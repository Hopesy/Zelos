# Zelos


Zelos 是面向云端 Agent 的工作空间。Vue 前端已接入真实账号、项目、文件、定时任务和 Pi 执行。完整启动、配置和部署说明见 [项目 README](../../README.md)。

后端已实现 **NestJS + Fastify + Pi SDK**，位于 `../server`，一个后端应用统一部署，不拆独立 Worker。具体见 [架构说明](docs/ARCHITECTURE.md)。

资料支持 PDF / DOCX / XLSX / UTF-8 文本提取与预览，首页最多附加 10 个文件，Agent 可分段读取和检索内容。预览与任务共用服务端解析结果。详见 [文档处理说明](docs/DOCUMENTS.md) 和 [第二轮功能验收](qa/DOCUMENTS-VERIFY.md)。

品牌配置在 `src/config/brand.ts`，图标在 `public/brand/`。本地存储 `zelos-web-v1` 仅保留显示偏好；原型数据备份到 `zelos-prototype-backup-v1`，可从数据管理页导出。旧的登录状态不再代表服务端身份。调研文档与原版截图保留原名用于追溯。

基于本机 WorkBuddy 5.6.2 的 50 个页面与浮层状态实现。重点校准首页、侧边栏、任务输入框、项目、市场和设置页，支持路由切换、深浅主题和本地持久化。

## 启动

需要 Node.js 24+。推荐在根目录运行 `pnpm run dev`，同时启动前后端。单独启动前端时仍需运行 3100 端口的后端：

```powershell
cd C:\Users\zhouh\Desktop\Zelos\web
pnpm install --frozen-lockfile
pnpm run dev
```

- 应用：http://127.0.0.1:5173/
- 50 个状态的原版 / 复刻对照：http://127.0.0.1:5173/qa/index.html
- `pnpm run typecheck`：Vue 与 TypeScript 类型检查
- `pnpm test`：服务端身份、提交失败、退出清理、账号切换及旧数据备份的回归检查
- `pnpm run build`：类型检查并构建到 `dist/`
- `pnpm run preview --host 127.0.0.1`：预览生产构建
- `pnpm run format`：格式化源码

## 技术组成

Vite 8、Vue 3、TypeScript、Vue Router、Pinia、shadcn-vue / Reka UI、Tailwind CSS 4、Lucide 图标。shadcn-vue 是 shadcn/ui 的 Vue 实现；Dialog、Popover、Button、Input、Switch 等源码位于 `src/components/ui/`。页面细节通过语义变量与组件 CSS 校准。

## 页面范围

| 路由 | 内容 |
| --- | --- |
| `/#/` | 办公 / 开发 / 设计首页、场景、上下文菜单、模型、工作空间、权限、历史聊天搜索、通知、侧栏收起 |
| `/#/projects` | 项目列表、模板、创建项目 |
| `/#/projects/:id` | 动态、计划表格 / 看板、任务、资产与配置 |
| `/#/task/:id` | 实时任务对话、工具记录、生成文件、取消和追问 |
| `/#/market/experts` | 插件：6 个工作场景、搜索、示例目标与创建任务 |
| `/#/market/skills` | 插件：技能目录、导入 / 创建原生技能包、文件预览与启停 |
| `/#/market/connectors` | 插件：连接器目录、MCP 配置 / 测试 / 启停与真实工具列表 |
| `/#/schedules` | 真实定时规则、创建 / 编辑、启停、运行记录 |
| `/#/library`、`/#/artifacts` | 资料库、文档编辑、任务成果与下载 |
| `/#/inspiration` | 灵感卡片、分类、搜索、收藏 |
| `/#/settings/:section` | 通用、外观、快捷键、个性化、记忆、智能体、模型、助理、数据、应用、安全、关于、个人主页、套餐 |
| `/#/search` | 独立全局搜索页 |

侧栏顶部搜索按钮默认检索历史聊天的标题和消息正文，通知按钮位于搜索左侧，版本号位于侧栏底部。主界面 `Ctrl+K` 打开全局搜索浮层，`Ctrl+,` 打开设置。项目详情支持 `?tab=activity|plan|tasks|assets`，计划看板追加 `&view=board`。设置路径为 `general / shortcuts / personalization / memory / agents / models / services / mcp / security / about / profile / plan`。

## 设计与验收

1200 × 800 参考视口下：标题栏 30px，侧栏 264px，首页输入框位置 `(327,342)`、尺寸 `800 × 184px`、圆角 24px；标题 30px / 42px、600 字重。

- [168 个带来源的设计 Token](design-tokens/workbuddy.tokens.json) · [Token 使用说明](design-tokens/README.md)
- [运行时主题与组件样式](src/theme.css) · [首页实测数据](qa/home-measurements.json)
- [验收记录](qa/VERIFY.md) · [逐页对照](qa/index.html)

`design-tokens/workbuddy.css` 是调研结果的可移植导出。应用使用 `src/theme.css` 中的 `--wb-*` 语义变量，并映射到 shadcn 的 `--background`、`--primary`、`--border` 等变量。

## 目录

```text
src/pages/                页面组件
src/components/           侧栏、输入框、设置、搜索、通用组件
src/components/ui/        shadcn-vue 组件源码
src/stores/               Pinia 状态与服务端 API 操作
src/catalog/              工作场景、技能和连接器目录及来源快照
src/data/                 示例数据与图片来源
public/assets/            客户端展示素材
public/reference-assets/  参考截图中的图片区域
design-tokens/            带证据的设计变量
qa/                       截图、对照工具、验收记录
```

## 行为与复刻边界

任务、项目、文件、设置、技能、收藏和定时任务保存到服务端数据库。浏览器只缓存显示偏好；真实登录由 HttpOnly Cookie 会话验证。Pi 执行使用个人模型配置或服务端环境配置，缺少密钥时明确引导配置，不返回模拟回复。

左下角 `AccountMenu` 提供账号菜单；`AccountDialogs` 管理真实注册、登录和退出；`NotificationMenu` 展示最近任务结果。退出会清空浏览器内的账号数据，服务端任务和文件保留。未登录时发送任务先显示登录面板并保留输入。密码使用 scrypt 哈希，模型密钥只在服务端加密存储。积分、邀请奖励和第三方渠道暂未开放。

覆盖本次实际调研的 50 个可见状态；未登录或未授权后才能访问的服务界面不在本次实测范围。移动端增加折叠导航与自适应布局。浏览器与原生客户端的文字抗锯齿、部分图标和动态内容仍有差异，可在对照工具中检查。

Zelos 品牌图标为本项目新建的 SVG；保留的参考插画和图片来自用户本机客户端及调研截图，来源见 `src/data/asset-provenance.json`。主题缩略图和灵感封面使用参考图的图片区域；正文、按钮、导航和交互由 Vue 实现。这不是官方开源代码或官方产品发行版。

插件页采用独立的场景与技能管理界面。技能目录取自当前会话可用技能的元数据，连接器取自 ChatGPT 公开插件目录；目录快照不会把 ChatGPT 的安装或授权状态视为 Zelos 已配置。技能实际运行需要导入完整技能包及可用依赖；连接器支持 HTTP/SSE、请求头凭据和桌面 stdio，OAuth 登录尚未接入。来源和验收见 [插件改版记录](qa/plugins-2026-09-30/README.md)。
