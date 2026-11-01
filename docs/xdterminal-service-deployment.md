# Zelos 独立服务与 XDTerminal 切换方案

2026-10-29 实施进展：HTTPS 离线包已在本机 Docker 启动，XDTerminal 已切换到 `https://localhost:8443`。computer use 单图实测已完成识别和成果接收：8 排、226 行，端子编号 226/226、连接字段抽样 22/22；保留 38 条业务复核项。11 项接入回归通过。浏览器 Excel 下载因另行进行的 SDMS 切库后数据库连接中断而待复测。部署参数、回归与实际结果见 [容器 HTTPS 联调记录](xdterminal-container-acceptance.md)。下文保留最初研究基线。

研究日期：2026-10-27。源码基线：Zelos `1bcf1ca`、XDTerminal `0115ead`。本轮完成源码核对、协议回归和本机 Compose 合并配置校验；容器服务启动、真实图纸验收及 Linux 迁移在实施阶段执行。

用户已选择：**先在本机 Docker 完成独立服务联调，再部署 Linux。**

## 1. 建议采用的交付方式

以独立常驻 Zelos 服务提供 A2A 接口。XDTerminal 管理工程项目、原件和转换资产、成果接收、人工审核与标准入库；Zelos 管理模型会话、原图预检、识别子任务、执行状态、核验和项目交付。

本机首轮采用单个 Zelos 应用写入进程、PostgreSQL 17 和独立数据卷。应用与隔离工具容器共用 `zelos-app` 镜像，通过不同入口运行。CAD/PDF 转换继续由 XDTerminal 资产链路提供；Zelos 接收图像和项目指令执行识别。账号、模型和凭证可通过管理页面及 API 配置，业务运行通过 A2A 完成。详见 [镜像配置](container-profiles.md)。

```mermaid
flowchart LR
  XD[XDTerminal<br/>当前 Windows 服务 127.0.0.1:8070] -->|A2A / 文件上传| API[Zelos app<br/>127.0.0.1:3110]
  API --> DB[(PostgreSQL 17)]
  API --> DATA[(任务、文件与会话数据卷)]
  API --> WORK[执行容器<br/>同一 zelos-app 镜像]
  WORK --> DATA
  API -->|任务状态、问题、版本化成果| XD
```

首轮接入保留 XDTerminal CLI 已验证的业务职责：业务侧准备图像、核验和保存成果，Zelos 按合同返回结果。当前单图 A2A worker 仍提交原件并选择 drawings 场景，迁移到 core 时须改为提交转换图像与调用方指令。以下原件项目模式作为后续可选能力，所需 CAD/PDF 工具另行配置。

## 2. 当前已有的基础

| 能力 | 源码核对结果 | 入口 |
| --- | --- | --- |
| 独立后端与持久化 | 已有应用镜像、PostgreSQL、数据卷、健康检查与启动依赖 | `deploy/Dockerfile`、`deploy/compose.yaml` |
| Linux 部署 | 已有固定摘要镜像、Caddy HTTPS、rootless/runsc 配置和执行 broker 叠加配置 | `deploy/compose.cloud.yml`、`deploy/compose.cloud.isolated.yml` |
| A2A | 已有上传、提交、查询、取消、答复、订阅、账号凭证与请求去重 | `apps/server/src/a2a-service.ts`、`a2a-api.ts` |
| 项目任务 | 已支持 `executionMode=project`、完整原图清单、子任务及 `rerunProject` 定向补跑 | `a2a-contract.ts`、`project-sources.ts`、`project-runs.ts` |
| 项目交付 | 已提供 `zelos.project-output.v1`、逐文件版本/哈希及 ZIP | `project-contracts.ts`、`project-output.ts` |
| XDTerminal 连接设置 | 已有地址、加密凭证、模型、并发数、测试连接 | `DrawingAgentSettings.vue`、`drawing-agent-settings.mjs` |
| XDTerminal 远端执行 | 已有持久化提交日志、去重、轮询、答复、取消、下载和本地校验 | `zelos-client.mjs`、`zelos-drawing-worker.mjs`、`zelos-delivery.mjs` |
| 新旧执行器共存 | 新批次使用当前设置，历史批次及重试沿用记录的执行器 | `configured-worker.mjs` |

XDTerminal 设置中的两种 Zelos 用法对应不同字段：

| 方式 | `drawingExecutor` | 本机模型客户端 |
| --- | --- | --- |
| 本机 Zelos CLI | `local` | `localModelClient=zelos`，随本机 provider 配置使用 |
| Zelos A2A 服务 | `zelos` | 使用服务连接及服务端账号模型配置 |

## 3. 本机 Docker 部署准备

### 当前环境

- Docker context 为 `desktop-linux`，Docker Engine `29.8.2`，Compose `5.6.0`。
- Docker 分配 18 个逻辑 CPU、约 7.5 GiB 内存，已登记 `runc`；当前环境采用 Docker Desktop 默认隔离方式。
- 清点时 `docker ps -a` 为空；已有 `zelos-migration-check:local` 应用镜像和 `zelos-runtime-deps-migration-check:local` 依赖阶段镜像。
- 默认 `zelos-app:0.1.0` 已改为 core 构建目标。Python、LibreOffice、Chromium、PDF/CAD 及原生 CAD 转换器由可选 `zelos-app:0.1.0-full` 提供；服务与工具容器同步选择同一个 core/full 镜像。
- 当前 XDTerminal 在 Windows 的 `127.0.0.1:8070` 监听。Zelos 首轮使用 `127.0.0.1:3110`，与开发/桌面默认 3100 分开。

### 待实施的部署配置

复用 `deploy/compose.yaml`，新增本机叠加文件 `deploy/compose.local.yml`，将以下配置固定在专用 Compose 项目 `zelos-xdterminal-lab`：

```yaml
services:
  app:
    ports: !override
      - "127.0.0.1:3110:3100"
    environment:
      ZELOS_SANDBOX_RUNTIME: runc
      CLOUD_ENVIRONMENT_CAPACITY: ${CLOUD_ENVIRONMENT_CAPACITY:-5}
```

独立环境文件放在仓库外，真实密码与加密密钥单独保存。配置取值：

| 配置 | 首轮值 / 处理方式 |
| --- | --- |
| `POSTGRES_PASSWORD` | 新生成的随机密码 |
| `ENCRYPTION_KEY` | 新生成的 32 字节 Base64 密钥，后续升级沿用 |
| `DOCKER_SOCKET` / `DOCKER_GID` | `/var/run/docker.sock` / `0`，启动后验证应用用户访问与工作卷定位 |
| `WEB_ORIGINS` | `http://127.0.0.1:3110` |
| `A2A_PUBLIC_URL` | `http://127.0.0.1:3110` |
| `SANDBOX_IMAGE` | `zelos-app:0.1.0`，通过 `pnpm run sandbox:build` 构建 |
| `ALLOW_REGISTRATION` | `false`；在本机受控入口初始化首个服务账号 |
| `AGENT_CONCURRENCY` | 首轮 `1`，单图稳定后调整为 `4` |
| `CLOUD_ENVIRONMENT_CAPACITY` | 首轮 `2`；四个子任务加主任务的压测起点为 `5` |

代码中子任务上限为 4，调度器另保留一个主协调槽位；运行环境容量另行计数并回收空闲环境。四路验收同时观察排队、内存与工具容器峰值，必要时调整 Docker 内存。XDTerminal 的连接并发数表示远端 Job 观察/提交并发，切成项目后应重新定义为项目提交容量，子任务并行继续由 Zelos 调度。

上述叠加配置已在 `.qa/service-deployment-research/` 使用占位凭证完成 `docker compose config --quiet` 校验。合并结果包含单 app、单 db、回环 3110 端口和两个独立命名数据卷。正式环境使用新凭证。

实施命令顺序如下；`deploy/compose.local.yml` 和真实环境文件准备好后执行：

```powershell
# 从 Zelos 仓库根目录执行；按实际位置设置环境文件。
$localServiceEnv = 'C:\secure\zelos\local.env'
pnpm run sandbox:build
docker compose --project-directory . --env-file $localServiceEnv -p zelos-xdterminal-lab -f deploy/compose.yaml -f deploy/compose.local.yml config --quiet
docker compose --project-directory . --env-file $localServiceEnv -p zelos-xdterminal-lab -f deploy/compose.yaml -f deploy/compose.local.yml up -d --build
docker compose --project-directory . --env-file $localServiceEnv -p zelos-xdterminal-lab -f deploy/compose.yaml -f deploy/compose.local.yml ps
```

启动后检查 `/api/health` 的 imageProfile、账号登录、模型配置、Docker socket、执行镜像、工作卷及文件/命令调用；图纸转换通过 XDTerminal 资产或显式外部工具验证。为 XDTerminal 创建专用账号和 A2A 凭证；无人值守识别使用已授权的 `full` 权限，并记录账号、模型、Skill 版本与镜像身份。

沿用项目 Docker 数据盘约定。实施时如启动或重启 Docker，应核对 `C:\Users\zhouh\AppData\Local\Docker\wsl\disk\docker_data.vhdx` 及容器清单。本次调查使用已运行的 Docker daemon。

### 后续 XDTerminal 也进入 Docker 时的地址

当前 Windows 调用方使用 `http://127.0.0.1:3110`。两边都容器化后，建议为两个应用配置共享业务网络与唯一别名，例如 `http://zelos:3100`；数据库保留各自内部网络。

Zelos 的 `A2A_PUBLIC_URL`、Agent Card 地址、返回文件 URL 和 XDTerminal 保存的服务 origin 必须一致且可达。当前客户端校验返回 URL 的同源性，网络地址变更要连同服务声明一起更新。配置 API 通过相同服务地址访问。网络调整应安排在在途任务结束后。

## 4. XDTerminal 的具体改造

XDTerminal 下列路径均相对于该仓库根目录。

| 优先级 | 改造 | 具体文件 / 行为 |
| --- | --- | --- |
| P0 | 按完整原图组织项目提交 | `apps/server/api/src/application/drawings/library-submissions.mjs` 当前按图页分组，每 20 页生成批次；新增按 `source_id` 聚合原件的项目提交，并保存每个原件对应的全部 `libraryPageId` |
| P0 | 原件与转换关系 | `application/drawings/imports.mjs`、`managed-worker.mjs` 保存原件、PDF 转换件、页序/layout 与哈希关系；完整 DWG/PDF 归属同一识别子任务 |
| P0 | A2A 项目请求 | `infrastructure/recognition/zelos-drawing-worker.mjs` 增加项目记录与 `executionMode: project`；保存稳定 messageId、原始请求、taskId/contextId、输入哈希及执行版本 |
| P0 | 版本化成果接收 | `zelos-delivery.mjs` 从 `metadata.projectOutput.manifestUrl` 读取清单，固定 version/revision，再按 fileId 下载并核对字节与 SHA256 |
| P0 | 多页业务归属 | `apps/server/recognition/src/xdterminal/drawing/remote_result.py` 与接收层按整份原件核验，使用明确页映射归入图纸库；原 DWG 与转换 PDF 分别保留源哈希 |
| P0 | 故障恢复与关联补跑 | `zelos-drawing-worker.mjs` 区分连接重试、执行中断和已终结任务；沿用 `rerunProject` / 关联运行合同保存新旧 taskId 和选定 sourceId |
| P0 | 文件与数量限制 | 对齐原件大小、成果下载大小和每次项目文件数；现有 XD 原件默认 200 MB、Zelos 上传默认 128 MB、XD 单成果下载限制 20 MiB、A2A fileIds 最多 100 |
| P0 | 切换与回退 | 复用 `configured-worker.mjs` 的历史执行器归属；默认设置只影响新提交；增设项目格式版本以区分现有 single 批次 |
| P1 | 进度与多问题展示 | 展示项目主任务、`metadata.children`、逐图状态和带 questionId/taskId 的问题；首轮保留 2 秒轮询及失败退避，随后补 SSE 与完整工具事件适配 |
| P1 | 配置名称与诊断 | 设置页“云端 Agent”调整为“Zelos 服务”，覆盖同机及远端部署；增加版本、场景、工具环境与交付合同探测 |

当前 `receiveDrawing()` 按 `artifact.name` 合并同名成果。项目中各子任务都可能交付 `terminal-result.json`，因此项目接收应使用清单里的 `sourceId/taskId/fileId/version`。当前 `remote_result.py` 会核对输入 PDF 的所有页码与哈希；迁移时保留这些检查，并将核验对象调整为完整原件或有明确来源映射的转换件。

### 项目提交示例

```json
{
  "jsonrpc": "2.0",
  "id": "request-1",
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "稳定保存的本次项目提交标识",
      "role": "ROLE_USER",
      "parts": [
        {"text": "清点全部原图，按原件并行识别，逐图核验后交付项目清单。"},
        {"data": {
          "type": "zelos.task.v1",
          "executionMode": "project",
          "scene": {"id": "drawings", "templateId": "recognize"},
          "fileIds": ["上传接口返回的原件UUID"],
          "batchId": "XDTerminal项目运行ID",
          "externalTaskId": "XDTerminal提交ID"
        }}
      ]
    },
    "configuration": {"returnImmediately": true, "historyLength": 0}
  }
}
```

使用 Bearer 服务凭证及 `A2A-Version: 1.0`。项目主任务交付标准清单；每张原图的业务 Schema 在逐图核验与接收阶段检查。现有 single 请求里的 `resultSchema` 只校验主任务自己的指定 JSON，项目请求应采用适合项目结果的约定。

建议持久化的关联链：

```text
XD projectId / submissionId / requestKey
  → Zelos origin / projectTaskId / contextId / messageId
  → sourceId（原件完整 SHA256）/ source asset / conversion / libraryPageIds
  → childTaskId / execution attempt
  → manifest version / revision / fileId / sha256
  → XD 接收版本 / 审核记录 / 标准版本
```

同一原件的多个页面关联到同一个远端识别子任务。相同哈希在多个业务记录中出现时，保留这些业务引用。超过现有文件数量上限的大项目按原件关联组拆成多个项目运行，并在 XD 业务项目下统一展示。

## 5. 恢复与业务效果的重点

### 客户端重启与服务端重启

- XDTerminal 连接中断或重启：现有持久化日志支持使用原 messageId/taskId 继续查询，已有回归覆盖响应丢失和观察者重启。
- Zelos 运行进程中断：当前 `task-attempts.ts` 对普通协调项目保留 `interrupted`；`a2a-service.ts` 投影为 `FAILED` 并附 `interrupted: true, retry: new-task`。已有回归确认这个行为。
- 当前已有 `rerunProject`：针对已登记的原图创建关联新运行，复用其余已核验成果；来源清单尚未形成的启动失败，需要独立的新尝试策略。

正式切换前增加恢复策略：回执明确且检查点完整的执行由宿主自动衔接；结果待确认的操作先核对回执。A2A 已发布终态的任务保留历史，通过关联新运行继续，并在 XD 项目界面展示完整链路。服务故障后自动恢复的实际行为应单独测试。

### 识别流程和成果兼容

本次比较了两仓库的 Skill 文件：`terminal-result.schema.json`、`layout.schema.json` 在统一换行后相同，`SKILL.md` 与 `export_results.py` 存在差异。XDTerminal 当前 CLI 路径还运行自身的阶段流水线、OCR 和检查点逻辑，Zelos 项目模式由主/子 Agent 按场景 Skill 推进。

上线样本使用相同原件、模型、思考配置、评分分母和已记录的 Skill 版本，比较检出率、字段准确率、漏项/重复、耗时、调用数与费用。业务成果接收分别保存 `executionStatus`、`deliveryStatus` 和 `reviewStatus`；按现有审核与标准发布流程处理。

## 6. 建议实施顺序与通过条件

| 阶段 | 工作 | 通过条件 |
| --- | --- | --- |
| A：独立服务 | 统一镜像构建、本机 Compose、数据卷、账号/模型/凭证、工具探针 | 独立后端完成一次实际文件工具任务；重建 app 后账号、任务、文件保持 |
| B：单图接通 | 复用现有 XD 服务设置与 single adapter，在独立测试项目提交 | 原件上传、进度、JSON/Excel/页图下载、哈希及业务字段回读通过 |
| C：项目适配 | 原件聚合、project 请求、版本清单接收、问题/取消及关联补跑 | 三页原件形成一个子任务；两份原件独立交付；同名文件归属准确；发布重试幂等 |
| D：自主验收 | 同一批真实图纸，逐步提高到四个识别槽位，注入断网和重启 | 自动排队接续、无重复执行/入库、完整成果及评分证据；人工介入如实记录 |
| E：切换默认 | 保存配置与备份，默认新任务改用 `drawingExecutor=zelos` | 新旧任务均可查询、取消、下载和审核；历史 CLI 任务沿用原会话与执行器 |
| F：Linux 迁移 | 固定镜像摘要、rootless/runsc、HTTPS、备份恢复、地址与凭证更新 | 同样的无头样本、重启和交付验收通过，再把新提交切到 Linux 地址 |

阶段 C/D 至少覆盖：重复点击/响应丢失、客户端重启、Zelos 重启、等待问题时重连、取消与完成竞争、成果下载中断、超 20 MiB 页图、同名不同原件、多页 PDF、DWG 转换、多原图并行、部分交付、定向补跑及重复接收。

成果接收应保存 `(projectTaskId, sourceId, manifest revision)` 等幂等身份；同一版本重复下载沿用接收记录，新版本形成独立审核/标准版本。

## 7. 设置切换与回退操作

1. Zelos 服务完成模型与工具验证后，创建专用 A2A 凭证。
2. XDTerminal 设置 → 图纸识别 → 云端连接，填写 `http://127.0.0.1:3110`、凭证、服务端模型 ID 或留空使用默认模型；首轮连接并发设为 1。
3. 执行“测试连接”。现有探测调用 `ListTasks` 验证地址与凭证；后续用实际文件任务验证模型和工具环境。
4. 保存连接配置并在测试环境选择“云端 Agent”；检查保存结果中 `drawingExecutor=zelos`。
5. 完成阶段 A–D 后切换业务默认。已有数据库设置优先于部署环境默认值，实施时核对 `/api/settings/recognition` 与 `/api/settings/drawing-agent` 的保存结果。
6. 回退时将新任务默认改回 `local`，本机客户端保留 `zelos`；在途服务任务继续连接原地址直至完成或取消。已入库成果及审核记录持续保留。

当前连接设置在存在活跃远端任务时会锁定地址和并发修改。Linux 迁移时先完成/取消原服务在途任务，备份一致的数据库和文件卷，再更新连接。恢复备份会撤销 A2A 凭证，需重新签发并更新 XD 保存的凭证。

## 8. Linux 阶段的部署方案

复用 `deploy/compose.cloud.yml` 的单 app、PostgreSQL 17 和 Caddy，镜像固定为经过验收的摘要；根据执行服务验收结果叠加 `compose.cloud.isolated.yml`。正式主机按现有预检配置 rootless Docker、gVisor runsc、cgroup 与资源配额。

迁移保留任务数据库、文件/会话数据、模型凭证所需加密密钥及配置快照。现有小型备份 CLI 有 256 MB 归档内容上限，图纸项目按实际体积选用停写后的 PostgreSQL 备份和对应数据卷备份。切换时固定服务 origin，并验证 SSE、代理超时、下载和断线重连。

具体运行命令、初始化、备份和回退见 [部署文档](../deploy/README.md)。

## 9. 本轮验证与证据

- Zelos A2A、真实 Pi harness 与项目输出回归：19 项通过，日志 `logs/service-research-zelos-tests.log`。
- XDTerminal 客户端、worker 及调用真实 Zelos API 的集成回归：9 项通过，日志 `logs/service-research-xdterminal-tests.log`。该集成测试使用合成图纸和受控 Agent 执行夹具。
- 定向项目补跑回归：1 项通过，覆盖已有成果复用、请求去重与 A2A 历史。
- 完整项目交付核验回归：1 项通过，覆盖独立核验、文件版本、当前执行归属及 A2A 清单/ZIP；日志 `logs/service-research-project-delivery-tests.log`。本轮相关回归共 30 项通过。
- 本机叠加 Compose 配置合并校验通过，验证材料位于 `.qa/service-deployment-research/`，其中环境文件为静态校验占位值。
- 本轮业务源码保持原状；XDTerminal 原有文档工作区改动保留。真实模型图纸、完整 Docker 执行镜像及 Linux 主机验收在上述实施阶段完成。

测试重现提示：XD 集成测试的 `ZELOS_SOURCE` 当前指向包含 `server/dist` 的目录，迁移后取 `C:\Users\zhouh\Desktop\Zelos\apps`。项目交付 Python 夹具从 `apps/server` 运行，使用安装了 `skills/terminal-strip/requirements.txt` 依赖的 Python。

## 10. 代码与外部依据

- [Zelos A2A 与架构合同](architecture.md)、[项目交付合同](project-output.md)、[任务待办](TODO.md)。
- [XDTerminal 接入记录](../../XDTerminal/docs/zelos-agent-integration.md)、[连接与历史执行器路由](../../XDTerminal/apps/server/api/src/application/drawings/configured-worker.mjs)、[远端执行与恢复](../../XDTerminal/apps/server/api/src/infrastructure/recognition/zelos-drawing-worker.mjs)。
- [A2A 官方协议](https://github.com/a2aproject/A2A/blob/main/docs/specification.md)：任务查询、取消、订阅及终态语义。本方案首轮使用现有轮询，后续 SSE 重连结合 GetTask 校准状态。
- [Docker Compose 启动依赖](https://docs.docker.com/compose/how-tos/startup-order/)：使用 `service_healthy` 等待数据库就绪；本机及 Linux 部署均保留该依赖关系。
