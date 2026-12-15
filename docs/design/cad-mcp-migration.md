# CAD 与 PDF 文档读取

## 当前入口

2026-11-05 起，Zelos 文档连接器使用固定 `zelos-recad/zelos-repdf@0.1.0` 的公开 MCP 入口。桌面通过独立能力包按需准备；服务部署使用调用方提供的 HTTP/stdio 连接和资源配置。基础程序保留通用启动、权限、持久会话及能力包管理。

`document-mcp-command.mjs` 与 `document-service-packages.mjs` 解析固定入口，工具 schema 通过[锁定版本 Pi](pi-integration.md) 的 `McpClient`、`tools/list` 获取，执行沿官方 MCP 扩展、Tool Search 和 Codemode。模型循环、历史、压缩及重试继续复用 Pi。完整合同见[共享文档服务](document-services-packages.md)。

## 原件与作业

每份完整原件由一个子任务处理。授权目录内的路径经 realpath 校验后交给 MCP；HTTP 使用文档上传与 documentId。专业解析、渲染、文字和几何回执由引擎提供，宿主按 MCP 回执处理图片/导出、哈希、重放和恢复。作业目录由会话与连接摘要确定，重启沿原 jobId 恢复。

识别业务使用 XDTerminal 同源 `extract-terminal-strip-drawings`，通过 `import_mcp_pages.py` 导入准备页。文档类型及完整页范围登记到来源清单。宿主依据场景或调用方固定的 `projectDelivery` 核对来源、范围、v4 Schema 与附件完整性；业务脚本、原图质量和接收端 Excel 回读依照同源合同验收，详见[项目交付](project-output.md)。

数字化的 DXF/MCDESIGN、视觉及操作回执继续由 `digitize-drawing` SkillRuntime 核验。其固定业务流程已改用相同 `zelos-recad/zelos-repdf@0.1.0` 的公开 worker；旧私有引擎退出打包，运行包携带固定 npm 依赖。PDF 输入和逐页重验共用 RePDF，业务重建/拓扑保留，详见[数字化运行合同](xdtrace-digitization-scene.md#当前运行方式)。

## 已退出的实现

`zelos-cad`、.NET 转换器、旧 DWG MCP 0.2.3 bridge、`ZELOS_CAD_MCP_*` 环境注入、terminal-strip 内置注册及其默认 Python 核验退出当前生产链。增量构建清理对应 dist 残留，安装清单拒绝旧桥接资源。旧 Skill 打包及真实识别脚本入口一并退出；现行资源同步入口为 `scripts/sync-xdterminal-resources.mjs`。

`skills/terminal-strip` 的既有业务改动、评分及算法回归源码继续保留，后续按业务承接逐项清理。旧协议专用测试随 bridge 退出，新协议由 `document-mcp.test.mjs`、`desktop-document-probe.mjs` 和能力包验收覆盖。2026-11-01 的安装器与旧引擎数据属于历史版本，Git 保留原记录。

## 验证入口与已知样本

- `node --test apps/server/test/document-mcp.test.mjs`：真实 Unicode 原件、MCP 图片与导出、按根目录授权、跨进程恢复及同源 Skill 导入。
- `pnpm run desktop:verify-documents`：独立基础闭包与实际 ReCAD/RePDF/OCR/documents 能力包共用探针；检查 DWG 三条线及坐标、PNG 非空内容、中英文 OCR、字节哈希、重放和恢复。
- `tests/tooling/fixtures/recad-release-probe.dwg` 的预期坐标来自独立 AutoCAD 对照及夹具说明。旧 `release-probe.dwg` 在新引擎返回 `DWG_DECODE / VALUEOUTOFBOUNDS`，探针验证诊断及失败状态。
- 交付专项覆盖固定合同、桌面受控读取、失败撤销、旧 epoch 与晚到结果隔离，以及标准 JSON/ZIP/磁盘发布。

详细版本、结果和待验收项集中于[同一实施记录](../histories/desktop-pi-evolution.md)与[桌面 D0 计划](../exec-plans/active/desktop-continuity.md)。安装器、Linux 容器与新模型原图验收各按实际运行留证。
