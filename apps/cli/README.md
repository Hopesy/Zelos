# Zelos CLI

在已有项目目录中运行 Agent，沿用项目的 Skill、MCP、脚本和业务流程，并读取 Zelos 桌面账号的主、子模型配置。

当前发行目标为 Windows x64，运行环境为 Node.js 24+（含 npm）。

```powershell
npm install -g zelos-cli
zelos --version
zelos init
zelos configure --show
zelos exec --cwd "C:\项目" --skill "C:\项目\skills\SKILL.md" --json "执行 TASK.md 中的任务"
```

使用本地发行文件时，运行 `npm install -g .\zelos-cli-0.1.1.tgz`。npm 自动安装执行依赖并生成 `zelos` 命令。包内提供通用文件搜索工具，安装阶段支持 `--ignore-scripts`。

首次启动自动初始化 `%USERPROFILE%\.zelos`；`ZELOS_HOME` 可指定统一目录。`settings.json` 管理通用设置，`models.json` 保存主、子模型及凭据引用，加密凭据与密钥保存在 `state/auth/`，备份时一起保存。`projects/<项目 ID>/sessions/` 保存会话。已有旧目录通过下述迁移命令升级。

独立安装后可以直接配置模型。例如在 PowerShell 中通过隐藏输入传入 API Key：

```powershell
$credential = Read-Host "模型 API Key" -AsSecureString
[System.Net.NetworkCredential]::new('', $credential).Password | zelos configure --provider openai-completions --base-url https://供应商地址/v1 --model 模型名 --api-key-stdin
```

`--child-model` 设置子 Agent 的默认模型。模型名称和服务地址使用供应商提供的值。已有 `.env`、`--config` 和单次进程环境变量配置继续生效。

桌面端和 CLI 读写同一份本机模型文件。桌面启动时接入 CLI 保存的配置；桌面修改模型后同步该文件。CLI 执行与恢复直接读取本机文件，桌面关闭后仍可运行。旧版桌面登录配置在首次使用时导入一次；`zelos configure --sync` 可手动重新同步已登录服务。通过远端管理模型时，可选择 `configure --server <地址>` 和 `login --email <邮箱> --password-stdin`。

项目的 Python、Recad、符号库、字体和 MCP 服务继续使用项目已有环境。`--skill` 可以重复传入，任务提示可以通过标准输入提供。`--permission-mode full` 启用全权限执行；默认沿用交互授权策略。

`zelos resume <session-id>` 恢复会话，`zelos status <session-id>` 查看状态，`zelos --help` 查看完整参数。`--json` 将 stdout 保留为 JSONL 协议，运行诊断写入 stderr。

主任务或子任务需要答复时，CLI 以 3 退出。使用 `zelos resume <session-id> --question-id <question_id> --answer "答复" --json` 处理指定问题。只有一个问题时可省略 `--question-id`。异常终止后可用 `--lock-wait 35` 等待会话锁释放。

自动化调用按 `task.event` 的 `root_task_id`、`parent_task_id`、`task_id` 和 `depth` 区分父子任务。按次登记 `result.turn_usage`，会话汇总使用 `result.usage`。两者均将未缓存输入与缓存读写分列。可选正文导出失败时，`result` 保留任务状态、正文和 `export_error`，可直接保存正文。

### 通过 ACP 接入编辑器

在支持 Agent Client Protocol v1 的宿主中，将命令设为 `zelos`，参数设为 `["acp", "--stdio"]`。宿主创建会话时传入项目绝对路径和空的 `mcpServers` 列表。模型、Skill、MCP 和工具权限沿用本机配置。支持连续图文对话、增量输出、工具状态、交互授权、取消和关闭会话。每个会话同时执行一轮，多会话可独立运行。

运行 `npm install -g zelos-cli@latest` 升级，或使用 `npm uninstall -g zelos-cli` 卸载。配置与会话存放在用户目录，随程序升级和卸载保留。

维护者使用仓库根目录的 `pnpm run cli:npm:pack` 和 `pnpm run cli:npm:verify` 构建及验收发行文件；以 `release/npm-package.json`、`release/npm-verification.json` 为实际体积、SHA256 和验收记录。
## 存储布局 v2

CLI 与桌面默认共用 `~/.zelos`，模型配置在 `models.json`，密钥与登录状态在 `state/auth/`，历史会话在 `projects/<项目 ID>/sessions/`。`state/state.sqlite` 由共享本机存储进程管理，多会话可并行访问。

旧数据升级：关闭正在运行的 Zelos 后，执行 `zelos storage migrate --dry-run`，核对后执行 `zelos storage migrate`。原始目录保留为同级备份。`zelos storage inspect` 查看容量，`zelos storage backup --destination <新目录>` 完整备份。历史项目目录已删除时，`zelos status <ID> --json` 仍可查看记录，并返回 `workspace_available: false`。

本机自动清理在最后一个存储连接退出时检查，默认每 24 小时清理过期预览缓存和日志。手动预览：`zelos storage gc --dry-run`；执行：`zelos storage gc`。保留配置、会话、下载成果、回执、对象与完整备份；参数见[存储说明](../../docs/design/storage-layout.md#自动清理)。
