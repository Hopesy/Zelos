import { readFile, lstat } from "./guarded-fs.mjs";

export function redactDiagnosticText(text: string, secrets: string[] = []) {
  for (const secret of secrets.filter(Boolean)) text = text.replaceAll(secret, '[REDACTED]');
  return text.replace(/(Bearer\s+)[\w.\-]+/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|password|authorization|secret|access[_-]?token)["']?\s*[=:]\s*["']?)[^\s,"'}]+/gi, '$1[REDACTED]');
}

/** Bounded public diagnostics; never replace the native tool result with this view. */
export function diagnostic(
  value: unknown,
  secrets: string[] = [],
  limit = 64000,
  tail = false,
) {
  const scrub = (text: string) => redactDiagnosticText(text, secrets);
  const visit = (item: any, depth = 0): any => {
    if (depth > 12) return "[nested content omitted]";
    if (typeof item === "string") return scrub(item);
    if (!item || typeof item !== "object") return item;
    if (item.type === "image" && item.data)
      return {
        type: "image",
        mimeType: item.mimeType,
        notice: "图片数据不写入执行日志",
      };
    if (typeof item.blob === 'string' && typeof item.uri === 'string')
      return { uri: scrub(item.uri), mimeType: item.mimeType, notice: '二进制资源不写入执行日志' };
    if (Array.isArray(item))
      return item.slice(0, 500).map((v) => visit(v, depth + 1));
    return Object.fromEntries(
      Object.entries(item)
        .slice(0, 500)
        .map(([key, val]) => [
          key,
          /^(?:api[_-]?key|password|authorization|secret|access[_-]?token|cookie)$/i.test(
            key,
          )
            ? "[REDACTED]"
            : visit(val, depth + 1),
        ]),
    );
  };
  const safe = visit(value);
  const text =
    typeof safe === "string" ? safe : JSON.stringify(safe, null, 2) || "";
  return {
    text: tail ? text.slice(-limit) : text.slice(0, limit),
    truncated: text.length > limit,
    tail: tail && text.length > limit,
    totalCharacters: text.length,
  };
}

export function bufferSnapshot(bytes: Buffer) {
  let text: string | undefined;
  if (bytes.length <= 64000 && !bytes.includes(0)) {
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { /* Binary data. */ }
  }
  return { exists: true, bytes: bytes.length, text };
}

export async function fileSnapshot(
  path: string,
): Promise<{ exists: boolean; bytes: number; text?: string }> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink())
      return { exists: true, bytes: stat.size };
    if (stat.size > 64000) return { exists: true, bytes: stat.size };
    const bytes = await readFile(path);
    try {
      return {
        exists: true,
        bytes: stat.size,
        text: bytes.includes(0)
          ? undefined
          : new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      };
    } catch {
      return { exists: true, bytes: stat.size };
    }
  } catch (error: any) {
    if (error.code !== "ENOENT") throw error;
    return { exists: false, bytes: 0, text: "" };
  }
}

export function fileDifference(
  path: string,
  before: Awaited<ReturnType<typeof fileSnapshot>>,
  after: Awaited<ReturnType<typeof fileSnapshot>>,
) {
  const metadata = {
    path,
    kind: !before.exists ? "created" : !after.exists ? "deleted" : "modified",
    beforeBytes: before.bytes,
    afterBytes: after.bytes,
  };
  if (before.text === undefined || after.text === undefined)
    return { ...metadata, binary: true, lines: [], truncated: false };
  if (before.text === after.text) return null;
  const a = before.text.split("\n"),
    b = after.text.split("\n");
  if (!before.exists) a.length = 0;
  if (!after.exists) b.length = 0;
  let head = 0,
    tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - tail - 1] === b[b.length - tail - 1]
  )
    tail++;
  const lines = [
    ...a
      .slice(Math.max(0, head - 3), head)
      .map((text) => ({ kind: "context", text })),
    ...a.slice(head, a.length - tail).map((text) => ({ kind: "remove", text })),
    ...b.slice(head, b.length - tail).map((text) => ({ kind: "add", text })),
    ...b
      .slice(b.length - tail, b.length - tail + 3)
      .map((text) => ({ kind: "context", text })),
  ];
  return {
    ...metadata,
    binary: false,
    oldStart: Math.max(0, head - 3) + 1,
    newStart: Math.max(0, head - 3) + 1,
    lines: lines
      .slice(0, 250)
      .map((line) => ({ ...line, text: line.text.slice(0, 1000) })),
    truncated: lines.length > 250 || lines.some((l) => l.text.length > 1000),
  };
}
