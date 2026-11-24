# Zelos

核心目标：独立部署 Zelos 服务端，通过 A2A 为 XDTerminal、XDTrace、XDTag 等项目提供执行服务。当前顺序为本机 Docker Desktop 最新版本独立部署与服务账号验收 → XDTerminal A2A 对接 → XDTrace → XDTag，各调用系统使用专用账号、Token、模型和资源配置。后续开发与验收围绕服务接入、稳定执行和成果交付推进；桌面端承担交互、调试与同源业务验证，插件、存储和沙箱能力共同支撑该主线。详细依据见[核心目标与优先级](docs/design/xdterminal-service-deployment.md#核心目标与优先级)。

首次接手读取 [仓库协作与长期约定](docs/REPO_COLLAB_GUIDE.md)，保留其中的项目规则；之后按任务需要读取相关部分。

服务分工：作为独立后端时，业务服务与执行资源由各调用项目提供；在 Zelos 客户端执行时才加载对应服务的 MCP。当前三套服务资源沿用已验收配置，具体见[服务提供与 MCP 加载](docs/design/xdterminal-service-deployment.md#服务提供与-mcp-加载)。

- [计划索引](docs/exec-plans/README.md)：先定位当前目标，再读计划顶部接续摘要。
- [桌面持续使用](docs/exec-plans/active/desktop-continuity.md)：桌面待办、已验证基线与恢复入口。
- [平台后续路线](docs/exec-plans/active/platform-roadmap.md)：当前独立服务账号、模型与资源接入 TODO，以及 Pi、存储与发布后续事项。
- [架构总览](docs/architecture.md)、[设计索引](docs/design/README.md)：模块、接口及现行专题。

开发使用源码、本机进程、独立测试数据和本地协议夹具。本机客户端（桌面端与网页版，`%USERPROFILE%/.zelos` 数据目录）统一使用测试账号 `qa-ego@zelos.local` / `ZelosEgoTest2026!` 登录调试与验收。当前交付为精简基础程序与独立插件；构建安装器、容器部署和外部发布按对应用户任务安排。

Agent 主循环、历史、工具管线、压缩及重试优先复用固定版本 Pi 的公开能力；内部适配集中于 `apps/server/src/pi/`。Pi 改造执行 `pnpm run verify:pi`、`pnpm run test:pi`。

同一目标沿用一份活动计划。用户修正及时写入约束，里程碑保存工作区版本、证据、待验收项和下一动作。长期规则维护在架构或 `docs/design/`，用户指定独立文档时保留其名称与位置；交付归并同一份 history。文档统一在标准体系维护，历史版本通过 Git 追溯。

保留当前未提交改动，发生并发修改时重新读取并合并。业务识别按原图和真实成果验收，分别记录已实现、已测试及待复测事项。

使用中文直接说明结论、证据和下一步，遵循用户的正向表达约定。

专题与计划在现行文档中持续维护；旧资料承接并验证后清理旧文件、跳转入口和归档副本，文档体系保持一套。
