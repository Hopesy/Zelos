# 下拉列表统一验收

主界面原有的 28 处系统原生下拉列表统一接入 `AppSelect`，模型设置的 3 处 `SettingsSelect` 也复用同一组件。菜单样式集中在 `src/menus.css`，覆盖选择列表、操作菜单和 Popover 的背景、边框、圆角、阴影及层级。

选择列表保留字符串/数字值、空值选项、动态选项、禁用状态与原生表单必填校验。弹层使用 Reka Portal 与碰撞避让，长列表限高滚动，长名称换行；选中项显示勾选标记。操作菜单不再被限制为小图标按钮的宽度。桌面离线连接窗口使用 Chromium 可自定义 select，保持相同的菜单外观。

## 验收

- 前端生产构建与 29 项现有回归测试通过。
- Electron 离屏测试使用隔离账号、临时数据库和独立浏览器配置，不改动真实用户数据。
- 验证数字类型不变、空值可重新选择、方向键跳过禁用项、Enter 确认、Escape 关闭和焦点回到触发按钮。
- 验证必填空值不能提交，选择后表单可提交且 FormData 保留真实值。
- 验证 45 项列表的滚动、End 键选到末项、窗口底部自动向上弹出、弹窗层级、操作菜单合理宽度。
- 验证真实模型页切换协议后 API 地址联动、MCP 执行位置切换后工作空间必填，覆盖深色模式及 390px 窗口。

结果见 `checks.json`。截图包含 [模型协议](model-protocol.png)、[MCP 深色窄窗口](mcp-select-mobile-dark.png)、[长列表](long-list-light.png)、[弹窗中的列表](dialog-select.png) 和 [操作菜单](action-menu.png)。

## 重跑

1. 在 `web` 运行 `npm run build`，并启动 `npm run dev`（5173 端口）。
2. 在 `server` 运行 `node test/plugins-ui-server.mjs`，将输出保存为日志；这是隔离的临时账号服务。
3. 在仓库根目录运行 `node_modules/electron/dist/electron.exe web/tests/dropdowns-ui.cjs <日志绝对路径>`。启动时清除 `ELECTRON_RUN_AS_NODE`；Windows 上可用隐藏进程运行。
4. 完成后向日志中的 `controlUrl + '/__stop'` 发送 POST，测试服务会关闭并清理其临时数据库。

`fixtures/` 是组件边界情况的验收页面，不属于生产路由；真实业务页面加载的是生产构建。
