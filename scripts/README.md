# 脚本入口

运行命令优先使用根 `package.json` 的 pnpm scripts。此目录保留启动、构建、发布、可重复验证和 Skill 工具；固定日期的旧审查生成器、固定夹具的临时 UI 启动器与一次性旧目录迁移脚本已清理。

当前交付采用精简基础程序与独立插件，日常回归使用源码和本机进程。基础程序与插件按明确发布或验收需要构建；`image:build`、`deploy:offline:pack`、`desktop:offline` 等镜像或合集入口按单独安排调用。后续资源准备优先完善插件独立入口，当前路线见 [打包与分发](../docs/packaging.md)。

| 用途 | 保留入口 |
| --- | --- |
| 开发与启动 | `dev.mjs`、`launch.mjs`、`start.mjs` |
| 沙箱镜像 | `build-runtime.mjs`、`runtime-image.mjs` |
| Compose 部署 | 根 pnpm scripts：`deploy:source`、`deploy:cloud`、`deploy:isolated`；统一指定根目录为项目目录，并读取 `deploy/` 中的配置 |
| 桌面准备 | `prepare-desktop*.mjs`、`prepare-executor-tools.mjs` |
| 工具依赖 | `prepare-document-mcp.mjs`、`prepare-cad-windows.mjs`、`set-executable-manifest.ps1`、`prepare-linux-tools.mjs` |
| 独立能力与基础依赖 | `prepare-document-capabilities.mjs`、`package-desktop-service.mjs`；支持单项能力构建与固定闭包选择 |
| 构建空间与隔离验收 | `build-scratch.mjs`、`verify-detached-runtime.mjs`；空间预检、成功/失败清理及真实能力加载验证 |
| 发布部署 | `release-*.mjs`、`create-release-*.mjs`、`check-release-draft.mjs`、`publish-release.mjs`、`pull-release.mjs`、`cloud-preflight.mjs` |
| Pi 合同 | `verify-pi-runtime.mjs`、`audit-pi-tools.mjs` |
| 环境验证 | `verify-desktop.mjs`、`verify-production.mjs`、`verify-managed-execution.mjs`、`verify-release-images.mjs`、`verify-core-image.mjs` 及配套 probe/fixture |
| 按需真实验证 | `verify-cloud-long-task.mjs`、`verify-cloud-tool-skills.mjs`、`verify-web-live.mjs`；按脚本显式参数使用，不在普通构建中调用真实模型 |
| Skill 与静态资产 | `package-terminal-skill.mjs`、`verify-terminal-recognition.mjs`、`prepare-fonts.py` |
| 脚本与 Skill 检查 | 统一在根目录 `tests/tooling/`，包括发布检查、固定夹具和 Python Skill 检查 |

`prepare-linux-tools.mjs` 由 `deploy/Dockerfile` 调用，release 脚本由 GitHub Actions 调用。当前用户目录迁移由 `apps/server/runtime-home.cjs` 和服务启动过程负责。

明确安排 core 容器验收时，先准备本地 core 镜像与 `postgres:17-bookworm`，再执行 `node scripts/verify-core-image.mjs <镜像名>`。脚本验证打包后的 Pi、TypeScript 插件、Skill、搜索与执行器，并使用独立内网和 tmpfs 启动生产 PostgreSQL 服务，检查 HTTP 与重启；成功或失败均清理临时容器和网络，结果默认写入 `logs/core-image-verification.json`。构建缓存和本轮拉取的数据库镜像由发布任务结束时统一清理。

临时脚本和执行结果放在忽略目录中，完成后清理；不要把某次真实运行的状态、端口或账号固化为长期入口。仓库 `logs/` 和 `apps/desktop/.qa/` 旧内容已清理，后续验证可按需重新生成；它们与 `~/.zelos` 的正式账号数据、任务和运行日志不同。

`apps/web/qa` 的历史 JSON 中保留当时执行命令和源码哈希，即使一次性生成器已删除，也不改写历史记录。这些记录不表示当前分支已经重新验证。
