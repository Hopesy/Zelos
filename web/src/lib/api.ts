export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export async function api<T = any>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  let response: Response;
  const headers = new Headers(options.headers);
  if (
    options.body != null &&
    !(options.body instanceof FormData) &&
    !headers.has("Content-Type")
  )
    headers.set("Content-Type", "application/json");
  try {
    response = await fetch("/api" + path, {
      credentials: "same-origin",
      ...options,
      headers,
      signal: options.signal || AbortSignal.timeout(30000),
    });
  } catch {
    throw new ApiError(0, "无法连接 Zelos 服务，请检查后端是否运行");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new ApiError(
      response.status,
      Array.isArray(data?.message)
        ? data.message.join("；")
        : data?.message || `请求失败（${response.status}）`,
    );
  return data as T;
}
export const post = <T = any>(path: string, body: unknown = {}, options: RequestInit = {}) =>
  api<T>(path, { ...options, method: "POST", body: JSON.stringify(body) });
export const patch = <T = any>(path: string, body: unknown) =>
  api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
export const remove = (path: string) => api(path, { method: "DELETE" });
export const downloadUrl = (id: string) =>
  `/api/files/${encodeURIComponent(id)}/download`;
export const formatDate = (date?: string | null) =>
  date ? new Date(date).toLocaleString("zh-CN", { hour12: false }) : "—";
export const statusLabel = (status: string) =>
  ({
    queued: "排队中",
    running: "执行中",
    completed: "已完成",
    failed: "执行失败",
    cancelled: "已停止",
    interrupted: "已中断",
    blocked: "待处理",
    waiting: "等待答复",
  })[status] || status;
