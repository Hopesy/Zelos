# 工作空间内部文件与资源加载

2026-10-13 更新。

## 正式成果和预览

HTML、文档、图片及构建目录由用户任务决定，保存在项目正常位置。预览直接读取这些正式文件。`inspect_preview` 和 `render_artifact` 的检查截图是模型的临时视觉输入，不写入项目，不登记成果，不参与最终交付或文件变更统计。

本机渲染直接返回图片字节；云端渲染使用执行容器 `/tmp` 下的独立临时目录，完成或异常后清理。项目中不再生成 `.zelos-review`、`.zelos-preview` 或替代的 review 目录。用户明确创建的 PNG/JPG 等图片仍可作为正式成果登记。

旧版 `.zelos-review/`、`.zelos-preview/` 记录在默认成果列表和 `finish_task` 校验中排除。历史消息仍保留操作记录。桌面 Chromium 的 `zelos-preview-*` 是内存 session partition 名称，无 `persist:` 前缀，不是项目文件夹。

## `.zelos` 布局

| 位置 | 用途 |
| --- | --- |
| `.zelos/skills/<name>/SKILL.md` | 用户编写、可编辑的项目技能及其支持文件 |
| `.zelos/prompts/*.md` | 项目提示词模板 |
| `.zelos/settings.json` | 可共享的项目资源路径及运行设置 |
| `.zelos/settings.local.json` | 当前项目的私有覆盖设置 |
| `.zelos/mcp.json` | 可共享的项目 MCP 配置 |
| `.zelos/mcp.local.json` | 项目私有 MCP 配置 |
| `.zelos/inputs/` | 用户显式附件和工作台作业输入副本 |
| `.zelos/cache/skills/<runId>/` | 本次执行使用的固定技能副本 |

文件工具保护 `inputs` 和 `cache`，不限制用户修改 `.zelos/skills` 或配置。通用文件树、上下文搜索不枚举内部目录；资源发现独立读取配置和 skills，不递归加载缓存。旧 `.zelos-input` 存在时继续读取原路径；迁移后文件工具把旧的 `skills/` 引用映射到 `.zelos/cache/skills`，其他输入引用映射到 `.zelos/inputs`。已固定的旧运行继续按原 manifest 校验，新运行只生成新路径。Shell 中硬编码的旧路径需要改用新路径；不要在执行期间手动移动技能副本。

## Skills 和模板的多路径加载

自动发现：

- 当前项目及已授权父目录里的 `.zelos/skills`、`.claude/skills`、`.agents/skills`、`.pi/skills`，到仓库根或授权边界为止。
- 本机个人 `$ZELOS_HOME/skills`（默认 `~/.zelos/skills`）、`~/.claude/skills`、`~/.agents/skills`。
- 已启用的插件、账号安装包和内置技能继续参与加载。

以下设置中的 `skills`、`prompts` 和 `mcp` 都支持多个路径。`skills` 支持目录或单独 Markdown 文件，`prompts` 支持目录或单文件，`mcp` 的每项必须是 JSON 文件。相对路径以**所在设置文件的目录**为基准；支持绝对路径和 `~`。额外本机目录仍需属于已有目录授权范围；云端不读取宿主机个人目录。

```json
{
  "skills": ["../team-skills", "D:/shared/skills"],
  "prompts": ["../team-prompts"],
  "mcp": ["../config/design-mcp.json", "../config/data-mcp.json"]
}
```

设置来源为 `.zelos/settings.local.json`、`.zelos/settings.json`、兼容的 `.pi/settings.json`、`$ZELOS_HOME/settings.json`。列表贡献的路径会共同加载；同一物理路径去重，技能重名给出诊断。保留 Zelos/Pi 的既有冲突规则：**项目显式路径 → 项目自动发现 → 个人显式路径 → 个人自动发现 → 安装包**；技能的相同级别按设置列表顺序，原生 `.zelos` 先于兼容目录。场景强制的内置技能保持既有优先级。

`SYSTEM.md`、`APPEND_SYSTEM.md` 优先读取 `.zelos/`，再读取兼容 `.pi/`，最后个人资源目录。系统设置优先级为项目私有、项目、兼容项目、个人。每次新回答自动读取；手动刷新在当前回答结束后生效。

## MCP 配置和作用域

支持标准 `mcpServers` 对象，例如：

```json
{
  "mcpServers": {
    "design": {
      "type": "http",
      "url": "https://example.com/mcp"
    },
    "local-tools": {
      "type": "stdio",
      "command": "node",
      "args": ["tools/mcp-server.mjs"],
      "enabled": false
    }
  }
}
```

同名服务使用优先级最高的一条完整配置，不合并凭据或其他字段。顺序如下：

1. `.zelos/mcp.local.json`；兼容 `~/.claude.json` 的 `projects[当前目录].mcpServers`。
2. 项目设置中显式列出的 MCP 文件（同一列表后项优先）；从当前目录向上到授权边界的 `.zelos/mcp.json` 和 `.mcp.json`，离当前目录越近优先级越高。
3. 个人设置中显式列出的 MCP 文件；`$ZELOS_HOME/mcp.json`；兼容 `~/.claude.json` 顶层 `mcpServers`。
4. 已有插件注册和账号连接器；文件配置只在当前会话覆盖同名项，不修改原账号连接。

支持 stdio、HTTP，不将 SSE 等不支持的类型悄悄改成 HTTP。配置中的 `${VAR}` 和 `${VAR:-default}` 由执行设备允许的环境变量展开；桌面执行器不继承任意账号密钥环境变量，云端配置不展开服务宿主环境。缺失变量或配置错误会在资源面板诊断，配置/凭据不会被写进资源面板和模型说明。

发现配置不启动服务。实际连接通过 `connect_workspace_mcp` 及现有会话权限门，许可与配置版本绑定；计划模式只发现配置，不连接。工具调用继续使用原来的 MCP 授权链。移除配置文件会撤销该会话相应注册，不影响其他来源；修改在下次回答或资源刷新后生效。连接器设置显示配置来源，文件管理的连接应修改原文件。资源面板显示的是“配置已发现”，不是连接成功。

## Claude Code 官方规则核对

参考：[Skills](https://code.claude.com/docs/en/skills)、[MCP](https://code.claude.com/docs/en/mcp)。

- Skills 支持 enterprise、personal、project、nested、额外目录、plugin 等来源。个人路径 `~/.claude/skills`，项目路径 `.claude/skills`。从当前目录向上到仓库根加载；更深的目录在首次访问文件时延迟加载；`--add-dir`/`/add-dir` 可添加来源。插件使用命名空间。官方 skills 同名优先级为 enterprise > personal > project。
- MCP 的 local 和 user 存在 `~/.claude.json`，local 以项目路径分组；project 存在项目根 `.mcp.json`。同名顺序 local > project > user，然后插件和账号连接器。项目 MCP 的交互会话需要信任/批准；额外配置可由 `--mcp-config` 指定。

Zelos 借鉴多来源、明确作用域和整条配置覆盖，并兼容以上常用文件格式。它保留既有的项目优先 skills 规则、目录授权、刷新时机和插件系统；并未实现 Claude 的全部企业策略、嵌套目录首次访问延迟发现、符号链接技能或 Claude 插件自动执行。嵌套技能可显式加入 `skills` 路径。
