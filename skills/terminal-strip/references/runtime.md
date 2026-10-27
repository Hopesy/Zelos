# 安装与运行

本 Skill 自带确定性的 PDF/图片/CAD 处理、检索、裁剪、校验和 Excel 导出脚本。识别与下一步行动由当前 Agent 决定。无需安装 XDTerminal，也不依赖它的 Python 包、数据库、Codex CLI 或测试镜像。

## Agent 调用

以下 `scripts/` 都替换为发现到的 Skill 实际目录，可在任意任务工作目录调用。先检查一次环境：

```text
python scripts/runtime.py doctor
python scripts/runtime.py doctor --cad
python scripts/runtime.py run inspect_drawing index --source /work/input --output /work/index
python scripts/runtime.py run convert_drawings /work/input --output /work/conversion
```

纯 PDF/图片任务不用检查或安装 CAD。所有后续脚本都用 `runtime.py run <脚本名，不带.py> <参数>`，这样会自动选用已准备的独立 Python 环境和 CAD 解析器；无需在每轮 shell 中重新激活环境。它保留当前工作目录、参数及子进程退出码，不调用模型，也不在执行时自动安装依赖。

`doctor` 输出 JSON，逐项报告包版本、Poppler 是否可执行，以及 CAD 解析器/字体（使用 `--cad` 时）。退出码 0 表示环境就绪，1 表示缺少或不兼容；环境就绪不代表输入图纸一定可解析。

## 普通 Zelos 云端执行环境

仓库的 `packages/execution-runtime/Dockerfile` 从本 Skill 的 `requirements.txt` 安装 Python 依赖，并从 `scripts/cad_native/` 编译原生解析器。使用正常的 `pnpm run sandbox:build` 构建即可；运行任务时无需联网或管理员权限，不再从 XDTerminal 镜像复制环境。依赖及解析器源码纳入镜像更新指纹。

选择 Zelos 的“图纸识别”场景会自动加载本 Skill 的说明与脚本，无需手动导入；续接会话时仍会提供。安装 Skill 与准备执行环境是两件事，场景不会绕过权限自动执行安装。先在所选空间运行 `doctor`，有 CAD 时加 `--cad`；缺项应明确报告。已有容器需在空闲时重新创建才会使用新镜像；不要为了更新依赖中断进行中的任务。

从 Zelos 源码打包时，执行 `node scripts/package-terminal-skill.mjs --output=<新目录>/terminal-strip`。它使用实际技能包校验器验证容量、路径和入口，并排除 Python/.NET 编译缓存；在“扩展中心 → 技能”中导入生成的文件夹。

## 独立安装或本地执行

需要 Python 3.11–3.13。如果默认 Python 不兼容，启动器会检查固定的已安装解释器命令（Windows 的 `py` 和 PATH 中的版本化命令），选用兼容版本；不扫描磁盘、不自动安装 Python。也可用 `py -3.12` 显式指定。准备依赖：

```text
python scripts/runtime.py setup
python scripts/runtime.py setup --cad
python scripts/runtime.py setup --cad --poppler-path "C:/Tools/poppler/bin"
```

首次安装 Python 包需访问包仓库。CAD 没有可用解析器时，`setup --cad` 用 .NET SDK 10 从随附源码构建，首次还原需访问 NuGet；运行已构建的解析器无需安装 .NET SDK。支持 Windows x64、Linux x64/arm64；其他平台可显式配置兼容程序。

依赖写入当前用户的 `~/.cache/zelos/terminal-tools/<依赖指纹>/`，不会改系统 Python 或 Skill 文件夹。可通过 `TERMINAL_SKILL_CACHE` 或放在子命令前的 `--cache-dir <目录>` 选择可写缓存；安装和运行使用相同位置及 Python 主次版本。相同缓存上的并发安装会返回明确提示，等待正在安装的进程完成后重试。

Poppler 和中文字体由执行机器提供：Debian/Ubuntu 可安装 `python3-venv poppler-utils fonts-wqy-zenhei`；Windows 提供原生 Poppler 的 `bin` 目录，字体默认查找系统黑体/微软雅黑。`setup` 不自动提升权限或修改系统软件。离线环境可通过 `setup --wheelhouse <目录>` 使用事先准备的 Python wheels；CAD 则提前构建并复制完整发布目录。

`setup --poppler-path <bin>` 只验证并记住已有目录，不下载 Poppler。后续 `doctor`、`run` 和新会话自动复用；显式 `POPPLER_PATH` 优先。原生程序应放在执行机器维护的稳定目录，携带其 DLL 等依赖，不依赖另一个应用的安装目录。没有已知安装时，直接说明缺项并准备明确的安装来源，不执行 `find /c/Users/...`、`Get-ChildItem -Recurse` 等全盘/用户目录搜索。环境发现不属于项目图纸扫描。

安装命令直接运行，保留实时输出和真实退出码，不接 `| tail`/`| head`；最后再次检查 `doctor --cad` 的 `ready`，不能仅以 pip 输出或管道退出码判断整个环境已就绪。

可选环境变量：

| 变量 | 用途 |
| --- | --- |
| `POPPLER_PATH` | 包含 `pdfinfo`、`pdftoppm` 的目录；优先于 setup 保存的路径，均未设置时使用 PATH |
| `TERMINAL_CAD_CONVERTER` | 原生 `zelos-cad` 可执行文件；默认使用缓存或 PATH |
| `TERMINAL_CAD_FONT` | CAD 替代字体文件；默认自动查找系统中文字体 |
| `TERMINAL_SKILL_CACHE` | 独立依赖缓存的父目录 |

缺失依赖时保留已有结果并报告具体缺项，不能把未转换文件标为非端子图。CAD 字体替代、未支持图元、跳过布局和原始坐标变换会保留在转换清单里。

## 代码来源与边界

确定性转换模块及原生解析器源自 XDTerminal 的图纸转换实现，现随 Skill 独立打包；已移除其应用路径、日志服务和运行环境导入。原生解析库固定 ACadSharp 3.8.0，许可证随 `scripts/cad_native/THIRD-PARTY-NOTICES.txt` 提供。PDF 渲染依赖 Poppler，Python 依赖版本见唯一清单 `requirements.txt`。

CAD 转换同时保存整页 PNG、查阅 PDF、原始图元场景、原生文字、来源哈希和变换矩阵。识别、裁图和证据统一使用转换 manifest 中的整页 PNG，保持原始尺寸及像素；项目派发时传入完整原件、转换 manifest 和全部 PNG。解析器对单文件大小、图元数量和转换超时设有保护；大项目可分批处理，失败项须留在覆盖清单中。
