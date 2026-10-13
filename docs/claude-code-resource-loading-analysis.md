# Claude Code 资源加载源码对照

分析日期：2026-10-13。参考目录：`C:/Users/zhouh/Desktop/参考源码/cc-recovered-main`。

## 结论与版本边界

Zelos 当前实现不是 Claude Code 加载器的等价实现。已经支持多路径发现、来源诊断、MCP 作用域覆盖和父目录继承，但技能优先级、发现时机、热更新、插件命名空间和前置条件语义仍有差异。

参考工程 README 标为 **Claude Code 2.1.88 Recovered**，由 sourcemap 恢复，带兼容层和 stub，并非官方上游仓库。以下结论以读到的函数为依据；不能把今天官方文档介绍的所有新行为归因于这份代码。

## Skills 的实际调用链

1. `src/commands.ts:352` 的 `getSkills(cwd)` 并行获取目录技能和插件技能；内置技能另取注册表。
2. `src/skills/loadSkillsDir.ts:642` 的 `getSkillDirCommands` 组合 managed、user、project、additional、legacy commands。managed 目录为管理目录下 `.claude/skills`，user 为 `getClaudeConfigHomeDir()/skills`，project 来自 `getProjectDirsUpToHome`，additional 来自启动额外目录列表。存在 source enable、plugin-only、bare mode 等开关。
3. `src/utils/markdownConfigLoader.ts:234` 从 cwd 向上查找 `.claude/<subdir>`，到 Git 根停止；没有 Git 根时到个人主目录/文件系统根停止。cwd 最近目录排在前。
4. `src/skills/loadSkillsDir.ts:407` 中 skills 自动目录只接受直接子目录的 `SKILL.md`；不是把整个目录下的 Markdown 全部作为技能。允许子项为符号链接。
5. `src/skills/loadSkillsDir.ts:118` 用 `realpath` 得到文件身份；`:718` 附近按 managed → user → project → additional → legacy 的顺序组合，按文件身份 first-wins 去重。
6. `src/commands.ts` 的 `findCommand` 按数组首次匹配名字/别名。目录技能中的同名优先级来自上一步的组合顺序，而不是最后读到的文件覆盖全部来源。

Zelos 对应模块为 `workspace-resource-reader.ts`、`workspace-resource-settings.ts`、`workspace-skill-reader.ts`、`skill-packages.ts`。原生路径改为 `.zelos`，兼容 `.claude`、`.agents`、`.pi`；保留 Pi 的项目显式 → 项目自动 → 个人显式 → 个人自动 → 账号安装包规则。同名诊断明确显示未采用的文件。自动目录仍使用 Pi 的格式和递归规则，不声称完全兼容 Claude skill 目录规则。

## 动态发现、条件技能和热更新

- `src/skills/loadSkillsDir.ts:857` 的 `discoverSkillDirsForPaths` 从刚访问文件的父目录向上走到 cwd，发现嵌套 `.claude/skills`，对命中/未命中都缓存，并跳过 Git ignored 的目录。
- `:923` 的 `addSkillDirectories` 把技能放入会话级 dynamic map；更深目录覆盖该 map 中更浅的同名项。
- `FileReadTool.ts:579`、`FileWriteTool.ts:234`、`FileEditTool.ts:408` 都接入发现，再触发 `activateConditionalSkillsForPaths`。
- `src/commands.ts:476` 合并 dynamic skills 时过滤已有 base command 名称。这份恢复版本不会把所有嵌套同名技能都自动加成路径命名空间；今天官方文档中的 `/apps/web:deploy` 不应直接套用到此版本。
- `src/utils/skills/skillChangeDetector.ts:85` 使用 chokidar，监听 add/change/unlink，写入稳定等待、批量防抖后清缓存并发出变更信号。

Zelos 每次新回答/资源刷新读取快照；本次运行使用固定副本，在工具执行前核验内容哈希。尚无 Read/Edit/Write 触发的嵌套发现、`paths` 条件激活或会话中无缝热替换。这里需要独立的会话资源索引和版本切换机制，不能仅在目录扫描处多加路径，否则会破坏已有的运行版本固定机制。嵌套目录目前可通过 settings 的 `skills` 列表显式加载。

## MCP 的实际调用链

- `src/services/mcp/config.ts:887` 的 `getMcpConfigsByScope`：user 读取全局配置的 `mcpServers`，local 读取当前项目私有配置，project 从 cwd 向父目录枚举 `.mcp.json`，按父到子的顺序 `Object.assign`，子目录覆盖父目录。
- `:1162` 附近只把已批准的 project 服务加入候选。
- `:1231` 明确使用 `plugin < user < project < local` 合并整条服务配置，没有跨作用域字段深合并。
- `src/main.tsx:1413` 开始解析 `--mcp-config` 数组，每项可为 JSON 字符串或文件路径；`:1458` 附近后项覆盖前项。错误集中报告并终止启动。`:1580`、`:1809` 附近处理 strict 模式。
- `src/services/mcp/config.ts:201` 用 stdio 命令数组或 URL 生成签名；`:223` 用该签名抑制与手工连接重复的插件服务。这里对插件做的是内容去重，不能只看服务名字。
- `:1082` 管理端 MCP 文件存在时采取排他控制，另有允许/拒绝策略过滤。

Zelos 已实现原生 `.zelos/mcp.local.json`、`.zelos/mcp.json`、个人 `.zelos/mcp.json`，以及 `.mcp.json` 和 `.claude.json` 常用配置兼容。项目配置只向已授权父目录查找，最近目录优先。settings 中多个 MCP 文件在同一列表内后项覆盖前项。服务来自何处会显示在资源与连接器面板。

与 Claude 仍有差异：没有完整的 enterprise policy、CLI inline JSON/strict 入口、SSE 传输、按 endpoint 抑制插件重复连接和 Claude 插件命名空间。文件配置在当前会话通过现有宿主连接/调用权限链执行，不授权任意额外文件夹，也不自动执行 Claude hooks 或插件代码。

## 本轮实际修正与后续边界

已修正：项目内部目录规范、检查截图不作为成果、`.zelos` 多路径配置、Claude 常用文件格式、MCP 作用域/父目录/多文件覆盖、配置来源显示、资源发现不持久化原始 MCP 凭据、桌面执行器接受宿主生成的 MCP 标识。

若目标进一步变为“行为与 Claude Code 一致”，应继续单独实现：可配置的技能来源优先级、会话资源索引、按文件访问激活、变更检测与固定版本共存、插件命名空间和 endpoint 去重。当前实现和界面文案不把这些尚未完成的部分称为已支持。

官方参考：[Skills](https://code.claude.com/docs/en/skills)、[MCP](https://code.claude.com/docs/en/mcp)。
