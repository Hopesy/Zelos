# Zelos 端子排识别交接文档

更新时间：2026-10-20（Asia/Shanghai）

## 最新安排与界面交付（2026-10-20 17:35）

用户已调整优先级：先完成补发消息、输入区和首段回复反馈的 UI；后续由用户在新项目测试全自动识别。停止外部手动补派、诊断提示式续跑及代修识别成果。下文识别流程作为历史交接材料保留，实际介入和评分见 `terminal-recognition-retest-2026-10-20.md`。

- 补发消息移到输入框正上方，默认两条单行预览，更多消息折叠；显示正在发送/等待接收/排队中，并提供切换当前执行或下一轮、编辑、撤回。完整内容和附件在点击后展示。接收前只显示在队列，已送达后进入对话；历史记录继续保留。
- 输入文本区上限 `min(180px, 26dvh)`，长文本内部滚动，首页模板草稿沿用同一上限。
- 普通消息提交时立即显示用户消息和 Zelos 回复区域，按状态显示“正在发送”“正在准备回复”“已收到，等待开始”；首个模型帧到达后交接给实际回复。请求失败恢复草稿，保持原有重试/压缩过程反馈。
- 参考官方 Codex 的 Queue/Steer 交互语义：<https://developers.openai.com/blog/mastering-codex-remote-for-engineering>。紧凑布局按本项目要求实现。
- 定向交互回归 17/17、前端构建通过；Chromium 实测 180 行文本的输入高度为 180px，窄屏无横向溢出。Computer Use 已刷新正式桌面并实测 80 行草稿的滚动，草稿已清空。
- 17:32 前端资源已更新正式容器，入口 SHA256 `cd89f44fbf797396ecea77f78df18027ae2723bffefc8dbf3a989dfd5b2d0a73`。容器 ID 和启动时间保持一致，健康接口正常。新镜像 `zelos-app:ui-feedback-20261020`（同时标记 `zelos-app:local`）保存当前前端；运行容器采用资源更新方式。
- 证据：`.qa/message-feedback-20261020/`；交互预览 `http://127.0.0.1:54161/.qa/feedback.html` 使用隔离模拟数据。
- 上一阶段新增的芯号语义规则、裁图定位规则和 `CONDUCTOR_LABEL_INTERNAL_ID` 检查仍为源码改动，当前正式后端沿用 15:39 版本。按最新安排留待功能修补阶段统一处理。

这份文档用于把当前 Zelos 端子排识别工作交给下一位 AI。目标是使用第八轮测试目录完成一次真实的“图纸识别 → 完整识别”验证，重点确认电缆芯线、端子到电缆的连接、远端屏柜/去向、连接拓扑，以及 XDTerminal 原版 Excel 字段格式。

## 一、用户要求

- 输入目录：`C:\Users\zhouh\Desktop\端子排图第八轮识别测试`
- 场景：`图纸识别`
- 模板：`完整识别`
- 主 Agent 自主清点、筛选、分类和派发图纸。
- 默认并行 4 个识别子 Agent，其余图纸排队接续。
- 不手动替主 Agent 选图、派发子任务或修正识别结果。
- 需要实际使用 Computer Use 操作桌面端完成验证。
- 每次实际测试前应使用当前源码重新构建桌面包。用户后来确认：本轮功能验证可以直接启动 `release\win-unpacked\Zelos.exe`，无需先安装 NSIS 安装包。
- 识别结果字段和 Excel 列格式要与 XDTerminal 原版一致。

最终报告必须区分：代码已经实现、已经实际验收、仍需人工根据原图核对的内容。

## 二、当前代码改动

以下修改属于当前任务范围，已经存在于工作区，继续工作时要保留：

### 服务端场景约束

文件：`App/server/src/task-scenes.ts`

- `SceneContext` 新增 `connectivityRequired?: boolean`。
- `drawings` 场景选择 `recognize` 模板时自动设置 `connectivityRequired: true`。
- “完整识别”提示已经强制要求：
  - 电缆
  - 电缆芯线
  - 端子锚点
  - 端子到电缆的直接连接
  - 远端屏柜/远端去向
  - 连接拓扑
- 强制生成：
  - `connection-view-manifest.json`
  - `raw/topology-responses/`
  - `connection_network`
  - Excel 端子表 A-I、连接字段 J-N
  - “电缆清单”工作表
  - “连接拓扑”工作表
- 结项前要求执行 `verify_delivery --require-connectivity`。

### 宿主交付校验

文件：

- `App/server/src/terminal-verifier.ts`
- `App/server/src/project-delivery.ts`
- `skills/terminal-strip/scripts/verify_project_delivery.py`

改动内容：

- verification request Schema 新增 `requireConnectivity`。
- 子任务的 `scene_context.connectivityRequired` 会传入宿主交付校验器。
- Python 包装脚本把 `requireConnectivity` 透传到 `verify_delivery()`。
- 连接拓扑缺失时，完整识别交付应保持未通过。

### 测试改动

- `App/server/test/task-scenes.test.mjs`
- `App/server/test/project-delivery.test.mjs`
- `scripts/test/terminal-delivery.test.py`

这些测试覆盖完整识别场景的拓扑要求和交付校验参数。

## 三、Excel 合同

导出格式已经按 XDTerminal v1.1 处理。端子表第一行必须保持以下 A-N 列：

| 列 | 字段 |
| --- | --- |
| A | 左侧连接线 |
| B | 端子号 |
| C | 右侧连接线 |
| D | 短接 |
| E | 序号 |
| F | 行ID |
| G | 状态 |
| H | 复核原因 |
| I | 功能说明 |
| J | 直接电缆 |
| K | 直接芯线 |
| L | 连接位置 |
| M | 远端去向 |
| N | 连接说明 |

有 `connection_network` 时，工作簿还应包含：

- `识别概览`
- 每个端子排对应的工作表
- `电缆清单`
- `连接拓扑`
- `人工复核`

格式注意事项：

- 以 `=` 开头的图纸编号必须按字符串写入 Excel，避免被 Excel 当作公式。
- 空值保持为空单元格。
- E、F、H 技术列折叠。
- 端子表横向打印并适应页面。
- 不能只生成 A-I；J-N 和两个拓扑附页是本轮验收重点。

## 四、第六轮已确认的问题

第六轮结果目录中的结果均显示：

- `schema_version: 1.1.0`
- `provenance.features` 只有 `semantic_fields`
- 没有 `connection_network`
- 电缆数为 0
- 芯线数为 0
- 拓扑边数为 0
- Excel 只有 A-I 9 列
- 没有 `电缆清单`
- 没有 `连接拓扑`

结论：第六轮流程没有进入 v1.1 拓扑识别范围。第六轮结果仅作历史对照，实际验收必须使用第八轮新产物。

## 五、第八轮输入目录

目录：

```text
C:\Users\zhouh\Desktop\端子排图第八轮识别测试
```

当前已确认的顶层内容：

```text
220kV线路保护测控柜A端子排图.pdf
220kV线路智能组件柜端子排图.pdf
R0306 110kV线路保护及二次线\       # 完整 DWG 工程目录
佛山肇庆逻辑模型.sdd
肇庆110千伏龙湖2输变电工程.scd
肇庆110千伏龙湖2输变电工程.ssd
```

目录内容与第六轮相同。主 Agent 应先完整预检、清点和分类，再按完整原始 PDF/DWG 派发子任务；同一个原始文件的全部页面和视图必须归属于同一个子任务。

## 六、桌面端正确处理方式

### 重新构建

在仓库根目录执行：

```powershell
npm run desktop:dist
```

该命令会构建前端、后端、技能和随包运行时，并生成：

```text
release\win-unpacked\Zelos.exe
release\Zelos-0.1.0-win-x64-setup.exe
```

### 本轮功能验证入口

用户已经明确：实际识别验证可以直接启动解压版 EXE：

```powershell
Start-Process "C:\Users\zhouh\Desktop\Zelos\release\win-unpacked\Zelos.exe"
```

也可以直接双击：

```text
C:\Users\zhouh\Desktop\Zelos\release\win-unpacked\Zelos.exe
```

`release\win-unpacked` 已包含当前构建的前端、后端、随包 Node runtime、PDF/CAD/MCP 资源和识别逻辑。安装器验收可另行执行，不应阻塞本轮功能验证。

### 安装版流程（仅在需要验收安装器时使用）

```powershell
Start-Process "C:\Users\zhouh\Desktop\Zelos\release\Zelos-0.1.0-win-x64-setup.exe"
node scripts/verify-desktop.mjs "$env:LOCALAPPDATA\Programs\Zelos\Zelos.exe"
```

安装器默认安装到 `%LOCALAPPDATA%\Programs\Zelos`，新旧构建可能使用过 `Zelos Desktop` 目录。用户数据默认保存在：

```text
C:\Users\zhouh\.zelos
```

安装版和解压版的启动入口不要混用。

## 七、桌面端当前状态和已知问题

- Computer Use 当前可用，`cua.getState()` 调用成功。
- 当前状态中 `apps: []`，说明当时没有可见的 Zelos 原生窗口；Edge 和 Chrome 浏览器可见。
- 开始菜单中的 `Zelos.lnk` 已通过旧安装器卸载流程移除，Windows 开始菜单图标本身不是系统组件。
- 旧安装目录 `C:\Users\zhouh\AppData\Local\Programs\Zelos Desktop` 曾残留文件，卸载器没有完全清理；用户数据目录没有删除。这个残留目录目前不应作为测试入口。
- `C:\Users\zhouh\.zelos\settings.json` 曾保存：

```json
{
  "version": 1,
  "desktop": {
    "serverUrl": "http://127.0.0.1:3100"
  },
  "server": {}
}
```

- 这个 `serverUrl` 会让桌面端优先连接已经保存的本地服务。启动解压版前，要确认 3100 端口对应的是当前构建服务，或者在 UI 中切换到内置服务；不要把旧源码后端和本轮解压包混在一起。
- 最近桌面日志中曾出现 `Starting Zelos` 和 `Window loaded (cloud)`，说明 Electron 主进程曾成功启动并加载页面；Computer Use 未看到窗口时，需要重新调用 `cua.getState()`，不能只根据旧进程查询判断。
- 若窗口立即消失，先查看：

```text
C:\Users\zhouh\.zelos\logs\desktop.log
```

再检查 3100 端口和现有 `node.exe` 进程。不要反复删除用户数据目录。

## 八、Computer Use 操作要求

已经读取并遵循 `computer-use` 技能。操作要点：

1. 每次新会话先调用 `await cua.getState()`。
2. 获取到 Zelos 原生窗口后，再用窗口 ID 获取 app。
3. 每次 UI 操作后重新获取 AX state。
4. 不复用旧的 element index 和旧截图坐标。
5. 通过桌面 UI 完成目录选择、场景选择、模板选择和任务提交。
6. 识别过程中记录主任务、子任务、问题答复、继续执行、失败恢复和交付状态。

Computer Use 状态检查命令：

```javascript
await cua.getState();
```

## 九、真实识别执行清单

下一位 AI 应按以下顺序推进：

1. 确认当前工作区已经包含本交接文档中列出的代码改动。
2. 如代码有新增修改，重新执行 `npm run desktop:dist`。
3. 确认没有旧 Zelos/Electron 进程占用单实例锁，确认 3100 端口归属。
4. 启动 `release\win-unpacked\Zelos.exe`。
5. 使用 Computer Use 确认 Zelos 原生窗口可见。
6. 在桌面端配置可用模型、完全权限和项目目录。
7. 选择 `图纸识别` → `完整识别`。
8. 输入 `C:\Users\zhouh\Desktop\端子排图第八轮识别测试`。
9. 让主 Agent 自主清点、筛选、分类、登记原件并派发子任务。
10. 等待全部子任务结束或进入明确的失败/待复核状态。
11. 不手动补填识别结果。遇到模型问题时记录实际问题、问题答复和恢复过程。
12. 识别结束后检查交付目录和项目汇总。

## 十、结果核对清单

在第八轮目录和任务成果中检查：

```text
schema_version
provenance.features
connection_network
validation.topology_valid
validation.excel_consistent
project_delivery
connection-view-manifest.json
raw/topology-responses/*.json
terminal-result.json
```

统计并记录：

- 电缆数量
- 芯线数量
- 连接拓扑边数量
- 端子排数量
- 端子行数量
- 待复核数量
- 失败图纸数量
- 已排除文件及理由

用 Python 或 PowerShell 只读检查 Excel：

```powershell
Get-ChildItem -Recurse 'C:\Users\zhouh\Desktop\端子排图第八轮识别测试'
```

Excel 检查重点：

- 端子表是否存在 A-N 14 列。
- A-I 是否为端子语义字段。
- J-N 是否为连接语义字段。
- 是否存在 `电缆清单`。
- 是否存在 `连接拓扑`。
- 是否存在 `人工复核`。
- 图纸编号、空值、折叠列和打印方向是否符合 XDTerminal 原版。

## 十一、已通过的自动化验证

在当前修改完成后，已经通过：

```text
npm --prefix App/server run build
node --test App/server/test/task-scenes.test.mjs App/server/test/session-title.test.mjs
node --test App/server/test/project-delivery.test.mjs
python scripts/test/terminal-delivery.test.py
git diff --check
```

已知结果：

- 服务端构建通过。
- 场景和交付相关 Node 测试通过。
- 端子交付 Python 测试 9 项通过。
- 技能 runtime 中 `openpyxl 3.1.5`、`jsonschema`、Pillow 存在。
- 技能 doctor 缺少 `pdfinfo` 和 `pdftoppm`，因此 doctor 可能返回 `ready: false`。PNG fixture 测试已通过。真实 PDF 识别时要记录 Poppler 依赖是否可用。

## 十二、当前明确未完成项

截至本交接文档更新时间，以下内容仍需下一位 AI 完成：

- 使用第八轮目录通过桌面 UI 完成一次真实完整识别。
- 证明主 Agent 实际完成原件清点、分类、子任务派发和汇总。
- 证明识别流程确实进入电缆/芯线/连接拓扑范围。
- 核对真实 `connection_network`、`connection-view-manifest.json` 和 `raw/topology-responses/`。
- 核对真实 Excel A-N、`电缆清单`、`连接拓扑` 和 `人工复核`。
- 根据原图人工抽样核对端子号、芯线号、远端屏柜/去向、连接边准确率。
- 记录识别覆盖率、准确率分母、证据和待复核项。
- 如桌面端启动仍异常，定位 `desktop.log`、保存的 `serverUrl`、本地端口和窗口状态之间的关系。

## 十三、工作区注意事项

- 不要用第六轮旧结果冒充第八轮结果。
- 不要撤销当前任务相关修改。
- 不要擅自恢复 `design-previews/home-backgrounds.html`；该删除属于当前工作区已有变更，除非用户明确要求处理。
- 不要删除 `C:\Users\zhouh\.zelos`，其中包含账号、任务、历史成果和运行日志。
- Docker 数据目录按项目约定使用：

```text
C:\Users\zhouh\AppData\Local\Docker\wsl\disk\docker_data.vhdx
```

- 最终报告要把“自动化校验通过”和“真实图纸准确率已人工核对”分开写。自动化交付校验通过只说明结构、字段和证据满足合同；原图准确率仍需单独核对。
