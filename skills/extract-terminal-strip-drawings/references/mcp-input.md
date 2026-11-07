# Zelos 原件输入与 MCP 准备

主任务读取 `zelos-project-source.md`，按完整原件组织识别。MCP 工具以服务的 `tools/list` 为准；在 Pi 中先搜索工具并读取实际 schema，再调用工具。以下列出用途和流程，参数沿实际发现结果。

## 原件预检与登记

1. 在任务授权目录中清点 PDF、DWG、DXF 和图片。调用 RePDF/ReCAD 的 `open_document`、`inspect` 并等候 `job_wait` 成功，保存 `structuredContent.data` 回执。工具失败时保留错误并修复输入/配置后继续。
2. PDF 页数取实际检查结果；CAD 读取布局、可见实体、警告及图框/视图范围，列出全部待识别视图。CAD 的 `pageCount` 表示本次固定的完整视图清单，保留布局、窗口及排除依据。
3. 用 `register_project_sources` 登记原件相对路径或 fileId、分类与 `document:{kind,pageCount}`。每份 process 原件由一个隔离子任务处理，主任务传递服务回执中的范围、视图参数及 Skill 入口。重复字节由宿主合并来源，子任务使用自身目录中的原件副本重新打开文档。

## PDF/CAD 子任务准备

1. PDF 使用 RePDF `export_pages` 分批导出全部单页 PDF；CAD 使用 ReCAD `render` 按已登记布局和窗口导出每个视图 PDF。通过 `read_artifact(mode=export)` 导出文件，保存作业回执、实际文件路径和原件到图页的对应关系。每个作业使用稳定 jobId，恢复时先查询原作业。
2. 将每份单页 PDF 用 RePDF 重新 `open_document`，执行 `prepare(pages:[1],dpi:300)`，等待成功并导出其全部 artifacts，包括 PNG、PDF、原生证据和 render.json。回执中的单页输入 SHA256 是后续 manifest、证据与 `inputSha256` 的依据。
3. 端子连线识别同时对每份单页 PDF 调用 RePDF `page_evidence(pages:[1])`，等待成功并导出页面证据。`prepare` 的证据默认用于文字读取；`page_evidence` 提供完整几何。保存下列计划，所有路径相对于计划文件；`sourceJob` 为原件导出/渲染回执，`job` 为单页 prepare 回执，`geometry` 绑定 page_evidence 回执及成果。回执均保存 `structuredContent.data` 原文。

```json
{
  "source": "input/original.pdf",
  "sourceSha256": "<原件SHA256>",
  "kind": "pdf",
  "pageCount": 1,
  "pages": [{
    "page": 1,
    "sourceJob": "receipts/export.json",
    "sourceArtifact": "page-001.pdf",
    "pdf": "exports/page-001.pdf",
    "job": "receipts/prepare-001.json",
    "geometry": {
      "job": "receipts/geometry-001.json",
      "artifact": "geometry-exports/page-001-evidence.json"
    },
    "artifacts": {
      "page-001.pdf": "prepared-exports/page-001.pdf",
      "page-001.png": "prepared-exports/page-001.png",
      "page-001-evidence.json": "prepared-exports/page-001-evidence.json",
      "render.json": "prepared-exports/render.json"
    }
  }]
}
```

4. 运行 `node <skill>/scripts/run.mjs --python <python> import_mcp_pages.py --plan <plan.json> --output-dir <新目录>`。导入器核验原件→单页PDF→prepare成果的摘要、大小、页范围及坐标身份；共用应用的高清图、重叠视图和原生文字生成器，写入 `prepared-project.json`。失败后本次暂存自动清理，原始输入和已存在成果保留。
5. 逐页读取索引中的 `manifest`、`views`、`nativeText`；阅读全部总览，按领域规则裁图、复核和识别。`views.json` 的 `page_bbox_norm` 用于回映页面坐标。需要连线几何时运行 `prepare_connection_views.py --manifest <页manifest.json> --layout <layout.json>`；导入器已在 manifest 中绑定单页 PDF、原生证据路径和 SHA256，脚本自动验证并离线复用。旧准备目录仍可显式传入 `--source-pdf <页input.pdf> --native-evidence <nativeEvidence>`。
6. 几何查询复用上一步输出的 `raw/connection-views/vector-geometry.json` 中 `pages[].segments`，它统一保存直线、复合/曲线路径边和矩形四边。复合路径的整体外框用于定位，逐条 `points_norm` 用于查看实际线段；图上可见的短线可能与同列其它短线同属一个长路径。空查询结合原图继续复核，并将新增观察交回共用响应/合并流程。
7. `project_delivery.py` 使用同一 v4 schema 组装和预检 `deliverables/caller-result.json`。原件全局页码与单页 PDF 内页码 1 分别填写。逐页 `inputSha256` 从 `prepared-project.json` 读取，保存模型原始观察和业务核验记录，主任务继续宿主标准交付核验。

图片输入沿 `prepare_pages.py` 的本地图片路径生成单页 manifest，再进入共用裁图/合并流程；页数固定为 1，保留图片本身 SHA256。

MCP 服务负责文档解析、转换与成果导出；业务 Python 负责现有裁图、坐标回映、合并、Schema/语义校验及 Excel。Python 解释器由执行环境提供，使用 `scripts/run.mjs --python` 显式选择。
