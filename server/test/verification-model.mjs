// Deterministic verifier for protocol tests. Checks are assertions about actual
// tool replies, not a replacement for the host's file and plan checks.
import { dialogueMessages } from './model-context.mjs';
export function verificationTurn(input) {
  input = { ...input, messages: dialogueMessages(input.messages) };
  const at = input.messages.findLastIndex(m => m.role === 'user');
  if (!JSON.stringify(input.messages[at]?.content).includes('[ZELOS_VERIFY]')) return null;
  const last = input.messages.at(-1);
  if (last.role === 'tool') return { role: 'assistant', content: '执行记录和成果检查已登记。' };
  const results = input.messages.slice(0, at).filter(m => m.role === 'tool');
  return { role: 'assistant', tool_calls: [{ index: 0, id: 'verify_' + at, type: 'function', function: { name: 'finish_task', arguments: JSON.stringify({ outcome: 'completed', summary: '协议验收工具已执行，实际文件由宿主校验。', checks: [{ label: '工具回执', passed: results.length > 0, evidence: `已收到 ${results.length} 条真实工具回复；文件内容另由测试断言核对。` }] }) } }] };
}
