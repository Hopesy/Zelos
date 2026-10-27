import type { InputAttachment } from './input-attachments';
import type { ConversationTurn } from './message-frames';

export type QueuedInput = {
  key: string; prompt: string; mode: 'steer' | 'followUp'; version: number;
  status: 'sending' | 'pending' | 'delivered' | 'cancelled'; files?: InputAttachment[]; error?: string;
};

/** Show the reply surface as soon as a turn is submitted or accepted, before its first model frame. */
export function awaitingReply(turns: ConversationTurn[], options: {
  running: boolean; submitting?: boolean; runId?: string; liveText?: string; recovering?: boolean;
}) {
  if (options.liveText || options.recovering || (!options.running && !options.submitting)) return false;
  if (turns.at(-1)?.message.role === 'user' || !turns.length) return true;
  return !!options.runId && !turns.some(turn => turn.message.role === 'assistant' && turn.runIds.includes(options.runId!));
}
