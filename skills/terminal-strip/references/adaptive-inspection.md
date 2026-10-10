# 整项目图纸与自主补读

模型负责决定还缺哪些证据、下一步看哪里；脚本只提供渲染、裁剪、文字检索、坐标转换和校验。初始概览用于导航，不能作为不可追加的唯一视觉输入。以下动作按问题选择，不是每张图都执行的固定分支。

## 项目边界与覆盖

建立 `project-index.json` 或 `inspect_drawing.py index` 输出的索引，保留每个输入的来源路径、SHA-256、原页码和转换失败。文件名是检索线索，不能替代图面分类。重复内容保留来源映射；图号相同而哈希、修订号或屏柜不同的文件分开处理，不自行选最新版或合并。

目录名不保证所有图纸属于同一实际工程。屏柜归类同时保留图面工程/电压等级/图号体系/修订线索；不同来源出现同名屏柜或同号端子时，先分组并记录关联候选，不能仅凭名称相同跨工程合并。

PDF/图片可直接索引单个源文件或只包含本次源图的目录；不要把同一工作空间中的技能文件、历史输出和缓存列入项目图纸：

```text
python scripts/runtime.py run inspect_drawing index --source /work/input/drawing.pdf --output /work/project-index
```

DWG/DXF 使用 Skill 随附的转换脚本；先通过 `runtime.py doctor --cad` 检查环境：

```text
python scripts/runtime.py run convert_drawings /work/input --output /work/conversion
python scripts/runtime.py run inspect_drawing index --conversion-manifest /work/conversion/manifest.json --output /work/project-index
```

CAD 转换入口、渲染模块和解析器源码随 Skill 提供；Python 依赖与原生程序按 [runtime.md](runtime.md) 准备。不再依赖测试镜像或 XDTerminal 安装目录。不可用时报告转换阻塞，不能根据文件名假定已识别。转换产生的 screening 只是候选提示；保留缺字、字体替换、未支持图元、裁剪或视口问题。不要把解析失败或没有原生文字标成非端子图。

转换报缺少中文字体时，先检查系统字体并为命令指定实际可用的 `TERMINAL_CAD_FONT`。记录字体替换影响，必要时与原生文字对照。重试转换使用新目录（如 `conversion-attempt-02`），保留失败的 manifest 和日志；不要删除旧目录来绕过“输出目录必须为空”的保护。

维护项目级 `coverage.json`：每个 `source_id + page` 的分类（端子/非端子/不确定）、理由、实际看过的视图、所属屏柜/图号的图面证据、识别结果路径和待处理项。完成时页数须与输入索引相符；失败、未检查和不确定页明确列出。结构化结果逐源文件生成，不能把所有文件的第 1 页混为同一页。

沿用索引中的 `source_id`，不以临时上传文件名前缀另造一套标识；存储名只作为别名。使用拼图时标注每个子图的来源、页码和裁剪位置，并记录子图到拼图的映射。`viewed_images` 记实际送入看图工具的路径，不能把仅生成、尚未查看的子图也写成已独立查看。

CAD 的转换页数仅表示成功渲染的页，另外核对 manifest 中的 `skipped_layouts`、`parser_warnings` 和页面质量问题。空布局、未支持图元、外部参照缺失或裁剪范围外的内容不能被“转换成功”掩盖；保留原因并说明是否影响本次端子排范围。单页文字索引失败不应丢掉同文件的其他页，使用其图像继续视觉判断，同时在清单中保留失败状态。

按本轮任务范围收敛。筛选/归类阶段确认页面类型、屏柜归属和图号，记录页间引用及关联候选即可，不提前做整套电气连通性验证。端子类型已明确但图号尾缀含义不明时，保留能读到的原文和未解说明，不必解释每个字符的业务意义才写清单。确认一页就落盘一页；个别字段的疑点不应阻塞其他已确认页，也不能因此反复重读全项目。

## 主动查看与检索

使用发现到的真实技能目录替换命令中的 `scripts/`。查看命令保存 PNG 和同名 `.view.json`，随后必须用 `view_image` 或 `read` 实际看图；命令成功本身不等于看过。`--reason` 记录本次需要解决的具体疑点。

Zelos 的 bash 使用 `/work/...`，内置 `view_image` 使用相对工作空间路径（例如 `inspection/title-01.png`）。命令输出里的绝对路径在传给该工具时去掉 `/work/` 前缀。

```text
python scripts/runtime.py run inspect_drawing view --source /work/input/drawing.pdf --page 1 --bbox 0.65 0.8 1 1 --dpi 600 --output /work/inspection/title-01.png --reason "核实右下角图号与屏柜名称"
python scripts/runtime.py run inspect_drawing search --index /work/project-index/index.json --query 端子 --limit 40
python scripts/runtime.py run inspect_drawing search --index /work/project-index/index.json --source-id SOURCE_ID --page 1 --bbox 0.1 0.2 0.5 0.6
python scripts/runtime.py run inspect_drawing view --source /work/conversion/files/ID/page-001.png --bbox 0.1 0.2 0.5 0.6 --rotate 90 --output /work/inspection/rotated-01.png --reason "读横向排列的侧边接线文字"
```

坐标为原页左上角起的 `[x0,y0,x1,y1]`，范围 0..1；旋转方向为顺时针。PDF 直接渲染所选区域，避免反复放大低清概览。位图裁剪不会创造新细节；达到原始分辨率仍不清楚时，使用原 PDF 更高 DPI 或 CAD 原生文字/更高分辨率转换。扫描件的模糊信息不可凭插值恢复。

查看工具返回的 `effective_dpi` 与 `resolution_capped`。裁剪框太大时，即使请求 900 DPI，也可能因默认 `--max-side 2000` 降到约 300 DPI；重复增大 DPI 不会增加细节。此时缩小到目标字/标题所在的局部，或在查看工具允许时增大 `--max-side`（最高 4096），保留前后视图比较是否真的增加了可读信息。

文字搜索支持整项目、指定文件页及局部框。返回原文、坐标和 CAD handle（如有）；有 `next_offset` 时可继续取下一页。没有匹配不证明图中没有该文字：PDF 文字可能拆字、旋转、编码失真或完全是位图，可换短词、局部框检索，并看原图。原生文字只用于定位和核对；列表顺序、几何邻近和同号出现不证明接线关系。

优先使用索引给出的原页坐标。需要查看 CAD 原生线段时，用该转换页 `native_text` 文件中的 `cad_to_pixel` 变换；CAD 可能有非零原点、不同单位或多个图框，不能假定 420×297 或直接把 CAD 的向上 Y 轴当作图片向下 Y 轴：

```text
python scripts/runtime.py run inspect_drawing cad-map --native-text /work/conversion/files/ID/page-001-text.json --points 10 20 30 40
```

返回原页归一化点，不自动裁掉越界点；越界可能就是 `content-outside-frame` 的线索。

### 选择下一步的依据

- 标题/图号太小：单独看标题栏，提高 PDF DPI；把屏柜、图号、修订和页码分开记录。目录文字可定位目标，最终核对目标页。
- 端子边界不明：扩大包含上下邻域和两侧连接文字的范围，观察排号、连续格线、分隔及侧边标签。混合方向按独立端子排划分，不能用一个 mixed strip 包住全页。
- 细长端子排或大幅图：沿端子序列切片，保留两侧完整接线列和重叠行；不要把整条缩成难以辨认的小图。边缘行继续看相邻图块。
- 多栏、多排或邻排文字相互靠近：沿线核对文字属于哪条端子，不能按最近文本自动绑定。边界修正后重新裁剪受影响区域，旧响应移出当前响应目录，重做覆盖校验。
- 跨页/跨文件延续：用图号、屏柜、端子排名、线号、页码引用定位另一页，再看双方端点。单凭端子号、相似布局或“下一文件”不合并。存在多个候选则保留关联候选及未解原因。
- 原生文字与视觉冲突：保留两者及定位证据，检查旋转、字体替换和重复文字。无法消解时置为 needs_review，不用高置信数字覆盖矛盾。
- 源图缺页、裁剪掉边缘、扫描模糊或缺少对应页：列为明确的未解决项，不补造端子、编号或电气关系。

## 补读证据与最终坐标

每次补读使用新的文件名，保留 `source_sha256/page/page_bbox_norm/rotate_clockwise/reason`。必要时转换补读框：

```text
python scripts/runtime.py run inspect_drawing map-box --view /work/inspection/rotated-01.view.json --bbox 0.1 0.2 0.6 0.8
```

输出是原页归一化框。补读视图不是新的正式 tile；最终 `tileModelResponse` 仍使用原 `crop-manifest` 指定的 tile ID 和坐标。需要把原页框转回原 tile：`tile_x=(page_x-tx0)/(tx1-tx0)`，y 同理。证据超出原 tile 时不要硬裁坐标：修正正式 region/crop 或保留在项目级关联记录中。标题引用、跨页关系和检查记录存于 sidecar，不能向封闭 JSON Schema 塞入未声明字段。

保存 `inspection-log.json`（也可用 checkpoint.md 组织）：疑点、采取动作、查看的图片/文字结果、观察结论、仍缺证据。不要把工具调用次数作为质量目标；清晰区域无需反复补读。同一方法不再增加信息时换证据来源，仍无法解决就保留待复核，完成其余区域。

业务语义以本次原图和领域规则为依据。应用演示数据、实现代码和其他图纸的惯例不能证明本图的左右侧含义；确认不了时保留相应候选和 `manual_review_required`，不要反复搜应用目录来猜测。若报告中仍写有“字形不确定”“侧别待确认”等具体疑点，必须同步到对应字段或区域的复核状态，不能只在报告末尾备注而宣称复核数为 0。常规的人工抽检建议与真正尚未消解的疑点应分开记录。

局部边界已足以可靠裁剪时，先完成一个端子区域的提取与校验，再推进剩余区域。无需为整页建立像素级完美网格后才开始识别；矢量线段和栅格检测用于支持具体疑点，不应变成反复分析整页而迟迟不写结果的前置工程。把“还要查什么”和“已足够确认什么”分别记入检查点。

## 长任务与验收

原始响应、正式裁剪清单、补读日志和逐文件结构化结果落盘。检查点记录已完成/待处理的 source/page/region/tile、疑点与下一步；上下文整理后先回读检查点和相关清单，不能凭压缩摘要重造识别数据。

校验通过只能证明结构与部分几何约束，不能证明识别正确。最终同时检查项目覆盖、全部正式 tile 响应、边界重叠行、跨页引用、随机及低置信字段的原图证据、JSON/Excel 一致性。没有人工真值时报告已核对范围和残留疑点，不宣称整项目准确率 100%。

页数、幅面、图块数、工作表数、端子行数和复核数从最终产物计算并回读，不根据概览外观或记忆猜测。新补读解决某个疑点时记录对应证据；尚未解决的疑点与纯结构校验通过分别报告。
