# CAD 发布检查样本

`release-probe.dwg` 是使用 ACadSharp 3.8.0 生成的独立测试图纸，不包含项目数据。内容只有一条从 `(0, 0, 0)` 到 `(100, 50, 0)` 的直线，以及位置 `(0, 60, 0)`、字高 `5` 的文字 `Zelos release probe`。用 `CadDocument` 添加 `Line` 和 `TextEntity`，通过 `DwgWriter.Write` 保存。

Linux 镜像和 Windows 安装包检查都会将它复制到中文文件名，通过 Pi MCP 适配入口让 CAD MCP 实际打开、读取布局与渲染图像。

`cad-mcp-layouts.dxf` 使用 ezdxf 生成（R2000）：模型空间 1005 条线、一个 TEXT、一个包含两层嵌套块的 INSERT；嵌套块含 CIRCLE 与 TEXT。纸空间包含 LINE、TEXT 与一个活动 VIEWPORT。它验证千条分页、嵌套块图元证据和纸空间。

`cad-mcp-unicode.dxf` 使用 ezdxf 生成（R2010），含中文文字与中文布局名称。固定 DWG MCP 0.2.3 当前解析该样本时返回损坏的布局文字；回归要求明确报告编码异常，保留待上游修复的证据。
