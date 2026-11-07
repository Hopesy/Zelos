# 执行与交付

全部固定业务操作通过 `run_skill`，统一传 `skill="digitize-drawing"`，下文列出 command 和 args。运行包固定 XDTrace 算法、业务 Python 依赖、符号库及 `zelos-recad/zelos-repdf` 包版本。CAD 解析、打印与回读调用 ReCAD 公开 worker；PDF 页数、转图和独立重验调用 RePDF 公开 worker，与 MCP/HTTP 共用专业引擎。字体由固定 ReCAD 包提供。主任务先运行 doctor，确认两引擎的实际就绪结果，再派发子任务。算法版本与资源哈希固定在运行包索引中，随独立能力包交付。

## 预检与准备

```text
run_skill({"skill":"digitize-drawing","command":"doctor","args":{}})
run_skill({"skill":"digitize-drawing","command":"snapshot-library","args":{"output":"resources/symbol-library"}})
run_skill({"skill":"digitize-drawing","command":"prepare","args":{"source":"input/original.pdf","output":"deliverables/input"}})
```

快照读取技能固定的有效符号修订，核对每个文件哈希，并生成快照回执；已有快照沿用。各子任务从技能符号库创建自身快照，输入文件清单只传递已登记文件。保存 doctor 输出用于记录工具版本与配置位置。

宿主 prepare 对 PDF 全部页按 300 DPI 转图，图片保留原尺寸，逐页生成独立节点扫描与原分辨率分块。多帧图片需要明确逐帧覆盖后再处理。输入清单保存在 `deliverables/input/input-manifest.json`，含原件哈希、页数、各页 PNG 哈希及转换回执；单页目录为 `deliverables/input/1/`。

CAD 先运行以下检查，按 XDTrace `scripts/cad_input.py` 和 `references/cad-image-input.md` 的现有打印合同编制计划，再转图：

```text
run_skill({"skill":"digitize-drawing","command":"inspect","args":{"source":"input/original.dwg","output":"deliverables/input"}})
run_skill({"skill":"digitize-drawing","command":"prepare","args":{"source":"input/original.dwg","output":"deliverables/input","plan":"plans/print-decision.json"}})
```

CAD 清单中的 PNG 是 `deliverables/input/source.png`。检查与计划使用相同 inspectionSha256、sourceSha256；保留字体、外部参照与打印诊断。当前 CAD 核验范围记录为 Model；有效纸空间布局、其他视图及转换遗漏写进项目覆盖清单。完成所有约定视图后再将该原件记为完整交付。

## 每页识别、绘制和核验

一个原件的各页顺序执行，各页有独立 `work` 和候选输出目录。同一原件保持一个 Zelos 子任务。以下示例处理 PDF 第 1 页：

```text
run_skill({"skill":"digitize-drawing","command":"stage-page","args":{"inputs":"deliverables/input/input-manifest.json","page":1,"run":"pages/1"}})
run_skill({"skill":"digitize-drawing","command":"workflow","args":{"job":"pages/1/work","step":"prepare","image":"pages/1/input/source.png","library":"resources/symbol-library","scan":"pages/1/input/review/scan.json"}})
run_skill({"skill":"digitize-drawing","command":"workflow","args":{"job":"pages/1/work","step":"build","plan":"pages/1/work/plans/internal-plan.json"}})
run_skill({"skill":"digitize-drawing","command":"workflow","args":{"job":"pages/1/work","step":"submit","reviews":"pages/1/work/plans/decisions.json"}})
run_skill({"skill":"digitize-drawing","command":"pipeline","args":{"job":"pages/1/work","candidate":"pages/1/output/candidate-electrical.dxf","cadInput":"pages/1/input","output":"deliverables/pages/1/r1"}})
```

运行前读 [识别协议](xdtrace/recognition-workflow.md) 的参数和复核协议。普通符号检索使用 recognition-tools 命令；工具参考位于同目录 [符号工具](xdtrace/recognition-tools.md)。固定 pipeline 从实际 DXF 提取并导出 MCDESIGN，重放 JSON，再调用 Recad 独立读回、打印、生成原图对照。pipeline 的退出码为 0 时仍逐项读取 verification.json 的 cadVerified、handoffVerified、visualEvidenceReady、fontVerified。

实际查看 visual-evidence.json 中 `files` 列出的整图和差异图，以及 `regions` 中含回路、连接、端子编号、设备型号、功能文字的每对 source/cad 图片。纯图框、边框分区、标题栏装饰与品牌标志确认范围后免验；用 regionScopes 逐块记录 {id,kind:"functional"} 或 {id,kind:"decoration",reason:"具体免验依据"}，全部区域均列入 checkedRegions。将本轮决定写入同目录 `acceptance.json`：

```json
{
  "status": "passed",
  "summary": "填写本轮实际检查结论及源图未决项",
  "dxfSha256": "使用本轮 rebuilt.dxf 的 SHA256",
  "checkedRegions": ["全部功能区域及已确认免验范围的区域 ID"],
  "issues": []
}
```

passed 省略 restartStage。主要错漏使用 needs_revision，指定 restartStage 为 recognize/geometry/topology/cad_candidate/plot_compare，并列明区域、stageKey、severity=major、detail、evidence 区域 ID；修正后重跑至新目录。minor 问题仍需记录 stageKey、5–2000 字 detail 和 1–10 个功能区域 evidence。旧版本与新版本分别保留。

## 索引、核验与汇总

每页有核验输出后，按原始页序提供目录；下例含两页：

```text
run_skill({"skill":"digitize-drawing","command":"index","args":{"source":"input/original.pdf","inputs":"deliverables/input/input-manifest.json","outputs":["deliverables/pages/1/r1","deliverables/pages/2/r1"],"output":"deliverables/digitization-result.json"}})
run_skill({"skill":"digitize-drawing","command":"verify","args":{"sourcePath":"input/original.pdf","directory":"deliverables"}})
```

索引格式 `zelos.digitized-drawing.v1`，保存原件 SHA256/字节数、kind、pageCount，以及每页 page、input、sha256、conversion、output。修订索引时保留旧版本，重新生成指向本轮各页输出的索引。项目报告写在 deliverables 内，记录识别范围、对象/文字/导线数量、未决项和人工介入。

本地验证后调用 finish_task(completed)，主任务再调用 verify_project_delivery(taskId,directory="deliverables")。宿主从当前场景选择数字化核验器，核对服务器保存的宿主 prepare/pipeline 回执与全部冻结输出哈希，检查源文件与全部 PDF 页像素、数据与 CAD 报告、当前 DXF/JSON/PDF 哈希、视觉证据和实际看图回执。正式项目清单的 drawings 项提供 `format="zelos.digitized-drawing.v1"`、`result` 索引路径，所有逐页 DXF、JSON、PDF 与证据位于同一 drawing 目录。单图详情以 result 的 units 为准。
