# 资源、工具与工作文件

更新：2026-10-18。项目目录采用 Claude 参考结构的同层映射：`.zelos/` 对应 `.claude/`；根目录说明、本地覆盖、共享 MCP 保持在根目录。运行数据独立于本机项目。以下说明实际支持的加载行为，不宣称完整实现 Claude 的 Hooks、权限配置等功能。启动配置见 [运行部署](operations.md)，文件展示见 [界面规范](interface.md)。

## 1. 正式成果与检查预览

Pi 插件可通过公开 `pi.events` 声明和展示成果、HTML、diff、项目预览及子任务视图。协议、权限、回执与完整扩展示例见 [插件工作区协议 v1](plugin-workspace-api.md)，分阶段实现及验证见 [工作区实施计划](../exec-plans/completed/2026-10-31-plugin-workspace.md)。宿主视图目录附加到统一能力目录，工具、Skill、MCP 和扩展执行继续沿用 Pi 原生加载结果。

HTML、文档、图纸渲染及用户要求的图片可以是正式产物，预览直接打开其真实文件。为了检查网页/文档而临时抓取的截图只是视觉输入，不写入项目、不登记成果、不计文件变更。

本机临时检查返回图片字节，云端检查使用容器 `/tmp` 独立目录并在成功/异常后清理。不生成 `.zelos-preview`、`.zelos-review` 或替代的 review 工作目录；旧记录从默认成果/finish_task 校验排除，历史操作仍可查看。Electron `zelos-preview-*` 是非持久内存 session partition 名称，不是项目文件夹。

MCP 返回的整页和局部图保留原始字节与 SHA256，本机 v2 保存到应用数据的 `state/executors/<deviceId>/projects/<项目路径哈希>/mcp/<调用标识>/`。正式交付由任务复制所需证据到成果包。旧 `output/mcp` 引用优先读取原位置，迁移后由文件适配器解析到缓存，历史记录保留原文。

## 2. 项目层级与运行数据

```text
your-project/
├── AGENTS.md                 # Zelos 公共说明；也识别同层 CLAUDE.md
├── AGENTS.local.md           # 本地覆盖；也识别 CLAUDE.local.md
├── .mcp.json                 # 团队共享 MCP 配置
├── .gitignore
├── .zelos/                   # 原生配置；兼容同层 .claude/
│   ├── settings.json
│   ├── settings.local.json
│   ├── rules/
│   ├── skills/<name>/SKILL.md
│   ├── agents/<name>.md
│   ├── hooks/                # settings.json 中注册的事件脚本
│   └── commands/<name>.md
├── src/
├── tests/
└── docs/
```

这些文件和目录按项目需要建立，发现资源时不创建空目录。`.claude` 项目可直接保留原层级，不需要复制成第二套 `.zelos` 配置。`AGENTS.md` / `CLAUDE.md` 是公共说明，`.zelos/agents` / `.claude/agents` 才是子 Agent 定义。Tasks 是运行实例，由数据库管理，不是项目配置目录。

| 路径 | 用途 |
| --- | --- |
| `.zelos/skills/<name>/SKILL.md` | 项目技能及 scripts/references/assets，可编辑 |
| `AGENTS.md` / `CLAUDE.md` | 项目公共指令；不是子 Agent 角色 |
| `.zelos/rules/**/*.md` | 通用规则或带 paths 的按路径规则 |
| `.zelos/agents/*.md` | 可复用子 Agent 角色定义 |
| `.zelos/commands/*.md` / `prompts/*.md` | 项目提示词模板 |
| `.zelos/settings.json` / `settings.local.json` | 可共享设置 / 项目私有覆盖 |
| `.mcp.json` | 标准共享 MCP；`.zelos/mcp.json` 保留低优先级兼容 |
| `.zelos/mcp.local.json` | 旧私有 MCP 配置兼容入口 |
| `.zelos/hooks/` / `.claude/hooks/` | 脚本目录约定，不因存在该目录而执行 |

本机 v2 新运行写入 `$ZELOS_HOME/state/executors/<deviceId>/projects/<项目路径哈希>/{inputs,skills,mcp,tasks}`。输入和技能版本仍受标准文件工具的只读保护，独立子任务只访问自己的工作目录。旧布局通过 [存储迁移](storage-layout.md) 更新路径。

传输协议保留 `.zelos/runtime/...` 作为文件工具的**逻辑引用**，桌面适配器将其解析到项目外；它不意味着创建同名项目目录。技能和 MCP 图片提供真实绝对路径；附件提供逻辑 path 和可供命令使用的 absolutePath。Shell 不重写逻辑引用。旧位置已存在的文件优先按原位置读取，旧技能 manifest 仍按原哈希校验；不是删除旧记录后重新生成。

子任务 workspaceLayout=3 在本机使用外置目录；旧 layout=2 和更早目录保留恢复兼容。云端工作区本身位于服务私有数据卷，暂保留内部 `.zelos/runtime` 逻辑布局，不在用户本机项目中创建目录。云端和桌面资源发现均排除运行数据。

项目 `.gitignore` 应排除 `.env`、`CLAUDE.local.md`、`AGENTS.local.md`、`.claude/settings.local.json`、`.zelos/settings.local.json` 和旧私有 MCP 配置；公共说明、共享 settings、rules、skills、agents 及 `.mcp.json` 可以提交。加载器不会为了读取资源而改写用户的 `.gitignore`。

任务状态、派发幂等回执、协作消息和项目交付以服务数据库为准；原生会话保存在服务运行目录，桌面执行回执保存在本机运行目录。不会自动加载 `task.md`，也不会把用户写的 Agent 定义当成已执行任务。子任务从父项目读取资源，再在独立目录执行，仅复制明确输入。

## 3. Skills、模板与项目规则

自动发现当前项目及已授权父目录的 `.zelos/skills`、`.claude/skills`、`.agents/skills`、`.pi/skills`，到仓库根或授权边界；本机个人来源包括 `$ZELOS_HOME/skills`、`~/.claude/skills`、`~/.agents/skills`。账号启用包、插件和内置技能继续参与。托管云端不读取服务器个人目录。

项目规则按 `AGENTS.override.md` → `AGENTS.md` → `CLAUDE.md` 首个匹配。`SYSTEM.md` / `APPEND_SYSTEM.md` 优先原生 `.zelos`，再兼容 `.pi`、个人资源。用户、项目、工作区的通用说明与记忆仍受原有作用域管理，独立子会话不取消共同规则。

设置从当前目录到已授权仓库边界读取，每层依次为 `.zelos/settings.local.json`、`.claude/settings.local.json`、`.zelos/settings.json`、`.claude/settings.json`、`.pi/settings.json`，再读取 `$ZELOS_HOME/settings.json` 和个人 `.claude/settings.json`；前面的标量覆盖后面。因此每一层 local 高于 shared，同类文件中 Zelos 原生配置高于 Claude 兼容配置。实际合并按个人 → 外层项目 → 当前项目 → 本地覆盖进行。skills/prompts 支持多个文件或目录，mcp 每项是 JSON 文件；这些资源路径以**设置文件所在目录**为基准，绝对路径、`~` / `file://` 使用现有解析和目录授权。配置条目不授予访问新目录的权限。

```json
{
  "skills": ["../team-skills", "D:/shared/skills"],
  "prompts": ["../team-prompts"],
  "mcp": ["../config/design-mcp.json", "../config/data-mcp.json"]
}
```

skills/prompts 规则：普通路径增加来源，普通 glob 筛选显式来源，`!glob` 排除，`+exact` 强制启用，`-exact` 强制禁用；显式禁用优先。`+/-` 匹配完整相对/绝对路径，不负责发现新文件；SKILL.md 可匹配父目录。空数组保留自动发现。默认 prompts 只看直接文件，显式目录递归发现；技能按 Pi 格式读取。相同物理来源去重。

技能重名优先级：**个人显式 → 个人自动 → 项目显式 → 项目自动 → 安装包**；同层遵循列表顺序，原生 `.zelos` 先于兼容目录；场景强制的内置 Skill 保持专门优先级。重名给诊断，不静默混合内容。

每次新回答准备资源，单次运行使用固定快照并校验哈希。会话资源入口或 `/reload` 请求刷新，运行中等待当前回答结束；严格刷新失败保留旧快照，不退为“全启用”。资源配置不会顺便执行项目 extensions/packages/启动脚本，也不把 apps/desktop/server 配置送入模型。

## 4. MCP 来源、连接与权限

```json
{
  "mcpServers": {
    "design": {"type": "http", "url": "https://example.com/mcp"},
    "local-tools": {"type": "stdio", "command": "node", "args": ["tools/mcp-server.mjs"], "enabled": false}
  }
}
```

同名服务选择最高优先级的一条完整配置，不深合并凭据：

1. `.zelos/mcp.local.json` 和兼容 `~/.claude.json` 的当前目录 projects 配置。
2. 项目 settings 显式 MCP 文件（同列表后项优先）；当前目录向已授权父目录的 `.mcp.json` / 旧 `.zelos/mcp.json`，最近目录优先，同层根 `.mcp.json` 优先。
3. 个人 settings 显式文件、`$ZELOS_HOME/mcp.json`、兼容 `.claude.json` 顶层配置。
4. 插件与账号连接器。文件配置只覆盖当前会话，不修改原账号连接。

支持 stdio/HTTP；不把不支持的 SSE 偷换成 HTTP。`${VAR}` / `${VAR:-default}` 仅从执行设备允许的环境展开；云端配置不展开宿主密钥环境。配置/凭据不写进资源面板或模型说明，诊断不泄漏密钥。

发现配置不启动服务。实际连接走 `connect_workspace_mcp` 和宿主权限门，许可绑定配置版本；计划模式只发现不连接。调用沿用 MCP 授权。移除文件撤销该会话注册，不影响其他来源；更改在新回答/刷新后生效。面板“配置已发现”不是“连接成功”。

本机资源导入还可扫描 `.codex/config.toml` 等已有连接定义，只导入结构，认证重新填写，stdio 需绑定本机目录；不会自动启动或继承其他产品权限。常用文件自动发现与显式导入是两个入口。

## 5. Pi 扩展包

通用扩展包通过插件页面显式管理，按账号/工作空间安装，支持版本化 npm 和公开 HTTPS Git 来源。使用锁定 Pi 包管理器，禁止 npm 生命周期脚本。更新先准备独立版本再切换，失败保留旧版；取消/重启不重放安装。离线备份保存来源和状态，平台依赖恢复后重新安装。

默认权限下首次加载请求授权，“总是允许”限定本会话/工作空间/包版本；计划模式仅加载静态技能/模板。本机代码是当前用户进程，云端按隔离策略运行。模型密钥不进入扩展；模型提供方、MCP 和扩展包分别配置。

支持工具、动态注册、命令/补全、事件、会话分支/切换/树/重载、文字交互与通知。终端自定义组件/快捷键由桌面适配或明确报不支持，不伪装成全部 TUI 等价。SDK 内部 loader 等接口升级必须核对实际版本并做相关定向验证。

## 6. PDF/CAD 连接器与 Skill

适用范围：本节维护 Zelos 自主使用及桌面独立插件的连接器。XDTerminal、XDTrace 服务接入复用各调用项目已有的 PDF/DWG 能力；调用方提供转换资产、Skill 和按需使用的 MCP/环境入口，Zelos 按任务资源快照加载、执行并记录。调用方已准备完整输入时可使用空 MCP 清单；现行职责及源码核对见 [独立服务接入方案](xdterminal-service-deployment.md#xdterminal--xdtrace-的-pdfdwg-能力归属)。

ReCAD/RePDF 使用固定 `zelos-recad@0.1.0`、`zelos-repdf@0.1.0` npm 包，提供 HTTP 与 stdio MCP，许可与版本记录见[专题设计](document-services-packages.md)。桌面资源包包含各自锁定依赖及许可证，基础程序按插件需要准备。`scripts/prepare-document-capabilities.mjs` 构建独立能力闭包；OCR 沿 tesseract.js 的依赖关系收集 tesseract.js-core，适配 pnpm 的隔离依赖布局。

Windows 资源发布复用 `resource-preparation.mjs` 的原子重命名：校验后的归档、清单、解压目录和准备记录遇到 `EPERM/EACCES/EBUSY` 时，在原有准备锁内最多尝试21次，等待总计2.4秒并响应取消。暂存字节在重试期间保持；持续失败沿既有 finally 回收暂存并释放锁，后续请求可重新准备。其他 I/O 错误直接保留原错误。该宿主文件操作与 Pi 会话、工具和压缩实现分别维护。

逻辑命令 `zelos-document-mcp pdf|cad` 由执行端解析发布包的 bin，并限定 input-root、output-root、data-dir。Pi 官方 MCP 客户端通过 tools/list 获取真实工具 schema，沿 deferred/tool_search 和 Codemode 发现与调用。`pdf_*`、`cad_*` 文档/作业/成果接口直接来自 MCP；每个任务/连接签名使用稳定作业目录，进程关闭后按原 jobId 恢复，根目录和任务权限分别校验。

`drawings/recognize` 使用 XDTerminal 权威导出的 `extract-terminal-strip-drawings`，复用相同提示词、v4 Schema、业务裁图、坐标合并及 Excel 导出。MCP 图片保存原字节和 SHA256，导入脚本逐阶段核验原件、单页 PDF 和 prepare 成果身份，保持原坐标映射。旧 terminal-strip/CAD bridge 在兼容交付核验与数字化插件中的引用继续按桌面 D0 清理。

实际验收入口：`apps/server/test/document-mcp.test.mjs` 验证 Unicode 输入、图片/导出、根隔离和跨进程恢复；`scripts/verify-document-capabilities.mjs` 验证独立闭包；`scripts/verify-desktop-documents.mjs` 运行安装版共用文档探针，同时覆盖 OCR、资源并发准备及取消。原图识别质量沿[桌面计划](../exec-plans/active/desktop-continuity.md)维护固定分母与真实模型结果。

## 7. 规则、Agent 与 Claude 对照

各类资源有独立的加载关系，不能用一条统一的“项目优先”覆盖全部类型：

| 类型 | 加载及覆盖 |
| --- | --- |
| 公共指令 | 个人说明先加载；授权父目录到当前项目逐层加载公共说明 → rules → 本地覆盖；每层公共说明取 AGENTS.override.md → AGENTS.md → CLAUDE.md 首个有效文件 |
| rules | 个人及授权项目规则累积；无 paths 的正文立即加入，有 paths 的规则在对应文件操作前激活；激活记录持久化，压缩或重开后仍可用 |
| Agent 角色 | 最近项目先于父项目，项目先于个人；同层 .zelos 先于 .claude；按 name 首个有效定义胜出 |
| Skills / commands | 个人先于项目，显式先于自动；技能只在使用时加载完整正文，场景必需技能和角色 skills 显式预加载 |
| MCP | local → project → user → plugin/账号，同名整条覆盖，发现与授权连接分开 |
| Tasks | 数据库记录是任务状态真源；独立子任务工作文件在应用运行目录；角色目录不会自动派发 |

`settings.json` 和 `settings.local.json` 的 `hooks`、`permissions`、`env` 已接入执行。新建普通任务未显式选权限时，使用 `permissions.defaultMode`，未配置则完全访问；显式选择及历史对话保留原权限。计划模式保持只读，Agent 可进一步收窄权限，外部 A2A 凭据仍受其授权范围限制。配置文件不能覆盖用户已经拒绝的调用。

### 执行配置（2026-10-18）

`env` 是字符串字典：同名变量由高层覆盖，Windows 忽略名称大小写。用于当前任务的 Bash/PowerShell、云端作业子进程和 hooks；文件声明的 stdio MCP 会继承，MCP 自己的 env 同名值优先，`${VAR}` 也能引用合并后的变量。不修改 Zelos 服务或桌面宿主的 `process.env`，不自动读取 `.env`，不用于覆盖模型账户或插件宿主设置。资源面板只列变量名，输出沿用密钥脱敏。不同任务、不同轮次之间不会靠全局环境传值。

权限列表跨层合并去重，判断顺序是 **deny → ask → allow → 会话模式**，而非靠 local 的空数组删除团队 deny。支持工具名、命令 `*`、旧式 `Bash(git:*)`、文件 glob 和 `mcp__服务名__工具名`/服务级规则。`Bash` 同时覆盖原生 bash 与 workspace_exec，PowerShell 用 `PowerShell`；MCP 使用注册名称。窄命令 allow 不会直接批准包含串联、管道、重定向或命令替换的命令。文件规则基于当前执行目录，`/` 开头仍表示工作目录，`//` 表示绝对路径，Windows 驱动器绝对路径可用。`~/` 文件权限规则暂不支持，会报配置错误；不把它悄悄当成有效 deny。规则是工具调用控制，不是任意 Shell/插件代码的操作系统沙箱。

`defaultMode` 支持 default、acceptEdits、bypassPermissions、plan、dontAsk：分别对应逐次确认、允许普通编辑但命令需许可、完全访问、只读计划、缺少 allow 时直接拒绝。Zelos 默认文件编辑本来就不逐次询问，因此 acceptEdits 与 default 在文件工具上相同。`disableBypassPermissionsMode: "disable"` 禁止本项目使用完全访问。配置 ask 即使在完全访问模式下也会询问；deny 始终拒绝。变更配置版本会使旧的自动许可不再覆盖新的执行环境。

hooks 使用 Claude 的事件分组格式，复用 [Pi 和 pi-code 的宿主适配](hooks.md)，支持 **command、HTTP、prompt、agent**，command 可设 **async / asyncRewake**。执行事件包括 SessionStart、UserPromptSubmit、PreToolUse、PermissionRequest、PostToolUse、PostToolUseFailure、Stop、SubagentStart、SubagentStop、SessionEnd，以及主任务本轮完成的 Notification(idle_prompt) 和模型失败的 StopFailure。Elicitation声明保留在快照并提示待接入；当前MCP客户端的初始化能力为空。`statusMessage`显示于运行卡片。脚本通过 settings 中的声明运行。pi-code matcher 支持工具别名、`|`/`,` 列表、正则及 `if` 条件；无 matcher 表示全部匹配。同一事件、matcher 和完整执行配置的重复声明只执行一次。

```json
{
  "env": { "APP_STAGE": "development" },
  "permissions": {
    "defaultMode": "bypassPermissions",
    "deny": ["Read(.env)", "Read(.env.*)"],
    "ask": ["Bash(git push *)", "PowerShell(Remove-Item *)"],
    "allow": ["Bash(pnpm test)", "Bash(git status)"]
  },
  "hooks": {
    "PreToolUse": [{
      "matcher": "Edit|Write",
      "hooks": [{
        "type": "command",
        "command": "node \"$CLAUDE_PROJECT_DIR/.zelos/hooks/check.cjs\"",
        "timeout": 30,
        "onFailure": "block"
      }]
    }]
  }
}
```

兼容项目只需将脚本路径换成 `.claude/hooks/check.cjs`，配置仍位于 `.claude/settings.json`，不搬到 output、MCP 或 tasks 下。默认 shell 是 Bash，Windows PowerShell 脚本显式设置 `shell: "powershell"`，用 `$env:CLAUDE_PROJECT_DIR`。命令 cwd 是本任务实际工作目录；本机独立子任务的 `CLAUDE_PROJECT_DIR`/`ZELOS_PROJECT_DIR` 指向原项目，因此可直接调用父项目脚本。云端目录是容器内 `/work`；独立子任务只拥有显式输入，脚本及其依赖也必须纳入输入或用内联命令，不能访问未挂载的父目录。

事件数据从 stdin 以 JSON 输入，包括 hook_event_name、session_id、cwd、permission_mode；工具事件包含 tool_name、tool_input、tool_use_id，后置事件另含 tool_response 或 error。退出码 2 在 PreToolUse/UserPromptSubmit/Stop/SubagentStop 阻止继续；PostToolUse 已发生的操作不会因此撤销。退出码 0 支持 JSON 的 hookSpecificOutput.permissionDecision、permissionDecisionReason、updatedInput、additionalContext，以及 continue:false/stopReason。PreToolUse 修改后的参数重新校验 schema、权限和授权摘要；PermissionRequest 不能更改已审核参数或持久权限。

Stop/SubagentStop 阻止结束时会反馈给模型继续处理，连续三次仍未通过则记录 blocked，避免无限循环。SessionStart/SessionEnd 对应 Zelos 的一次执行轮次；人工停止与计划模式沿现有生命周期控制。超时复用pi-code：command/HTTP默认60秒、prompt30秒、agent60秒，显式timeout支持长任务并截到Node安全范围；SessionEnd默认1.5秒、显式最多60秒。后台检查仍遵守声明期限，在交付前收齐。stdout+stderr最多64KiB；停止会终止进程树。非0/2退出、超时等默认报告警告，onFailure:block可阻止前置操作。Hook通过宿主授权门和持久回执运行，恢复时按原回执核对副作用。

`disableAllHooks`、`allowedHttpHookUrls` 按最高层显式值加载；HTTP headers 仅引用 allowedEnvVars 列出的快照 env。prompt / agent 使用任务账户并记录用量，agent 检查使用独立上下文和受原权限控制的读取工具。后台 hook 在结束检查前统一收尾，刷新配置也等待旧快照的在途 hook。具体协议、默认值与示例见 [Hook接入约定](hooks.md#8-zelos-与-pi-code-的接入约定)。

未知事件、mcp_tool、once、additionalDirectories/企业托管策略等尚待接入的字段，或字段类型错误，会给出来源诊断并停止本轮执行。配置按运行快照固定，下一轮或显式刷新采用更改；重连发现版本不符时要求刷新。旧桌面执行器会明确要求更新。参考官方 [settings 层级](https://code.claude.com/docs/en/settings)、[hooks](https://code.claude.com/docs/en/hooks) 和 [permissions](https://code.claude.com/docs/en/permissions)。

Agent Markdown 必须提供 name、description 和正文；支持 tools、disallowedTools、skills、provider、model、permissionMode(default/plan)。父模型只接收角色目录，选择 agent 后冻结该定义到子任务；正文只注入该子任务。工具清单和执行门均检查角色限制。provider 使用当前账号已认证且会话已加载的供应商 ID，model 使用该供应商下已配置的模型 ID；`inherit` 显式沿用父任务对应字段。派发的 provider/model 参数优先于角色定义，未指定字段依次采用角色定义、账号子任务默认配置和父任务配置。凭证由服务端按供应商解析，配置文件只保存引用。

账号可通过 `PATCH /api/settings` 保存 `{"subtaskModel":{"provider":"your-provider-id","model":"your-model-id"}}`，随后新派发的子任务自动采用该默认配置。保存 `{"subtaskModel":null}` 清除默认配置；`inherit` 显式沿用父任务对应字段。主任务继续使用自己的模型配置。

例如在 `.zelos/agents/drawing-worker.md` 配置以下角色（将供应商与模型 ID 换成模型目录中的实际值）：

```yaml
---
name: drawing-worker
description: 完成原件识别和成果核验
provider: your-provider-id
model: your-model-id
---
按照当前场景技能处理分配的完整原件，并交付核验成果。
```

通过 `spawn_agents` 或 `delegate_tasks` 的 `agent: drawing-worker` 选择角色；也可在每项任务中直接指定 `provider` 和 `model`。宿主在派发前验证供应商/模型组合，并持久化到子任务；子任务列表、协作状态和 A2A 项目状态返回实际选择。恢复与启动失败替换沿用原子任务的模型及供应商；编辑角色文件影响后续新派发。未知 frontmatter 报诊断并阻止采用该定义。

路径规则支持 `*`、`**` 等 glob（不展开花括号）；用于 read/write/edit/view_image/read_file/search_file/render_artifact 的明确文件参数和简单 cat/head/tail 命令。首次命中会在操作前返回规则，模型据此重新决定操作。任意 Shell 脚本不能可靠推导其文件访问，不能将路径规则当成文件权限隔离。

本轮参考官方 [目录](https://code.claude.com/docs/en/claude-directory)、[记忆与规则](https://code.claude.com/docs/en/memory)、[Skills](https://code.claude.com/docs/en/skills)、[子 Agent](https://code.claude.com/docs/en/sub-agents)、[MCP](https://code.claude.com/docs/en/mcp)。Claude 的项目定义和用户运行状态也分开；Zelos 的数据库任务结构仍采用自身合同。

保留差异：不支持 `@` 指令导入、按访问发现更深子目录的新资源、完整企业策略、无缝热更新、Claude 插件命名空间、SSE、endpoint 去重及全部 Agent frontmatter。嵌套工作目录可继承授权祖先资源；新回答或显式刷新后使用新快照。不宣称 Claude 加载器等价。源码入口：workspace-resource-reader/settings/resources、workspace-agent-definitions、workspace-rule-activation、agent-resources、subtask-workspace。
