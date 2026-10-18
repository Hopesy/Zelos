# 人工核对 HTML

标准产物已有 `row_id`、`row_bbox_norm`、字段 `evidence_ids` 和页尺寸，核对页面直接使用这些数据，不重新识别。`assets/review.html`、`review-core.js`、`review-app.js`、`review-xlsx.js` 是唯一维护的模板；`build_review` 将脚本、JSON 和原始 PNG 内嵌为一个离线 HTML，不需要 CDN、模型、服务端或修改 Zelos 界面。

## 生成与交付

```text
python scripts/runtime.py run build_review --task-dir <task> --output <task>/terminal-review.html
python scripts/runtime.py run verify_delivery --task-dir <task> --source <source>
```

多图纸可重复传入 `--task-dir`，并指定 `--title` 和任务目录之外的新 HTML 路径。每图纸保留自己的哈希和坐标空间，只收录已交付图纸；未识别来源仍保留在项目覆盖清单中。

页面内嵌高清原图，文件大小取决于图纸数量。Zelos 当前单个预览文件上限为 8 MiB；超出时按图纸分别生成，或下载后在浏览器直接打开。

生成器拒绝覆盖已有 HTML，重新生成请用新版本文件名。`verify_delivery` 在存在 `terminal-review.html` 时验证结果版本绑定并将它纳入校验和及 ZIP；旧成果没有 HTML 仍可验证。

正常包从 `manifest.pages[].page_image` 读取全分辨率原始页图。旧包缺少这些路径时，单页 PNG 输入可显式指定 `--page-root <本次成果目录>`，仅在该范围按 `document.source.sha256` 找回图片并核对尺寸。不按文件名猜测，不扫描用户其他目录。多页 PDF/CAD 包应先恢复实际原页及清单，不能把截图或标注图当成原图。

## 人工操作与保存

- 图表联动按端子排和字段证据定位；横/竖排支持旋转显示，框选位置逆变换回原页坐标。所有原记录初始为人工未核对。
- 纠错、备注逐次记入记录。补漏行需框选原图并填写端子号，插入当前行之后；删除保留记录，可撤销或在“已删除”筛选中恢复。涉及 v1.1 连接网络引用的行禁止直接删除。
- 程序待复核、人工未核对、人工存疑分别筛选。同一证据涉及的端子提供相互定位，不自动合并或批量确认。
- 每排的“已检查漏项和顺序”需单独确认。后续行修改撤销这一标记。程序置信度不是人工验收结论。
- localStorage 只作尽力暂存，按成果版本隔离。沙箱 iframe、隐私设置或文件移动可能使暂存不可用；“保存进度”下载 JSON，“载入进度”恢复且须匹配同一组识别版本。核对包中的 JSON 也可恢复进度。
- HTML 不自动写回文件、不覆盖 JSON/Excel、不调用账号 API。下载需用户操作；宿主拦截下载或全屏时，下载 HTML 后用浏览器打开。核对不需要重启客户端。

## 核对包与正式成果

“导出核对包”下载 ZIP，包含 `terminal-review.json`（版本绑定、人工修改、当前业务值及操作记录）、`terminal-review.xlsx`（同一状态生成的核对表、原值、备注和记录）与说明。Excel 是真正 XLSX，所有连接编号按文字写入，`=...` 不变成公式。它是人工核对工作表，与规范 Excel 的布局不同。

正式业务交付继续使用封闭的 `terminal-result` Schema，人工状态放 sidecar，不注入业务 Schema。收到核对 JSON 后执行：

```text
python scripts/runtime.py run finalize_review --review <terminal-review.json> --task-dir <原task> --output-dir <新的核对成果目录>
```

批量核对须提供该页全部 `--task-dir`。脚本验证原始结果哈希，按稳定 strip/row ID 应用修改，保留原值与记录，对改动增加 `source=manual` 原图证据，重新派生行、端子排、页面及待复核状态，再调用 `export_results` 做 Schema 校验与 Excel 回读。人工证据 confidence=1 表示明确录入，不是重新评估模型概率；历史模型记录保留。

输出新目录，每图纸保留 `original-terminal-result.json`、`human-review.json` 和重新生成的标准 JSON、Excel、复核清单、报告。脚本先核验原证据包，再按原清单复制原始页图、模型响应、布局及转换记录，重新绘制证据图和离线核对页，重新运行 `verify_delivery`，最后生成完整 `delivery-manifest.json` 和目录外的新 ZIP。原证据缺失时明确失败；不会生成看似完整但无法独立复核的数据目录。保留原包及旧 ZIP，不覆盖旧成果。

未确认行、存疑或未检查整排覆盖保留待复核状态；非行级问题和连接网络不会因为确认行而自动消失。需要修正拓扑时保留记录，并按原拓扑校验流程处理，不能只改端子文字就宣称网络已复核。
