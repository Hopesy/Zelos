# MCP 工具接入

2026-10-05 更新。使用 Pi 官方 `@earendil-works/pi-mcp@1.0.2`，Agent SDK 与 pi-tui 同步锁定 `1.0.2`；已移除旧的第三方 MCP 适配器。不改动上游源码，不增加独立部署服务。

## 使用

在 **设置 → MCP 工具** 或 **工具工作台 → MCP 工具** 添加服务：

1. 选择云端连接或本机执行。云端接受远程 Streamable HTTP(S) 服务；本机支持 Streamable HTTP 和 stdio，必须绑定已授权的本机工作空间。不支持旧版独立 SSE 端点。
2. 输入地址/启动程序、参数、请求头/环境变量。参数是 JSON 字符串数组，请求头/环境变量是 JSON 字符串对象。填写实际值，不支持命令取密、环境插值、URL 内嵌凭据或查询参数密钥。
3. 保存后点击“测试连接”，展开工具列表查看真实参数。成功后再启用。
4. 在匹配的工作空间发起任务。Agent 按需调用 `mcp_list → mcp_describe → mcp_call`，不把全部 schema 塞入初始上下文。

默认权限下，实际工具调用在消息流中确认，支持允许本次、总是允许和拒绝；完全访问沿用任务现有策略。本机执行器验证目录授权和宿主许可，不额外弹出桌面授权窗口。stdio 程序使用当前系统账号权限，工作目录不等于操作系统沙箱。工具描述中的“只读”不被当作授权依据。

编辑时默认保留原连接和凭据，勾选“更新连接参数”才整体替换。保存编辑会停用并清除旧工具目录，需要重新测试。未验证的配置不能启用。停用/删除立即阻止后续调用，关闭相关会话；已有外部副作用不能撤销。

## 执行与隔离

- NestJS 负责账号、配置、授权、工具路由与事件；模型和 Agent 循环仍在后端。
- `mcp-runtime.ts` 在执行位置启动独立 Node 进程，直接加载官方 `McpClient`、`StdioTransport`、`StreamableHttpTransport`。不创建辅助 AgentSession，不需要 TypeScript 运行时或工具元数据缓存。工具发现、协议协商、分页、进度通知和取消使用官方实现。
- 相同账号、服务版本、任务及运行 ID 复用一个客户端连接，保留浏览器等 MCP 的进程内状态。其他任务/运行使用独立进程、临时目录和配置。连接测试使用一次性进程。服务的 `tools/list_changed` 通知会使当前工具目录失效，下次调用重新获取。
- 进程只收到最少系统环境及对应 MCP 配置，不继承模型密钥、服务端环境凭据、设备令牌。不加载主机配置、不注册 sampling/elicitation、不启用 codemode 或自动认证。配置与请求头/环境变量使用项目现有 AES-GCM 加密存储。
- 本机 MCP 通过现有设备 WebSocket 执行，验证目录授权与消息流许可；云端不启动本机命令。凭据不进入模型上下文、API 列表或工具回执；返回文本会做已知凭据脱敏。
- 云端出站连接校验并固定 DNS 解析地址，拒绝内部网络、凭据 URL 和重定向。本机模式允许内网/localhost 服务。`NODE_ENV=test` 与 `ZELOS_TEST_ALLOW_LOOPBACK=true` 同时满足时才允许云端环回验收。
- 取消/超时和不确定的进程退出不会自动重试有副作用的调用。本机沿用持久化回执与重复调用 ID 校验。任务结束、配置变更、撤销设备/目录、进程退出均清理会话；空闲 10 分钟兜底关闭。进程隔离用于状态和凭据隔离，不声称等同容器沙箱。
- 文本结果最多保留 100,000 字符并显式标记截断，不给模型返回已经删除的临时结果路径。请求参数上限 128 KiB，结果总量上限 8 MiB，工具目录上限 500 个 / 1 MiB。
- 使用官方 `toLlmContent` 转换结果，保留文本和图片、展开内嵌资源、转换仅含 structuredContent 的响应，并保留 `isError`。网络中断或工具响应丢失不自动重放调用。
- 配置纳入管理员加密备份；恢复后停用并清空验证缓存，必须重新测试启用。旧备份缺少 MCP 表时按空配置兼容。

## 范围与限制

本轮实现工具发现、schema 查看/校验、工具调用、配置管理、聊天显示和权限流程。公开服务与请求头凭据可用。**OAuth 登录、MCP Apps 嵌入式页面、resources/prompts 独立入口、sampling/elicitation、跨任务共享连接暂未接入**；不将上游拥有的全部功能等同于 Zelos 已实现。

当前用真实 HTTP/stdio MCP 测试服务和独立桌面执行器验收；模型端使用确定性的协议 fixture 验证 Pi 循环，没有以收费模型或用户的第三方 MCP 账号代替测试。第三方服务的具体行为仍应使用对应服务再验收。

API：`GET/POST /api/mcp`、`PATCH/DELETE /api/mcp/:id`、`PATCH /api/mcp/:id/enabled`、`POST /api/mcp/:id/probe`。修改、删除、测试均带 `version`，避免旧页面覆盖新配置。API 仅返回地址/程序摘要、凭据键名和工具目录，不返回凭据内容。

实现入口：`apps/server/src/mcp.ts`、`mcp-schema.ts`、`mcp-runtime.ts`、`mcp-runner.mjs`；页面 `apps/web/src/components/McpSettings.vue`。测试 `apps/server/test/mcp.test.mjs`、`apps/server/test/mcp-native.test.mjs`。旧版界面验收见 [记录](../qa/mcp-2026-09-29/README.md)，不代表此次升级的视觉验收。
