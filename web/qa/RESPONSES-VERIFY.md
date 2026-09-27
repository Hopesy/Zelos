# Responses 接入与实际接口测试

日期：2026-09-27。服务根地址 `https://l0veyou.com/v1`，实际请求 `/responses`。

## 最新：真实任务与追问已跑通

直接通过项目 `/api/tasks` 创建任务，由实际任务队列、Pi 会话和文件工具执行，
不先调用 `/models/test`，没有使用模拟模型响应。测试使用同一网关和密钥。

- `openai/gpt-6-luna`：实际任务 `4043081e-4a54-4bab-863e-42d69712dd99`，
  两次 `/v1/responses` 请求均返回 502，工具调用 0 次。
- `deepseek/deepseek-v4.1-flash`：第一次任务已成功写入并回读文件，但在收尾时遇到 502。
- DeepSeek 使用项目默认的两次请求重试设置重新验收，任务
  `b50c1449-cf58-4b1a-aeb9-e2058348a6f6` 的初始执行及同会话追问均为 `completed`：
  先生成订单 Markdown，回读核验 200 + 240 + 150 = 590；再追问增加运费 10，
  读取原文件、修改并回读，核验总计 600。两轮均实际调用 `finish_task` 登记证据，
  并返回最终回复。验收程序另行读取下载成果核验内容和文件哈希。

成果：[初始文件](real-task/2026-09-27T07-21-45-690Z/initial.md)、
[追问修改后的文件](real-task/2026-09-27T07-21-45-690Z/follow-up.md)、
[成功任务的脱敏记录](real-task/2026-09-27T07-21-45-690Z/report.json)。
失败也保留：[GPT 任务](real-task/2026-09-27T07-18-48-440Z/report.json)、
[DeepSeek 首次任务](real-task/2026-09-27T07-19-36-808Z/report.json)。

这证明 Responses 下的真实工具执行、结果回传和会话追问能够工作；
网关仍间歇返回 502，本轮成功依赖了自动请求重试，不能据此认定服务稳定。
`--resume-once` 本轮没有触发，不把它计作实际恢复验收通过。
此测试临时指定 DeepSeek，没有修改 `server/.env` 中的 GPT 默认模型。

## 配置与实现

- 已将 `openai-responses` 加入服务端配置校验、默认环境配置与界面协议选项。
- 通过 Pi 原生 Responses 适配器实现流式文本、工具参数与工具结果回传。
- 本地 `server/.env` 保存服务端默认配置，模型为 `openai/gpt-6-luna`。
  密钥不写入源码、验收报告或 Git。个人模型设置仍优先于环境默认值。
- Responses 连接测试额度为 1024 输出 token（含推理）、90 秒超时；前端等待 95 秒。
  其他协议仍使用 64 token / 20 秒，保存配置不自动生成请求。
- 独立浏览器验收已验证 Responses 下拉选项、保存配置后重新打开及密钥输入清空。
  [配置截图](responses-settings.png) 来自独立 QA 账号；主开发环境使用本地默认配置。

## 前一轮外部网关实测

| 模型 ID | 简单流式请求 | 项目 / Pi 原生调用 |
| --- | --- | --- |
| `openai/gpt-6-luna` | 首次 45 秒超时；随后返回 `OK`，约 48.4 秒 | 完整 Agent 任务失败，502；独立 Pi 连接检查同样 502 |
| `deepseek/deepseek-v4.1-flash` | 返回 `OK`，约 18.8 秒 | 项目连接测试返回 502，未进入后续成果验收 |
| `muse-spark-1.3` | 128 token 请求返回 incomplete，125 token 用于推理，无正文 | 增加至 1024 token 后，90 秒内未完成 |

对照 Pi 默认请求头、覆盖 User-Agent 以及精简 SDK 请求头仍出现 502。
其中一次为 Cloudflare 的源站 Bad Gateway 页面。最后一次独立原始 HTTP 请求也在
90 秒超时。因此前一轮没有通过完整 Agent 验收，不能仅凭模型列表或
HTTP 200 将任务标记为成功。最新的真实任务结果见本文开头，历史失败记录继续保留。

原始脱敏结果：[初次模型测试](RESPONSES-GATEWAY-TEST.json)、
[Muse 复测](RESPONSES-MUSE-TEST.json)、[Pi 连接测试](RESPONSES-NATIVE-TEST.json)、
[项目测试](RESPONSES-AGENT-TEST.json)、[最终直连复核](RESPONSES-RECHECK.json)。

## 本地回归

`npm run build` 通过，`npm test` 前端 7 项、后端 96 项通过。
新增 4 项（计数含父测试）使用本地 Responses SSE 协议服务器，但实际执行 Pi SDK：
模型保存与加密、`/responses` 连接、参数增量、写入与回读文件、工具 call_id 关联、
继续对话保留上下文、供应商错误与凭据脱敏。它们不等同于外部供应商验收通过。

## 重跑

`server/test/responses-probe.mjs`、`real-responses.verify.mjs` 与
`real-agent.verify.mjs` 均从 stdin 接收 JSON 凭据，不在命令行或日志展示密钥。
实际请求可能计费。完整验收使用临时数据库与合成订单 CSV，不发送用户资料；
只有文件金额为 200、240、150，合计 590 且已回读核验时才记录成功。

新增的小任务验收在 `server` 执行：

```powershell
node --env-file=.env test/real-task.verify.mjs
node --env-file=.env test/real-task.verify.mjs --model=deepseek/deepseek-v4.1-flash --resume-once
```

第一条使用已保存的默认配置，第二条仅为本次运行覆盖模型，网关、密钥和协议不变。
`--resume-once` 允许每阶段因 502/503/504/超时失败后通过项目恢复接口继续一次。
测试使用隔离数据库；成功或失败都会在 `web/qa/real-task/时间戳/` 留下脱敏报告，
已生成的文件也会保留。原 Office 完整验收同样改为直接提交任务，
只有显式传 `--check-connection` 时才先做连接测试。

协议参考：[OpenAI 流式 Responses](https://developers.openai.com/api/docs/guides/streaming-responses)、
[OpenAI 工具调用](https://developers.openai.com/api/docs/guides/function-calling)。
