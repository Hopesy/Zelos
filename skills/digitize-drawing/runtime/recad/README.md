# 可迁移 Recad CAD 模块

**仓库位置为 `apps/recad/`；迁移时复制整个 `recad` 目录。** 本目录包含读取、排版、打印、独立读回、运行脚本、内置字体、修补后的 DWG 解码器、依赖清单和回归测试。无需 XDTrace 前后端、`shared`、用户目录 skill、GUI 或本地 AutoCAD。

源 CAD 输入以**可靠打印**为目标：读取可见图形，生成 PDF 和至少 300 DPI 的 PNG，再交由图片识别。兼容性修复按是否影响实际打印排序，不要求完整恢复源 CAD 对象的业务含义、参数编辑或专有求解器。代理对象优先评估保存的显示缓存；缓存为空且无法绘制的局部内容记录缺失，其余内容继续出图。识别后的 DXF 交付仍通过独立读回核验。

能力版本 21 补齐本批文字遮罩、引线覆盖项、实际圆点箭头、多线、3DFACE 二维线框及复杂线型；普通源 CAD 增加逐对象容错与缺失凭据，提供 300 DPI 总览/分区打印建议，并修复圆点操作扩大块范围。直接调用通过 `recovery: 'best-effort'` 启用，省略时仍严格；详见 [源 CAD 容错与批量图纸修复](docs/源CAD容错与批量图纸修复.md)。以下版本 19/20 的记录保留当时范围，以版本 21 文档为当前策略。

能力版本 20 默认允许普通源 CAD 缺字继续出图：缺字体先用内置字体，仍缺字则留空，文字不能排版则局部跳过，报告保留原文、对象和位置。桌面两张土建原图均已输出 PDF 和 300 DPI PNG，见 [缺字继续出图](docs/缺字继续出图.md)。同时修正大坐标块属性将原点误纳入打印范围的问题。

版本 19 已补齐本批土建图的直线 LEADER 箭头、样式和覆盖项，保留 R2007 VLO-VL 附加数据，并明确跳过、归档非图形天正配置 `TCH_DBCONFIG`，见 [土建图兼容修复与验证](docs/土建图兼容修复与验证.md)。其他未知对象仍拒绝，不能将天正配置跳过扩大为任意对象忽略。

版本 18 已修复 R0306 的业务记录和 006 二维约束组解码问题，38 张均在显式替代字体模式下出图，见 [R0306 修复与验证](docs/R0306图纸兼容修复与验证.md)。约束数据保留在报告中，打印使用已保存几何；不包含参数求解，也不承诺任意 CAD 或原字体保真。

## 安装与验证

需要 Node.js 24.13 或更新版本，以及可安装本目录固定 Python 依赖的 Python。以下命令在复制后的目录执行：

```powershell
npm ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r tests/requirements.txt
npm run typecheck
npm test
```

Linux 使用 `.venv/bin/python`。生产运行只需 `requirements.txt`；测试清单额外安装 ezdxf、NumPy、Pillow，用于生成样本和独立比较，不进入生产 CAD 读取链路。已有独立 Python 环境可通过 `RECAD_PYTHON` 指定；默认只查本模块 `.venv`，不查 XDTrace 或个人电脑目录。Node 依赖由本目录 `package-lock.json` 锁定。

## 直接代码调用

推荐使用 `src/runner.ts` 的 `runWorker`：它在独立进程中读取 CAD，并完成 PDF 字形核对、PNG 输出、超时和取消处理，不需要启动 HTTP 服务。

在本目录新建 `example.mts`，按实际文件和图幅填写：

```ts
import { mkdirSync } from 'node:fs'
import { runWorker } from './src/runner.ts'

const output = './result'
mkdirSync(output) // 使用新目录，保留已有成果。
const result = await runWorker({
  source: './drawing.dwg',
  output,
  serverFonts: { bundled: true },
  request: {
    operation: 'render',
    print: {
      paperWidthMm: 420,
      paperHeightMm: 297,
      window: { min: { x: 0, y: 0 }, max: { x: 400, y: 280 } },
      dpi: 300,
      png: true,
    },
  },
})
console.log(result.status, result.artifacts)
```

执行 `node --import tsx example.mts`。图幅与窗口由调用方决定；可先使用 `request: { operation: 'inspect', measureBounds: true }` 获得加载实际字体后的范围，再制定打印计划。

加入其他项目的 npm workspace 或通过本地包依赖安装后，可从 `@xdtrace/recad-core/runtime` 导入 `runWorker`。包名保留是为了稳定现有调用；它不依赖 XDTrace 业务代码。源码使用 TypeScript，通过 `tsx` 运行；宿主构建工具若自行打包，必须保留 worker、Python 脚本、字体及 WASM 的相对目录。

`src/index.ts` 的 `runCad` 是较低层入口，输出原始 PDF 和结构报告；完整 PDF 后处理和 PNG 在 worker 中执行。需要最终文件时使用 `runWorker`。CLI 入口是 `npm run cli -- --input drawing.dwg --output result --request request.json --python <Python路径>`；按需通过 `--resources` 提供严格资源清单。

## 文件用途

| 路径 | 用途 |
| --- | --- |
| `src/` | DWG/DXF 读取、资源解析、字体、坐标与块变换、排版、PDF 和独立读回；`runner.ts`/`worker.ts` 提供完整本地处理入口 |
| `src/contracts.ts` | 本模块的请求参数、资源格式、能力和错误定义；与 XDTrace 的业务 contracts 无关 |
| `scripts/` | PDF 核验、PNG 光栅化、字体索引/提取、运行探针和测试入口；`restore_font_pack.py` 仅供维护者重建字体资产 |
| `assets/fonts/` | 15 个开源字体字面、替换规则、内容哈希、来源和许可证 |
| `vendor/libredwg/` | 修订 DWG 解码器的 JS/WASM、对应源码、补丁、构建方式和许可 |
| `tests/` | 模块自身的回归；`fixtures/` 保存自制图纸、字体生成器和冻结 CAD 参考，`helpers/` 保存独立测试工具 |
| `service/` | 可选 HTTP 适配器、任务队列和持久化；直接代码调用无需启动它 |
| `docs/` | 能力边界、专项修复和带日期的历史验证记录；记录里的 `.xdtrace` 路径是历史证据位置，不是运行依赖 |
| `package.json` / `package-lock.json` | Node 入口、脚本与锁定依赖 |
| `requirements.txt` | 生产 Python 依赖；测试额外依赖见 `tests/requirements.txt` |
| `Dockerfile` | 可选服务镜像，构建上下文就是本目录：`docker build -t recad .` |

## 能力与边界

支持模型空间二维 DWG/DXF 读取、明确图幅和比例的 PDF/PNG 打印，以及最终 DXF 的独立结构读回。图层、线型、颜色、真实 GROUP 和字体资源随读取结果保留。能力版本仍为 16，本次目录整理不新增 CAD 算法能力。

特殊竖排、嵌套扩展 BigFont、复杂块/XREF 裁剪、图片亮度/对比度/淡化、任意 CTB/STB、纸空间及三维/代理对象仍有明确限制。基础字体替换不保证与原字体外观完全相同。完整清单见 [待完善清单](docs/Recad待完善清单.md)。

本模块不负责图片识别、符号库选型、MCDESIGN 业务重建、DXF 生成或电气连接判定。`readback` 返回独立读取的证据，调用方仍需比较其数据并判断是否合格。

测试不需要 AutoCAD。冻结参考来自历史开发验证，不能将一次通过推广为任意 CAD 都兼容。上游依赖和许可见 [来源说明](src/text/UPSTREAM.md)、[解码器说明](vendor/libredwg/README.md) 与各资源许可证。

XDTrace 自身通过根目录启动适配器显式传入原有 Python 和数据目录；这些默认值不进入本模块。业务集成测试留在 XDTrace 的 `tests/`，前后端数据定义留在 `shared`。可选服务用法见 [service/README.md](service/README.md)。

本次整目录独立安装、49 项 CAD 回归、108 项业务回归及 Windows/Linux 实图对照见 [迁移验证记录](docs/模块迁移验证-20261011.md)。
