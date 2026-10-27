# Pi 工具契约与 Zelos 执行器改造依据

调研与验证日期：2026-09-28。范围是本地 Pi 源码、Zelos 实际安装的依赖及当前工具注册链。本文记录实际行为、已有测试和迁移要求；本轮没有切换生产工具，也没有实现桌面执行器。

## 1. 版本与证据范围

- 下载源码：`C:\Users\zhouh\Downloads\pi-main\pi-main`。
- 实际 SDK：`apps/server/node_modules/@earendil-works/pi-coding-agent`，版本 `0.87.1`。
- SDK 实际解析到的 Agent Core：上述包自身的 `node_modules/@earendil-works/pi-agent-core`，版本 `0.87.1`。不能假定依赖已提升到 `apps/server/node_modules`。
- 下载源码的对应两个 package.json 同样标记为 `0.87.1`。这不能代替内容核对。
- [审计脚本](../../../scripts/audit-pi-tools.mjs) 与[机器可读记录](../qa/PI-TOOLS-AUDIT.json) 保存 8 个工具的参数 schema、预处理/执行模式/渲染器元信息、版本和文件哈希。

本次对 22 个关键文件做 TS/JS 构建形式归一化比较，21 个一致：8 个内置工具、截断/输出累积/文件互斥/路径等辅助实现，以及经典 `agent-loop` 均匹配。`agent.ts` 与已安装的 `agent.js` 不匹配：下载源码有 `onProviderStreamEvent` 的字段、赋值和向流配置的传递，安装包缺少该钩子。归一化比较只是源码差异检测，不证明行为完全等价；行为基线使用实际安装包。

本文所说的“Pi 内置工具”特指 `packages/coding-agent/src/core/tools` 的 8 个工具。默认 coding tool 集合是 `read / bash / edit / write`，其余可通过工厂启用。仓库里还存在另一套新 harness 工具，详见第 5 节，不能混用接口。

## 2. 八个工具总览

`50 KiB = 51,200 字节`，不是 50,000 字符。以下上限主要约束工具正文，后附提示和结构化元数据还会增加传输大小。

| 工具 | 参数 | 原生输出规则 | 主要结果/依赖 |
| --- | --- | --- | --- |
| `read` | `path`；可选 `offset, limit` | 从指定行开始保留头部，最多 2,000 行或 50 KiB；offset 从 1 开始 | 文本/图片；截断详情及继续读取提示；不生成普通文本副本 |
| `write` | `path, content` | 整体 UTF-8 覆盖，创建父目录；没有 Pi 自带的 2 MB 限制 | 成功文本；文件系统；与 edit 共用文件写入队列 |
| `edit` | `path, edits[{oldText,newText}]` | 同一份原文中定位全部替换；唯一、不重叠 | 文本及 `diff, patch, firstChangedLine`；保留 BOM/换行风格 |
| `bash` | `command`；可选 `timeout`（秒） | 保留尾部 2,000 行或 50 KiB；超限保存完整日志 | Bash、进程树取消、流式更新、完整输出路径 |
| `powershell` | 与 bash 相同 | 共用 Shell 输出管理，独立 PowerShell 启动逻辑 | Windows，优先 pwsh，日志前缀独立 |
| `grep` | `pattern`；可选 `path, glob, ignoreCase, literal, context, limit` | 默认 100 个匹配，正文 50 KiB；每行最多 500 个 JS 字符 | `rg`；文件名、行号、上下文；匹配/字节/长行限制分别记录 |
| `find` | `pattern`；可选 `path, limit` | 默认 1,000 个结果，正文 50 KiB | `fd`，或自定义 glob；相对搜索根目录的路径 |
| `ls` | 可选 `path, limit` | 默认 500 个直接子项，正文 50 KiB | 文件系统；非递归、含隐藏项、目录后缀 `/` |

`grep / find / ls` 将通用截断器的行数上限设置为极大值，使用各自的结果数量上限；不能统一套用“所有工具最多 2,000 行”。大部分数值 schema 只是 `Type.Number`，不能假设它们都声明了正整数校验。工具自身还有不同的归一化规则，例如 grep 将 limit 至少取为 1。产品如增加更严格的输入限制，需要明确记录这是 Zelos 策略。

### 2.1 read：头部截断、继续读取和图片

执行顺序是解析路径、检查访问、识别图片、读取文件，再对文本应用 offset/limit 和 `truncateHead`。文本实现首先拿到整个文件 Buffer；指定只看一行也不等于只进行一行的磁盘或网络读取。

例如一个 2,505 行且没有先触发字节上限的文件：

```text
read({"path":"large.txt"})
→ 第 1—2000 行原文
  [Showing lines 1-2000 of 2505. Use offset=2001 to continue.]

read({"path":"large.txt","offset":2001})
→ 第 2001—2505 行原文
```

所以“从末尾截断”如果指删掉超出的后半部分，是准确的；**保留下来的是当前读取区间的前部**。尾部保留和完整临时日志属于 bash/powershell 的行为。

- 手动 limit 先截取区间，然后仍受 2,000 行/50 KiB 限制。中文按 UTF-8 字节计算，可能远未到 2,000 行便触发限制。
- 超限提示携带本次起止行、总行数、下一个 offset；只因手动 limit 尚未读完时使用剩余行数提示。正文不会自动给每行添加行号。
- 正常文本 read 不提供 `fullOutputPath`，也不创建临时副本。下一次继续读取原路径。读取到末尾时不再附继续提示。
- 单个首行本身超过 50 KiB 时，不返回半行，提示使用 `sed / head` 等方式获取片段，并设置 `firstLineExceedsLimit`。这个字符串是给模型看的建议，不应由桥接层自动执行；路径带空格、Windows Shell 和权限都需要另行处理。
- offset 超出文件行数会报错。当前文本分页使用 `split("\n")`，末尾换行会形成最后一个空项；例如 `first\n` 的 offset=2 返回空文本。已记录测试，迁移时不顺手改变计数。
- 默认按 UTF-8 处理文本，不能把它当成 PDF、Word、Excel 的内容提取工具。
- 图片通过文件头识别，不能只看扩展名：有效 PNG 即使叫 `.bin` 也可返回图片；伪 `.png` 可以按文本处理。当前检测涉及 PNG/JPEG/GIF/WebP/BMP，具体魔数及排除分支以 `mime.ts` 为准，并非支持所有图片变体。
- 图片处理包含调整尺寸、格式处理（如 BMP 转 PNG）和模型输入能力适配。返回的是文本与 `image` 内容块，后者有 MIME 和 base64。网络传输不能只保留显示文本。
- 提前取消会拒绝执行；进行中的文件系统操作不保证立即停止。远端执行器必须区分“调用不再等待结果”和“底层操作确实结束”。

源码：`core/tools/read.ts`、`truncate.ts`、`utils/mime.ts`、`image-process.ts`。

### 2.2 write：整体写入与取消后的状态

原生 write 创建父目录并覆盖完整内容，按照传入字符串写 UTF-8，不自动添加换行，不自动修复 BOM。成功返回 `Successfully wrote to ...`，通常没有 details。Zelos 现有 `write_file` 的 2 MB 限制、Office 扩展名拒绝、输入文件只读和成果登记，都属于项目自己的规则。

write/edit 共用按文件路径建立的进程内互斥队列。已有文件尝试 realpath，其他情况使用解析路径。锁不会因为 AbortSignal 到来就提前释放，而是等实际 await 的写入结束，避免第二个写入越过未结束的第一个写入。

这不是磁盘事务或跨进程锁：没有自动临时文件替换、跨设备互斥或外部编辑器的版本校验。取消也不代表回滚——文件可能已经写完，后续检查才发现已取消。远端调用遇到断网、超时或取消，必须保留“结果未知”的状态并核对文件，不能直接重放写入。

源码：`core/tools/write.ts`、`file-mutation-queue.ts`。

### 2.3 edit：多处修改、匹配和差异

当前正式 schema 为 `edits` 数组。`prepareArguments` 兼容历史顶层 oldText/newText、JSON 字符串形式的 edits，以及单个 edit 对象。若封装工具时只抄 name/schema/execute，漏掉这个预处理函数，就会丢失原生兼容行为。

- 所有替换都定位于**同一份原始文件**。第一处替换生成的文本不会成为第二处 oldText 的匹配对象。
- 拒绝空替换集合、空 oldText、找不到目标、多处匹配、重叠区域及整体没有实际变化的编辑。
- 先计算和验证全部替换，再进行一次文件写入。因此匹配失败不会只应用一半编辑；但写文件本身仍不是事务，不能将其等同于防断电的原子提交。
- 优先精确匹配，再进行模糊匹配；相关规则涉及 NFKC、每行尾部空白、弯引号、Unicode 横线及空格。唯一性检查也考虑模糊归一化，不是“有一个精确命中就一定安全”。
- 匹配时处理 BOM、CRLF/CR/LF，写回恢复 BOM 和检测到的换行风格；模糊匹配不应把无关行一起规范化。测试覆盖了含 Unicode 的未修改内容。
- details 中 `diff` 用于易读差异，`patch` 是 unified patch，`firstChangedLine` 是首个变化行；不要把两个差异格式互换或只保留成功文本。
- 写入队列与取消限制同 write。无法自动防止用户编辑器在读写之间修改文件；Zelos 需要自己的版本/哈希前置条件或冲突策略。

源码：`core/tools/edit.ts`、`edit-diff.ts`、`file-mutation-queue.ts`。

### 2.4 bash：流、尾部截断、日志与错误

每次调用启动新 Shell；上次的 `cd` 和环境变量修改不会成为下一次调用的会话状态，文件变化则保留。工厂 cwd 可以被执行上下文 cwd 覆盖，选项还可以提供命令前缀及 spawn hook。

- `timeout` 单位为秒，原生无默认超时；需要有限、正数，并受 Node 定时器毫秒范围约束。Zelos 若设置任务级上限，应明确为产品限制。
- stdout/stderr 合并到同一输出流，按收到数据的顺序累积。流式解码能处理一个 UTF-8 字符跨多个数据块的情况。
- 初始更新可能没有内容；后续约 100 ms 节流。经典工具的 onUpdate 返回**截至当前的有界输出快照**，不是逐字增量。UI 反复追加会造成重复和闪烁，应按 toolCallId 更新当前快照。
- 保留最后 2,000 行或 50 KiB，先到哪个边界就按哪个处理。单个超长末行允许返回 UTF-8 边界完整的后缀，并标记 `lastLinePartial`。
- 一旦超过行数或字节上限，保存整个输出到系统临时目录的 `pi-bash-<随机值>.log`，包括触发超限前的内容。最终文本含截断提示/范围及完整日志路径，details 包含 `truncation, fullOutputPath`。
- 2,000 行各以换行结束，不会仅因最后一个换行被算成 2,001 行。这与 read 的分页 split 行为需要分开看待。
- 没有输出时返回 `(no output)`。非零退出码会抛错，保留输出和退出状态；自定义执行器返回 null 状态不能当作成功。
- 超时和取消的错误消息保留部分输出；发生截断时也包含完整日志路径。错误路径不保证仍有成功结果的 details，桥接层必须保留 Error.message 及失败标记，不能只返回“执行失败”。
- 默认执行器负责取消进程树；Windows 使用系统 taskkill，POSIX 使用进程组。迟到的输出更新不应覆盖已完成结果，日志写入需要完成后才返回。
- 默认进程环境来自执行进程。把云端 process.env 序列化给本机是错误的边界设计；模型密钥、服务端凭据不能随工具调用下发。本机环境应独立组装。

远端迁移中，完整日志必须在执行设备产生，后续 read 也必须路由到同一设备。不能把本机 `C:\...\Temp\pi-bash-....log` 交给 Linux 后端自行读取，也不能为此放开整个临时目录。应保存调用与日志的归属关系、生命周期和磁盘配额，使当前任务能够继续分页读取自己的日志。

源码：`core/tools/bash.ts`、`output-accumulator.ts`、`truncate.ts`、`utils/shell.ts`。

### 2.5 powershell：共享输出逻辑，独立 Shell 语义

这是独立工具，不是把 bash 改名。当前默认实现针对 Windows，优先 `pwsh.exe`，否则 `powershell.exe`，以无 Profile、非交互等参数执行，并设置输出编码。它复用上述截断、更新和日志管理，日志名使用 `pi-powershell-` 前缀。

本机已实际验证中文 stdout 和 stderr 的 UTF-8 结果。工具描述和系统提示必须让模型知道当前可用 Shell；不能把 Bash 语法悄悄送入 PowerShell，或者拿云端 Linux Shell 执行本机 Windows 路径。Git Bash 和 WSL 的选择也会影响实际路径可见性，需要执行设备报告能力。

源码：`core/tools/powershell.ts`、`bash.ts`、`utils/shell.ts`。

### 2.6 grep：外部搜索进程及三层限制

默认调用 rg 的 JSON 输出模式，带行号、无颜色、包含隐藏文件，并通过 `--` 隔开选项与 pattern/path。测试覆盖了以 `--` 开头的字面量模式，不会被当成命令参数。

- pattern 默认为正则，可用 literal 改成字面量；还有 glob、大小写及前后上下文选项。
- 匹配行显示 `path:line: text`，上下文行显示 `path-line- text`。相邻匹配的上下文块可能重叠，不保证自动去重。
- 默认 100 个匹配；每行正文先截成 500 个 JS 字符，再对整体输出应用 50 KiB 上限。匹配计数、行截断和字节截断分别记录。
- 达到 100 个匹配，不保证最终能看到 100 行。测试中的长行加路径前缀触发字节限制，最终只能容纳少于 100 个匹配行。提示会引导提高 limit、缩小搜索范围或用 read 获取完整行。
- 无结果是正常返回 `No matches found`；rg 的无匹配退出码与执行错误区分处理，达到匹配限制主动终止也不应变成失败。
- `.gitignore` 行为取决于 rg 调用环境。当前实测：Git 工作树内会遵守；普通非 Git 目录内的 `.gitignore` 不产生相同效果。隐藏文件可被搜索，不能把“含隐藏项”误解为“忽略所有排除规则”。
- 上下文内容读取失败有占位提示，不能伪造为真正文件内容。
- **GrepOperations 只有 isDirectory/readFile 等文件接口，搜索仍在工具进程中 spawn rg。** 将 readFile 改成 RPC 不会让搜索进程自动去远端。必须派发完整 grep 调用，或明确重做完整搜索后端。

源码：`core/tools/grep.ts`、`truncate.ts`、`utils/tools-manager.ts`。

### 2.7 find：文件名 glob 与 fd

默认执行 fd，工具管理器支持查找相应二进制（包括 fdfind）。使用隐藏项、glob、无颜色等选项，默认 1,000 个结果。普通目录外的 `.gitignore` 处理和 grep 不同：未检测到 Git 根时添加 `--no-require-git`；处在 Git 仓库内则保留 fd 自身的仓库边界行为。

- 不含 `/` 的 pattern 按文件名匹配；包含 `/` 时启用 full-path，必要时前置 `**/`，以便相对路径模式匹配实际绝对候选路径。
- Windows 完整路径的分隔符会转换到 fd 可匹配形式；输出相对搜索根目录并使用 `/`，目录结果可以保留末尾分隔符。
- 无结果正常返回 `No files found matching pattern`；数量/字节限制在提示和 details 中分别记录。它没有普通结果 offset 分页，也不生成完整结果临时文件。
- 默认分支非零退出且没有输出会报错；如果已有部分输出，源码允许返回这些结果。因此成功结果不一定证明 fd 的扫描过程毫无错误；这是已发现的上游行为，不在迁移时暗中改动。
- 自定义 `FindOperations.glob` 是另一条完整后端路径，会收到 limit 和忽略 node_modules/.git 的选项。**自定义后端负责执行这些规则**：Pi 不会再次把返回数组强制裁成 limit。测试中后端在 limit=1 时返回 3 项，3 项都会进入正文，并附限制提示。
- 当前机器测试没有安装/下载 fd；已验证自定义 glob 分支，并逐段检查默认 fd 分支源码。发布前仍需对随应用分发的实际 fd 执行相同 fixture 验证，不能把这一项写成已通过原生端到端测试。

源码：`core/tools/find.ts`、`utils/tools-manager.ts`。

### 2.8 ls：单层列举，不是 list_files

列举指定目录的直接子项，默认 cwd；包含隐藏项，不遵守 `.gitignore`，不递归。按不区分大小写的 localeCompare 排序，目录加 `/`。实现使用 stat，可能跟随链接；不能取得信息的条目会跳过。

默认最多 500 项，正文 50 KiB；空目录返回 `(empty directory)`，不存在的路径或普通文件作为目录会报错。超限提示提高 limit，没有 offset 分页。可替换 exists/stat/readdir，但这些操作接口并不都接收 AbortSignal，取消调用不等于所有已发起 stat 立即中断。

Zelos 的 list_files 是递归工作空间列表，不能不改提示与调用方就用 ls 替代。

源码：`core/tools/ls.ts`。

## 3. 截断、路径、图片与 UI 的共同契约

### 3.1 不能在传输层再次粗暴截断

通用截断详情含 `content, truncated, truncatedBy, totalLines, totalBytes, outputLines, outputBytes, lastLinePartial, firstLineExceedsLimit, maxLines, maxBytes` 等字段。它们是模型继续取内容、UI 显示摘要以及调试的依据。

输出正文限制之后还会追加提示，details 又可能重复携带截断后的 content。因此整个 JSON 可以超过 50 KiB；图片块则有另一种大小来源。不能把整个传输包再裁到 51,200 字节，否则末尾的 offset/完整日志路径很容易丢失。传输需设置适合结构化结果的配额、分帧和背压；超出产品上限应明确失败或采用可继续读取的产物引用，不能裁断 JSON 或谎报成功。

### 3.2 cwd 不构成文件访问边界

原生路径处理支持相对/绝对路径、`~`、file URL、开头 `@`、部分 Unicode 空格规范化；Windows 还支持 `/c/`、`/mnt/c/`、`/cygdrive/c/` 形式。read 有 macOS 文件名的额外兼容逻辑，不能统一用简单字符串拼接替换。

在隔离测试目录内已经实测：read 可从 cwd 使用 `../` 访问外部目录，也会跟随指向外部目录的 Windows junction。Pi 默认依赖运行进程的 OS 权限，并不把 cwd 作为沙箱根。

Zelos 本机执行器必须在本机做规范化与授权根校验，覆盖驱动器、UNC、符号链接/重解析点。云端 Linux 不能替 Windows 自行 path.resolve，也不能仅用字符串 startsWith 判断根目录。写入不存在的文件还需要检查最近存在父目录，并考虑校验与使用之间的链接变化。Shell 的文件访问不能仅靠校验 cwd 限制，需要独立的命令权限/隔离策略。

### 3.3 TUI 渲染与模型结果是两层

ToolDefinition 的 renderCall/renderResult 面向 TUI，不是 Web 可直接使用的 Vue 组件；不能通过 JSON 发送渲染函数。TUI 折叠展示少量 Shell 行、把路径/行范围呈现在标题上，并不改变发给模型的原始结果。

Zelos 应传输 content blocks 和 details，再用 Vue 组件展示工具名称、运行位置、路径、范围、diff、输出、继续读取和错误状态。Shell 更新按快照替换；UI 可折叠，但不能改变模型可用的提示。图片信息不能只留下“已读取图片”这段文字。

AgentSession 在 afterToolCall 链路还会归一化工具图片，并在扩展结果处理之后进入后续记录。经典核心循环测试能证明内容块没有被核心丢弃，但不能代替所有 provider 对图片的最终编码验证。当前 Zelos 的公开诊断会裁剪较长 JSON 并剔除图片数据；这种诊断结果必须继续与模型使用的完整结果分开。

## 4. 工具执行链：不能只迁移 execute

Zelos 当前从 `createAgentSession()` 进入经典 Agent / agent-loop。一次调用大致经过：

```text
模型 toolCall
  → tool_execution_start
  → 查找工具 / prepareArguments / 参数校验
  → beforeToolCall
  → execute(signal, onUpdate, ctx)
  → afterToolCall
  → tool_execution_end / toolResult / 下一轮模型
```

- start 事件早于校验和真正执行，不代表文件已经写入。UI 的“执行中”和副作用回执需要区分。
- 参数准备发生在验证之前；验证会处理部分类型转换，并移除严格 schema provider 对可选非 nullable 字段传来的 null。不能绕开现有校验，将原始 toolCall 直接执行。
- 找不到工具、校验失败、before hook 拦截，都不应进入产生副作用的 execute。
- 默认同一批工具**并行执行**；准备阶段串行，允许执行的调用可以并发。结束事件按完成先后发出，最终 toolResult 消息按调用顺序写入。
- 设置全局 sequential，或批次内任意工具声明 `executionMode: "sequential"`，会让整批逐个执行。8 个内置定义本身均继承 Agent 默认策略。
- write/edit 的队列只保护同进程中的相关文件修改，不覆盖 read、Shell 或外部编辑器。模型在同一批次提交“写文件后读取”并不天然有依赖保障。
- execute 抛错后核心生成 isError 结果并保留错误消息；不要在网络层捕获后包装成普通成功文本。保留 content、details，以及调用链使用的 usage/terminate 等字段；用结构化失败协议重建错误。
- 更新事件应在结束之前完成交付；迟到的回调不再进入最终 transcript。重连重放需要序号和最终状态，避免迟到快照覆盖已完成 UI。
- 当前 terminate 的批次行为需要特别注意：只有全部已完成工具结果都要求终止时才停止继续循环。一个工具请求 terminate、另一个普通完成，并不等于立即阻断整批的后续行为。不能把它当成本机权限闸门。

对应测试：[执行链基线](../../server/test/pi-tool-pipeline.test.mjs)。这组测试使用实际安装 Core、确定性模型流替身，不调用外部模型。

## 5. 仓库中的另一套 harness 不能直接替换当前 SDK

`packages/agent/src/harness` 定义了 `ExecutionEnv`，组合 FileSystem/Shell，并提供另一个 read/write/edit/bash 工具集合。它有值得借鉴的设计，但不是 Zelos 当前 SDK 已经在使用的执行器：

| 项目 | 当前 coding-agent / 经典 Agent | 新 harness |
| --- | --- | --- |
| 工具集合 | 本文 8 个内置工具 | harness/tools 中另一组 4 个基础工具 |
| execute 形态 | `id, args, signal, onUpdate, ctx` | `id, args, onUpdate, toolContext, invocation, context` |
| 文件接口 | 各工具自己的 Operations | ExecutionEnv 的文件方法，Result 类型表达错误 |
| Shell 更新 | 经典 bash 提供有界快照 | replace/append/slide/metadata 等事件，需对应合并函数 |
| 输出控制 | coding-agent 输出累积与临时日志 | Shell capture 在执行端提供界限、尾部保留及 spill |
| 图片处理 | coding-agent 自带处理链 | 原生处理器可以注入，能力不能假定完全一致 |

新 harness read 仍有先读整个二进制再分页的实现，不能只因接口叫 ExecutionEnv 就假定远程读是按需分段的。FS 接口约定、取消上下文、Result 错误与 throw 的区别也不能忽略。

仓库 `experimental/micro` 还存在另一层工具适配和 128 KiB/2,500 行等外层限制；它不是本项目的 2,000 行/50 KiB 实现。新 harness 本身也没有替 Zelos 实现设备注册、授权、WSS、断线恢复或成果管理。

因此本轮采用的迁移依据是：保留当前 Agent SDK，在工具边界派发完整调用；执行设备复用同一套已核对的 coding-agent 工具。新 harness 作为以后单独评估的演进方向，避免一次修改同时更换循环、工具语义和传输协议。

## 6. Zelos 现有工具逐项映射

`apps/server/src/agent.ts` 使用 `noTools: "builtin"`，当前启用的是项目自己的工具。**接入 Pi SDK 不等于已经启用这 8 个原生工具。** 当前注册面包含 28 个名称（其中 view_image 取决于视觉能力）；下面记录迁移位置与不能丢的现有行为。

| 现有工具 | 当前意义 | 本机工作空间改造要求 |
| --- | --- | --- |
| `view_image` | 读取并处理图片，进入模型视觉输入 | 在文件所属设备读取；保留图片块与模型适配 |
| `list_files` | 递归工作空间文件列表及数量/目录过滤 | 在本机扫描；与单层 ls 分别定义用途 |
| `read_file` | 文档内容提取；零起点字符 offset，默认 length 12,000、最大 16,000 | 与 Pi read 的一基行号分页分开；本机提取或明确传输到云端解析 |
| `search_file` | 搜索提取后的文档文字 | 保留文档搜索，不用原生 grep 冒充 Office 内容搜索 |
| `present_files` | 将已登记成果放入任务侧边栏 | 使用成果身份与设备元信息；呈现不等于公开分享 |
| `write_file` | 受限文本写入、输入文件保护、成果登记与事件 | Pi write 之外补齐成果登记、大小/类型策略；不丢侧边栏 |
| `create_document` | 生成 Word 文档 | 生成/落盘的位置与工作空间一致，或明确完成产物传输 |
| `create_spreadsheet` | 生成 Excel 文件 | 同上；保留格式、输入校验和成果登记 |
| `create_presentation` | 生成演示文件 | 同上；不能仅把云端生成的路径当成本机路径 |
| `ask_user` | 等待用户补充输入 | 交互和任务状态留云端；明确等待期间并发工具的策略 |
| `update_plan` | 更新任务步骤 | 状态留云端，不能被本机断线导致重复或乱序更新 |
| `finish_task` | 校验完成条件与成果 | 当前会 stat 后端文件；本机成果改为设备验证/版本回执 |
| `render_artifact` | 容器渲染成果、截图与审阅版本 | 明确使用本机渲染器还是上传指定文件；保留审阅依据 |
| `inspect_preview` | 检查预览截图和日志 | 根据预览所在设备路由，不把本机 localhost 解释为云端地址 |
| `workspace_exec` | 持久 Linux Docker 工作区，无网络，默认 120 秒、上限 900 秒 | 保留云端模式；本机 bash/powershell 的权限、环境和时长单独定义 |
| `install_dependencies` | 受控 npm 安装、禁用安装脚本等规则 | 保留授权；本机与云端依赖目录不可混用 |
| `import_repository` | 从公开 GitHub 下载仓库并在工作区初始化 Git | 按目标执行位置落盘；保留大小与来源约束，不等于推送远端 |
| `start_preview` | 长驻开发服务及预览代理 | 建立设备归属、端口/生命周期与受限访问通道 |
| `suggest_memory` | 账号记忆建议 | 留云端，与本机文件执行无关 |
| `web_search` | pi-web-access 公共网络检索，支持多查询及时间/域名筛选 | 可留云端 |
| `fetch_content` | pi-web-access 网页正文提取及地址限制 | 可留云端，保持现有访问限制 |
| `get_search_content` | 按 responseId 分页或查找已取得的资料 | 按账号/会话隔离缓存 |
| `create_pdf` | 生成 PDF 与登记成果 | 目标路径/执行位置一致；云端生成时显式交付本机 |
| `ocr_file` | 对文件运行 OCR | 文件所属设备和 OCR 依赖能力一致，或明确上传范围 |
| `run_code` | 临时隔离容器，时间/内存/输入大小限制 | 不等于本机任意 Shell，保留两者区别 |
| `browse_url` | 沙箱浏览器访问公共页面 | 可留云端；访问本机浏览器/内网属于另一项能力 |
| `convert_document` | LibreOffice 等容器转换 | 本机提供转换能力或显式上传输入，不隐式读取云端同名路径 |
| `create_media` | 云端媒体任务提交、授权和费用相关状态 | 可留云端；本机素材上传范围明确，提交结果未知时禁止盲目重试 |
| `get_media_job` | 查询媒体任务及获取成果 | 云端状态查询；交付本机成果需要独立同步 |

相关实现：[agent.ts](../../server/src/agent.ts)、[agent-execution.ts](../../server/src/agent-execution.ts)、[extension-tools.ts](../../server/src/extension-tools.ts)、[tool-permissions.ts](../../server/src/tool-permissions.ts)。

现有写入/命令回执和授权封装按工具名分类。以后新增原生 `write/edit/bash/powershell` 时必须更新分类；这些名称当前不在原有集合中。当前的 started/completed/failed 记录也不是跨设备“恰好执行一次”的保证。问询/结束任务与并行副作用的策略属于待实现和待验证项，本文没有把潜在竞态当作已经复现的线上故障。

项目使用自定义系统提示。不能假定启用原生 ToolDefinition 后 SDK 就会自动把默认工具指导完整附加到提示里；需要同步工具列表、Shell 语法、cwd、权限、分页单位和日志继续读取说明，避免模型仍按 read_file 的字符分页去调用 read。

本次不扩展第三方互联模块。

## 7. 后续实现必须满足的条件

1. **设备与工作空间归属**：任务固定 execution target；离线时等待/明确失败，不能自动转到云端同名目录。
2. **完整调用协议**：携带 task/run/call/workspace/device 身份、工具/schema 版本、截止时间与权限上下文；在本机执行工具，并在本机校验路径和权限。不要只代理 fs.readFile。
3. **一致的结果**：保留结构化内容、图片、diff、截断详情、失败标记、继续读取提示；Shell 快照有序传送，终态后忽略迟到更新。
4. **副作用恢复**：本机持久化开始/完成回执；断线后先查询原调用。执行中或结果未知的命令不自动重跑；编辑检测版本冲突。取消不宣称回滚。
5. **本机依赖**：打包并验证实际使用的 rg/fd、Git Bash/PowerShell 与图片依赖；不能依赖开发环境恰好提供的命令。Pi tools-manager 的下载能力不等于应用已经具有离线可用性。
6. **临时输出闭环**：超限日志带设备/任务归属，可被后续 read 访问；清理策略不会在模型继续读取前删除它，也不允许任意任务读取其他日志。
7. **成果闭环**：原生 write/edit 的文件变化接入成果侧边栏、预览、本机打开和版本管理；用户分享时上传选定版本，链接不能依赖本机在线。
8. **功能语义明确**：保留 Office 解析、容器执行、长期预览与基础工具的区别；工具提示和权限定义同步修改。

最小闭环顺序沿用[架构调研](AGENT-EXECUTION-RESEARCH.md)：身份/连接 → 文件工具 → 取消与断线回执 → 成果 → 本机 Shell。文件阶段也要把 Shell 临时日志归属预留在协议中。始终保持云端一个 NestJS 业务后端，Electron 内置执行器，无需再单独部署 Agent 服务。

## 8. 验证记录与复现

新增两个针对已安装依赖的行为测试文件：[工具行为基线](../../server/test/pi-tool-contract.test.mjs)（40 项）和[执行链基线](../../server/test/pi-tool-pipeline.test.mjs)（10 项）。本机 Windows 执行结果：**50 通过、0 失败、0 跳过**。

覆盖：read 头部/字节截断、续读、超长行、图片魔数、取消；write 队列与取消；edit 多处替换/失败不写/模糊匹配/BOM/CRLF/参数准备；Shell 尾部、完整日志、跨块 UTF-8、超时与取消；Windows 路径、junction；真实 rg 的搜索和忽略规则；find 自定义后端；ls；经典工具并行/顺序/校验/hook/错误/快照/图片块/terminate。

实际启动过本机 Git Bash、PowerShell 和 rg。测试使用自行创建的临时文件，清理自己创建的日志；设置 PI_OFFLINE 防止测试下载辅助二进制；模型流使用确定性替身，没有使用账号密钥或调用计费模型。部分错误和大输出通过自定义 Operations 注入，以稳定覆盖边界，并非把全部测试都描述为系统进程端到端测试。

仍未验证：原生 fd 在应用包内的运行、所有 OS/图片变体、完整 provider 图片编码、云端服务到 Electron 的真实跨设备链路、重连/权限/成果迁移。这些是后续实现的验收项，50 项测试不等于整项架构改造已完成。

从仓库根复现：

```powershell
pnpm run test:pi-tools
pnpm run audit:pi-tools "C:\Users\zhouh\Downloads\pi-main\pi-main"
```

第二条会刷新 `apps/web/qa/PI-TOOLS-AUDIT.json`。本次其退出码为 1，原因是上述 Agent 类源码差异；这是审计发现，不是行为测试失败。无需源代码对比时运行 `pnpm run audit:pi-tools` 只记录已安装包，此时不会验证两份代码是否一致。依赖升级后应重新跑源码审计与行为测试，不要为得到绿灯直接删除差异检测或修改固定契约。

## 9. 源码索引

以下相对路径以下载源码根为起点；安装包对应路径一般是同包的 dist/*.js。

| 关注点 | 源码入口 |
| --- | --- |
| 8 工具/schema/工厂 | `packages/coding-agent/src/core/tools/index.ts` 及同目录 read/write/edit/bash/powershell/grep/find/ls.ts |
| 字节、行数与 UTF-8 截断 | `packages/coding-agent/src/core/tools/truncate.ts`、`output-accumulator.ts` |
| 编辑与写入队列 | `packages/coding-agent/src/core/tools/edit-diff.ts`、`file-mutation-queue.ts` |
| 参数准备的工具包装 | `packages/coding-agent/src/core/tools/tool-definition-wrapper.ts` |
| 路径/命令/辅助程序 | `packages/coding-agent/src/core/tools/path-utils.ts`；`packages/coding-agent/src/utils/paths.ts`、`shell.ts`、`tools-manager.ts` |
| 图片 | `packages/coding-agent/src/utils/mime.ts`、`image-process.ts`、`tool-result-images.ts` |
| SDK/会话/提示 | `packages/coding-agent/src/core/sdk.ts`、`agent-session.ts`、`system-prompt.ts` |
| 经典工具调度 | `packages/agent/src/agent.ts`、`agent-loop.ts` |
| 新执行环境接口 | `packages/agent/src/harness/types.ts`、`harness/tools/` |
| 实验适配层 | `packages/coding-agent/src/experimental/micro/tools.ts` |
| 跨环境示例 | `packages/coding-agent/examples/extensions/ssh.ts` |

结论来自上述源码和本机测试；没有把下载仓库的 README、TUI 外观或工具名称当作行为保证。
