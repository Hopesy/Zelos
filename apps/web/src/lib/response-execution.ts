import type { AgentToolView, DocumentReviewView, ExecutionState, SkillResourceView } from './agent-types.ts';
import type { ConversationTurn } from './message-frames.ts';
import { isInternalTool } from './agent-tools.ts';
import { responseTimings, type ResponseTiming } from './response-timing.ts';

type Event = { type: string; data: any; created?: string };
export type ResponseExecution = {
  state?: ExecutionState;
  runs: ExecutionState[];
  timing?: ResponseTiming;
  usage: { turns: number; tools: number; tokens: number; retryCount: number; compactions: number };
  skillResources: SkillResourceView[];
  documentReviews: DocumentReviewView[];
  internalTools: AgentToolView[];
};

function empty(timing?: ResponseTiming): ResponseExecution {
  return { runs: [], timing, usage: { turns: 0, tools: 0, tokens: 0, retryCount: 0, compactions: 0 }, skillResources: [], documentReviews: [], internalTools: [] };
}

/** Keep one summary per answer, including runs restarted after approval or resume.
 * Only the latest snapshot of each run contributes usage; verification belongs
 * to the latest run because later edits may invalidate an earlier check.
 */
export function responseExecutions(
  turns: ConversationTurn[], events: Event[], latest?: ExecutionState,
  tools = new Map<string, AgentToolView>(), timings = responseTimings(events),
) {
  const states = new Map<string, ExecutionState>();
  for (const event of events) if (event.type === 'execution' && event.data?.runId) states.set(event.data.runId, event.data);
  if (latest?.runId) states.set(latest.runId, latest);

  const owners = new Map<string, string>(), messages = new Map<string, string>();
  const timingOwners = new Map<ResponseTiming, string>();
  for (const turn of turns) {
    if (turn.message.role !== 'assistant') continue;
    for (const part of turn.parts) messages.set(part.message.id, turn.id);
    for (const id of turn.runIds) owners.set(id, turn.id);
  }
  // Older persisted answers may have an assistant event but no message frame.
  let currentRun: string | undefined;
  for (const event of events) {
    if (event.type === 'execution') currentRun = event.data?.runId || currentRun;
    const owner = event.type === 'assistant' && messages.get(event.data?.messageId);
    if (owner && currentRun && !owners.has(currentRun)) owners.set(currentRun, owner);
  }
  for (const [id, owner] of owners) {
    const timing = timings.runs.get(id);
    if (timing) timingOwners.set(timing, owner);
  }
  // Include runs with no visible message, e.g. an interrupted connection before
  // the first token. Shared timing identity ties them to the same answer.
  for (const [id, timing] of timings.runs) {
    const owner = timingOwners.get(timing);
    if (owner) owners.set(id, owner);
  }

  const responses = new Map<string, ResponseExecution>();
  const pending = empty(timings.current);
  const entries = new Map<string, ResponseExecution>();
  for (const [id, state] of states) {
    const owner = owners.get(id), timing = timings.runs.get(id);
    let entry = owner ? responses.get(owner) : undefined;
    if (owner && !entry) { entry = empty(timing); responses.set(owner, entry); }
    if (!entry && ((timing && timing === timings.current) || id === latest?.runId)) entry = pending;
    if (!entry) continue;
    entries.set(id, entry);
    entry.runs.push(state);
    entry.state = state;
    for (const key of Object.keys(entry.usage) as (keyof ResponseExecution['usage'])[]) entry.usage[key] += state[key] || 0;
  }
  for (const event of events) {
    const entry = entries.get(event.data?.runId);
    if (!entry) continue;
    if (event.type === 'skills_ready') {
      for (const skill of (event.data.skills || []) as SkillResourceView[]) {
        const index = entry.skillResources.findIndex(value => value.name === skill.name);
        if (index < 0) entry.skillResources.push(skill);
        else entry.skillResources[index] = skill;
      }
    }
    if (event.type !== 'artifact_review') continue;
    const review = event.data as DocumentReviewView;
    if (!review.totalPages && !review.viewports?.length && review.passed !== false) continue;
    const index = entry.documentReviews.findIndex(value => value.source === review.source);
    const previous = entry.documentReviews[index];
    let merged = { ...review };
    if (previous && review.totalPages && review.sha256 && previous.sha256 === review.sha256 && review.passed && previous.passed) {
      const pages = new Map(previous.renderedPages?.map((page, i) => [page, previous.files?.[i]]));
      review.renderedPages?.forEach((page, i) => pages.set(page, review.files?.[i]));
      merged = { ...review, renderedPages: [...pages.keys()], files: [...pages.values()].filter((file): file is { id: string; name: string } => !!file) };
    }
    if (index < 0) entry.documentReviews.push(merged);
    else entry.documentReviews[index] = merged;
  }
  for (const tool of tools.values()) {
    if (tool.runId && !tool.parentToolCallId && isInternalTool(tool.name)) entries.get(tool.runId)?.internalTools.push(tool);
  }
  return { responses, pending: !timings.current || !timingOwners.has(timings.current) ? pending : undefined };
}
