# CAD 发布检查样本

`release-probe.dwg` 是使用 ACadSharp 3.8.0 生成的独立测试图纸，不包含项目数据。内容只有一条从 `(0, 0, 0)` 到 `(100, 50, 0)` 的直线，以及位置 `(0, 60, 0)`、字高 `5` 的文字 `Zelos release probe`。用 `CadDocument` 添加 `Line` 和 `TextEntity`，通过 `DwgWriter.Write` 保存。

Linux 镜像和 Windows 安装包检查都会将它复制到中文文件名，验证 CAD 转换器能读取实体，并让 CAD MCP 实际打开、渲染图像。
