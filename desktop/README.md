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

## 开发与构建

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
