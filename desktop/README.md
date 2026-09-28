# Zelos Windows 桌面测试包

## 使用

运行 `release/Zelos-0.1.0-win-x64-setup.exe` 安装。安装仅针对当前 Windows 用户，可选择安装位置，并创建桌面与开始菜单快捷方式。也可直接运行 `release/win-unpacked/Zelos.exe`；免安装目录需要完整保留，不能单独复制 EXE。

测试版默认内置 NestJS/Fastify、Pi SDK、PGlite 和 Node.js 24。双击即可启动，无需额外安装 Node 或运行 `npm run dev`。服务仅监听本机回环地址，使用自动分配端口。

- 首次点击左下角「登录」创建自己的账号，没有预设账号或密码。
- 在「设置 → 模型」配置模型地址、协议和密钥。项目开发环境中的账号、任务和密钥不会被装进安装包。
- 数据保存在 `%APPDATA%\Zelos\data`，升级和卸载默认保留数据；日志在 `%APPDATA%\Zelos\logs\desktop.log`。
- 关闭桌面窗口会停止内置服务。测试版的定时任务和运行中的 Agent 依赖应用保持打开；连接云端时由云端持续执行。
- 普通聊天、文件工具、Office 生成、PDF 和 OCR 可直接使用；隔离代码执行、浏览器和 Office 转换仍需 Docker 及 `zelos-runtime:0.1.0` 镜像，详见根目录 README。
- 安装包未配置发布者代码签名或自动更新，用于当前内部测试。

建议依次测试：创建账号 → 配置并测试模型 → 新建工作空间 → 发送任务 → 查看工具调用和文件成果 → 关闭重开验证历史记录。麦克风在开始语音录入时单独询问许可。

## 云端模式

前后端仍保持代码分离，云端仍只需部署一个应用。桌面客户端可以连接该应用，不启动内置服务。

关闭应用后，在 `%APPDATA%\Zelos\desktop.json` 中增加（保留已有 window 字段）：

```json
{ "serverUrl": "https://你的-Zelos-服务域名" }
```

填写同时提供网页与 `/api` 的根地址，不是模型网关地址。正式远程连接要求 HTTPS；本机测试支持 `http://127.0.0.1:端口`。也可用 `ZELOS_SERVER_URL` 环境变量覆盖。删除该字段且不设置环境变量即可恢复内置服务。云端账号和数据归属于云端，不自动迁移本地数据库。

## 本机工作空间

输入框下方的工作空间菜单提供「选择本机工作目录」。确认目录授权后，云端 Pi Agent 通过同域 WSS 调用桌面独立执行器，在该目录运行原生文件、搜索和 Shell 工具。已有云端工作空间保留原行为；「上传文件夹到云端」仍会上传文件副本。

Shell 命令在本机逐次确认，使用当前系统账号权限。设备离线时任务不会改到云端执行。本机成果自动进入侧边栏，「打开所在位置」使用原文件；预览/下载/分享会按需传输所选成果。更多限制和验证方式见 [执行器说明](../web/docs/LOCAL-EXECUTOR.md)。

云端反向代理需要支持 `/api/devices/connect` 的 WebSocket Upgrade。随包提供 rg/fd；Windows Bash 需要本机已安装 Git Bash 等环境，PowerShell 可直接使用。

本机 Agent 也支持 PDF/Office 提取与检索、生成 DOCX/XLSX/PPTX/PDF 和离线中英文 OCR。文档处理在本机工作线程执行，支持取消和覆盖冲突检查；扫描 PDF 最多识别前 10 页并明确提示截断。原生 `read` 使用行号，`read_file/ocr_file` 使用从 0 开始的字符偏移，Agent 会按返回的 `nextOffset` 续读。

## 开发与构建

Office 转换与页面图检查已接入本机工具。首次使用在「设置 → 通用 → 本机文档引擎」下载固定版本 LibreOffice（约 356 MiB，建议预留 2 GB）；校验后仅解压到 Zelos 数据目录，不改系统文件关联。PDF 渲染直接使用随包引擎。执行面板显示原稿版本对应的已渲染页数，可打开每页截图；视觉模型收到实际图片，文本模型不会被当作已完成视觉检查。支持格式、取消行为及限制见执行器说明。

技能页导入的 SKILL.md、参考文件和脚本会在本机任务启动时同步到所选目录，每次运行固定版本。支持自动加载、`/skill:名称` 和运行中补充调用；执行面板可查看已就绪的包及版本。包内脚本仍需桌面逐次授权，不会因启用技能自动执行。技能更新或停用在下次运行生效；运行中的资源被改动会报错并要求核对。

在 Windows x64、Node.js 24+ 环境运行：

```powershell
npm ci
npm run setup
npm run desktop:dist
npm run desktop:verify
```

`desktop:prepare` 编译前后端，按 server 锁文件安装生产依赖到独立暂存目录，复制当前 Node 运行时和对应许可证，并由现有 Zelos SVG 生成 PNG/ICO。原始 `.env`、数据库和加密密钥均不进入资源包。首次构建需要下载 Electron、NSIS 和依赖。

`desktop:pack` 仅生成免安装目录；`desktop:dev` 运行已准备的桌面应用。`desktop:verify` 针对打包产物使用隔离测试账号与数据，检查原生依赖、启动/退出、账号、工作空间、上传下载、Pi 工具执行、云端连接和重启持久化；模型使用本地协议夹具，不消耗真实模型额度。可传入安装后的 EXE 再次验收：`node scripts/verify-desktop.mjs "C:\安装目录\Zelos.exe"`。

Electron 页面开启沙箱和上下文隔离，不暴露 Node 或通用 IPC；系统窗口按钮由 Windows 原生实现。测试入口仅在同时设置 `ZELOS_SMOKE_TEST=1` 和独立 `ZELOS_USER_DATA` 时启用。
