# 设计与专题索引

架构概览见 [architecture](../architecture.md)，工作状态见 [计划索引](../exec-plans/README.md)。以下专题复用并核对接入前有效资料，历史实测数字保留原有日期和版本范围。

| 主题 | 入口 |
|---|---|
| Agent、调度、上下文、恢复与交付 | [详细架构](agent-architecture.md)、[多 Agent 与 A2A](multi-agent.md)、[项目交付](project-output.md) |
| Zelos Agent 进化路线 | [技术调研与现场证据](agent-evolution.md)、[验收指标](agent-evolution.md#metrics)、[分阶段实施建议](agent-evolution.md#roadmap) |
| Pi 与 Hooks | [Pi 接入与升级](pi-integration.md)、[Hooks](hooks.md) |
| Skill、MCP、场景与能力资源 | [资源合同](resources.md)、[场景插件](scenario-plugins.md)、[能力拆分](desktop-capability-optimization.md) |
| 界面、浏览器、插件工作区 | [界面合同](interface.md)、[浏览器](browser-workspace.md)、[工作区协议](plugin-workspace-api.md) |
| 本机运行与存储 | [运行配置](operations.md)、[存储 v3](storage-layout.md)、[存储后续设计](storage-evolution.md)、[CLI](cli.md) |
| 图纸业务 | [CAD 读取](cad-mcp-migration.md)、[XDTrace 数字化](xdtrace-digitization-scene.md) |
| 共享文档能力 | [ReCAD / RePDF npm 包与 HTTP、stdio MCP](document-services-packages.md)、[实施计划 DOC-00–08](../exec-plans/active/platform-roadmap.md#共享文档能力实施计划) |
| 独立服务接入 | [XDTerminal / XDTrace：账号、模型、持久化、资源与文件合同](xdterminal-service-deployment.md)、[实施 TODO](../exec-plans/active/platform-roadmap.md#独立服务接入实施顺序) |
| 发布与服务部署 | [三级 CI 与服务端镜像发布](ci-release.md)、[打包](packaging.md)、[部署操作](service-deployment-runbook.md)、[镜像](container-profiles.md)、[隔离执行](sandbox.md) |
| 模块内维护的说明 | [前端视觉](../../apps/web/docs/VISUAL-SYSTEM.md)、[本机执行器](../../apps/web/docs/LOCAL-EXECUTOR.md)、[文档处理](../../apps/web/docs/DOCUMENTS.md)、[备份](../../apps/web/docs/BACKUP.md)、[Office 预览](../../apps/web/docs/OFFICE-PREVIEW.md) |

用户要求单独记录的内容按指定名称与路径维护，并在对应架构或计划中链接。未来设计明确说明待实施条件；任务进度集中维护在计划中。

[桌面、Pi 与插件演进](../histories/desktop-pi-evolution.md) 汇总历史取舍、失败原因和验证范围。
