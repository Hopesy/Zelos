// Deterministic protocol fixture. It requests real tools; it does not substitute
// fabricated document content for their results.
import { dialogueMessages } from './model-context.mjs';
export function documentModelTurn(input) {
  input = { ...input, messages: dialogueMessages(input.messages) };
  const lastUser = input.messages.findLastIndex(
    (message) => message.role === "user",
  );
  const raw = input.messages[lastUser]?.content;
  const prompt =
    typeof raw === "string"
      ? raw
      : Array.isArray(raw)
        ? raw
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join("\n")
        : "";
  if (!prompt.includes("资料分析验收")) return null;
  const attachments = prompt.split('\n').flatMap(line => {
    try { const entry = JSON.parse(line); return typeof entry.path === 'string' ? [entry] : []; }
    catch { return []; }
  });
  const path = (ext) => attachments.find(entry => entry.path.endsWith('.' + ext))?.path;
  const results = input.messages
    .slice(lastUser + 1)
    .filter((message) => message.role === "tool");
  const steps = [
    ["read_file", { path: path("pdf"), length: 12000 }],
    ["read_file", { path: path("docx"), length: 12000 }],
    ["search_file", { path: path("xlsx"), query: "12800" }],
    ["read_file", { path: path("xlsx"), length: 12000 }],
    [
      "write",
      {
        path: "资料核对报告.md",
        content:
          "# 资料分析验收\n\n以下内容来自实际文件工具返回，使用本地协议验收模型。\n\n" +
          results
            .map((result, i) => `## 资料 ${i + 1}\n\n${result.content}`)
            .join("\n\n"),
      },
    ],
  ];
  if (results.length < steps.length) {
    const [name, args] = steps[results.length];
    return {
      role: "assistant",
      tool_calls: [
        {
          index: 0,
          id: `document_${results.length}`,
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    };
  }
  return {
    role: "assistant",
    content:
      "### 资料核对完成\n\n已读取 PDF、Word 和 Excel，检索预算并保存核对报告。引用位置：PDF 第 1 页、Word 文档正文、Excel「项目预算」B4。\n\n> 此任务使用本地协议验收模型，内容读取与文件写入均由真实 Pi SDK 工具执行。",
  };
}
