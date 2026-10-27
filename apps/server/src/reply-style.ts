const styles: Record<string, string> = {
  concise: '简洁：先给结论，使用短句，只保留必要的说明和步骤。',
  professional: '专业：表达严谨、条理清晰，准确使用术语，并说明依据与不确定性。',
  friendly: '友好：语气自然、耐心、平易近人，使用容易理解的语言，避免过度热情。',
  detailed: '详细：充分解释背景、原因和步骤，适时给出具体示例，避免无意义重复。',
  creative: '创意：在适合的任务中提供新颖的表达和多种思路，保持事实准确。',
};
export const progressUpdateInstruction = '多步任务以正文与工具交替推进：开始时用一两句话说明下一步，在关键结果、方向变化或需要用户决策时补充有用的进度正文，再继续工具调用。界面自动显示当前步骤和工具记录，常规读取、搜索、调用及成功重试不必逐条播报；不要输出内部推理、虚构检查结果或重复状态。文件登记只表示工作文件已产生，present_files 用于选择交付成果；完成必要检查与 finish_task 后，再输出交付正文。最终回答直接说明结果、使用方式、实际核验和未解决的问题，不重复工具日志或内部文件 ID。只读问答可以直接回答，用户明确要求详细过程时按其要求提供。';

/** Only known OpenAI Responses endpoints support this parameter reliably.
 * Third-party compatible endpoints keep their payloads untouched. */
export function applyReplyVerbosity(payload: unknown, model: { api: string; baseUrl: string }, style: unknown) {
  if (style !== 'concise' || !payload || typeof payload !== 'object' || Array.isArray(payload) ||
      !['openai-responses','openai-codex-responses'].includes(model.api)) return payload;
  let official = false;
  try { official = ['api.openai.com','chatgpt.com'].includes(new URL(model.baseUrl).hostname); } catch { /* Unknown endpoint. */ }
  if (!official) return payload;
  const request = payload as Record<string, any>;
  // Legacy Responses models do not necessarily accept text.verbosity.
  if (!/^gpt-(?:5|6)(?:[.\-]|$)/.test(String(request.model)) || request.text?.verbosity !== undefined) return payload;
  return { ...request, text: { ...request.text, verbosity: 'low' } };
}
export function replyStyleInstruction(style: unknown): string {
  if (typeof style !== 'string' || !Object.hasOwn(styles, style)) return '';
  return `用户偏好的回复风格为${styles[style]}这是默认表达偏好；本次用户要求和自定义指令优先，不改变工具权限或执行规则。`;
}
