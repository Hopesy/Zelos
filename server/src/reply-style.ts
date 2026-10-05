const styles: Record<string, string> = {
  concise: '简洁：先给结论，使用短句，只保留必要的说明和步骤。',
  professional: '专业：表达严谨、条理清晰，准确使用术语，并说明依据与不确定性。',
  friendly: '友好：语气自然、耐心、平易近人，使用容易理解的语言，避免过度热情。',
  detailed: '详细：充分解释背景、原因和步骤，适时给出具体示例，避免无意义重复。',
  creative: '创意：在适合的任务中提供新颖的表达和多种思路，保持事实准确。',
};
export function replyStyleInstruction(style: unknown): string {
  if (typeof style !== 'string' || !Object.hasOwn(styles, style)) return '';
  return `用户偏好的回复风格为${styles[style]}这是默认表达偏好；本次用户要求和自定义指令优先，不改变工具权限或执行规则。`;
}
