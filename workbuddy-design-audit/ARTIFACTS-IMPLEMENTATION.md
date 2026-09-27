# Zelos 成果栏实现与验收

2026-09-27。基于 [WorkBuddy 调研](ARTIFACTS-RESEARCH.md) 和 [设计 tokens](tokens/workbuddy.artifacts.tokens.json) 实现。

## 已实现

- 右侧可调宽度的成果栏；独立标签、关闭、全屏、收起、Ctrl+Shift+B；小窗口覆盖预览；按账号和任务记录本次应用会话中的打开状态、宽度和标签。
- 双列成果卡片、成果概览、固定导航、工作空间目录树与搜索；文件右键打开、定位、另存为、添加到对话框。
- 代码高亮与行号、Markdown、静态 HTML/SVG、图片、音视频、PDF；Office 复用已有文本提取预览；失败、加载、大文件部分预览均有明确状态。
- 文件变更汇总、统一/并排差异；普通预览和差异使用不同标签身份。当前差异统计以 Agent 已记录的有界文本差异为准，并非完整 Git 仓库统计。
- Pi `present_files` 展示工具与 `finish_task` 自动交付事件；写入登记和展示分开，事件去重、任务隔离、手动阅读和收起保护。后台作业成果接入同一成果状态。
- 文件保存相对路径、稳定逻辑身份、内容摘要和独立版本；历史版本不被覆盖，同名不同目录不合并。
- Electron 主进程使用文件 ID 获取有权限的文件，校验版本后定位本地工作空间文件。云端文件及历史版本先下载为本地副本再定位；支持另存为，文档媒体可用本地应用打开。代码和可执行格式的“本地打开”会定位文件供用户选择编辑器，不自动执行程序。
- 自有分享：打开设置不发布；明确点击发布后创建只读快照，1/7/30 天有效期、复制链接、浏览器打开、下载、撤销、过期页。只暴露选中的快照，未包含整个任务和工作空间。
- 分享记录与快照纳入离线加密备份，支持旧备份的新增字段迁移。

## 部署

云端服务配置 `PUBLIC_APP_URL=https://你的域名`，该地址须实际路由到同一 Zelos 服务；`WEB_ORIGINS` 同时包含这个 HTTPS origin。公开分享不需要额外部署后端。桌面客户端连接该服务后使用同一套分享功能。

纯本地桌面服务没有公网地址时，分享设置会说明原因，下载和定位仍可使用。不上传到 WorkBuddy，也不接入微信等第三方互联。

HTML/SVG 当前为禁止脚本和联网的静态文件预览；交互式项目继续使用已有工作空间网页预览。Office 当前是文本提取预览，未新增 Office 在线协作编辑。终端没有新增交互式 shell。

## 验证入口

- `npm test`：包含成果去重/手动操作保护/跨任务隔离、文件权限、版本、分享快照、撤销过期、目录边界、桌面路径和备份恢复测试。
- `npm run build`：Vue/TypeScript/Vite 与服务端编译。
- `npm run desktop:verify`：安装包资源、内置服务、真实 Pi 工具、成果展示事件、文件路径、数据持久化及退出检查。
- `node server/test/artifacts-ui-server.mjs` 和 Electron 的 `scripts/artifacts-desktop-qa.cjs`：独立临时账号、数据库和本地协议模型；模型不使用生产密钥，真实执行 Pi 文件工具和 SSE 链路。
- 实机截图见 `web/qa/artifacts/`；桌面运行校验记录见 `desktop/.qa/verification.json`（不进 Git）。

## 本次验收结果

2026-09-27 完成前端 12 项、后端 111 项测试，全部通过；前后端编译通过。最终 Windows 包运行验证 9 项通过，覆盖内置依赖、启动、账号与文件、真实 Pi 工具执行、成果交付事件、本地路径、云端连接、退出与重启持久化。

使用隔离的本地协议模型运行真实 Pi SDK 和文件工具，生成 C# 组件与 Markdown 说明。实机验证自动展开、多标签、代码高亮、Markdown、目录展开与固定、收起与重开、独立差异标签、全屏及并排对比、刷新恢复、下载后在资源管理器选中文件，以及 870 px 窄窗口覆盖预览。此验收没有调用生产模型，也未部署公网分享服务；分享权限、快照、过期和撤销由 API 集成测试覆盖。

截图：[代码侧栏](../web/qa/artifacts/code-sidebar.png)、[Markdown 侧栏](../web/qa/artifacts/markdown-sidebar.png)、[全屏差异](../web/qa/artifacts/fullscreen-diff.png)、[文件定位](../web/qa/artifacts/reveal.png)、[窄窗口](../web/qa/artifacts/narrow-overlay.png)。

最终安装包：`release/Zelos-0.1.0-win-x64-setup.exe`（2026-09-27 18:45 构建，346,594,419 字节）。已经运行打包后的应用进行校验，未替用户执行安装向导。

## 组件边界

`ArtifactPanel` 编排布局；`ArtifactTabs`、`ArtifactToolbar`、`ArtifactOverview`、`ArtifactTreeItem` 管理导航和操作；`ArtifactPreview`、`ArtifactDiff` 展示内容；`ArtifactCards` 用于聊天交付；`ArtifactShareDialog` 负责显式发布。Pinia `artifacts` store 维护任务状态，纯事件归约逻辑位于 `lib/artifact-state.ts`。

后端 `artifacts.ts` 提供分享、目录树和文件定位元数据，`files.ts` 保留不可变成果版本，`desktop/file-actions.cjs` 处理受限本地文件操作。
