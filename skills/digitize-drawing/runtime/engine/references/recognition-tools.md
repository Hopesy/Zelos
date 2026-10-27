# 识别辅助工具

常规整图任务先用 [批量识别入口](recognition-workflow.md)，它集中调用这些接口。单独选库可用 `recognition_tools.py --job work describe --manifest <相对路径> --variant <ID或名称>` 获取摘要与完整定义文件路径。sheet/describe 命令只返回身份、插入原点、边界、引脚序号/坐标/方向/角色/显式connectToOrders，以及图册或定义路径。完整几何、logicalPinMappings、propertyTexts 和 SVG 元数据仍在 receiptPath/definitionFile 文件，确认需要某个变体的语义时按需读取；摘要不推断内部连通性。Python API 仍返回完整记录。

`scripts/recognition_tools.py` 固化库检索、变体预览、原尺寸裁片、区域墨迹测量和证据登记。先 `prepare_job.py`，只读当前任务的原图及库快照。这里生成的是生产过程证据，不增加 MCDESIGN 交换字段，也不替代识图、连接决定和最终验收。

## 命令行

使用应用指定的 Python，可直接带 `-I -B -X utf8` 调用本脚本。Windows 用 `Get-Content -Encoding UTF8` 读取输出的中文 JSON。

```powershell
& $python -I -B -X utf8 $engine/scripts/recognition_tools.py --job $work search --query CO --symbol-type ConnectionSymbol
& $python -I -B -X utf8 $engine/scripts/recognition_tools.py --job $work sheet --selections $selections --font-dir $fonts
& $python -I -B -X utf8 $engine/scripts/recognition_tools.py --job $work crop --box 100 200 300 400
& $python -I -B -X utf8 $engine/scripts/recognition_tools.py --job $work measure --box 100 200 300 240 --threshold 180
```

`$selections` 是任务内 JSON 文件，内容为 `[[检索结果的manifest路径,变体ID或名称], ...]`。一次最多 64 个变体，大库分批。结果打印 JSON，预览 PNG 和完整几何/引脚记录默认写到 `work/review/symbols`；裁片与测量写到 `work/review/recognition-tools`。可用 `--output` 指定其他复核目录，不能覆盖输入目录。相同内容复用哈希命名文件，内容不同保留不同记录，不覆盖早期证据。

检索按名称、说明、库键及 manifest 路径进行不区分大小写的多词 AND 查询，不排序推断符号身份，不截断结果。`--symbol-type ConnectionSymbol` 且不填 query 可列出全部连接符家族。预览使用 `svg_cad → mcdesign_geometry → ezdxf 绘制器`，与候选 CAD 共用转换算法；不另写圆弧、椭圆和填充绘制分支。每格独立等比缩放，红点/序号是引脚注释，不能比较不同格的绝对大小。同坐标引脚显示全部序号，JSON 保留每个原始引脚、属性及连接声明。文字标签只用指定字体包的 `NotoSansSC-Regular.ttf`。

## 坐标与文字区域

所有 box 为原图左上角起算的 `[left, top, right, bottom]`，右/下边界不包含，像素中心为 `i+0.5`。从缩略整图取位置时显式传 `--display-size 宽 高`，两个轴分别换算，向外取整到完整原始像素。它不适用于已有边距、裁切或旋转的预览；这种情况先还原原图坐标。越界、空框、NaN、非法阈值直接报错，不静默补黑边或截断。

裁片不缩放；透明区域按白底合成。记录保存源图哈希、原图尺寸、输入框、实际源区域、裁片哈希及处理方法。测量使用 `灰度 < threshold`（默认 180），返回全部墨迹框、像素数量、连通区域及诊断。它不是 OCR，不推断内容、字数或文字方向。文字靠近圆环或边框时，先看裁片、圈定仅含文字的区域，再测量。

- `ink_touches_region_edge`：墨迹接触输入框边缘，可能是切断文字/邻近图形，也可能只是传入了已收紧的框；要看原图上下文。
- `long_stroke_may_be_text_or_border`：发现沿轴长笔画，长度至少 17px、覆盖该轴 80% 且大于另一轴尺寸的两倍。只是排查边框/导线的提示，不证明它不是文字；普通短线或斜线可能不触发。
- `no_ink`：本阈值和区域内没有墨迹，`inkBox=null`，不能继续按空框绘字。

诊断永远不删像素，零警告也不等于文字框正确。确需排除已看清的邻近笔画，可提供 `--exclude` JSON：`[{"sourceRegion":[l,t,r,b],"reason":"源图排除依据"}]`；排除框始终使用**原始像素坐标**，必须在测量区域内。原始裁片保持不变，记录同时保存排除理由、排除前后墨迹数量，不用形态学自动擦掉像 `I`、`1`、`-` 的笔画。

## Python 与绘制接口配合

在任务脚本按应用要求把引擎 scripts 加入 sys.path 后：

```python
from recognition_tools import SourceImage, SymbolLibrary

library = SymbolLibrary(WORK)
matches = library.search('CO', symbol_type='ConnectionSymbol')
# 使用实际选中的 manifest/variant，避免相似名称误选。
variant = library.describe(MANIFEST, VARIANT)

source = SourceImage(WORK)
measurement = source.measure(REVIEWED_TEXT_REGION, threshold=180)
# 查看裁片与 warnings，并由识图证据确认 content 和区域；不是自动接受测量。
l, t, r, b = measurement['inkBox']
d.text_box(TEXT_ID, CONFIRMED_CONTENT, (l, source.height-b, r, source.height-t))
evidence_assets = source.register(d, measurement)
d.save(CANDIDATE_DXF)
```

上述转换针对默认未标定的 `CAD=(x,H-y)` 且水平文字。标定、旋转文字按实际变换处理，不把轴对齐外框当作旋转前文字框。`register()` 检查裁片、记录及当前 Drawing 源图哈希，将 PNG 和 JSON 交给 `Drawing.asset()`；在 `d.save()` 前登记以持久化清单。它不自动生成“已复核”结论，也不刷新 `connection-symbol-review.json` 的模型摘要。连接符复核继续走既有独立规则。

这些工具只读取选中的源图与库，不打开原始 DWG、不使用 OCR、不改公共符号库。预览与像素测量均属离线辅助，无法替代后端 Recad 读回、出图、视觉验收或单 JSON 独立重建。
