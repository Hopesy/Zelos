# Zelos

Zelos 是基于 Pi SDK 的 Agent 执行平台，核心目标是独立部署服务端，通过 A2A 为 XDTerminal、XDTrace、XDTag 等项目提供执行服务。桌面端、Vue 工作空间和 CLI 支持交互、调试与执行验证；开发采用源码与本机运行，交付保持精简基础程序、独立插件及按需能力资源。目标与优先级见[独立服务方案](docs/design/xdterminal-service-deployment.md#核心目标与优先级)。

## 快速开始

使用 Node.js 24+ 和仓库固定的 pnpm 11.25.0，从根目录运行：

```powershell
pnpm install --frozen-lockfile
pnpm run desktop:dev
```

Windows 可双击 `start.cmd` 选择桌面或网页。网页开发使用 `pnpm run dev`，前端入口为 `http://127.0.0.1:5173/`。启动器和桌面共用后端入口；配置、项目与数据默认位于 `%USERPROFILE%/.zelos`，详见 [桌面使用](apps/desktop/README.md)、[运行配置](docs/design/operations.md) 和 [存储布局](docs/design/storage-layout.md)。

首次进入按页面完成账号初始化，在模型设置中配置并测试实际供应商；创建项目、选择工作目录和所需场景后提交任务。真实供应商调用与业务验收按相应任务执行。

<a id="本机桌面测试账号"></a>
### 本机测试账号

当前开发机使用 `%USERPROFILE%/.zelos` 数据目录，桌面端与网页版统一测试账号如下（2026-11-24 更新）：

| 项目 | 值 |
|---|---|
| 登录邮箱 | `qa-ego@zelos.local` |
| 登录密码 | `ZelosEgoTest2026!` |
| 账号名称 | `Zelos 用户` |

打开桌面版或网页版，点击左下角“登录”，输入上述邮箱和密码。本节凭据用于本机开发调试与验收；新数据目录按页面初始化，正式部署使用独立账号与强密码。

## 项目结构

| 路径 | 职责 |
|---|---|
| `apps/web/` | Vue 界面与工作空间 |
| `apps/server/` | API/A2A、Pi 会话、调度、持久化、执行与交付 |
| `apps/desktop/` | Electron 生命周期、本机服务、浏览器及执行器 |
| `apps/cli/` | 复用后端与本机执行器的 CLI 入口 |
| `packages/scene-library/`、`packages/execution-runtime/` | 内置场景与共享执行环境 |
| `skills/` | 业务 Skill 及其私有运行环境 |
| `scripts/`、`tests/tooling/`、`deploy/` | 工程脚本、跨应用验证及部署配置 |

应用和包由根 `pnpm-workspace.yaml`、`pnpm-lock.yaml` 管理；技能私有运行环境沿用各自依赖锁。

## 当前进度与文档

- [架构总览](docs/architecture.md)：实际模块、依赖、数据流和源码入口。
- [桌面持续使用计划](docs/exec-plans/active/desktop-continuity.md)：插件回收、真实图纸复测、任务收尾及长任务验收。
- [平台后续路线](docs/exec-plans/active/platform-roadmap.md)：Pi 优化、XDTerminal/XDTrace 接入、存储与发布。
- [设计索引](docs/design/README.md)：Agent、资源、交付、界面、存储、插件及部署合同。
- [2026-11-02 图纸验收](docs/histories/2026-11-02-desktop-drawings.md)：两原件交付、独立评分与待复测缺项。
- [文档索引](docs/README.md)：计划、历史与原始来源；[AGENTS.md](AGENTS.md) 为协作入口。

功能实施与验收状态以对应计划和版本证据为准。历史文档中涉及的供应商、网站、独立主机和业务接入结果保留各自验证范围。

## 验证与构建

```powershell
pnpm run verify:pi
pnpm --filter @zelos/server run build
pnpm --filter @zelos/web run typecheck
pnpm run test:pi
```

定向入口见根 `package.json` 和 [工程脚本](scripts/README.md)。按修改范围选择 `test:desktop`、`test:scenarios`、`test:storage`、`test:browser` 等；真实图纸自主完成、原图质量和四路并发按活动计划单独验收。

发布时使用 [打包与分发](docs/design/packaging.md)；CLI 见 [使用合同](docs/design/cli.md)。既有服务部署操作保存在 [部署操作](docs/design/service-deployment-runbook.md)、[部署目录](deploy/README.md) 和 [离线安装](deploy/offline/README.md)，由后续部署任务接续。
