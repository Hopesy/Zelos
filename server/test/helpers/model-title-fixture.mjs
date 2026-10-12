// Naming is a separate model request. Stateful tool fixtures must not consume
// one of their planned tool turns when the application generates a title.
export function answerTitleRequest(payload, response) {
  if (!payload.messages?.some(message => ['system', 'developer'].includes(message.role) &&
      typeof message.content === 'string' && message.content.startsWith('[ZELOS_SESSION_TITLE]'))) return false;
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.end(`data: ${JSON.stringify({ id: 'title-fixture', object: 'chat.completion.chunk', created: 1, model: payload.model || 'fixture',
    choices: [{ index: 0, delta: { role: 'assistant', content: '测试会话标题' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 } })}\n\ndata: [DONE]\n\n`);
  return true;
}
