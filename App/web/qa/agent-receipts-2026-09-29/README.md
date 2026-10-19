# Agent 回执核对验收 · 2026-09-29

实现范围见 [设计与边界](../../docs/AGENT-RECEIPTS-2026-09-29.md)。

## 自动验证

- `server`: `npm test`，267 项，264 通过、0 失败、3 跳过，约 267.5 秒。跳过项需要 LibreOffice。原始输出：[server-tests.txt](server-tests.txt)。
- `web`: `npm test`，16 通过、0 失败。原始输出：[web-tests.txt](web-tests.txt)。
- `server`: `npm run build`，TypeScript 通过。
- `web`: `npm run build`，vue-tsc 与 Vite 通过。

新增回归文件 `server/test/task-receipts.test.mjs` 为 11 个子场景和 1 个父测试，使用隔离 PGlite、真实 Pi SDK、回环 SSE 模型及故障注入。覆盖任务权限、重复/冲突提交、过期回执、等待状态、分页、同参数跨 ID 重放保护、人工核对不授予许可、状态保存失败不登记 started、纯文字答复不能跳过核对，以及真实写入后丢回执、重启恢复不会再次写入。

## 浏览器验收

运行 `server/test/receipts-ui-server.mjs`，新建临时数据库、合成账号、两条会话和真实 Markdown 成果。用独立回环地址 127.0.0.2 避免覆盖日常应用登录 Cookie，没有配置模型服务。通过 computer-use 的 Edge 浏览器接口操作生产构建。

| 步骤 | 结果 |
| --- | --- |
| 失败任务显示待核对卡片 | 显示 1 项待处理，工具名称、云端标记和调用参数可查 |
| 打开实际成果 | 右栏显示项目周报标题及三条正文 |
| 打开核对弹窗 | 两个结论均未选，保存禁用 |
| 仅选择“已完成” | 依据为空时仍禁止保存 |
| 填写实际核对依据并保存 | 记录保存，任务变为待处理，保留“继续执行”，没有自动完成 |
| 刷新页面、展开历史 | 人工确认结论与完整依据仍在 |
| 切换另一条对话 | 核对卡片、成果侧栏和原任务说明不残留 |

截图为隔离验收数据；没有操作用户实际任务。浏览器标签页与临时服务在验收后关闭。

清理 `C:\Users\zhouh\AppData\Local\Temp\zelos-receipts-ui-WnPbap` 时，自动审批策略拒绝删除命令，未提供具体理由；该临时数据库目录保留，进程已退出。

![核对弹窗](review-dialog.png)

![保存后仍需继续核验](resolved.png)
