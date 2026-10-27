# 云端 Agent 与本地工具执行调研

调研日期：2026-09-27。依据产品官方文档、Pi 开源示例与 Zelos 当前代码；本文是架构建议，尚未实现桌面执行器。

2026-09-28 补充：[Pi 全部内置工具与执行链分析](PI-TOOLS-CONTRACT.md) 已核对本地源码、实际安装包及 50 项行为测试。后续实现以该文档记录的工具契约为基准；此处仍是架构设计，不能视为已完成迁移。

## 结论

Agent 在云端，并不要求整个工作文件夹先上传。可以把 Agent 循环和工具执行分开：云端 Pi 决定下一步，桌面执行器读取、修改本机文件，再返回工具结果。Cursor Self-Hosted Machines 和 OpenAI Agents API 自托管环境均有这种明确的架构。

建议 Zelos 保留单个 NestJS 后端，将 Pi 会话、任务和模型配置留在云端；在 Electron 中内置本地执行器，支持「本机工作空间」和「云端工作空间」。用户仍只需安装一个桌面应用，服务端仍只部署一个业务后端。

## 同类产品的实际做法

| 产品 / 模式 | 执行位置和文件处理 | 对 Zelos 的启发 |
| --- | --- | --- |
| WorkBuddy 本地任务 / 云端任务（企业版官方文档） | 本地模式访问本机文件、软件和内网，要求客户端在线；云端模式在隔离沙箱使用云端资料和上传文件。两种模式的 AI 推理均在云端。 | 在输入区明确区分两种工作空间及在线要求。官方资料没有充分披露其 Agent 循环部署位置，不能仅凭工具位置推断，也不能据此确认所有客户端版本均有同样入口。 |
| Claude Code Remote Control | Claude Code 会话仍在用户机器运行，其他设备通过远程入口操作这份本地会话；文件与命令在本机执行。 | 「远程控制本地 Agent」是另一种方案，与本项目要求的云端 Agent 循环不同。 |
| Cursor Self-Hosted Machines | Cursor 运行 Agent 循环、推理与规划；用户机器上的 worker 执行文件修改和命令。worker 主动建立持续的 HTTPS 连接。 | 最贴近 Zelos 目标：云端 Agent + 桌面工具执行。 |
| OpenAI Agents API 自托管环境 | OpenAI 托管 Agent harness，用户环境中的 `codex exec-server` 执行读写文件、命令等，通过主动发起的 WebSocket 交换命令和结果。 | 执行器独立于 Agent，并使用环境身份连接、断线重连。这里是架构参考，不需要替换 Pi。 |
| Cursor 托管 Cloud Agents | 在云端隔离环境检出仓库、准备依赖并执行工具。 | 适合持续后台任务；处理的是云端工作副本，不是直接操作用户电脑的路径。 |
| OpenHands SDK | LocalWorkspace 在本地运行；RemoteWorkspace 可连接远端 Agent Server。Agent 与工具共同运行在选定执行环境中。 | 可以借鉴工作空间抽象，但不能把它描述成云端循环向本机逐个派发工具的同一种机制。 |

上述对比来源：[WorkBuddy 任务模式](https://cloud.tencent.com/document/product/1831/138797)、[Claude Code Remote Control](https://code.claude.com/docs/en/remote-control)、[Cursor Self-Hosted Machines](https://cursor.com/docs/cloud-agent/self-hosted)、[OpenAI 自托管环境](https://developers.openai.com/api/docs/guides/agents-api/environments/self-hosted)、[Cursor 云端环境配置](https://cursor.com/docs/cloud-agent/setup)、[OpenHands 架构](https://docs.openhands.dev/sdk/arch/overview)。

「文件留在本地」不等于「文件内容不会离开电脑」。例如 Cursor 明确说明，会按任务需要回传文件内容、终端输出、差异、截图等，也会上传成果用于展示。Zelos 同样需要将模型所需的读取结果传给云端；应避免把“不上传整个目录”宣传为“数据完全不出本机”。[来源](https://cursor.com/docs/cloud-agent/self-hosted)

## Pi 是否支持

支持这种扩展方向。Pi 的 SSH 示例替换 `ReadOperations`、`WriteOperations`、`EditOperations`、`BashOperations`，让工具操作发生在另一台机器。它证明工具执行位置可以与 Pi 进程分离，但示例没有提供完整的桌面设备注册、授权、重连和成果管理协议。[Pi SSH 示例](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/examples/extensions/ssh.ts)

需要注意两件事：

1. `pi --mode rpc` 是通过标准输入输出控制 Pi 会话的协议，并非现成的本地文件执行器。如果把整个 Pi 进程放到 Electron，再通过 RPC 控制，Agent 循环也会转到本机。Zelos 可以继续在后端使用 SDK。[Pi RPC 文档](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md)
2. 本项目安装的 Pi 0.87.1 中，`read` 先调用 `ops.readFile()` 获取完整内容，再应用行偏移、行数和输出截断。因此不能简单把 `readFile()` 改成网络读取，否则读取几行也可能先传输整个文件。应该向本机发送完整的工具调用，由本机完成读取、搜索、截断和编辑，再返回有大小限制的结果。证据：`apps/server/node_modules/@earendil-works/pi-coding-agent/dist/core/tools/read.js`，读取在第 94 行，分页在第 98 行之后。

补充核对：`grep` 的操作适配接口不包含启动搜索进程，即使替换文件接口，`rg` 仍在调用进程所在机器启动。仓库中的新 `AgentHarness` / `ExecutionEnv` 属于另一套接口，Zelos 当前 `createAgentSession()` 使用的是经典 `Agent`。因此先迁移完整工具调用，不同时替换 Agent 循环。下载源码与安装包虽都标记为 0.87.1，Agent 类仍存在供应商流事件钩子的差异，不能仅凭版本号判断源码完全一致。

## Zelos 调研时状态

以下为改造前基线。2026-09-28 已落实基础执行器，当前功能、边界和验收参见 [本机执行器实现](LOCAL-EXECUTOR.md)。

- `apps/server/src/agent.ts` 在后端调用 `createAgentSession()`，注册自定义工具，并使用后端文件系统。工具尚未按设备路由。
- `apps/server/src/workspace-catalog.ts` 的文件夹导入接收文件并写入服务器生成的工作空间；这是一份副本，不是本机目录的实时挂载。
- `apps/desktop/main.cjs` 默认启动本地服务，也支持通过 `ZELOS_SERVER_URL` 或 `desktop.json` 的 `serverUrl` 指向远端服务。将服务地址改到云端，并不会自动赋予云端读取本机文件的能力。
- `apps/desktop/renderer/preload.cjs` 仅提供有限的桌面信息和成果文件操作，没有通用的文件系统、Shell 或任意 IPC 能力。

## 建议架构

以下为 Zelos 的拟议设计，不是对其他产品未公开实现的推测。

```mermaid
flowchart TB
  UI[Vue / Electron 界面] -->|REST / SSE| API
  subgraph CLOUD[单个 NestJS 后端]
    API[账号 / 任务 / 历史记录] --> PI[Pi Agent 循环]
    PI --> ROUTER[工具路由与执行回执]
  end
  PI <-->|上下文与工具结果| MODEL[模型服务]
  subgraph DESKTOP[Electron 桌面应用]
    EX[本地执行器] --> FILES[获授权的本机工作目录]
  end
  EX <-->|由桌面主动建立 WSS 连接| ROUTER
  ROUTER --> CW[云端工作空间 / 隔离执行环境]
```

### 工作空间与工具路由

工作空间显式声明执行位置：`desktop` 绑定设备与本机授权目录；`cloud` 使用服务器工作空间。任务固定其工作空间身份，相关文件工具、命令和成果都使用同一位置。不得因设备离线，悄悄切到云端同名目录执行。

本机任务示例：用户选择 `D:\工作\月报`；Pi 发出「读取报告前 100 行」的调用；本机执行器检查授权、读取和截断后回传；模型生成修改内容；执行器在本机校验文件版本、写入并返回差异。无需先上传整个文件夹。

搜索、读取、编辑应尽量在文件所在环境完整执行。二进制文档优先本地提取；需要云端转换时，将涉及的文件上传范围明确呈现给用户。只读网络搜索等不依赖本地目录的工具可以继续留在云端。

### 连接、权限与恢复

- 本机主动连接同一个后端域名，不要求公网 IP 或开放电脑入站端口。WSS 是本项目的设计选择；Cursor 文档仅明确持续的 HTTPS 连接。
- 使用设备绑定、可撤销的受限凭据；模型供应商密钥继续留在云端。工作目录授权必须由本机确认，云端工具参数不能自行扩大权限。
- 执行器运行在 Electron 的独立进程中，经有限 IPC 与界面交互。不能把 Node 文件系统或任意命令接口暴露给网页渲染进程。
- 调用携带任务、运行、工作空间和调用 ID，支持取消、截止时间、进度与结果回传。设备离线时显示「等待设备上线」，并暂停依赖本机的步骤。
- 本地持久化开始/完成回执。断线后先核对已有结果；写入和命令结果不确定时不能盲目重放。分布式通信不能仅靠调用 ID 保证任意副作用恰好执行一次。
- 编辑使用版本或内容哈希前置条件及写入互斥，避免覆盖用户同期修改。路径校验覆盖 Windows 驱动器、UNC、符号链接和重解析点。
- 本机命令执行需要自己的授权与隔离设计；现有云端 Docker 限制不能自然保护用户电脑。

### 成果侧边栏与分享

本地成果先保存设备、工作空间、相对路径、版本、大小等元信息。本机预览与「打开所在位置」通过桌面执行器完成；模型只接收任务所需内容。远程设备预览需要本机在线按需传输，或者使用已上传的成果副本。

用户点击「分享」或「保存到云端」时，上传选定成果的固定版本，生成现有云端分享记录。分享链接不能依赖本机绝对路径；分享后本地文件再次变化，也不应无提示改变已发布内容。此为 Zelos 的建议交互，不代表其他产品均采用相同上传策略。

## 实施顺序与验收

1. **工作空间与设备身份**：区分本机/云端；选择本机目录是授权，导入云端才是上传；提供设备在线状态和撤销入口。
2. **最小文件闭环**：设备通道、工具路由、本地列举/读取/搜索/写入/编辑、回执和取消。用两个独立进程及独立目录验证云端确实通过执行器操作本机文件。
3. **恢复与一致性**：断网重连、丢失确认、重复调用、服务重启、文件冲突；不得因重试重复写入或执行结果未知的命令。
4. **成果接入**：现有侧边栏显示本地成果，支持本机打开、按需预览及显式上传分享；设备离线时准确显示可用范围。
5. **本地命令能力**：在明确权限和隔离边界后增加执行、日志、超时与进程取消，验证 Windows 路径和中文编码；复用原有云端执行模式。

验收重点是执行位置与副作用正确：云端服务拿不到本地真实路径也能完成任务；越界访问被本机拒绝；断线恢复不重复执行已完成写入；修改冲突不会覆盖；本地成果上传后，用户电脑离线仍可访问分享副本。

这项改造涉及工作空间、通信、工具执行、恢复和成果管理五个相互关联的部分。可以沿用现有 Pi SDK 和单后端部署，无需新增独立部署的 Agent 服务。
