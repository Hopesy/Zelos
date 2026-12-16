# Zelos 三级 CI 与服务端镜像发布

日常开发走快速检查，单独更新服务端走发布预演，发布完整版本走全量回归。三个入口都在 `main` 上维护。源码提交、镜像发布和现场更新分开执行。

## 选择工作流

| 目的 | 工作流与触发方式 | 检查范围 | 目标耗时 |
|---|---|---|---|
| L1 日常开发 | [Quick checks](../../.github/workflows/quick-checks.yml)，推送到 `main`、提交 PR 或手动运行 | Pi 校验、发布合同、服务端编译与类型检查，按变更路径选择单元测试和 Web 类型检查 | 1～3 分钟 |
| L2 独立发布服务端 | [Server release](../../.github/workflows/server-release.yml)，从 `main` 手动指定提交 | 含 Web 静态资源的应用镜像、A2A、Agent、账号、模型、调度、文件、存储、PostgreSQL、容器双角色与隔离执行 | 5～10 分钟 |
| L3 完整产品回归 | [Full regression](../../.github/workflows/full-regression.yml)，每日北京时间 02:17、手动运行或正式发布时调用 | Windows 桌面、Web、服务端、CLI、ACP、插件、图形、Office、图纸算法及交付校验 | 15～30 分钟 |

L1 的自动触发忽略仅涉及 `docs/**` 或根目录 Markdown 的变更。同一分支有更新时，快速检查优先验证最新提交。具体选测规则由 [ci-checks.mjs](../../scripts/ci-checks.mjs) 维护。涉及打包的变更另跑 [Windows 打包检查](../../.github/workflows/packaging-checks.yml)。

L2 直接验证指定提交和候选镜像。L3 承担跨平台和业务工具链的完整回归。推送 `v*` 标签或在 [Release Zelos](../../.github/workflows/release.yml) 手动指定已有版本标签时，工作流先锁定标签对应的提交，再调用 L3。全部通过后，发布任务再次核对标签指向，确认一致才继续。

## 服务端预演与发布

1. 打开 [GitHub Actions → Server release](https://github.com/Hopesy/Zelos/actions/workflows/server-release.yml)，点击 **Run workflow**，选择 `main`。原专用分支 `codex/zelos-server-ghcr` 仅保留历史。
2. 在 `revision` 填入目标提交完整的 40 位小写十六进制 SHA。可在仓库根目录用以下命令查看远端主线的最近提交。

   ```sh
   git fetch origin main
   git log -5 --format="%H %s" origin/main
   ```

3. 按本次目的选择 `publish`，再启动工作流。

   | 选项 | 执行结果 | 验收位置 |
   |---|---|---|
   | 关闭，默认值 | 构建并验证候选镜像，在运行机本地完成预演 | `verify` 成功，摘要显示 `publish=false`，`publish` 作业为 `skipped` |
   | 开启 | 验证通过后，独立作业将同次运行的候选镜像推送到 GHCR | `verify` 和 `publish` 均成功，检查 SHA 标签和 `main` 标签的仓库摘要 |

4. 如需更新运行中的服务，按[部署手册](service-deployment-runbook.md#windows-局域网在线更新)单独执行拉取、更新和验收。

### 提交和镜像如何对应

- 工作流先确认 `revision` 属于触发时的 `main` 历史，检出后再核对 `HEAD`。如果选择的是历史提交，Actions 页面上的 `main` 提交与目标提交可能不同。核对镜像时以运行摘要中 `Verified` 后面的完整 SHA 为准。
- [候选镜像构建](../../deploy/ci/candidate/action.yml)记录提交、运行时源码哈希和 Docker 镜像 ID。每次 L2 运行只构建一次，依次验证[应用与执行角色](../../scripts/verify-release-images.mjs)、[PostgreSQL 与 Pi Agent](../../scripts/verify-app-agent.mjs)、[隔离执行](../../scripts/verify-managed-execution.mjs)及服务端源码回归。
- `verify` 只有仓库读取权限。开启发布后，它将候选镜像保存为保留一天的工作流产物。`publish` 作业拥有包写入权限，加载产物并复核镜像 ID 后才登录 GHCR，先推送 `ghcr.io/hopesy/zelos-app:sha-<完整 SHA>`，再更新 `ghcr.io/hopesy/zelos-app:main`。
- 先预演、再正式发布会产生两次独立运行。正式发布会重新构建并验证，推送的是正式运行中通过检查的那份镜像。普通源码推送保持现有应用镜像标签。

## 基础镜像与缓存

[Build test environments](../../.github/workflows/test-environments.yml) 在 `main` 的依赖输入变化时检查三个公开基础镜像。推送触发时复用已有依赖标签，手动运行时重新构建并推送三个镜像，可用于刷新系统包。

| GHCR 镜像 | 预装内容 | 使用场景 |
|---|---|---|
| `ghcr.io/hopesy/zelos-core` | Node.js、pnpm、Git、ripgrep、fd | Linux 作业的通用工具链 |
| `ghcr.io/hopesy/zelos-graphics` | LibreOffice、Electron、Xvfb、Openbox、字体和 deb 包缓存 | 桌面图形、浏览器、Office 预览 |
| `ghcr.io/hopesy/zelos-drawing` | 端子排和图纸数字化各自的 Python 运行环境、数字化 Node 依赖 | 图纸算法与交付校验 |

在仓库根目录执行 `node deploy/ci/images.mjs` 查看当前依赖标签、pnpm 和 Electron 版本。[标签计算](../../deploy/ci/images.mjs)覆盖工具版本、[镜像定义](../../deploy/ci/Dockerfile)、系统包清单、安装脚本及依赖锁。调整输入时，一并检查工作流的触发路径和[构建上下文清单](../../deploy/ci/Dockerfile.dockerignore)。

Linux 作业按标签匿名拉取镜像，并在运行摘要中记录实际使用的仓库摘要。相同标签经手动重建后可能指向新内容，复盘时以该次摘要为准。拉取失败时，[环境准备脚本](../../deploy/ci/prepare-runtime.sh)会在当前运行机就地构建。图形与图纸工具导出到 Ubuntu 宿主，保留原生 Chromium 沙箱、UID 1000 和 Docker 执行环境。apt 只需补齐运行机与缓存的系统包差异。

[Linux 初始化](../../deploy/ci/setup/action.yml)按锁文件与工作区配置复用 pnpm 缓存，应用构建使用 BuildKit 缓存。L3 的 `image` 作业构建一次应用镜像，四个服务端分片下载同一份产物并逐一核对 ID。日志中的 `zelos-app:0.1.0` 是本地测试使用的兼容标签，实际版本由提交与镜像元数据确定。

## 常见故障与核对方法

| 现象 | 核对方法 |
|---|---|
| Linux 工具准备阶段出现 `invalid symlink` | Ubuntu 的 `fdfind` 是相对链接。导出时用 `docker cp -L` 取实际文件，再运行 `fdfind --version`。Python 虚拟环境则保留其解释器链接。 |
| 隔离执行测试在 `/.zelos-storage-control` 遇到权限错误 | 检查测试容器的 `ZELOS_STORAGE_CONTROL_DIR` 是否指向临时卷内的 `/qa/state/storage-control`，以及 UID 1000 对该卷的写权限。 |
| 工作区有输出，但检查容器返回 `EXECUTION_NOT_FOUND` | 工作区逻辑标识跨重启保持稳定，容器名称随实例变化。按[隔离执行用例](../../apps/server/test/managed-execution.verify.mjs)查询执行服务返回的实例 ID，用同一个 ID 验证连续复用、暂停和恢复。 |

## 2026-12-16 实测基线

三层验证采用同一提交 [`f73848c`](https://github.com/Hopesy/Zelos/commit/f73848ca9ef2dda89a72ea44849ac0534cc1560d)。耗时从 GitHub Actions 创建运行算到完成，包含排队。

| 运行记录 | 耗时 | 验收结果 |
|---|---:|---|
| [L1 快速检查](https://github.com/Hopesy/Zelos/actions/runs/49736531156) | 1 分 06 秒 | 编译、Pi、发布合同及选测通过 |
| [L2 服务端预演](https://github.com/Hopesy/Zelos/actions/runs/49736547335) | 6 分 19 秒 | 构建 92 秒，容器验证 40 秒，服务端编译和回归 206 秒。源码回归 254 项通过，1 项按平台跳过 |
| [L3 全量回归](https://github.com/Hopesy/Zelos/actions/runs/49736549503) | 21 分 18 秒 | 含排队 5 分 03 秒。7 个作业全部成功，四个服务端分片共 1,465 项通过、80 项跳过、0 项失败 |

[基础镜像首次构建](https://github.com/Hopesy/Zelos/actions/runs/49731937525)单独耗时 3 分 42 秒，依赖标签为 `deps-9f2c103a98a61f08b631`。按镜像清单各层压缩大小相加，core 约 115 MB、graphics 约 795 MB、drawing 约 450 MB。四个分片均成功拉取三个公开镜像，每个分片的 147 MB 系统安装包中，apt 从 Ubuntu 源补取 2,907 kB。GHCR 镜像传输另计，已包含在 L3 总耗时中。

本次 L2 预演采用 `publish=false`，发布作业跳过，`zelos-app:main` 的仓库摘要在预演前后保持一致。

随后以同一 `revision=f73848ca9ef2dda89a72ea44849ac0534cc1560d` 开启 `publish`。[正式发布 0.1.2](https://github.com/Hopesy/Zelos/actions/runs/49741285829)从触发到完成共 6 分 13 秒，含构建、复测和推送。工作流从当时的 `main` 提交 `c4ae575` 触发，实际镜像对应 `f73848c`。两个发布标签的仓库摘要一致，执行环境与应用均按同一摘要部署。
