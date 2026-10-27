# 项目长期约定

## 仓库目录

- 应用源码统一放在 `apps/`：`apps/web` 为前端、`apps/server` 为后端、`apps/desktop` 为桌面端、`apps/cli` 为 CLI 入口。共享模块及执行环境统一放在 `packages/`，执行环境包为 `packages/execution-runtime/`。
- 工程脚本放在 `scripts/`，跨项目工具与交付测试放在 `tests/tooling/`，应用自身测试跟随应用；业务技能放在 `skills/`，项目文档放在 `docs/`，部署配置放在 `deploy/`。
- 使用根 `package.json` 固定的 pnpm 版本，通过 `pnpm-workspace.yaml` 管理 `apps/*` 与 `packages/*`，主工作区统一使用根 `pnpm-lock.yaml`。从根目录执行 `pnpm install --frozen-lockfile` 和开发、构建、打包、部署命令；通过 `pnpm --filter @zelos/<包名>` 选择项目。技能私有运行环境按各自合同维护独立依赖锁。
- 应用 Dockerfile、Compose、Caddy 与云端环境模板统一放在 `deploy/`；根目录保留 `.dockerignore` 和源码部署的 `.env.example`。Compose 命令统一携带 `--project-directory .`，保持根目录构建上下文、环境文件与项目名称；使用 `pnpm run deploy:source <Compose 参数>` 等入口。`packages/execution-runtime/` 和技能目录各自维护其运行环境 Dockerfile。
- 桌面构建缓存位于 `apps/desktop/.stage/`，发行产物位于根目录 `release/`。

## 部署目标与 XDTerminal 的关系

- Zelos 是独立的 Agent 执行平台。真实图纸测试通过、主要问题修复并验收后，将 Zelos 后端作为独立服务部署，供 XDTerminal 通过 A2A 调用。这是当前开发与测试的明确交付目标。
- Zelos 后端负责 Pi SDK 模型会话、项目配置和资源加载、工具执行、权限与 hooks、主子任务调度、消息协调、状态持久化、恢复及成果交付。
- 在端子排识别场景中，Zelos 负责原件预检、分类、按完整原图派发子任务、识别、交付核验和项目汇总。同一原始 PDF/DWG 的全部页与视图归属同一子任务。
- XDTerminal 负责工程项目、图纸库、原件与转换资产、识别任务提交、成果接收校验、人工审核、标准入库，以及后续现场采集比对和验收报告。
- Zelos 桌面端用于交互、调试与本机工具执行。面向 XDTerminal 的正式服务链路应支持独立运行：XDTerminal 调用 Zelos 后端，由服务端完成任务并提供状态与成果。

## 实际测试与验收重点

- 实际测试使用“图纸识别 → 完整识别”场景，以全程自主完成为验收目标：主 Agent 自动清点、筛选和分类项目图纸，自动派发子 Agent 并行识别，处理协作消息并汇总交付。
- 每个项目默认并行执行 4 个识别子 Agent；其余图纸自动排队并随空闲槽位接续。主 Agent 保留协调能力。
- 测试启动时配置好模型、项目目录和完全权限，运行中由 Agent 自行推进。人工选图、手动派发、代答业务问题或替 Agent 修正成果等介入，均须如实记录为自主流程验收中的问题。
- 围绕“真实图纸输入 → 主任务组织 → 子任务持续推进 → 识别成果核验 → 项目汇总 → XDTerminal 消费”验证完整流程。
- 重点记录端子排和端子行的检出情况、漏识别与重复识别、端子编号及连接字段准确率，并保留原图、评分分母、证据与待复核项。
- 重点验证子任务派发、问题答复、继续执行、失败恢复、交付和主任务汇总，确认任务能够持续推进。
- 打包、构建和自动化回归作为基础检查；真实识别效果与任务推进以实际运行记录和原图核对结果验收。
- 服务接入验收覆盖 A2A 提交、状态查询、问题答复、取消、成果下载，以及断线和重启后的状态衔接；核对交付格式与 XDTerminal 接收逻辑的兼容性。
- 分别记录已经实现、已经实际验收和仍待接入的内容。按用户安排推进 XDTerminal 仓库的接入改造。

## 本机 Docker 数据目录

- Docker 数据盘统一使用 `C:\Users\zhouh\AppData\Local\Docker\wsl\disk\docker_data.vhdx`。
- 从 Codex 启动或重启 Docker 后，核对实际磁盘路径及容器清单，确保使用常规目录中的同一份数据。Windows 应用目录重定向曾造成 Codex `LocalCache\Local\Docker` 下出现另一份数据盘。
- 发现目录分叉时，先清点两侧容器、镜像和数据卷，完成迁移与内容校验，再清理旧盘；同名业务数据需分别保留并注明来源。

## 参考文档

- 项目标准交付入口固定为 `deliverables/<主任务ID>/manifest.json`，由宿主从核验文件版本生成。JSON API、逐文件下载、标准 ZIP 和磁盘目录共享同一索引及 SHA256；单图结果目录默认 `deliverables/`，历史任务可沿用已存在目录。具体合同见 `docs/project-output.md`。

- `docs/architecture.md`：Agent 架构、主子任务及 A2A 交付合同。
- `docs/TODO.md`：开发与验收待办，包含 XDTerminal 接入事项。
- XDTerminal 仓库的 `docs/zelos-agent-integration.md`：业务侧接入与成果校验流程。

## 沟通约定

- 使用中文，直接说明结论、实际证据和下一步。
- 避免“不是 A 而是 B”句式；除用户明确关心相关边界外，避免以“不能／不等于／不把／不是／不能看作”等措辞限定边界。
