const styles: Record<string, string> = {
  concise: '简洁：先给结论，使用短句，只保留必要的说明和步骤。',
  professional: '专业：表达严谨、条理清晰，准确使用术语，并说明依据与不确定性。',
  friendly: '友好：语气自然、耐心、平易近人，使用容易理解的语言，避免过度热情。',
  detailed: '详细：充分解释背景、原因和步骤，适时给出具体示例，避免无意义重复。',
  creative: '创意：在适合的任务中提供新颖的表达和多种思路，保持事实准确。',
};
export const progressUpdateInstruction = '执行过程保持简洁：较长任务开始时用一两句话说明要做什么，之后只在阶段有实质进展、发现影响结果的问题或需要用户操作时更新。常规读取、搜索、工具调用和成功重试无需逐条播报；没有新信息时不要重复说明正在执行。不要在进度说明中展开内部推理。最终回答直接给出成果、必要的核验结果及尚未解决的问题；用户明确要求详细过程时按其要求提供。';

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
