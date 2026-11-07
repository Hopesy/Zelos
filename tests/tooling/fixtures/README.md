# CAD 发布检查样本

`release-probe.dwg` 是使用 ACadSharp 3.8.0 生成的独立测试图纸，不包含项目数据。内容只有一条从 `(0, 0, 0)` 到 `(100, 50, 0)` 的直线，以及位置 `(0, 60, 0)`、字高 `5` 的文字 `Zelos release probe`。用 `CadDocument` 添加 `Line` 和 `TextEntity`，通过 `DwgWriter.Write` 保存。

2026-11-05 的 ReCAD 0.1.0 对该 ACadSharp 样本返回 `DWG_DECODE / VALUEOUTOFBOUNDS`。桌面发布探针保留它检查失败状态及诊断文件回执；旧 CAD bridge 回归继续引用原文件。

`recad-release-probe.dwg` 是 ReCAD 的原创 `tests/fixtures/xref/leaf.dwg`（SHA256 `0b81d9cffd065c68f9cb90c746605b791da32302fbe80695cf50d62c2a6e3ca1`），沿 ReCAD 的 AGPL-3.0-or-later 许可复用。原始生成器 `tests/fixtures/recad-xref.py` 用 ezdxf 创建三条 WIRE 层线：`(3,4)→(13,4)`、`(13,4)→(13,9)`、`(13,9)→(3,4)`，插入基点 `(3,4,0)`，绘图单位毫米。DWG 来自原 ReCAD 的 AutoCAD 2022 开发对照。此叶图包含三个独立 LINE，无外部引用；桌面 probe 按独立几何事实检查实体数、边界，再经新 MCP 实际渲染、读取和导出图片。

`cad-mcp-layouts.dxf` 使用 ezdxf 生成（R2000）：模型空间 1005 条线、一个 TEXT、一个包含两层嵌套块的 INSERT；嵌套块含 CIRCLE 与 TEXT。纸空间包含 LINE、TEXT 与一个活动 VIEWPORT。它验证千条分页、嵌套块图元证据和纸空间。

`cad-mcp-unicode.dxf` 使用 ezdxf 生成（R2010），含中文文字与中文布局名称。旧 DWG MCP 0.2.3 的编码问题随旧 bridge 记录保留；当前 `document-mcp.test.mjs` 使用该文件验证新 ReCAD MCP 的渲染、图片/导出、根目录授权及跨进程恢复。
