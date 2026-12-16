# Zelos 本机 CLI

CLI 直接在调用方指定的工作目录运行，复用 Zelos 的 Pi 会话、主子任务调度、权限、资源加载及本机工具执行器。统一存储下每个会话独占数据库命名空间，执行回执按任务和运行标识隔离，同一目录中未变化的只读资源共享内容寻址存储。CLI 首选以 `zelos-cli` npm 包独立安装，使用 Node.js 24+。当前验收平台为 Windows x64。

XDTerminal / XDTrace 可继续负责原件准备、任务提示、Skill、Recad 参数、候选成果检查与业务入库，通过子进程调用 Zelos。调用方将已有任务目录作为 `cwd`，将已有 Skill 路径传给 `--skill`，并通过环境变量传递原有 Python、Recad、字体等任务配置。模型仍会按项目规则调用这些资源。

CLI 提供通用 Agent 执行能力。XDTerminal / XDTrace 继续提供项目的 Skill、MCP、业务脚本、Python、Recad、符号库和字体。包的内容与实测见 [打包方案](packaging.md)。

存储预算按同一CLI home的稳定本机身份汇总，会话数据库与任务回执继续独立。输入快照使用桌面执行器的共用预算、取消与结算流程，详见[桌面快照与多目录归属](storage-layout.md#桌面快照与多目录归属)。

同一数据目录的 CLI 实例共用 [Agent 限制配置](agent-architecture.md#unified-agent-limits)。每个进程独立调度本实例的任务树，宿主管理同时启动的进程数。复用既有批次调度时，可用 `maxChildren: 0` 关闭内部派发。显式 `--skill` 按目录递归快照，单技能上限为 4 MiB 和 512 个文件，全部技能累计 16 MiB。大型项目可按清单提供说明、引用和入口文件，运行环境由项目提供。

## ACP 本机接入

通过 `zelos acp --stdio` 提供 [Agent Client Protocol v1](https://agentclientprotocol.com/protocol/v1/overview)。官方 TypeScript SDK 负责 JSON-RPC 和双向通信，标准输出只写协议帧，诊断写入标准错误。远程业务系统继续使用 [A2A 服务](xdterminal-service-deployment.md)。

源码环境在根目录运行 `pnpm install --frozen-lockfile` 和 `pnpm --filter zelos-cli build`。宿主使用 Node.js 24+ 执行 `apps/cli/cli-entry.mjs acp --stdio`，脚本路径使用绝对路径。已安装含 ACP 入口的 CLI 版本时，宿主可直接调用 `zelos`。模型沿用本机配置，启动时可传 `--config`、`--profile`、`--model`、`--thinking`、`--permission-mode`、`--home`、`--skill` 等 CLI 参数。

按 [Zed 自定义 Agent 配置](https://zed.dev/docs/ai/external-agents#custom-agents)填写以下字段，将示例路径改为本机仓库路径。

```json
{
  "agent_servers": {
    "Zelos": {
      "type": "custom",
      "command": "node",
      "args": ["C:/path/to/Zelos/apps/cli/cli-entry.mjs", "acp", "--stdio"]
    }
  }
}
```

| 阶段 | 行为 |
|---|---|
| `initialize` | 协商 v1，声明图像、内嵌上下文及关闭会话能力。模型凭据由本机配置提供。 |
| `session/new` | 传入绝对目录 `cwd` 与 `mcpServers: []`，返回新的会话 ID。首轮使用单个目录与 Zelos 已配置的 Skill、MCP。宿主额外目录、注入 MCP 或覆盖系统提示时返回参数错误。 |
| `session/prompt` | 接收文本、资源链接、内嵌文本及 Base64 图片。链接作为文本交给模型。图片支持 PNG、JPEG、WebP、GIF，单张上限 20 MiB，整帧受 SDK 32 MiB 上限约束。 |
| `session/update` | 按根任务事件顺序发送文本增量、工具开始、进度及成功或失败状态。业务问题以文本返回，下一轮发送答复。 |
| `session/request_permission` | 工具授权走既有 Zelos 策略。客户端可选允许一次、拒绝一次，具备作用域时可选择会话内持续允许。取消授权或客户端缺少处理器时拒绝本次操作。 |
| `session/cancel` | 停止当前轮及待处理的授权，原请求返回 `cancelled`，后续可继续提问。 |
| `session/close` | 取消在途任务，释放执行器与会话锁。宿主关闭输入流时释放本连接的全部会话。 |

同一连接可打开多个会话。首个提示到达时按会话创建独立 Node 工作线程，隔离本机环境变量、数据库命名空间及工作目录，多轮复用本机执行环境。同一会话每次执行一轮。ACP 会话 ID 沿用 CLI 会话 ID，释放锁后可通过 `zelos status <ID>` 和 `zelos resume <ID>` 查看及继续已创建的任务。ACP 侧会话列表和历史加载列为后续工作。

实现见 [ACP 连接](../../apps/server/src/cli/acp.ts)、[会话线程](../../apps/server/src/cli/acp-worker.ts)及 [CLI 共用会话](../../apps/server/src/cli/session.ts)。运行 `pnpm run test:cli` 会通过官方客户端启动真实子进程，使用本地模型夹具核对图文、项目工具、授权、并发和取消。

## 安装与初始化

Windows x64 上安装 Node.js 24+ 后执行以下命令。

```powershell
npm install -g zelos-cli
zelos init
zelos configure --show
```

也可运行 `npm install -g ./release/zelos-cli-0.1.1.tgz` 安装已验收的本地文件。npm 自动生成 `zelos` 命令并安装通用执行依赖。新终端可执行 `zelos --version`；安装支持 `--ignore-scripts`。

首次执行业务 CLI 命令会初始化 `%USERPROFILE%/.zelos`，已有目录与配置保留；`ZELOS_HOME` 可统一指定位置。`zelos init` 可显式执行这一幂等操作；`zelos --version` 直接返回版本，供宿主探测安装状态。

XDTerminal / XDTrace 支持发现 PATH 中 `zelos-cli` 的 npm 命令，并直接使用 Node 启动其 manifest 声明的入口；npm 命令优先于桌面登记的 CLI。`XDTERMINAL_ZELOS_EXECUTABLE` / `XDTRACE_ZELOS_PATH` 显式路径仍优先。两个项目的任务提示、Skill 和业务流程继续沿用。

桌面附带 CLI 和历史便携 ZIP 继续提供原入口；便携包使用 `bin/zelos.cmd` 与自带 Node，npm 包使用本机 Node。

### 源码启动

从 Zelos 仓库完成一次构建：

```powershell
pnpm --filter @zelos/server run build
node scripts/zelos.mjs --help
```

在任意工作目录可用完整路径调用。下面的 `staged-skills` 指调用方按清单准备的技能目录，XDTrace 的[本地启动入口](../../../XDTrace/apps/server/src/local-agent.ts#L28)会自动准备该目录。

```powershell
node C:\Users\zhouh\Desktop\Zelos\scripts\zelos.mjs exec `
  --cwd C:\path\to\xdtrace-task `
  --skill C:\path\to\staged-skills\xdtrace-cabinet-digitization\SKILL.md `
  --permission-mode full --json `
  "读取 TASK.md，按现有技能执行本次任务，完成候选提交后报告结果。"
```

根目录也提供 `pnpm run cli exec ...`。自动化调用建议直接启动 Node，以便 stdout 仅包含协议数据。需要 `zelos` 命令时，可在仓库执行 `pnpm link --global` 注册 package.json 的 bin 入口。

`--permission-mode` 默认 `default`；无人值守测试显式指定 `full`。`plan` 按现有权限体系执行只读计划。工作目录内的权限规则和 hooks 继续生效。项目已有 `AGENTS.md`、`CLAUDE.md`、标准技能目录、`.mcp.json`、`.zelos` / `.claude` 配置按现有资源加载规则读取。`--skill` 可以重复，原目录通过快照加载；`--no-user-resources` 可关闭个人资源发现，便于复现项目测试。

需要输出完整的大型 JSON 时，可传入 `--max-output-tokens 32768`（范围 256–65536）。该覆盖只作用于当前 CLI 会话，恢复会话时保留，供应商与桌面共享配置保持原值。模型实际输出被截断时，最终 `result` 包含 `error_code: "model_output_truncated"`，调用方可以保留本次记录并调整容量重试。

CLI 启动参数里的文件路径相对于启动 CLI 时的目录解析；`--cwd` 控制 Agent 的工作目录。图片使用 `--image <PNG/JPEG/WebP/GIF>`，可重复。提示词为 `-` 或省略时读取 UTF-8 标准输入（最多 4 MiB）。大型任务内容适合保存为 TASK.md，让 Agent 在指定目录读取。

### 模型缓存与用量

同一业务任务的多次调用应复用 `--cwd` 和 `--home`。CLI 的 Skill 快照路径按内容 SHA256 固定，版本改变时生成新路径；每次执行仍核验固定版本。旧会话恢复时保留已有路径。自动化 CLI 沿用本地初始标题，省去额外的模型命名请求。

JSONL 最终 `result.usage` 和 `status --json` 的 `usage` 返回会话累计用量（`scope=session_total`），覆盖根任务、后代任务和已记账辅助调用。字段包括 `calls`、`input_tokens`（未命中输入）、`output_tokens`、`cache_read_tokens`、`cache_write_tokens`、`input_total_tokens`、`cache_hit_rate`，并按 `models` 拆分。恢复会话后应比较累计值的增量，避免重复计费统计。

按次结算优先使用 `result.turn_usage`（`scope=turn`），它与 `usage` 字段一致，按模型及供应商计算本轮新增调用，重新计算命中率和价格可用性。仅恢复已完成结果时本轮调用数为 0。宿主按本轮字段入账，`input_tokens` 已扣除缓存。旧版本只有累计值时按会话与上轮累计值计算差额。

命中率按 `cache_read_tokens / (input_tokens + cache_read_tokens + cache_write_tokens)` 计算。无输入用量或存在缓存用量未知的历史记录时返回 `null`，`unknown_cache_calls` 标明未知数量。`estimated_cost_usd` 累计已有价格的调用，`unpriced_calls` 标明缺少价格的调用数量；所有调用缺少价格时费用返回 `null`。外部统计可结合供应商的输入、缓存读写及输出价格、峰谷时段估算，并注明价格来源。CLI 保留原生 Pi 请求选项，缓存保温继续按用户配置执行。

CLI 视觉附件直接随模型请求提交，附件说明会告知模型图片已经附带；需要局部放大时仍可使用 `read`。该说明减少对同一图片的重复工具读取。

2026-10-23 的真实图纸裁剪对照：3 次变更目录调用累计命中率 53.24%，3 次固定目录调用累计 77.00%（包含首次），后两次固定目录调用合计 88.80%。模型为 `deepseek-flash`，两组均使用相同图片、提示、Skill、输出容量与思考级别；每轮交替先后顺序。样本用于验证前缀稳定性的效果，完整任务还包含不同图像、不同阶段及失败重试，另行记录实际用量。

## 模型配置

CLI 可以独立配置和执行。桌面与 CLI 共用 `%USERPROFILE%/.zelos`（或 `ZELOS_HOME`）下的文件：

| 文件/目录 | 用途 |
| --- | --- |
| `settings.json` | 通用设置、桌面偏好、可选服务地址 |
| `models.json` | 主模型、子模型、供应商参数及凭据引用 |
| `state/auth/` | 加密凭据、解密密钥和登录状态，与 models.json 一起备份 |
| `.env` | 兼容已有环境变量配置 |
| `projects/`、`state/cli-sessions/`、`state/state.sqlite` | 项目会话、CLI 索引与共享状态库 |

全新安装先设置模型。例如在 PowerShell 中使用隐藏输入：

```powershell
$credential = Read-Host "模型 API Key" -AsSecureString
[System.Net.NetworkCredential]::new('', $credential).Password | zelos configure --provider openai-completions --base-url https://供应商地址/v1 --model 模型名 --child-model 子模型名 --api-key-stdin
```

`--api-key-stdin` 通过标准输入接收密钥，命令输出展示模型和路径信息。再次 `configure --model <名称>` 时，同一连接可沿用已有凭证。`configure --show` 展示当前配置来源和主子模型。

`exec` / `resume` 每次读取本机 models.json，桌面和服务关闭后仍可执行。桌面启动时同步 CLI 保存的本机配置；桌面保存模型或子模型后更新同一文件。同步核对服务地址与账号，网络请求期间出现的 CLI 配置修改会保留。

旧版桌面安装只有账号配置时，CLI 使用已有登录进行一次导入，并将结果保存到本机共享文件。`zelos configure --sync` 可显式重新导入。可选的 `configure --server <地址>`、`login --email <邮箱> --password-stdin` 用于连接管理服务；独立配置入口为上述本机 configure。

默认配置顺序为：显式 `--config` → 当前进程模型环境变量 → 共享 models.json → 已有桌面账号的一次导入 / 共享 .env。全新目录缺少模型时，会提示 configure 命令。

显式覆盖用于自动化夹具或单次独立配置：

- 进程环境变量：`AGENT_PROVIDER`、`AGENT_MODEL`、`AGENT_BASE_URL`、`AGENT_API_KEY`；可选 `AGENT_HEADERS_JSON` 和 `AGENT_VISION`。
- JSON 配置：显式传入 `--config <文件> --profile <名称>`，使用 `defaultProfile` 或 `default`。默认读取入口为上述统一配置。

配置示例：

```json
{
  "defaultProfile": "deepseek",
  "profiles": {
    "deepseek": {
      "provider": "openai-completions",
      "baseUrl": "https://api.deepseek.com",
      "apiKeyEnv": "ZELOS_DEEPSEEK_API_KEY",
      "model": "deepseek-v4-flash",
      "modelIds": ["deepseek-v4-flash", "deepseek-v4-pro"],
      "childModel": "deepseek-v4-pro",
      "vision": false
    }
  }
}
```

模型 ID、视觉能力以实际供应商配置为准；真实图纸测试选择已验证的视觉模型。JSON 中通过环境变量名引用密钥。`--model` / `--child-model` 可覆盖选中配置中的主、子模型；这两个参数使用该配置的同一供应商连接。`--thinking` 的语法包含 low、medium、high、xhigh、max，实际可选项由模型能力目录决定；配置与显式覆盖在提交前校验，错误会列出支持的档位。

每个 CLI 会话保存执行所需的加密参数。显式 config/profile 在首次调用时捕获原生内容、来源和摘要，恢复沿会话快照；显式传入不同配置时提示创建新会话。apiKeyEnv/apiKeyFile 继续在调用时解析，凭据轮换可沿原引用生效。命令行上选择的主、子模型和输出覆盖保留到该会话；configuration 事件分别记录 nativeDigest 与包含实际任务参数的 digest。默认共享 models.json 的调用仍持续读取其当前配置。

调用方已管理流程时，可传 `--observation-schema <JSON文件>`。CLI 复用 A2A 的观察模式，模型读取附图并返回 JSON，运行器完成 Schema 校验和成果保存。合同在任务事件中持久化，恢复沿同一合同；变更 Schema 使用新会话。此模式提供空工具集合，结果回执的 request_options 记录实际档位和输出容量。DeepSeek flash 新配置使用 low/high/max，保存和显式选择 medium/xhigh 会返回校验错误。原生配置快照保存来源值，configuration 回执保存显式覆盖后的有效选择；已固定的历史配置及已有任务接续保留原绑定。选择与发包共用 Pi 能力元数据，见 [思考档位合同](pi-integration.md#native-thinking-levels)。

## 会话与恢复

默认与桌面共用 `%USERPROFILE%\.zelos`；`projects/<项目 ID>/sessions/<session-id>/` 保存 session.json 与原生会话，`state/cli-sessions/` 保存恢复索引，执行回执在 `state/executors/`。共享 SQLite 使用独立表前缀保存各 CLI 会话状态，同一会话由锁保证单进程执行。`ZELOS_HOME` 同时选择模型配置和运行目录；兼容选项 `ZELOS_CLI_HOME` / `--home` 仅另选 CLI 运行目录，模型仍按统一配置解析。

CLI 的运行时编译缓存默认位于会话内 `cache/jiti/`，避免多个安装目录及业务进程共享 Windows 临时目录缓存导致权限冲突。显式 `JITI_FS_CACHE` 设置继续生效。

```powershell
node C:\Users\zhouh\Desktop\Zelos\scripts\zelos.mjs status <session-id> --json
node C:\Users\zhouh\Desktop\Zelos\scripts\zelos.mjs resume <session-id> "继续检查已有成果"
node C:\Users\zhouh\Desktop\Zelos\scripts\zelos.mjs resume <session-id> --answer "答复内容" --json
```

`resume <id>` 保留原目录、资源与会话；失败、取消、中断及 blocked 状态继续原任务，完成状态返回已有结果。携带提示词时追加后续任务；待答复问题使用 `--answer`。恢复并从 stdin 追加提示词时显式传 `-`。`status` 在该会话进程退出后读取持久状态；运行中可消费 JSONL 事件流。

当主任务或任意后代任务需要用户处理时，CLI 等待在途工具落定，按问题逐条发送 `input.required` 后以 3 退出。`status` 和 `result` 的 `questions` 列出问题及所属 `task_id`。单个问题可直接答复，多个问题使用 `resume <session-id> --question-id <question_id> --answer "答复" --json`。答复后依照新的响应继续处理。同步委派保留整个批次，全部子任务落定后向父任务投递结果。ACP 按当前显示的问题逐个答复。显式 `--model`、`--thinking` 在答复、接续中断及追加提示词时应用于主任务，已派出的子任务沿用各自的模型。

Ctrl+C、SIGTERM 或 `--timeout <秒>` 请求停止，已运行的任务连同其子任务一起取消。计时从解析执行参数后开始，覆盖标准输入、等待会话锁、初始化及执行。已启动的初始化步骤和清理可能延长实际进程寿命，宿主可另设进程总时限。强制结束后原会话锁可能保留约 30 秒。`resume` 和 `status` 默认遇锁立即返回 `error_code=session_locked`、`session_id` 和 `retry_after_ms`，可选 `--lock-wait 35` 在同一进程内有界等待（0–300 秒）。

若中断时有操作效果待核对，`result` 和 `status` 的 `pending_receipts` 返回整棵任务树的 `task_id`、事件 ID、命令及记录。核对实际文件后按当前会话内唯一的 `eventId` 提交结论并接续。

```powershell
node C:\Users\zhouh\Desktop\Zelos\scripts\zelos.mjs resume <session-id> `
  --resolve-receipt <eventId> --outcome not_applied `
  --note "已检查输出目录，本次命令未产生文件" "继续执行"
```

结论可为 applied、partially_applied、not_applied；按人工实际核对结果填写。该记录保留在原审计链路中。

## 子进程协议

`--json`、`--output-format jsonl` 和 `--output-format stream-json` 输出相同的 Zelos JSONL 协议，每行一个 UTF-8 JSON 对象。日志写入 stderr。文本模式 stdout 为任务最终正文；`-o` / `--output-last-message` 将正文保存为指定文件。

| type | 主要字段与用途 |
| --- | --- |
| session.started | session_id、task_id、cwd、resumed |
| task.event | root_task_id、parent_task_id、task_id、depth、event_id、event、data、timestamp。根任务深度为 0，父 ID 为 null |
| input.required | root_task_id、task_id、question_id、question。task_id 标识提问者 |
| result | status、exit_code、output、error、pending_receipts、usage、turn_usage，按需提供 questions 和 export_error |
| session.status | 状态查询，附带 question、questions、pending_receipts、直属子任务和会话累计用量 |
| error | 启动、参数、配置等错误及 exit_code |

各行包含 `version: 1` 和进程内递增的 `seq`。task.event 的 event_id 来自持久事件表；宿主按 session_id + event_id 去重。正常结束保存事件游标，异常退出后恢复可能重放上次游标之后的事件。event/data 沿用现有服务事件（例如 state、delta、tool_start、tool_end、usage、subtask）。宿主消费方应容忍新增事件和字段。

退出码 0 表示完成，1 表示执行失败、blocked 或正文导出失败，2 表示参数、配置或启动错误，3 表示等待输入，124 表示超时，130 表示中断。自动化调用同时检查进程退出码与 `result`，业务成果继续执行 XDTrace / XDTerminal 的原有校验。完成后 `-o` 写入失败会保留 `status=completed`、`output`、`error_code=output_write_failed` 与 `export_error`，宿主可单独补存 `output`，避免重复执行业务操作。

Node 调用示例：

```js
const child = spawn(process.execPath, [
  'C:/Users/zhouh/Desktop/Zelos/scripts/zelos.mjs', 'exec',
  '--cwd', runDirectory, '--skill', skillDirectory,
  '--permission-mode', 'full', '--json', '-'
], { cwd: runDirectory, env: taskEnvironment, windowsHide: true });
child.stdin.end(taskPrompt, 'utf8');
// 对 child.stdout 做逐行 JSON 解析；child.stderr 保存诊断日志。
// 保存 session.started.session_id，用于状态查询、答复及恢复。
```

## 验证与接入记录

运行 `pnpm run test:cli` 执行独立 CLI 进程测试，覆盖原目录文件操作、外部 Skill、中文路径/输入、JSONL、文本输出、跨进程恢复、问题答复、子模型、并发会话、取消核对、图片附件、项目 MCP、hooks 与原有脚本。模型响应由本机 HTTP 测试服务提供，实际 Agent 调度、数据库、工具和文件读写均运行生产实现。

本轮后端构建通过，CLI 10 项、桌面 WebSocket 链路 17 项、权限恢复 9 项、资源与子模型 12 项共 48 项通过。桌面图纸交付回归使用已有 terminal-strip 缓存 Python 环境及其依赖。实际读取 XDTrace 的 image-to-autocad（112 个文件）和 handoff-to-autocad（5 个文件），资源诊断为空；证据保存在 `.qa/cli-resources-20261022/resource-check.json`。

XDTerminal / XDTrace 已接入 Zelos CLI，并沿用各自业务 Skill、任务目录、识别与成果核验流程。接入和部署状态见 2026-10-23 接入记录（原引用 `cli-integrations-2026-10-23.md`，接入时来源缺失）。真实图纸的识别准确率和 Recad 完整交付按实际图纸运行记录验收。

模型profile的认证来源在`apiKeyEnv`、`apiKeyFile`和`credentials: "native"`中选择一项。native沿已有加密模型仓储读取认证，执行前核对原连接协议和地址，保留profile模型参数与会话绑定；同连接凭据轮换继续沿原引用读取。凭证文件采用UTF-8，内容为密钥本身；相对路径从配置文件所在目录解析，适合后台服务启动。配置文件和凭证保存在仓库外，并限制为运行账户可读。`zelos --version`用于安装探测。
## 统一存储与历史迁移

本机数据库由一个共享存储进程管理，SQLite 各会话使用独立表前缀保留原有调度与权限语义。需要同时隔离模型、用户资源和会话时设置 `ZELOS_HOME`。

旧目录先执行 `zelos storage migrate --dry-run` 查看，再执行 `zelos storage migrate`。`zelos storage inspect` 查看容量；关闭运行进程后可用 `zelos storage backup --destination <新目录>` 做完整校验备份。详见 [统一存储布局 v3](storage-layout.md)。

`zelos storage gc --dry-run` 查看过期缓存与日志，`zelos storage gc` 在本机服务退出后执行清理。自动规则和设置见[自动清理](storage-layout.md#自动清理)。

`zelos storage status --home <AgentHome>`返回受管根的卷采样、预算压力与恢复条件；`zelos storage status --home <AgentHome> --account <账号ID>`使用与认证API相同的账号容量投影，仅查询既有登记。实际写入仍由事务预留准入。`zelos storage gc --online --home <AgentHome>`回收后另返回卷可用量变化，文件逻辑删除量、共享卷变化和宿主VHDX回收分别记录。字段与作用范围见[容量状态与排队准入](storage-layout.md#容量状态恢复条件与排队准入)。

`storage inspect` 的 `governance` 汇总补充已登记根的容量压力、预留、活动引用/租约、可回收量及固定字段累计指标；管理员 `storage status` 和在线GC返回同源详细回执。指标按登记根持久累计，账号调用沿原权限投影。[指标与设备容量合同](storage-layout.md#累计指标与执行设备容量)。

已登记受管根可执行`zelos storage relocate --home <AgentHome> --from <源目录> --destination <新目录> --dry-run`预演，再移除`--dry-run`执行；目标父目录预先创建，相关消费者停止后移动，并同步部署配置路径。当前沿同实例、同协调账本执行，同卷默认rename，跨卷采用校验复制；`--copy`可显式选择复制协议。AgentHome和协调账本保留在移动目录之外，中断后重跑相同命令，按持久意图和目录身份恢复。迁移后的独立根消费者通过`ZELOS_STORAGE_CONTROL_DIR`继续使用原账本。

`zelos storage consolidate --home <AgentHome> --from <共同父目录> [--dry-run]`合并空闲子根的计量与受管资源目录，文件保留原位，资源ID、引用、依赖和租约历史保持。`zelos storage status --home <AgentHome>`查看账号索引来源及待恢复迁移。完整合同及后续迁移范围见[旧布局账号归属与目录迁移](storage-layout.md#旧布局账号归属与目录迁移)。

`zelos storage forget --home <AgentHome> --root-id <登记ID> [--dry-run]`清理已缺失且空闲、引用已释放的根登记。命令核对原卷仍连接，保存可重放的移除回执，文件保持原位。复制阶段、迁移进度和移除回执通过`storage status`查看；[复制与引用合同](storage-layout.md#持久对象任务引用与跨卷复制)列明验收范围和后续事项。

整个v3本地AgentHome使用`zelos storage relocate-home --home <原目录> --destination <新目录> --dry-run`预演，关闭桌面/服务/CLI后移除`--dry-run`执行。同卷默认移动、跨卷使用校验复制，也可加`--copy`显式复制；同时重绑定全部SQLite scope、会话、设置及内置或外部协调账本中的本树根；树外记录支持中断后重跑原命令。完成后按回执使用新`ZELOS_HOME`及显式数据/协调路径，旧入口保留迁移提示。[整根迁移与桌面状态合同](storage-layout.md#整个-agenthome-迁移与桌面状态)列明启动保护、路径字段和后续平台项。

共享外部协调账本使用`zelos storage relocate-control --from <原协调目录> --destination <新目录> [--copy] [--dry-run]`。关闭全部关联实例的写入/租约/维护后执行，完成后按回执统一更新`ZELOS_STORAGE_CONTROL_DIR`；中断重跑相同命令恢复。目录身份、全部实例和引用关系由[整根与协调账本合同](storage-layout.md#整个-agenthome-迁移与桌面状态)约束。
