# 视觉与目录调整验收

2026-09-27，本地 Edge 浏览器，桌面 1528×650 与手机 390×844。

## 已验证

- `server` / `web` 路径下开发启动、前后端构建成功；主开发环境继续运行。
- 前端 7 项、后端 92 项测试通过。
- 最新 Docker 镜像完成生产验收：PostgreSQL、静态网页、持久工作空间、PDF、OCR、
  搜索、通知、调度、重启持久化、加密备份与恢复通过。测试资源自动清理。
- 浏览器实际加载本地 `Zelos PingFang`；首页、侧边栏、账号与对话使用新标记。
- 独立 QA 环境完成真实 Pi SDK 工具执行，验证运行、失败恢复、完成后折叠，
  以及已有会话的文件差异展示。
- 结果 / 参数 / 变更可切换；End 键进入最后标签，选中与面板关联正确。
- Markdown 表格、代码、引用与成果卡片显示正常，代码复制显示“已复制”。
- 390px 下页面没有横向溢出，代码和表格在各自区域内滚动；输入框保持可用。
- 深色主题可读；减少动态效果模拟下工具展开 transition 为 0s、animation 为 none。
  检查后已恢复浅色与默认视口，取消模拟设置。
- 浏览器检查无控制台错误。

## 说明

UI 验收使用 `server/test/ui-server.mjs` 的独立临时数据与本地协议模型。
工具、存储和 Pi SDK 实际执行；这不是外部付费模型质量或网关连通性验收。
源字体来自用户提供目录；首屏 UI 子集总计 296,104 字节，完整字体按需补足。

## 截图

- [首页](visual-home.png)
- [运行中的 Agent](visual-agent-running.png)
- [工具文件差异](visual-tool-diff.png)
- [手机聊天](visual-chat-mobile.png)
- [手机工具详情](visual-tool-mobile.png)
- [深色聊天](visual-chat-dark.png)

设计规范见 [VISUAL-SYSTEM](../docs/VISUAL-SYSTEM.md)。
