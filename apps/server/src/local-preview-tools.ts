import { Type } from "typebox";

export const localPreviewTools = [
  { name: "start_preview", label: "启动本机网页预览", description: "预览本机授权目录中的 HTML 文件或静态构建目录（如 dist，默认 index.html）。Vue/Vite 必须先构建，资源使用相对路径。只提供静态文件，不执行服务端代码，不启动 Shell/HMR，不支持外部网络资源。返回界面预览卡片；空闲 30 分钟自动停止。", parameters: Type.Object({ path: Type.String({ minLength: 1, maxLength: 240 }) }) },
  { name: "inspect_preview", label: "检查本机网页", description: "用桌面内置 Chromium 对当前任务的预览首页分别截取桌面 1440×900 和手机 390×844 的可视区域，返回真实 PNG、页面错误、资源失败和横向溢出。不是全页或交互行为测试。视觉模型查看截图，纯文本模型只能检查诊断。", parameters: Type.Object({}) },
  { name: "stop_preview", label: "停止本机网页预览", description: "停止本任务的静态预览服务，保留项目文件和截图。", parameters: Type.Object({}) },
];

// Internal reads never create durable execution receipts. Office rendering is
// cancellable and uses the device queue; static asset reads remain concurrent.
export const previewReads = new Set(["preview_status", "preview_fetch", "preview_snapshot", "preview_resource", "office_preview", "storage_status", "execution_status"]);
