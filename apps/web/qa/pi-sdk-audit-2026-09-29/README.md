# Pi 机制审查证据

原始报告：[第二轮机制审查](../../docs/PI-SDK-MECHANISMS-2026-09-29.md)。后续代码实现见 [执行与恢复第一批实现](../../docs/AGENT-RELIABILITY-2026-09-29.md)。两阶段都未调用真实模型供应商、打包或提交。

## 文件

- `observations.json`：8 个可重跑的诊断场景，含复现条件和实际观测。诊断成功运行不等于缺陷已经修复。
- `observations-current.json`：修复后重新执行相同诊断的结果；保留上述原始文件，不覆盖修复前证据。
- `implementation-regression.txt`：本次完整服务端回归输出，使用当前安装的 SDK 和隔离测试夹具。
- `implementation-focused.txt`：最终代码的执行/持久化/压缩定向回归输出。
- `source-parity.json`：发布包 source map 原始源码与下载源码的 SHA-256 对比，只归一化换行。31 个关键文件，20 个一致、11 个不同；不是全仓库一致性结论。
- `regression.txt`：5 个既有测试文件，81 项通过，0 失败、0 跳过，约 50 秒。
- `article-contracts.json`：[第三轮文章交叉核查](../../docs/PI-ARTICLE-CROSSCHECK-2026-09-29.md)新增的 10 个安装包合同诊断，断言全部通过；没有模型网络或业务数据库调用，未重跑上述 81 项回归。

## 重跑

在 Zelos 根目录执行；无需 `.env`，诊断脚本使用自己的临时数据目录、测试密钥和回环模拟模型。

```powershell
npm --prefix server run build
node server/test/pi-sdk-mechanisms.probe.mjs
node server/test/pi-article-contracts.probe.mjs
```

2026-10-14 清理说明：固定写入本目录的源码快照对比生成器已删除，`source-parity.json` 保留为当时的结果；需要重新对比时应针对当前 SDK 与源码重新核对，不能覆盖历史报告。

既有设备测试必须在 `server` 目录运行，因为执行器路径使用相对 `dist/executor/worker.js`：

```powershell
Push-Location server
node --test --test-concurrency=1 test/pi-tool-contract.test.mjs test/pi-tool-pipeline.test.mjs test/agent.test.mjs test/local-executor.test.mjs test/device-execution.test.mjs
Pop-Location
```

本轮首次从根目录启动既有测试，设备夹具因相对路径不正确超时；停止该次测试后，从正确目录完整重跑，得到上面的 81/81 结果。超时不作为产品缺陷计入报告。

## 修复前诊断（历史）

| ID | 观测 | 证据性质 |
| --- | --- | --- |
| output-length | 不完整文字被标记 completed | 实际应用、Pi、模拟 SSE 模型 |
| truncated-tool-guard | 截断工具不执行：0 文件、0 写入回执 | 正向对照；随后正常文字响应使任务完成 |
| cloud-ask-write-batch | 等待用户的任务仍在 question 事件之后写入文件 | 实际应用；没有注入故障 |
| cloud-finish-write-batch | completed，但新成果未进入 verifiedFiles | 实际应用；给成果登记注入 180ms 延迟 |
| receipt-persistence-window | completed 回执写失败被记为 failed，同调用 ID 副作用执行两次 | 真实包装器，模拟持久层故障和工具副作用计数 |
| steer-persistence-window | 事务回滚，队列仍保留 1 条输入 | 真实服务方法，模拟 Pi 队列与事务失败 |
| state-save-chain | 调用保存两次，数据库只被调用一次 | 真实保存链，首次写入注入失败 |
| first-user-native-persistence | 内存已有首条用户消息，JSONL 仍不存在 | 直接使用安装的 Pi SessionManager；未涉及业务数据库 |

这些坏结果已迁移为期望安全行为的正式回归测试。诊断脚本继续保留为观察工具，最新结果单独存储。

## 第一批代码修复验证

- 最终完整服务端 `npm test`：**252 项通过，0 失败，3 项跳过**，共 255 项，约 277 秒。跳过的是缺少 LibreOffice 引擎的转换、边界和 Office 预览集成用例；没有将它们算作通过。
- 最终执行/持久化/压缩与完整应用定向回归：`implementation-focused.txt`，**45 项通过，0 失败、0 跳过**。
- 前端 `npm test`：**16 项通过，0 失败、0 跳过**；`npm run build` 的 Vue 类型检查与 Vite 构建通过。
- 修复前 8 个诊断场景重新运行；源码版本仍为已安装的 Pi 0.87.1。对照见下表。

| 场景 | 修复前 | 当前 |
| --- | --- | --- |
| length 文字答复 | completed | blocked，保留不完整正文 |
| ask_user → write_file | 等待中仍产生文件 | waiting，0 文件 |
| finish_task → write_file | completed，漏核验新文件 | blocked，旧核验失效 |
| 成功后完成回执保存失败 | failed，可重复执行，副作用 2 次 | started，停止并拒绝重放，副作用 1 次 |
| steer 事务回滚 | Pi 队列残留 1 条 | 未向 Pi 投递，0 条 |
| 第一次状态写失败 | 后续保存不执行，数据库尝试 1 次 | 后续终态可写，数据库尝试 2 次 |
| 首条 user 后原生会话文件 | 不存在 | 安装包行为不变；宿主用持久输入记录和恢复核对补偿 |
| 截断的工具调用 | 不执行 | 继续保持不执行，0 文件/写入回执 |

命令（在 `server` 目录）：

```powershell
npm run build
node --test --test-concurrency=1 test/agent-reliability.test.mjs test/agent-durability.test.mjs test/agent.test.mjs test/integration.test.mjs
```

## 第三轮补充诊断

| ID | 已验证的原生机制 |
| --- | --- |
| compaction-custom-file-tracking | 结构化文件追踪只识别 read/write/edit，没有自动识别宿主自定义文档工具 |
| compaction-file-list-is-not-a-receipt | 文件列表从调用参数推断，失败调用的路径也可能被列为修改 |
| summary-tool-result-limit | 每条工具结果在摘要输入中只保留前 2000 个字符，尾部标记消失 |
| custom-state-and-hidden-message | 普通 custom 状态不进模型，custom_message 即使 display=false 仍进模型，details 不进 |
| context-edit-branch-scope | 编辑影响当前分支投影，保留原条目，编辑前分支仍看到原文 |
| compaction-history-versus-context | 历史原文保留但不在当前模型上下文，最近消息和系统检查点保留 |
| request-context-transform-boundaries | 普通 context 分离/恢复 system 且不修改原文；全量转换可移除 system 并报告错误 |
| extension-hook-failure-policy | tool_call 异常传播；tool_result 异常报告后继续 |
| steer-and-followup-scheduling | steer 在整批工具结束后消费，followUp 在自然停止后消费 |
| context-file-precedence | 全局/祖先顺序和同目录 override 优先级，不累加同目录所有候选文件 |
