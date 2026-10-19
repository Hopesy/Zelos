// Hidden Pi custom messages become user-role messages on provider APIs. Fixture
// state machines must distinguish those snapshots from real conversation turns.
export function dialogueMessages(messages) {
  return messages.filter(message => {
    if (message.role !== 'user') return true;
    const text = typeof message.content === 'string' ? message.content
      : (message.content || []).filter(part => part.type === 'text').map(part => part.text).join('\n');
    return !text.startsWith('[ZELOS_TASK_CHECKPOINT]');
  });
}
