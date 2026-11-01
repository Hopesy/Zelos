# 桌面包体优化与安装验收 · 2026-10-31

本轮沿用 Electron + Vue + TypeScript 服务架构，将[执行层优化](execution-optimization-2026-10-31.md)纳入新内部测试包，并完成运行文件裁剪、7z 安装载荷和包体积预算。PI-Desktop 调研与旧包基线见[技术路线对照](desktop-size-and-pi-comparison-2026-10-31.md)。

## 交付身份与体积

| 项目 | 原包 | 优化包 | 变化 |
| --- | ---: | ---: | ---: |
| 构建号 | `0.1.0-20f33d598d70` | `0.1.0-67890d707295` | 包含执行层及本轮打包修改 |
| 安装器 | 643.99 MiB | 485.41 MiB | 减少 24.62% |
| 安装载荷 | 1,252.80 MiB | 1,194.51 MiB | 减少 4.65% |
| 载荷文件数 | 46,561 | 31,325 | 减少 32.72% |

MiB 按 1,048,576 字节计算。安装载荷为清单内每个路径的文件大小之和；用户数据、技能首次展开缓存和保留的升级备份单独占用空间。新安装器为 508,989,314 字节，载荷为 1,252,538,311 字节。

- 安装器：`release/Zelos-0.1.0-win-x64-setup.exe`。
- 清单与校验：`release/desktop-package.json`、同名安装器 `.sha256`。
- 安装器 SHA256：`9e64057d85d921d80bfa35b8e241f585ece2ce7f9ed48bc7db8866b9b35a6051`。
- 旧发行包保留于 `release/history/0.1.0-20f33d598d70/`。
- 签名安排：沿用用户确认的内部未签名测试包；正式发布继续执行签名门槛。

## 实现内容

1. **生产文件裁剪。** 桌面准备脚本复用已有生产裁剪规则，移除类型声明、source map、编译缓存和演示视频，保留运行时 TypeScript、原生模块、许可证、SDK 文档和离线业务资源。实际裁剪 15,236 个文件、61,122,602 字节。复制和裁剪脚本均参与依赖缓存指纹，策略变化后重新准备依赖。
2. **7z/LZMA2 压缩。** 安装载荷采用 7z，默认压缩等级为 5。独立 7-Zip 解压器处理中文及长路径；保留 NSIS 模板版本核对、签名入口、最终安装器解包核验和逐文件 SHA256 清单。
3. **体积预算。** `apps/desktop/packaging-budget.json` 规定安装器最多 520 MiB、载荷最多 1,220 MiB、服务依赖最多 450 MiB、文件数最多 40,000。生成发行清单时强制检查，并记录各部分实际大小。
4. **暂存内容共享。** 字节相同的文件通过硬链接共享构建暂存空间，保留各依赖解析路径。报告单独记录共享的 38,064,709 字节；安装体积依照交付路径逐一计量。

优化包各部分的实际载荷：

| 部分 | MiB | 文件数 |
| --- | ---: | ---: |
| 服务端生产依赖 | 440.17 | 28,496 |
| Electron 外壳与顶层资源 | 320.66 | 25 |
| 图纸技能离线归档及清单 | 208.49 | 4 |
| 独立 Node/npm | 100.43 | 1,907 |
| 本机执行工具 | 86.19 | 202 |
| 前端 | 34.37 | 363 |
| 服务代码及其他资源 | 4.19 | 328 |

## 已完成验证

| 验证 | 结果 | 原始记录 |
| --- | --- | --- |
| `pnpm run desktop:dist` | 完整构建、压缩、NSIS 生成与最终解包通过 | `logs/desktop-optimized-build-20261031.log` |
| `pnpm run test:desktop` | 39 项通过 | `logs/desktop-optimized-regression-20261031.log` |
| `pnpm run test:release` | 30 项通过 | `logs/desktop-optimized-release-20261031.log` |
| 新包完整功能验证 | 18 项通过，含 31,325 个文件的大小与 SHA256 校验 | `logs/desktop-optimized-unpacked-verification-20261031.json` |
| 实际安装版完整功能验证 | 18 项通过，全部载荷文件与发行清单一致 | `logs/desktop-optimized-installed-verification-20261031.json` |
| 图纸技能首次展开与自检 | 32.65 秒；10 类 Python 依赖、Recad v21、163 个符号、15 款字体就绪 | `logs/desktop-optimized-native-20261031.json` |
| 体积统计 | 记录原包、新包、分项与实际安装器 SHA256 | `logs/desktop-optimized-size-20261031.json` |

完整功能检查覆盖 Pi SDK 与宿主适配、Node/native canvas/PGlite、中文 DWG、PDF/CAD MCP 实际渲染、移除系统 Node/npm PATH 后的 npm 安装、账号和空间、文件上传下载、Pi 真实文件工具、成果定位、云端连接模式、DOCX/XLSX/PPTX/PDF 生成回读、离线 OCR、技能资源、目录授权与撤销、退出清理和立即重启后的账号/任务/文件恢复。

模型响应采用本地协议夹具，工具实际执行；本轮 Office 验证覆盖文档生成、读取和 PDF 渲染。LibreOffice 转换引擎未配置。真实图纸识别准确率与完整项目自主推进继续按 TODO 的业务验收项记录。

## 本机升级

本机升级成功，安装与逐文件验证耗时 **74.682 秒**。升级前核对上轮隔离测试窗口的进程身份、API 归属、零活动任务及专用测试日程，再停止该测试进程树。升级脚本将旧程序整体保留到同级备份目录；新程序逐项核验 31,325 个文件的大小及 SHA256 后记录 `installed`。

- 实际安装目录：`C:\Users\zhouh\AppData\Local\Programs\Zelos`。
- 本次旧版备份：`C:\Users\zhouh\AppData\Local\Programs\Zelos-backup-20261031-172923`。
- 安装记录：`logs/desktop-optimized-install-20261031.json`。
- 安装版验收日志：`logs/desktop-optimized-installed-verification-20261031.log`。
- 发行验收记录：`release/verification.json`。

安装完成后，以实际安装路径运行完整 18 项功能验证，退出清理及立即重启后的账号、空间、文件和已完成任务回读全部通过。源码指纹、发行清单和安装目录中的 `build-info.json` 一致，构建号为 `0.1.0-67890d707295`。运行检查采用独立测试用户目录；日常用户数据保留在原位置。

如需回退，可使用保留的旧发行包及程序目录；操作前正常退出 Zelos，并核对当前活动任务。备份目录保留至本轮业务试用完成后再按需清理。

## 后续优化方向

在本轮体积预算基础上，继续评估服务与执行器 bundle、带版本及哈希的按需能力包、桌面复用 Electron Node。重点核对动态扩展、原生 ABI、worker/WASM 资源、npm 安装和独立服务交付；实现和运行证据按后续迭代分别记录。真实图纸项目四路并行、断线恢复、取消及成果完整性仍按项目验收推进。
