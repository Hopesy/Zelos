# harness-run 现有项目接入

## 接续摘要

- 用户目标：在桌面的 Zelos 上实际使用 harness-run，形成简洁的文档和可接续记忆。
- 已完成：保存当前工作区的原文与引用附件，核对代码和最新验收记录，整理架构、design、活动计划、阶段计划和历史，更新入口与打包引用，注册项目 hook。
- 基线：`cb97e58ebb4574cdf2b5faf41e173b187f16e832` 加接入前未提交改动；基线清单位于 `.qa/harness-onboarding-20261103/baseline.json`。
- 资料保全：55 份原文/附件；旧 TODO 的 56 条未完成记录逐项映射。现行内容已整合，历史依据见对应 history 及 Git。
- 验证：Pi 1.4.0 / pi-code 1.5.2 合同检查、后端构建通过；契约及文档打包相关 17 项测试通过，包含在临时目录实际生成 ZIP 并检查现行文档与归档范围。
- 资料验收：51 份 Markdown 的 341 处链接及章节引用通过；原文哈希、TODO 去向、当前与归档召回、原有改动保全通过；Hooks 专题的重复章节标识已消除，记忆索引无警告。
- 项目 hook：`.codex/hooks.json` 已注册，重复检查为 unchanged；实际注册命令的 startup、去重和 resume 输入已验证。
- 后续宿主观察：当前会话目录为 skillhub；Zelos 新会话加载时按宿主信任状态核对自动 SessionStart 注入，配置/脚本实测与宿主自动触发分别记录。
- 下一动作：业务任务从 [桌面持续使用计划](../active/desktop-continuity.md) 接续；其他需求从 [平台路线](../active/platform-roadmap.md) 选择。

## 发现与处理

契约测试原先因 `docs/design/contracts/project-sources.schema.json` 缺失而失败。已使用仓库现有 `export-project-contracts.mjs` 从当前合同导出模式和示例，回归通过。固定机器消费目录保持为 `docs/design/contracts/`。

设计文档迁移后，部署 ZIP 收集现行 docs 并排除原始归档；离线包从现行存储专题读取内容，产物内的 `runtime/storage-layout.md` 入口保持稳定。少量发布和跨项目引用路径保留转向，架构沿用既有 `docs/architecture.md` 路径。

业务源码、Skill、运行数据及用户已有改动按接入前基线核对；普通开发、真实图纸和供应商调用由后续业务目标推进。接入证据与结论见 [history](../../histories/2026-11-03-harness-onboarding.md)。
