# Hooks 机制与补足评估

核对日期：2026-12-15。当前版本见 [Pi 接入合同](pi-integration.md)。机制说明保留 2026-10-18 的实现来源。

本文整理 HTTP、prompt、agent、async 四种机制的用途、Zelos 使用场景和实现约定。2026-10-18 已升级到 Pi SDK 1.3.0，并以宿主适配方式接入 pi-code 1.5.2；配置和运行说明见下文第 8 节。

## 1. 基本概念与当前实现

Hook 是在指定事件发生时自动执行的处理逻辑。常见触发点包括工具调用前、文件写入后、子任务准备结束时，以及项目准备交付时。

HTTP、prompt、agent 决定由什么来处理；async 决定 command 脚本是否在后台执行。

Zelos 当前支持 command、HTTP、prompt、agent hooks，以及 command 的 async、asyncRewake 选项。原有事件和脚本继续通过同一套配置快照与权限门执行。

### Pi SDK 中的实现位置

当前项目安装的 `@earendil-works/pi-coding-agent` 版本为 `1.10.0`，服务端与容器依赖锁同步。此前阅读的本地参考源码 `C:\Users\zhouh\Desktop\参考源码\pi-main` 中，相关包的 `package.json` 标记为 `1.0.0`。

参考源码中的分工如下：

| 层级 | 职责 |
| --- | --- |
| `packages/tui` | 终端渲染、编辑器、选择框、键盘鼠标和 Markdown 等界面组件 |
| `packages/coding-agent/src/core/extensions` | 扩展注册和事件分发，包括工具执行前拦截、执行后处理和会话事件 |
| `packages/coding-agent/examples/extensions` | 授权检查、模型调用和子 Agent 等扩展示例 |
| Zelos 宿主层 | 配置分层、桌面与容器执行、授权卡片、执行记录和恢复 |

Pi 提供 `input`、`tool_call`、`tool_result`、`agent_before_settle`、`session_start` 和 `session_shutdown` 等事件。四项功能可以基于这些接口接入；对应的配置解析、处理器和执行策略由 Zelos 补足。

Pi 的事件分发器会等待扩展回调返回，即执行 `await handler(...)`。实现后台 hook 时，需要另行管理后台工作的启动、结果回传和清理。

## 2. HTTP hook：自动调用已有服务

### HTTP hook：执行过程

事件触发后，将任务 ID、工具参数、产物信息等数据发送到配置的 HTTP 地址，等待服务返回处理结果。

例如，一个识别子任务准备交付：

```text
子任务准备结束
    → 将成果清单发给校验服务
    → 服务检查文件、编号和必填字段
    → 返回“通过”或需要补充的问题
    → Zelos 根据结果结束或继续任务
```

### HTTP hook：Zelos 使用场景

- 调用统一校验服务，检查各子任务的交付条件。
- 将成果提交到企业审批系统。
- 向项目管理系统登记任务状态和成果位置。
- 将关键操作记录到审计服务。

多个桌面客户端可以共享同一套服务端规则，维护规则时集中更新服务即可。

### HTTP hook：主要价值与采用条件

主要价值是连接现有系统、集中管理处理逻辑。

如果检查工作已经由项目内的 Python 脚本完成，现有 command hook 可以直接调用这些脚本。当检查能力独立成公共服务，或需要多个客户端统一使用时，HTTP hook 的价值会更明显。

适合优先补足的条件：已有明确的接口服务、企业系统接入需求，或者需要集中维护跨项目规则。

### HTTP hook：实施与运行成本

需要处理接口认证、超时、失败策略、请求去重和调用日志。

“登记成果”“创建审批单”等操作需要使用稳定的请求标识，保证重试后只产生一份记录。传输哪些字段、服务如何返回处理结论，也需要约定接口合同。

日常成本主要来自网络调用和服务维护；接口内部使用模型时，还会产生模型调用费用。

## 3. prompt hook：让模型做一次针对性的判断

### prompt hook：执行过程

事件触发后，将事件数据、检查要求和必要材料交给模型，要求它返回结构化结论。例如：

```json
{
  "ok": false,
  "reason": "完成说明中缺少第二张图纸的处理结果"
}
```

Zelos 读取结论后，可以继续当前操作，或将问题反馈给原任务继续处理。

### prompt hook：Zelos 使用场景

- 检查完成说明是否覆盖用户提出的全部要求。
- 检查子任务提交的结果是否回应了原始任务。
- 检查异常和待处理项是否有充分说明。
- 检查即将执行的操作是否符合当前工作目标。

例如，在子任务结束前传入“任务要求＋成果摘要＋校验报告”，让模型检查遗漏，并把具体问题反馈给原子任务。

### prompt hook：主要价值与采用条件

主要价值是补充难以用固定规则表达的语义检查。

检查效果取决于传入材料是否充分。输入包含成果摘要时，模型主要检查摘要；输入包含完整结果和证据时，可以做更具体的判断。材料选择和整理也是这项能力的一部分。

适合优先补足的条件：已有清晰的检查要求、输入材料容易整理，且希望在提交或结束时增加一次轻量模型复核。

### prompt hook：实施与运行成本

每次触发通常增加一次模型调用，需要处理模型选择、上下文长度、结构化输出校验、超时和判断稳定性。

建议放在“提交成果”“准备结束”等少量关键节点。模型和提示词版本、检查输入、结论与费用应一并记录，便于追查和调整。

## 4. agent hook：让专门的 Agent 主动调查并复核

### agent hook：执行过程

事件触发后，启动一个带工具的检查 Agent。它根据检查目标，逐步读取文件、搜索内容、查看报告，直到得到结论。

例如，识别子任务准备完成时：

```text
读取子任务要求
    → 查看原图清单和成果目录
    → 读取结果 JSON
    → 检查校验报告
    → 找出缺失文件、异常编号或证据缺口
    → 返回问题列表
```

### agent hook：Zelos 使用场景

- **交付复核**：检查成果、来源和报告之间是否一致。
- **异常追查**：发现端子数量异常后，继续查相关页面、记录和处理日志。
- **子任务结束检查**：确认要求中的各项工作是否有对应结果。
- **失败诊断**：读取失败记录，整理可以交给原子任务的修复建议。

如果希望检查 Agent 进一步核对原图，还需要配置图片读取能力、合适的视觉模型，以及明确的抽查规则。

### agent hook：主要价值与采用条件

主要价值是主动补充证据、执行多步核查。

业务子任务负责完成工作，检查 Agent 负责围绕交付条件进行专项复核。Zelos 已有子任务机制，接入时可以复用模型配置、执行记录和取消能力。

适合优先补足的条件：问题需要查看多份文件、追踪来源或调查异常，检查过程会随发现的情况动态变化。

### agent hook：实施与运行成本

一次检查可能包含多轮模型调用和多次工具操作，需要管理检查状态、工具范围、超时、恢复，以及问题如何送回原任务。

还需要设置检查轮数和资源预算，管理“检查发现问题→原任务修复→再次检查”的循环。比较合适的触发点是单张图纸交付、项目整体交付和重要异常出现时。

相较于一次 prompt 检查，这种机制通常需要更多时间、模型调用和实现工作。

## 5. async hook：让耗时脚本在后台运行

### async hook：执行过程

事件触发后启动 command 脚本，主 Agent 同时继续推进工作；脚本完成后，再把结果交回来。

```text
子任务写出识别结果
    ├─ 后台生成预览和运行校验
    └─ 主 Agent 继续整理下一张图纸
                 ↓
          收到后台校验结果
                 ↓
          安排修复或更新状态
```

### async hook：Zelos 使用场景

- 生成页面预览和证据图。
- 导出 Excel、整理统计结果。
- 打包成果和生成交付目录。
- 批量检查文件及结果结构。

处理多张图纸时，可以让计算和整理工作重叠进行，减少主流程的等待。

### async hook：主要价值与采用条件

主要价值是提高流程推进效率。加速幅度取决于任务之间可以并行的程度，以及机器的 CPU、内存和磁盘资源。

适合优先补足的条件：校验、预览或导出明显耗时，主 Agent 在这些操作期间还有其他独立工作可以推进。

### async hook：实施与运行成本

最关键的是后台任务管理：

- 连续写入文件时，合并重复触发。
- 将校验绑定成果版本，采用对应版本的结果。
- 用户停止任务时，取消相关后台进程。
- 重启后恢复状态，并核对已有回执。
- 最终交付时，等待必需的后台检查完成。
- 控制同时运行的任务数量，避免资源争用。

async 本身主要消耗本机或容器计算资源；后台脚本调用模型时，费用随脚本行为产生。

## 6. 选择标准

| 最想解决的问题 | 对应机制 | 引入后的主要收益 | 评估重点 |
| --- | --- | --- | --- |
| 对接企业系统、统一校验平台 | HTTP | 集中维护规则，连接外部流程 | 是否已有明确服务和接口合同 |
| 检查完成说明、要求覆盖和语义遗漏 | prompt | 增加一次成本容易控制的模型检查 | 输入材料是否充分，判断要求是否清晰 |
| 主动查文件、追异常、复核交付证据 | agent | 增加多步调查与复核能力 | 证据获取方式、工具范围和检查预算 |
| 校验和导出耗时，主任务经常等待 | async | 后台处理，主流程继续推进 | 可并行程度、版本绑定和恢复机制 |

结合目前关注的两个目标：

- **子任务顺利推进**更直接对应 async，可用于减少校验、预览和导出带来的等待。
- **识别结果复核**更直接对应 agent，可围绕成果、来源和证据开展专项检查。

prompt 适合先做轻量检查；HTTP 的优先级取决于准备接入的服务。现有固定规则和脚本校验可以继续通过 command hooks 执行。

本轮落实上述四种机制，具体配置和执行约定如下。

## 7. 参考资料

- [Claude Hooks 定义、事件和执行方式](https://code.claude.com/docs/en/hooks)
- [Pi 扩展接口与生命周期](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md)
- [Pi 官方扩展示例](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/examples/extensions/README.md)
- [Zelos 配置层级、当前支持范围及示例](resources.md)

本地源码核对入口：

- `packages/tui/src/index.ts`：TUI 导出接口。
- `packages/coding-agent/src/core/extensions/runner.ts`：事件分发和回调等待。
- `packages/coding-agent/src/core/agent-session.ts`：Agent 工具事件接入。
- `packages/coding-agent/examples/extensions/permission-gate.ts`：工具授权示例。
- `packages/coding-agent/examples/extensions/summarize.ts`：扩展内模型调用示例。
- `packages/coding-agent/examples/extensions/subagent/index.ts`：独立子 Agent 执行示例。

## 8. Zelos 与 pi-code 的接入约定

版本固定为 Pi 1.10.0、pi-code 1.10.3、jiti 2.7.0。Windows Git Bash 通过 Pi 的 `SHELL_COMMAND_ENV_VAR` 收到命令，Hook 事件 JSON 保留在标准输入。PowerShell 和云端入口继续通过命令参数接收脚本。pi-code 发布 TypeScript 扩展源码，Zelos 通过 jiti 加载 matcher、条件筛选、JSON 判断、prompt runner、agent runner、timeoutMs 和 sessionEndTimeoutMs 接口；构建同时核验版本及这些接口。扩展的文件扫描、全局环境和 CLI 子任务入口由 Zelos 的资源系统与执行器承接。

加载链为：授权目录发现 → 按层合并 settings/env/permissions/hooks → 固定配置版本 → 准备任务账户、角色和工具 → SessionStart/SubagentStart → 输入及工具事件 → 等待后台检查 → Stop/SubagentStop → SessionEnd。项目结构沿用 [resources.md](resources.md)；本次接入只新增代码与包依赖。MCP、规则、skills、agents 继续使用原有目录和快照。

资源重载先校验新配置并收齐旧版本后台 hook，再替换配置快照；Pi 建立新的扩展上下文后刷新 MCP 与命令目录。每个运行中的工具调用继续使用它开始时固定的配置版本。

每层配置优先级从高到低：`.zelos/settings.local.json`、`.claude/settings.local.json`、`.zelos/settings.json`、`.claude/settings.json`、`.pi/settings.json`。从个人配置合并到已授权祖先，再合并到当前目录。env 按键覆盖，权限列表累加并按 deny → ask → allow 判断，hooks 按完整执行配置去重；不同 HTTP headers、model、timeout 等选项保留为独立声明。`disableAllHooks`、`allowedHttpHookUrls` 按最高层显式值生效，后者为空数组时拒绝所有 HTTP hook URL。

```json
{
  "env": {"CHECK_TOKEN": "replace-locally"},
  "allowedHttpHookUrls": ["https://checks.example.com/zelos/*"],
  "hooks": {
    "PreToolUse": [{"matcher": "Bash", "hooks": [{
      "type": "http", "url": "https://checks.example.com/zelos/check",
      "headers": {"Authorization": "Bearer ${CHECK_TOKEN}"},
      "allowedEnvVars": ["CHECK_TOKEN"], "timeout": 15
    }]}],
    "Stop": [{"hooks": [{"type": "prompt", "prompt": "检查是否覆盖任务要求：$ARGUMENTS", "timeout": 30}]}],
    "SubagentStop": [{"hooks": [{"type": "agent", "prompt": "读取成果并验证证据，返回 ok/reason JSON：$ARGUMENTS", "timeout": 60}]}],
    "PostToolUse": [{"matcher": "Write|Edit", "hooks": [{
      "type": "command", "command": "node .claude/hooks/check.cjs",
      "async": true, "asyncRewake": true, "timeout": 60
    }]}]
  }
}
```

- **HTTP**：向配置 URL POST 事件 JSON。桌面由本机执行器请求；云端走已有受控出站 HTTP 服务，遵守公开地址与 80/443 端口策略，工作容器保持无网络。headers 仅展开 allowedEnvVars 列出的快照 env；禁止自动跟随重定向，响应上限 64 KiB，遵守 timeout 与任务取消。
- **prompt**：使用当前任务的 ModelRuntime 和账户，可用 model 指定该账户可用模型。替换 `$ARGUMENTS`，未出现占位符时自动附加事件 JSON。输出支持 `{"ok":true}`、`{"ok":false,"reason":"..."}` 或 permissionDecision 格式；无判断、无效 JSON、调用失败会阻止前置检查，可用 onFailure:continue 调整运行失败策略。
- **agent**：独立 Pi Agent 上下文，提供 Read/Grep/Glob/LS 等宿主读取工具，最多 8 轮、20 次工具读取，单次回复最多 1024 tokens。任务账户、角色工具范围、目录授权及 deny/ask 继续生效。读取检查避免递归触发自身 hooks；工具权限错误使检查失败。检查调用用量记入原任务的 workspace-hook usage；业务子任务仍由 Zelos 调度。
- **async**：仅适用于 command。授权和 started 回执落定后，主流程继续；完成后才写 completed 回执。结果在后续事件提供上下文；finish_task、verify_project_delivery 和 Stop/SubagentStop 等待本轮后台检查。asyncRewake 遇到退出码 2 或否决结果时，在结束检查阶段请求继续处理一次。每轮最多 32 个在途 hook，任务取消时终止并等待收尾；SessionEnd 按同步方式收尾。

计划模式跳过全部 hook。每个 hook 都经过 `run_workspace_hook` 权限门及持久回执，未确认的执行在恢复时进入核对流程。模型 hook 的只读检查保持主任务与业务子任务的完成状态。PreToolUse 改写输入后重新校验 schema 和权限；allow 返回仍服从 deny、ask 及既有人工拒绝。

执行事件集合：SessionStart、UserPromptSubmit、PreToolUse、PermissionRequest、PostToolUse、PostToolUseFailure、Stop、SubagentStart、SubagentStop、SessionEnd、Notification、StopFailure。其他事件、mcp_tool hooks、skill/agent frontmatter hooks、once、完整企业托管策略留待独立接入；settings 中未知 hook 字段会产生来源诊断并停止执行。已有 Agent 工具限制、技能预加载和子任务隔离按原合同执行。

### 个人 Claude 配置兼容（2026-11-05）

`statusMessage` 随配置快照保留并进入 Hook 运行卡片。`timeout` 接受有限正秒数，所有 command/HTTP/prompt/agent 路径复用 pi-code 的类型默认值和计时器上限：command/HTTP 60秒、prompt 30秒、agent 60秒；显式长超时支持615秒等值，超过Node范围时由Pi截到2147483秒。SessionEnd沿Pi的1.5秒默认、显式最多60秒。宿主在交付前收齐后台检查，因此async仍遵守声明的期限与任务取消；这是原有宿主生命周期约定。

Notification当前发送`idle_prompt`：主任务经Pi结束检查及宿主交付检查完成本轮后同步记录，后台子任务仍在协调时由后续完成轮次承接。它采用桌面/服务任务完成时机；pi-code终端的60秒空闲计时器由终端会话负责。其他Notification类型会在资源诊断中提示当前范围。

StopFailure在Pi重试/压缩恢复结束后仍有模型错误时触发一次，载荷包含`error: model_error`、脱敏错误详情和最后回复。Notification/StopFailure沿原授权和回执管线执行，输出仅作观察；模型失败保持原始错误，观察器自身失败记录诊断。

Elicitation声明完整保存在资源快照，来源诊断标记为待接入。当前Pi MCP客户端初始化能力为空，服务端交互询问尚无宿主通道；保留声明便于后续沿Pi接入，直接调度该事件会明确失败。后续启用须同时补齐MCP请求、用户答复、取消恢复与前置决策回归。其余已支持PreToolUse/PermissionRequest继续完整执行。

配置校验错误提供来源、事件、组/处理器索引及字段名；诊断避开命令、令牌和字段值。个人文件保持原字节，回归采用同结构隔离夹具，实际个人资源仅进行发现验证。
