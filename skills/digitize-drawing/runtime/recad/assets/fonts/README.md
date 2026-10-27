# Recad 基础字体包 1.0.0

本目录随 CAD 服务源码和镜像一起发布，运行时无需安装系统字体或联网下载。字体文件共 15 个，采用 SIL Open Font License 1.1，许可证与原始字体内的版权信息一并保留。

| 文件 | 用途 |
| --- | --- |
| `NotoSansSC-Regular.ttf`、`NotoSansSC-Bold.ttf` | 中文无衬线常规/粗体；来自 Noto Sans CJK 2.004 的简体中文可变 TrueType，固定 wght=400/700 |
| `NotoSerifSC-Regular.ttf` | 中文衬线常规；来自 Noto Serif CJK 2.003 的简体中文可变 TrueType，固定 wght=400 |
| `LiberationSans-*.ttf` | 西文无衬线，常规/粗体/斜体/粗斜体 |
| `LiberationSerif-*.ttf` | 西文衬线，四种字面 |
| `LiberationMono-*.ttf` | 西文等宽，四种字面 |
| `manifest.json` | 字体文件与其真实名称、文件名的映射；没有冒充微软字体的别名 |
| `substitutions.json` | 缺少原字体时允许的显式替换规则，替换会写进任务报告 |
| `sources.json` | 字体包版本、来源 URL、文件大小、SHA-256；派生字体还记录源哈希、工具版本和固定轴参数 |
| `*-LICENSE.txt` | 上游字体许可证，交付时必须保留 |

上游来源：[Noto Sans 2.004](https://github.com/notofonts/noto-cjk/releases/tag/Sans2.004)、[Noto Serif 2.003](https://github.com/notofonts/noto-cjk/releases/tag/Serif2.003)、[Liberation 2.1.5](https://github.com/liberationfonts/liberation-fonts/releases/tag/2.1.5)。中文字体只固定可变字体的重量，使用 fontTools 更新对应字面名称，不转换 CFF 曲线，也不删减其原有字符集。

派生 TrueType 的 `glyf` 记录按 4 字节对齐，不改变轮廓或字距，用于避开当前 fontkit 子集对奇数字节偏移的错误处理。该参数同样写入来源记录。PDF 输出还逐个解码嵌入字形，拒绝“部分字显示、其余字消失”的坏子集。

仅维护人员需要重新获取资源时，使用 `../../scripts/restore_font_pack.py`；脚本核对源字节与输出哈希，工具版本与 `sources.json` 不符时拒绝重建。常规镜像构建直接复制本目录，不运行下载脚本。

这不是原图字体相同的承诺。微软雅黑/黑体/等线映射到 Noto Sans SC，宋体/新宋体映射到 Noto Serif SC，Arial/Times New Roman/Courier New 映射到相应 Liberation 字面。字形和字距可能变化，必须按实际加载字面重新排版和计算范围。没有列入规则的字体、SHX、BigFont、SHAPE 不随意替代，缺少资源仍报错。

需要原字形时，把有使用权的原字体放进服务管理的项目字体目录，或使用显式资源清单/任务包。项目字体优先，详细优先级、目录和严格复建规则见 [服务说明](../../service/README.md)。
