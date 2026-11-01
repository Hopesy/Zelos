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

仓库的 `packages/execution-runtime/Dockerfile` 的 full 目标从本 Skill 的 `requirements.txt` 安装 Python 依赖，并准备现有 DWG MCP 及 Pi MCP 适配入口。CAD 解析和渲染由固定版本的 DWG MCP 提供，依赖与适配入口纳入镜像更新指纹。桌面版本同时提供此入口；后端开发与回归使用本机进程。

选择 Zelos 的“图纸识别”场景会自动加载本 Skill 的说明与脚本，无需手动导入；续接会话时仍会提供。安装 Skill 与准备执行环境是两件事，场景不会绕过权限自动执行安装。先在所选空间运行 `doctor`，有 CAD 时加 `--cad`；缺项应明确报告。已有容器需在空闲时重新创建才会使用新镜像；不要为了更新依赖中断进行中的任务。

从 Zelos 源码打包时，执行 `node scripts/package-terminal-skill.mjs --output=<新目录>/terminal-strip`。它使用实际技能包校验器验证容量、路径和入口，并排除编译缓存；在“扩展中心 → 技能”中导入生成的文件夹。

## 独立安装或本地执行

需要 Python 3.11–3.13。如果默认 Python 不兼容，启动器会检查固定的已安装解释器命令（Windows 的 `py` 和 PATH 中的版本化命令），选用兼容版本；不扫描磁盘、不自动安装 Python。也可用 `py -3.12` 显式指定。准备依赖：

```text
python scripts/runtime.py setup
python scripts/runtime.py setup --cad
python scripts/runtime.py setup --cad --poppler-path "C:/Tools/poppler/bin"
```

首次安装 Python 包需访问包仓库。`setup --cad` 检查宿主提供的 DWG MCP 适配入口；桌面版由应用自动配置。独立运行时配置 `ZELOS_CAD_MCP_BRIDGE` 与 `ZELOS_CAD_MCP_NODE`，并通过宿主构建步骤准备固定版本 DWG MCP。MCP 协议、请求和进程关闭复用 Pi SDK 的公开 API。

依赖写入当前用户的 `~/.cache/zelos/terminal-tools/<依赖指纹>/`，不会改系统 Python 或 Skill 文件夹。可通过 `TERMINAL_SKILL_CACHE` 或放在子命令前的 `--cache-dir <目录>` 选择可写缓存；安装和运行使用相同位置及 Python 主次版本。相同缓存上的并发安装会返回明确提示，等待正在安装的进程完成后重试。

Poppler 和中文字体由执行机器提供：Debian/Ubuntu 可安装 `python3-venv poppler-utils fonts-wqy-zenhei`；Windows 提供原生 Poppler 的 `bin` 目录，字体默认查找系统黑体/微软雅黑。`setup` 使用当前用户权限。离线环境可通过 `setup --wheelhouse <目录>` 使用事先准备的 Python wheels；CAD 使用已随宿主准备的 DWG MCP 文件。

`setup --poppler-path <bin>` 只验证并记住已有目录，不下载 Poppler。后续 `doctor`、`run` 和新会话自动复用；显式 `POPPLER_PATH` 优先。原生程序应放在执行机器维护的稳定目录，携带其 DLL 等依赖，不依赖另一个应用的安装目录。没有已知安装时，直接说明缺项并准备明确的安装来源，不执行 `find /c/Users/...`、`Get-ChildItem -Recurse` 等全盘/用户目录搜索。环境发现不属于项目图纸扫描。

安装命令直接运行，保留实时输出和真实退出码，不接 `| tail`/`| head`；最后再次检查 `doctor --cad` 的 `ready`，不能仅以 pip 输出或管道退出码判断整个环境已就绪。

可选环境变量：

| 变量 | 用途 |
| --- | --- |
| `POPPLER_PATH` | 包含 `pdfinfo`、`pdftoppm` 的目录；优先于 setup 保存的路径，均未设置时使用 PATH |
| `ZELOS_CAD_MCP_BRIDGE` | 宿主 Pi MCP 适配入口 `cad-mcp.mjs`；桌面自动注入，full 镜像默认 `/opt/zelos/cad-mcp.mjs` |
| `ZELOS_CAD_MCP_NODE` | 运行宿主适配入口的 Node；默认从 PATH 查找 |
| `TERMINAL_CAD_FONT` | 历史转换证据使用的替代字体；当前渲染使用 DWG MCP 的字体处理 |
| `TERMINAL_SKILL_CACHE` | 独立依赖缓存的父目录 |

缺失依赖时保留已有结果并报告具体缺项，不能把未转换文件标为非端子图。CAD 字体替代、未支持图元、跳过布局和原始坐标变换会保留在转换清单里。

## 代码来源与边界

确定性转换与交付合同保留已有 Skill 实现，CAD 解析与渲染统一复用 DWG MCP 0.2.3。Pi MCP 1.4.0 负责连接、工具调用、超时与关闭，薄适配将原生结果映射为识别页。PDF 渲染依赖 Poppler，Python 依赖版本见唯一清单 `requirements.txt`。

CAD 转换按有内容的模型空间及纸空间视图保存 PNG、SVG、查阅 PDF、文字坐标、图元清单和来源哈希。每个视图一页，图像边长上限 4096；文字框依据 SVG 字体大小估算并标明来源。识别、裁图和证据统一使用转换 manifest 中的 PNG，保持像素；项目派发时传入完整原件、转换 manifest 和全部 PNG。宿主使用独立 MCP 会话重新读取原件，核对布局、图元覆盖及 PNG/SVG 哈希。旧转换记录与新引擎页数或范围不同的图纸需重新转换；未覆盖图元和解析告警保留在诊断中。单文件大小、图元数量和总处理时间均设置预算，失败项保留在覆盖清单中。
