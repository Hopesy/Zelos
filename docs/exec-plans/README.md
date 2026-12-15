# 计划与接续

| 目标 | 状态 / 下一动作 | 计划 |
|---|---|---|
| ReCAD/RePDF 与三项目默认本地 API、Agent 完整接入 | 2026-11-26 第二轮整改收口：F01—F07 全部代码修复、重打包与非替代整体验收通过（总门禁 `65/71` 通过、`0` 失败、`0` 缺项）；`A01` 公共 npm 发布、`A09` 容器运行时与 `A06` 外部云 A2A 保持 `pending_external`。 | [DOC-11 第16.10节](active/2026-11-25-document-local-api.md#doc11-round2-verification-20261126) |
| 独立服务部署与三项目 A2A 接入（当前主线） | 2026-11-19 用户确认本机 Docker Desktop；最新版本部署与双账号/新增 XDTag 账号验收，随后 XDTerminal → XDTrace → XDTag | [本轮部署与接入](active/platform-roadmap.md#本轮本机部署与三项目接入) |
| 磁盘预算与自动回收优先，吸收 Codex/Grok 沙箱设计 | 2026-11-19完成DISK本机收尾、SBX-01合同，以及PSEC PowerShell/搜索/Skill/stdio MCP和helper租约切片；最终组合17项及源码三入口1项通过，接续其余插件/ConPTY/SBX-04，平台专项保留 | [platform-roadmap DISK/SBX](active/platform-roadmap.md#磁盘治理与沙箱演进实施顺序) |
| 桌面持续使用、插件生命周期与图纸自主验收 | 2026-11-07提交及清理交接已完成，等待用户清理后开启新任务；从D3剩余8组短接、外线/电缆及从零自主复测接续 | [desktop-continuity](active/desktop-continuity.md#清理后-todo新任务按序接续) |
| Pi 长任务优化、跨系统接入、存储与发布 | 专用账号/模型资源、独立MCP与对应安装/容器已有分版本验收；ACC-02原图质量与D6–D8沿桌面计划接续，详细项目状态沿平台表维护 | [platform-roadmap](active/platform-roadmap.md)、[共享文档能力 DOC-00–08](active/platform-roadmap.md#共享文档能力实施计划) |

阶段计划：[浏览器基础实施](completed/2026-11-01-browser-workspace.md)、[场景插件基础实施](completed/2026-11-01-scenario-plugins.md)、[插件工作区基础实施](completed/2026-10-31-plugin-workspace.md)。其余真实业务验收与后续增强在活动计划中接续。

[harness-run 接入](completed/2026-11-03-harness-onboarding.md) 记录本轮资料整理与验证；[技术债](tech-debt-tracker.md) 收录目标外已证实缺陷。历史决定与验证沿相关 history 追溯，当前状态统一在活动计划维护。
