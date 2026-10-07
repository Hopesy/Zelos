# 插件页改版（2026-09-30）

专家页只保留代码开发、产品设计、数据分析、内容创作、研究整理、办公协作 6 个场景，不再展示专家团、精选场景和虚构专家目录。每个场景可搜索、选择示例目标并创建任务；缺少模型配置时进入模型设置。

技能页分为发现技能和我的技能。9 项发现目录来自当前 ChatGPT 会话提供的技能元数据；支持导入包含 SKILL.md 的完整文件夹、创建原生技能、查看文件、启停与卸载。原有自定义技能继续显示。

连接器页分为发现连接器和我的连接器。8 项公开记录由 Plugin Management 的目录查询取得，原始名称、描述和 ID 留存在 `src/catalog/chatgpt-source.json`，不保存账号安装状态。配置接入现有 MCP 服务，包括 HTTP/SSE、桌面 stdio、测试连接、真实工具列表、启停和删除。

## 同步范围与来源

本次浏览器读取工具因 `codex app-server` 路径缺失而启动失败，未能读取用户已打开的 ChatGPT 页面。因此这次实现采用可访问的目录与技能元数据，不是对该页面的逐项视觉复刻，也没有迁移技能文件、登录状态、密钥或账号授权。目录为日期快照，不是后台持续同步。

- [ChatGPT 技能与插件说明](https://learn.chatgpt.com/docs/skills-and-plugins)
- [技能文件格式](https://learn.chatgpt.com/docs/build-skills)
- [技能迁移与连接授权边界](https://learn.chatgpt.com/docs/enterprise/skills)
- GitHub 地址来自 [GitHub 官方 MCP 配置示例](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/mcp)。
- Context7 地址来自 [官方客户端配置](https://context7.com/docs/resources/all-clients)。
- Hugging Face 地址来自 [官方 MCP 工具文档](https://huggingface.co/docs/chat-ui/configuration/mcp-tools)。
- OpenAI 文档地址来自 [官方文档 MCP 说明](https://developers.openai.com/learn/docs-mcp)。

其余连接器不预填推测的服务地址，需用户提供可用 MCP 服务。Zelos 尚未接入 OAuth；公开目录展示不代表连接已经可用。依赖 ChatGPT 宿主工具的技能也不会因为导入元数据而自动获得对应执行能力。

## 验收方式

- `web`: `npm run build`，`npm test`。
- `server`: `node --test --test-concurrency=1 test/skill-packages.test.mjs test/mcp.test.mjs`。
- `server/test/plugins-ui-server.mjs` 创建临时数据库、验收账号和本地 MCP，未接触用户数据或调用付费模型。
- Electron 离屏界面验收覆盖场景筛选、技能创建/导入/启停/刷新持久化/卸载、旧技能保留、MCP 预填/保存/连接测试/3 个真实工具/启停/筛选、深色与 390px 窄窗口。
- 验收时发现并修复无请求体的 DELETE 错带 JSON Content-Type 导致技能卸载失败；新增 `api-request.test.mjs` 回归检查，文件上传及自定义请求头行为也得到覆盖。

构建成功，29 项前端测试及 16 项技能/MCP 后端测试通过。界面验收无控制台错误，结果见 `checks.json`，同目录 PNG 为实际界面截图。
