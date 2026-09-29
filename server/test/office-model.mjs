import { dialogueMessages } from './model-context.mjs';

export const officeInputs = {
  docx: {
    path: "交付方案.docx",
    title: "Zelos 项目交付方案",
    sections: [
      {
        heading: "交付安排",
        paragraphs: ["本期预算 12800 元，分两期交付。"],
        bullets: ["第一期完成核心工作台", "第二期完成验收交付"],
        table: {
          headers: ["阶段", "预算"],
          rows: [
            ["设计与开发", "8000"],
            ["验收与交付", "4800"],
          ],
        },
      },
    ],
  },
  xlsx: {
    path: "预算明细.xlsx",
    title: "项目预算",
    sheets: [
      {
        name: "项目预算",
        headers: ["项目", "金额"],
        rows: [
          ["设计与开发", 8000],
          ["验收与交付", 4800],
        ],
        totals: true,
      },
      { name: "说明", headers: ["事项", "已确认"], rows: [["两期交付", true]] },
    ],
  },
  pptx: {
    path: "项目汇报.pptx",
    title: "Zelos 项目汇报",
    subtitle: "核心工作台 · 原生 Office 成果",
    slides: [
      {
        title: "本期交付目标",
        bullets: [
          "打通从资料读取到成果交付的完整流程",
          "交付可编辑的 Word、Excel 和 PowerPoint",
        ],
        notes: "演讲备注：本次演示仅使用本地验收模型。",
      },
      {
        title: "预算与里程碑",
        bullets: [
          "预算合计 12800 元",
          "第一期：设计与开发，预算 8000 元",
          "第二期：验收与交付，预算 4800 元",
        ],
      },
    ],
  },
};
export function officeModelTurn(input) {
  input = { ...input, messages: dialogueMessages(input.messages) };
  const prompt = [...input.messages].reverse().find((m) => m.role === "user");
  const promptText = JSON.stringify(prompt?.content) || "";
  const boundary = promptText.includes("Office 边界验收");
  if (!promptText.includes("Office 成果验收") && !boundary) return null;
  const calls = input.messages.flatMap((message) => message.tool_calls || []);
  const steps = boundary
    ? [
        ["write_file", { path: "fake.docx", content: "not a Word document" }],
        ["create_document", { ...officeInputs.docx, path: "wrong.txt" }],
        [
          "create_spreadsheet",
          { ...officeInputs.xlsx, path: "Input/forbidden.xlsx" },
        ],
        [
          "create_presentation",
          { ...officeInputs.pptx, path: "../escape.pptx" },
        ],
      ]
    : [
        ["create_document", officeInputs.docx],
        ["create_spreadsheet", officeInputs.xlsx],
        ["create_presentation", officeInputs.pptx],
        ["read_file", { path: "项目汇报.pptx" }],
      ];
  const step = steps[calls.length];
  return step
    ? {
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: "office_" + calls.length,
            type: "function",
            function: { name: step[0], arguments: JSON.stringify(step[1]) },
          },
        ],
      }
    : {
        role: "assistant",
        content: boundary
          ? "已完成边界验收；工具拒绝了不合法的文件生成请求。"
          : "### 三份可编辑成果已生成\n\n- Word：项目交付方案\n- Excel：预算明细与自动合计\n- PowerPoint：项目汇报与演讲备注\n\n可在下方预览文字、下载原文件，或从资料库选择后继续修改。\n\n> 本次通过本地验收模型与真实 Pi SDK 执行，非外部模型质量评估。",
      };
}
