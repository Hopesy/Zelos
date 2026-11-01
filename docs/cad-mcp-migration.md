# CAD 读取能力统一

2026-11-01：按用户要求移除 `zelos-cad` 及随包 .NET 环境。原件准备和宿主交付核验复用固定 DWG MCP 0.2.3。

## Pi 接口核对

已核对当前 Pi 1.4.0 的 `@earendil-works/pi-mcp` 公开导出：`McpClient`、`StdioTransport`、`connect()`、`listTools()`、`callTool()`、`close()` 和带 signal 的请求选项。适配层直接复用这些入口与现有 `resolveDocumentMcp()`，保留平台解析、Windows UTF-8 worker 和目录授权。模型循环及原有 Agent MCP 管线保持 Pi 管理。

宿主需要补充的内容是将 DWG MCP 的视图、SVG、PNG 和原件图元清单投影为图纸识别及交付合同。解析与渲染均由现有 DWG MCP 完成。

## 资源与结果

`apps/server/src/cad-mcp.mjs` 为薄适配入口；Python Skill 通过 `ZELOS_CAD_MCP_BRIDGE` 与 `ZELOS_CAD_MCP_NODE` 调用。每次原件核验建立独立 MCP 会话，使用宿主原件重新列出布局并渲染，核对 PNG 与 SVG 哈希。

转换保留模型空间和纸空间布局，输出每个有内容视图的 PNG、SVG、查阅 PDF、文字坐标及 `cad-mcp-document.json`。文字来自 MCP SVG，文字框依据 SVG 字体大小估算并明确标注来源。单个 MCP 图像边长上限 4096；转换清单保留实际像素与 CAD 范围。旧转换清单在新引擎核验出现页数或范围差异时，应从原件重新生成。

原图存在但 SVG 未覆盖的图元、内容视图空渲染以及解析告警保留为交付阻断诊断。历史 ACadSharp 告警解释仅用于读取旧转换记录，旧可执行程序及构建工程已移除。

千条分页和嵌套块通过 MCP `query_objects(scope.blockHandle)` 展开图元证据，按 SVG 原生 `data-handle` 的出现次数核对。模型/纸空间视图保留同一原件归属。与旧转换器按图框拆页相比，当前按 MCP 视图生成页；多图框原件的识别精度仍需真实业务复测。

实际 DXF 夹具发现固定 DWG MCP 0.2.3 对部分 Unicode 数据的解析问题：R2010 中文布局出现损坏字节，R2000 的 `\\U+xxxx` 字符串可能在渲染中保留未解码文字。前者明确返回转换错误，后者输出阻断诊断。原件保留在失败或待复核清单，等待上游解析修复；禁止将这些样本作为成功识别证据。

运行环境测试使用本机进程与独立目录；Dockerfile 同步移除编译阶段，本轮容器验证按后续发布安排执行。

## 本机回归

- `pnpm run verify:pi` 通过；`pnpm run test:pi` 156 项通过。
- `pnpm run test:desktop` 51 项通过；工作区依赖与打包裁剪 5 项通过。
- `node --test apps/server/test/cad-mcp.test.mjs` 3 项通过：DWG 中文路径、独立会话哈希一致、DXF 千条分页、嵌套块、纸空间、坏文件、在途取消及编码异常。
- `tests/tooling/cad-mcp.test.py` 1 项通过；`project-delivery.test.py` 19 项、`cad-coverage.test.py` 6 项、`terminal-conversion-preflight.test.py` 5 项通过。
- `terminal-runtime.test.py` 10 项通过，默认 Python 已兼容的条件下跳过 1 项版本回退测试。使用已有私有 Python 环境和本机 Poppler，无依赖安装及容器启动。
- 日志位于 `.qa/remove-cad-*.log`。源码删除包含 9 个 C# 工程/许可/锁文件；历史 `cad_native/bin`、`obj` 目录的递归清理被自动审批策略以 `blocked by policy` 拦截。打包忽略这些目录，发行检查额外拒绝旧转换器与 .NET 运行库。

## 最终内部包

构建 `0.1.0-c34d87ba1e89`，源码 SHA256 `c34d87ba1e890d5efcf62310d47ec46833ddc1dbe3cc1b6bb0e2638172af2963`。

| 项目 | 上一包 | 本轮 | 减少 |
| --- | ---: | ---: | ---: |
| Windows 安装器 | 286.27 MiB | 260.40 MiB | 25.87 MiB / 9.04% |
| 安装后文件总量 | 986.43 MiB | 908.17 MiB | 78.26 MiB |
| 完整离线 ZIP | 502.27 MiB | 476.33 MiB | 25.94 MiB |

- 安装器：`release/Zelos-0.1.0-win-x64-setup.exe`，273,050,610 bytes，SHA256 `68fc14908b15fcb532fc3bd9dafb2a5a7315348312744a90f2a37f7973884824`。
- 离线包：`release/Zelos-0.1.0-c34d87ba1e89-offline.zip`，499,468,453 bytes，SHA256 `ad6cb26f77e64b77c6e2ff22641f8bc7ec3cb5122bc7096d5b205310bdfb4f95`。
- 最终安装器提取清单记录 31,159 个文件，检查无旧转换器、ACadSharp 或 .NET 运行库，内置 Skill 包无 `cad_native` 文件；保留 DWG MCP。
- `pnpm run desktop:verify` 18 项通过，包含包内真实 DWG/PDF 渲染、Pi 工具执行、任务持久化、原生文档/OCR、本机执行、退出与重启。
- 完整离线包 5 项核验通过：源码指纹、安装器清单、能力资源与插件引用、ZIP 完整性及 SHA256。
- 汇总证据：`.qa/remove-cad-verification.json`；桌面运行报告：`apps/desktop/.qa/verification.json`；离线报告：`.qa/scenario-delivery-verification.json`。
- 本轮测试使用独立数据目录，日常安装保留此前版本。继续按内部未签名包交付，正式签名门槛保留。
