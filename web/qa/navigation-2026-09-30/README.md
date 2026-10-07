# 导航与历史聊天搜索验收

2026-09-30，生产构建，Electron 隔离窗口，1280 × 900 与 390 × 844。
使用 `server/test/navigation-ui-server.mjs` 的临时数据库、测试账号和真实 API；没有调用模型或读取用户账号数据。

- 侧栏插件入口显示“插件”和拼图图标，原有专家、技能、连接器页面仍可访问。
- 顶部通知位于历史搜索左侧；版本号位于底部原通知位置。
- 更多菜单仅保留工具工作台和灵感；四个已移除入口的旧路由返回首页。
- 历史搜索默认选择聊天记录，匹配标题与消息正文；夹具同时包含用户和助手正文。
- 26 条正文命中按 20 + 6 分页；同关键词的项目与其他账号私密聊天不混入聊天结果。
- 搜索结果支持键盘回车打开，空结果正常；全局搜索入口仍默认选择全部。
- 通知向下展开，全部已读会消除角标，点击通知跳转到对应任务。
- 窄窗口搜索会收起侧栏，通知浮层不越出视口；无横向溢出、浏览器控制台错误。

构建与回归：`web` 的 `npm run build`、`npm test`（28 项）和 `server` 的 `node --test test/activity.test.mjs`（8 项）通过。

界面截图：

- [侧栏](sidebar.png)、[深色侧栏](sidebar-dark.png)、[窄窗口侧栏](sidebar-mobile.png)
- [更多菜单](more.png)、[历史聊天检索](history-search.png)、[窄窗口搜索](search-mobile.png)
- [通知](notifications.png)、[窄窗口通知](notifications-mobile.png)
- [交互检查结果](checks.json)
