# Pi 插件工作区协议 v1

本协议由 Zelos 宿主提供，插件通过 Pi 公开 `pi.events` 通信。Agent 主循环、工具、命令、MCP 和资源加载沿用 Pi。完整实施安排见 [实施计划](../exec-plans/completed/2026-10-31-plugin-workspace.md)。

## 1. 插件请求和回执

在 Pi 的 `session_start`、命令或工具回调中向 `zelos.workspace.request` 发送 JSON，并监听 `zelos.workspace.response`。每次独立请求使用新的 `requestId`，重试使用原 ID 和原内容。宿主绑定来源扩展、任务、运行和 generation。

```ts
pi.events.emit('zelos.workspace.request', {
  version: 1,
  requestId: crypto.randomUUID(),
  action: 'register',
  viewId: 'review',
  title: '图纸复核',
  renderer: 'html',
  instance: 'resource',
});
```

请求由实际调用上下文确定插件来源。声明通常放在 `session_start`；重载后重新声明。调用链之外的顶层或无所属扩展的总线回调会收到错误回执。事件总线调用自身为通知型；等待结果通过 `requestId` 关联响应。

| action | 字段 | 行为 |
| --- | --- | --- |
| `capabilities` | version、requestId | 返回 renderer、页面动作、当前 task/run/generation |
| `register` | viewId、title、renderer，optional instance/resource | 注册或替换本扩展视图；返回 viewKey |
| `reveal` | viewId，optional resource/timing | 校验资源并持久记录展示请求 |
| `unregister` | viewId | 移除当前扩展的视图与活动入口 |

`instance` 为 `resource`（默认，按资源去重）或 `singleton`（复用同一标签并更新资源）。标题上限 120 字符，标识上限 128 字符。请求序列化后的 JSON 最多 32768 个字符；会话最多 64 个视图声明，每轮最多 2048 个请求回执，前端最多接受 30 个工作区标签。

回执包含 `version/requestId/owner/status`。`status` 为 `accepted/queued/error`，错误包含有界 `error`。展示回执中 `presentation: 'requested'` 表示宿主已接受展示意图；服务调用也可取得这个回执。最终交付阶段等待中的请求返回 `queued`。页面实际可见性由当前 Web/桌面工作区决定。

同来源重复 ID 和相同内容复用回执；相同 ID 与不同内容返回错误。文件读写和其他业务操作仍通过已有工具或用户接口完成。

## 2. Renderer 与资源

| renderer | resource | 宿主行为 |
| --- | --- | --- |
| `file` | `{fileId}` | 复用 Office、PDF、图片、媒体、Markdown、代码等成果预览 |
| `html` | `{fileId}` | 展示 HTML 成果；使用授权 ticket 和 sandbox；可提交待确认草稿 |
| `project` | `{}` | 当前任务的工作空间网页预览 |
| `diff` | `{changeId}` | 当前任务 `file_change` 事件中的变更及检查点入口 |
| `subtasks` | `{}` | 当前任务的子任务概览与问题处理 |
| `subtask` | `{taskId}` | 经父子关系校验的子任务完整对话 |
| `native-browser` | `{pageId}` | 经任务归属校验的 Electron 原生页面；桌面执行器提供 browser 能力时可用 |

文件 ID 应先由标准写入/发布工具登记。文件校验共用 `present_files` 的规则：本任务成果，或本项目已经核验的子任务成果版本。文件和项目 ticket 继续经过现有授权接口。

宿主自身还提供助手主会话的浏览器入口，复用现有 Assistant 浏览器和人工接管租约。该入口按会话能力显示；插件 v1 renderer 列表以 `capabilities` 回执为准。

桌面任务的 `browser` 工具复用 Pi 原生调用管线。插件工具可通过 `ExtensionToolContext.executeTool('browser', args)` 操作当前任务页面，再以 `native-browser` 声明并展示返回的 `pageId`。页面归属由任务和设备执行上下文确定。插件视图卸载会撤下呈现；任务持有的页面可从浏览器入口继续使用，关闭页面、删除任务、撤销设备/目录或退出桌面时回收。完整动作与接入合同见 [桌面浏览器](browser-workspace.md)。

## 3. 展示时机与恢复

`reveal.timing`：

- `immediate`：显式展示请求，立即选择对应视图，沿用现有网页启动语义。
- `delivery`：等待当前 run 的 final 文本或完成事件，再展示一个主视图；尊重用户手动选择与固定状态。
- `passive`：刷新已打开的同资源视图元数据，保持当前焦点。

历史重放更新目录和资源描述，保持静默。旧 run、旧 generation、已移除声明以及重复请求被过滤。下一轮仍可继续使用普通成果和历史文件。

声明进入 `workspace_catalog`，展示意图进入 `workspace_present`，沿用任务 events 持久层。布局与标签按账号/任务存入现有 sessionStorage。目录版本变化或扩展卸载会清理所属活动视图；宿主子任务标签独立保留。关闭 HTML 标签销毁 iframe，隐藏时保持已加载页面。

视图目录随 Pi `AgentSession` 驻留。下一轮重新绑定当轮权限、取消信号和持久事件上下文，保留原声明；实际插件目录重载时更换 generation 并重新声明。跨轮迟到授权结果和旧 generation 的清理事件均有独立校验。

## 4. HTML 页面交互

插件通过标准工具把页面保存为 HTML 成果，再使用 `html` renderer。页面加载后宿主发送：

```js
{ type: 'zelos-workspace-ready', version: 1, nonce, actions: ['draft'] }
```

页面监听来自 `parent` 的消息，记录本次 nonce，然后发送：

```js
parent.postMessage({
  type: 'zelos-workspace-request', version: 1, nonce,
  requestId: crypto.randomUUID(), action: 'draft',
  text: '端子排复核完成，请继续汇总交付。',
}, '*');
```

宿主核对 iframe 窗口、nonce、可见性、协议、动作和大小。草稿上限 8000 字符，单个页面生命周期最多 128 个请求。收到有效请求后显示内容和“添加到输入框 / 忽略”；用户确认后追加到现有草稿，发送仍沿用正常输入操作。

页面收到 `zelos-workspace-response`，包含 version、nonce、requestId，以及 `pending/drafted/dismissed/error` 状态。每次导航生成新的 nonce；关闭页面清理待处理请求。sandbox 使用 `allow-scripts allow-downloads`，宿主登录会话、执行器和凭据继续由原有授权链管理。

## 5. 示例与开发验证

完整 Pi 扩展示例位于 `apps/server/examples/workspace-view/`，使用标准 `package.json` 的 `pi.extensions`。按现有插件安装流程加载此目录，在有已登记成果的任务中使用：

```text
/workspace-report <fileId>
/workspace-review <htmlFileId>
```

真实隔离 worker 测试：`apps/server/test/workspace-plugin.test.mjs`。浏览器界面夹具：`apps/web/tests/workspace-ui.html`。相关测试已经加入固定 Pi 与 Web 回归入口。

```powershell
pnpm run verify:pi
pnpm run test:pi
pnpm --filter @zelos/web test
pnpm --filter @zelos/web run build
```

协议资源上限、错误回执、来源绑定、取消、重载、交付时机、历史恢复、页面 nonce 和标签资源清理由行为测试覆盖。打包与真实业务验证记录见实施计划和 TODO 的交付状态。
