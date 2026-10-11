# PDF / CAD 连接器与输入框选择

## 版本与运行方式

- PDF 文档：[`@sylphx/anymd` 8.5.1](https://github.com/SylphxAI/anymd/tree/v8.5.1)，MIT；保留上游 LICENSE。
- CAD 图纸：[`@dmytro-prototypes/dwg-mcp-server` 0.2.3](https://github.com/dimitrovakulenko/dwg-mcp-server/tree/v0.2.3)，GPL-3.0-or-later；发布包同时包含运行程序、worker、LibreDWG 数据和 LICENSE。
- Windows CAD worker 缺少 `libiconv-2.dll`，会以 `0xC0000135` 退出。准备脚本补齐 [MSYS2 UCRT libiconv 1.19-1](https://packages.msys2.org/packages/mingw-w64-ucrt-x86_64-libiconv)，校验固定 SHA-256 并保留许可证。运行时不依赖 Git、XDTerminal 或其他应用目录。
- Windows 中文工作空间还会触发 LibreDWG `DWG_ERR_IOERROR`：Rust 传入 UTF-8 路径，worker 的 C 文件访问却使用系统 ANSI 编码。准备步骤保留上游程序，生成带 UTF-8 进程清单的 `dwg-worker-utf8.exe`，通过 `DWG_WORKER_BIN` 选用；校验源文件与生成文件指纹，不修改系统区域设置，不改名或搬动图纸，不扩大 `--allowed-root`。上游修复后可移除这一步。

两项连接器按账号初始化一次，默认启用，统一显示在连接器列表中。用户关闭或删除后不会在下一次刷新时复活。工具通过 Pi 原生 MCP 的 deferred/tool_search 发现和既有授权链路调用，不引入另一套 Agent。CAD 的修改实体工具默认隐藏。

启动命令 `zelos-document-mcp pdf|cad` 在**实际执行设备**解析为准备好的二进制；账号配置不保存某台电脑的绝对安装路径。访问根限制为当前任务工作目录。无 workspace 的 A2A 任务也使用自己的任务目录，不能落入账号共享连接器目录。每个任务独立持有 MCP 服务及 CAD documentId。

开发环境运行 `node scripts/prepare-document-mcp.mjs`；Windows 桌面启动器、桌面打包流程与 sandbox Dockerfile 均包含准备步骤。下载发生在环境准备阶段，识别任务中不运行 npx 下载、不配置其他产品。镜像的源码指纹包含安装脚本和命令解析器。

云端 stdout 桥接使用独立管道及背压转发。直接继承 Node 的非阻塞 stdout 会截断较大的原生图片 JSON-RPC 帧，导致文字工具正常而图片调用超时。

## 图片与 Skill

MCP 图片原样交给模型，同时保存到当前工作目录 `output/mcp/<调用标识>/`，返回路径和 SHA-256，方便导出及后续处理。保存的是源图片字节，不重绘、不改变坐标。

`terminal-strip` 的检查阶段优先通过 MCP 获取原生文字、整页、布局和局部图，不先安装 Python/CAD 转换器。JSON/Excel 的业务 Schema、坐标转换及验证仍使用技能脚本；已有渲染器作为回退。MCP 不替代模型识别，也不保证所有 CAD 字体和自定义实体都能忠实渲染。

样本 PDF 的原生文字检索没有命中“端子”，但渲染能看见端子排，不能把“零命中”当成“无端子排”。PDF 旋转、CAD 世界坐标与图像像素必须保留映射；局部裁剪不能冒充完整页面。详见技能的 `references/mcp-inspection.md`。

## 输入框

- `$` 搜索技能；`/` 仅用于行首的快捷命令、插件指令和提示模板，两个列表分开。
- `@` 搜索已启用且可见的 MCP，附件走原有添加文件入口。
- Enter / Tab 选择、上下键切换、Esc 收起；选中项变为可移除标签，重复选择不重复添加。
- 只提交当前仍可见的 `resourceChoices`。选择本身不发送、不执行。发送失败保留草稿和标签；成功后清空。
- 选择信息单独传递，用户正文保持原样。普通追问、运行中补充/排队及云端助手都在交给模型时生成只对本条消息生效的指定调用说明；移除标签即取消这次显式指定，不是全局卸载或禁用该服务。
- 页面不显示技能/MCP 的“内置/外置”来源标签。

## 验证

2026-10-11，样本来自用户提供的龙湖工程目录，源文件只读，测试副本与证据保存在 `logs/document-mcp-20261011/`：PDF 元数据/原生文字/检索/整页/裁剪，DWG 根目录/打开/类型与实体/布局/整图/裁剪/关闭均调用真实上游程序。

`server/test/document-mcp.test.mjs` 验证真实 PDF 返回超过 64 KiB 的图片、目录边界、桌面执行器图片落盘；设置 `ZELOS_TEST_DOCUMENT_DWG=<样本路径>` 后增加本地中文目录/文件名的打开、渲染与越界拒绝。设置 `ZELOS_TEST_DOCUMENT_CLOUD=1` 后增加 Docker MCP 图片链路，同时提供 DWG 样本时增加云端 DWG 和跨会话 documentId 隔离。

`web/tests/composer-context-ui.cjs` 是隔离 Electron 界面验证，通过 `node web/tests/composer-context-ui.mjs` 执行。它检查实际提交到测试模型的请求，不仅检查标签外观。

这些是工具链、SDK 接线和交互验证；没有把它们当作整工程的端子识别准确率验收。

同日的桌面图纸场景实测还发现：Windows Bash 长命令通过 `-c` 参数传递时会无声截断约 8 KiB 之后的脚本。桌面执行器现复用 Pi 的进程、超时和取消实现，通过标准输入传递脚本；真实长中文 here-document 回写及其后续命令均有回归验证。恢复会话时也要先完成 MCP 目录注册，再恢复当前仍可用的已发现工具，避免历史工具调用在重启后出现 `Tool not found`。

图纸技能的已知方向切片默认保留完整业务列，沿端子排列方向重叠切片；实际表头决定端子排分组，不能用整页象限或同一页列代替。校验通过仅说明结构、证据引用和 Excel 一致，不能代替逐行视觉准确率验收。批量结果仍有未转录区域时必须报告部分完成。

## 后续迁入自有仓库

1. 保留各依赖许可证及对应源码/版本信息。
2. 发布固定版本的 npm 包或多平台 release，准备阶段校验下载，运行阶段保持离线可启动。
3. 更新 server/sandbox 两份依赖锁和 `document-mcp-command.mjs` 的包解析；如果 DWG fork 已包含运行库，删除对应补齐步骤。
4. 上游 schema 变化时重新通过真实 `tools/list` 更新 `document-mcp-catalog.mjs`，运行 digest、目录边界、取消、图片大返回、并行会话和样本测试；不要只改静态工具名。
5. 更新初始化迁移逻辑时保留用户已有的关闭、删除与自定义配置。XDTerminal 继续通过 A2A 提交任务，无需携带这些程序或维护另一套 Agent。
