export type InputAttachment = { id: string; name: string; size: number };
export function inputAttachments(events: { type: string; data: any }[]) {
  const result = new Map<string, InputAttachment[]>();
  for (const event of events) {
    if (!['agent_input', 'input_updated', 'message_attachments'].includes(event.type) || !event.data?.messageId) continue;
    // Metadata is stored with each message so reload and branching don't use
    // whichever files happen to be selected on the latest task turn.
    result.set(event.data.messageId, event.data.files || []);
  }
  return result;
}
