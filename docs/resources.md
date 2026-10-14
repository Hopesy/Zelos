# 资源、工具与工作文件

更新：2026-10-14。目录发现、运行快照、工具连接、正式产物是不同概念。以下是 Zelos 当前规则，不宣称与 Claude Code 加载器等价。启动配置见 [运行部署](operations.md)，文件展示见 [界面规范](interface.md)。

## 1. 正式成果与检查预览

HTML、文档、图纸渲染及用户要求的图片可以是正式产物，预览直接打开其真实文件。为了检查网页/文档而临时抓取的截图只是视觉输入，不写入项目、不登记成果、不计文件变更。

本机临时检查返回图片字节，云端检查使用容器 `/tmp` 独立目录并在成功/异常后清理。不生成 `.zelos-preview`、`.zelos-review` 或替代的 review 工作目录；旧记录从默认成果/finish_task 校验排除，历史操作仍可查看。Electron `zelos-preview-*` 是非持久内存 session partition 名称，不是项目文件夹。

MCP 为图纸识别返回的整页和局部图属于可追踪证据，按工具规则保存到当前任务 `output/mcp/<调用标识>/`；这与临时 UI 检查截图不同，不能一律丢弃。

## 2. `.zelos` 布局与兼容

| 路径 | 用途 |
| --- | --- |
| `.zelos/skills/<name>/SKILL.md` | 项目技能及 scripts/references/assets，可编辑 |
| `.zelos/prompts/*.md` | 项目提示词模板 |
| `.zelos/settings.json` / `settings.local.json` | 可共享设置 / 项目私有覆盖 |
| `.zelos/mcp.json` / `mcp.local.json` | 可共享 MCP / 项目私有 MCP |
| `.zelos/inputs/` | 显式附件和工作台作业的输入副本 |
| `.zelos/cache/skills/<runId>/` | 本次运行固定技能快照 |
| `.zelos-tasks/<taskId>/` | 独立子任务工作目录，输入在该目录的 input/ |

标准文件工具保护 inputs/cache，不限制编辑项目技能与配置。通用文件树/上下文搜索不枚举内部目录；资源发现独立读取配置，不递归加载缓存。新运行不生成 `.zelos-input`；旧路径存在时兼容读取，迁移后的旧 skills 引用映射到 cache/skills，其余输入映射到 inputs。旧运行按原 manifest 校验，不在执行中手动搬移。Shell 硬编码旧路径需要更新。

## 3. Skills、模板与项目规则

自动发现当前项目及已授权父目录的 `.zelos/skills`、`.claude/skills`、`.agents/skills`、`.pi/skills`，到仓库根或授权边界；本机个人来源包括 `$ZELOS_HOME/skills`、`~/.claude/skills`、`~/.agents/skills`。账号启用包、插件和内置技能继续参与。托管云端不读取服务器个人目录。

项目规则按 `AGENTS.override.md` → `AGENTS.md` → `CLAUDE.md` 首个匹配。`SYSTEM.md` / `APPEND_SYSTEM.md` 优先原生 `.zelos`，再兼容 `.pi`、个人资源。用户、项目、工作区的通用说明与记忆仍受原有作用域管理，独立子会话不取消共同规则。

设置来源：`.zelos/settings.local.json`、`.zelos/settings.json`、兼容 `.pi/settings.json`、`$ZELOS_HOME/settings.json`。skills/prompts 支持多个文件或目录，mcp 每项是 JSON 文件；相对路径以**设置文件所在目录**为基准，绝对路径、`~` / `file://` 使用现有解析和目录授权。配置条目不授予访问新目录的权限。

```json
{
  "skills": ["../team-skills", "D:/shared/skills"],
  "prompts": ["../team-prompts"],
  "mcp": ["../config/design-mcp.json", "../config/data-mcp.json"]
}
```

skills/prompts 规则：普通路径增加来源，普通 glob 筛选显式来源，`!glob` 排除，`+exact` 强制启用，`-exact` 强制禁用；显式禁用优先。`+/-` 匹配完整相对/绝对路径，不负责发现新文件；SKILL.md 可匹配父目录。空数组保留自动发现。默认 prompts 只看直接文件，显式目录递归发现；技能按 Pi 格式读取。相同物理来源去重。

技能重名优先级：**项目显式 → 项目自动 → 个人显式 → 个人自动 → 安装包**；同层遵循列表顺序，原生 `.zelos` 先于兼容目录；场景强制的内置 Skill 保持专门优先级。重名给诊断，不静默混合内容。

每次新回答准备资源，单次运行使用固定快照并校验哈希。会话资源入口或 `/reload` 请求刷新，运行中等待当前回答结束；严格刷新失败保留旧快照，不退为“全启用”。资源配置不会顺便执行项目 extensions/packages/启动脚本，也不把 desktop/server 配置送入模型。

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
2. 项目 settings 显式 MCP 文件（同列表后项优先）；当前目录向已授权父目录的 `.zelos/mcp.json` / `.mcp.json`，最近目录优先。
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

| 组件 | 固定来源及约束 |
| --- | --- |
| PDF | `@sylphx/anymd` 8.5.1，MIT，保留上游 LICENSE |
| CAD | `@dmytro-prototypes/dwg-mcp-server` 0.2.3，GPL-3.0-or-later，保留程序、worker、LibreDWG 数据和许可证 |
| Windows CAD 运行库 | 准备阶段补齐 MSYS2 UCRT libiconv 1.19-1，校验 SHA256 并保留许可证，运行不依赖其他应用目录 |
| Windows 中文路径 | 保留上游 worker，生成带 UTF-8 进程清单的版本，经 DWG_WORKER_BIN 选择与指纹校验；不改系统区域、不搬图纸或扩大 allowed-root |

以 `node scripts/prepare-document-mcp.mjs` 准备；桌面启动/打包和 sandbox Dockerfile 已接入。逻辑命令 `zelos-document-mcp pdf|cad` 在实际执行端解析二进制；账号不保存某台电脑的安装路径。按账号初始化默认连接器，用户关闭/删除后不复活，CAD 修改实体工具默认隐藏。

通过 Pi 原生 deferred/tool_search 发现与调用，不另建 Agent。每个任务独立 MCP 会话/CAD documentId，访问根为自身工作目录；无工作区 A2A 也不能落入账号共享目录。云端 stdio 使用独立管道和背压，避免大图片 JSON-RPC 截断。

MCP 图片保存原字节、路径与 SHA256，不重绘坐标。`terminal-strip` 优先用 MCP 查看文字、整页/布局/局部，已有渲染器回退；JSON/Excel、坐标与业务校验继续由 Skill 脚本处理。文本检索零命中不能排除端子图，裁剪不能冒充整页，PDF 旋转/CAD 世界坐标须保留映射。已知方向切片保留完整业务列并重叠，分组依据实际表头。

2026-10-11 曾使用真实 PDF/DWG 程序验证元数据、文字、渲染、裁剪、中文路径和目录边界。入口 `server/test/document-mcp.test.mjs`，可选 `ZELOS_TEST_DOCUMENT_DWG` / `ZELOS_TEST_DOCUMENT_CLOUD=1`；当时仓库 logs 中的本地证据已于 2026-10-14 清理，测试入口保留。本机长 Bash 脚本改走标准输入防 Windows 参数截断；恢复先注册 MCP 再恢复当前可用工具。这些历史结果属于工具链验证，不代表整工程识别准确性。

若迁入自有 fork，保留许可证与对应源码/版本、发布固定校验包、同步 server/sandbox 依赖及命令解析，按真实 tools/list 更新目录并验证取消、大图片、隔离与并行；不要只改静态工具名。用户关闭/删除状态须保持。

## 7. Claude Code 对照与保留差异

2026-10-13 核对用户提供的 `cc-recovered-main`（2.1.88 Recovered，有 shim/stub），关键模块 `src/skills/loadSkillsDir.ts`、`markdownConfigLoader.ts`、`commands.ts`、`services/mcp/config.ts`、`skillChangeDetector.ts`。这是特定恢复快照，不代表当前官方全部功能。

该快照从 managed/user/project/additional 等来源读技能，按真实文件身份去重，目录技能和命令首次匹配决定优先级；读写文件可触发嵌套发现及条件激活，并有 chokidar 变更检测。MCP 按 plugin < user < project < local 整条覆盖，支持多配置、strict、企业策略与部分 endpoint 去重。

Zelos 借鉴多来源/作用域，保留项目优先规则、显式授权和固定快照。尚无完整企业策略、按访问触发的嵌套技能、paths 条件激活、无缝热更新、Claude 插件命名空间、SSE 和 endpoint 去重；嵌套目录可显式配置。不能把这些差异写成已实现，后续按 TODO RES-01 决定。

参考：[Claude Skills](https://code.claude.com/docs/en/skills)、[Claude MCP](https://code.claude.com/docs/en/mcp)、[anymd](https://github.com/SylphxAI/anymd/tree/v8.5.1)、[DWG MCP](https://github.com/dimitrovakulenko/dwg-mcp-server/tree/v0.2.3)。源码入口：workspace-resource-reader/settings、workspace-skill-reader、workspace-mcp-reader、skill-packages、agent-resources、document-mcp-command/catalog、mcp、executor/local。
