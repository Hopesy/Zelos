# harness-run 接入 Zelos

2026-11-03，按用户要求将 harness-run 2.3.0 用于桌面 Zelos。此次整理以 `cb97e58` 加现有工作区改动为依据。

## 资料与接续

- 首次接入核对了原 docs、入口、消费者与附件；随后按用户要求统一整合到标准文档，相关历史版本通过 Git 追溯。
- [架构](../architecture.md) 说明实际模块、依赖和数据流；[design](../design/README.md) 复用有效专题，保留来源及用户要求的独立文档职责。
- 将旧 TODO 的 56 条未完成记录按目标合并到 [桌面持续使用](../exec-plans/active/desktop-continuity.md) 和 [平台后续路线](../exec-plans/active/platform-roadmap.md)。已有实现、真实验收和修复后待复测分别记录。
- 2026-11-02 的 [实施](2026-11-02-desktop-implementation.md) 与 [图纸验收](2026-11-02-desktop-drawings.md) 保留详细证据。较早分析与失败教训归入 [桌面与 Pi 演进](desktop-pi-evolution.md)，历史版本按 Git 提交追溯。
- 缩短 AGENTS、README 和文档索引；项目长期规则完整保留在 [协作约定](../REPO_COLLAB_GUIDE.md)，现行规则集中维护。

## 实际问题与验证

接入前契约测试缺少 docs/design/contracts 文件，返回 ENOENT。调用已有导出脚本恢复 JSON Schema 和有效/无效示例，测试通过。发布脚本同步新的文档位置：部署 ZIP 包含 design、计划及契约，排除原始归档；离线包继续使用原产物入口。

- `pnpm run verify:pi`：通过，固定 Pi 1.4.0 与 pi-code 1.5.2 一致。
- `pnpm --filter @zelos/server run build`：通过；SQLite catalog 为 62 表。
- `pnpm --filter @zelos/server exec tsx scripts/export-project-contracts.mjs`：补回机器可读合同。
- 契约、部署包与离线包定向测试：17 项通过，0 失败、0 跳过。部署 ZIP 验证使用临时夹具，离线安装测试使用已有受控 Docker 命令夹具。
- 资料核验：55 份原始文件哈希一致，56 条旧 TODO 均有去向；51 份现行 Markdown、341 处链接及章节引用通过，原有业务改动和 Git 暂存状态保留。
- 原 Hooks 专题中四组重复小标题造成 `duplicate-section-id`；给 16 个标题补充机制名称后，记忆索引警告清零。查询“17 出口 主任务”首条定位当前桌面计划；归档默认排除，显式查询与展开保留来源标识。
- 原始快照、有效链接、TODO 去向、当前/归档召回和原有工作区改动的最终核验保存在 `.qa/harness-onboarding-20261103/verification.json`；测试输出在同目录 `regression.log`。

## Hook 状态与后续

Codex 配置写入项目 `.codex/hooks.json`，重复核对为 unchanged。注册的 Windows 命令已通过 startup、重复 startup 去重、resume 场景，输出指向 Zelos 和 AGENTS。调用使用隔离缓存保存投递元数据。

当前对话位于 skillhub，注册检查如实返回 `outside-project`。Zelos 新会话的宿主信任及自动注入待实际事件确认；本轮未修改用户级宿主配置。结果保存在 `.qa/harness-onboarding-20261103/hooks.json`。

后续从 [计划索引](../exec-plans/README.md) 进入当前目标。当前接入范围及验证版本见 [完成计划](../exec-plans/completed/2026-11-03-harness-onboarding.md)。

## 2026-11-04：统一文档体系与实际复验

按用户最新决定，使用一套文档：架构总览和 design 保存现行结构与专题，活动计划保存 TODO、进度和接续，histories 保存交付结果及失败教训。旧资料中的有效要求已合并；清理旧入口、重复原文及迁移归档，历史版本通过 Git 追溯。

本轮迁移 10 个正文或附件，清理 4 个旧入口或合并文件、56 个旧归档文件。核对当前任务及最近用户约束，保留同期业务改动和 Git 暂存状态。

实际导出项目契约到 design/contracts；契约、部署包与离线包定向测试 17 项通过。修复测试中模板字符串仍读取旧路径的问题，并核对 URL 目录末尾斜杠。

项目实际注册命令的 startup、重复 startup、resume、compact、clear、fork、其他项目隔离共 7 个用例通过；两跳记忆读取和重复注册通过。当前会话目录为 skillhub，以上证据来自注册命令的实际执行；其他项目新会话的宿主自动触发仍按实际 SessionStart 事件确认。

汇总与日志见 [本轮证据](../../.qa/harness-docs-20261104/summary.json)。skill 源码及 Codex、Claude 安装副本同步到 2.4.1。后续沿现行活动计划继续，重要用户修正直接更新对应约束和下一动作。

## 2026-11-04 下午：使用后复盘

用户已确认双服务账号与现有 HTTP 文件传输；平台计划记录 SVC-01/02 已验证、下一项 SVC-03，桌面计划顶部已链接该最新方向。Codex 原生加载接口已确认项目 hook 启用且受信；真实会话可见短导航注入，最近一条为北京时间 15:29:39，去重账本记录 compact。注册命令 7 个事件用例及两跳读取通过。详见[使用后复盘证据](../../.qa/harness-review-20261104/summary.json)。

本轮 harness-run 2.4.2 修复普通重名标题导致章节遗漏的问题；源文件与安装副本已同步。现行专题、活动计划与固定契约路径继续沿用，正在开发的业务事项按各自计划接续。
