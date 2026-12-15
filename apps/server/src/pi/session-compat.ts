import { SessionManager, VERSION, type AgentSession } from '@earendil-works/pi-coding-agent';
import { assertPiMembers, assertPiVersion } from './contracts.mjs';
assertPiVersion(VERSION);
type CustomMessage = Parameters<AgentSession['sendCustomMessage']>[0];

type Preparation = {
  arguments: (name: string, args: any, signal?: AbortSignal) => Promise<void>;
  loadout: () => Promise<void>;
};
const states = new WeakMap<AgentSession, Preparation>();

/** Pi 1.10.0's preparation functions are synchronous. Run remote plugin code at
 * awaited SDK boundaries, then let the native synchronous hooks read its value.
 * The nested-call entry lacks a public pre-validation hook in this version.
 * Plugin preparation executes in the worker through the supplied callbacks. */
export function installPluginPreparation(session: AgentSession, preparation: Preparation) {
  if (states.has(session)) { states.set(session, preparation); return; }
  const native = session as any, previousNested = native._executeNestedToolCall;
  assertPiMembers('nestedTools', native);
  states.set(session, preparation);
  native._executeNestedToolCall = async (parent: string, name: string, args: any, options: any) => {
    await states.get(session)!.arguments(name, args, options?.signal);
    return previousNested.call(session, parent, name, args, options);
  };
  const previous = session.agent.prepareRequest;
  session.agent.prepareRequest = async (request, signal) => {
    await states.get(session)!.loadout();
    return (await previous?.(request, signal)) || undefined;
  };
}

const allowed = new Set(['appendCustomEntry', 'appendMessage', 'appendCustomMessageEntry', 'appendLabelChange', 'appendSessionInfo', 'appendThinkingLevelChange', 'appendModelChange']);
/** Validate with the native public writer, then preserve the worker's native
 * entry ID on the authoritative manager. Pi 1.10.0 has no public append-with-ID
 * API; this small pinned adapter avoids dangling references in extension data. */
export function appendPluginEntry(manager: SessionManager, method: string, args: any[], id?: string) {
  if (!allowed.has(method)) throw Error('插件会话准备操作无效');
  if (!id) return (manager as any)[method](...args);
  if (!/^[a-f0-9-]{8,36}$/.test(id) || manager.getEntry(id)) throw Error('插件会话节点标识冲突');
  const mirror = SessionManager.inMemory(manager.getCwd(), undefined, [manager.getHeader()!, ...manager.getEntries()]);
  if (manager.getLeafId()) mirror.branch(manager.getLeafId()!); else mirror.resetLeaf();
  const generated = (mirror as any)[method](...args), entry = { ...mirror.getEntry(generated)!, id };
  const target = manager as any;
  assertPiMembers('pluginEntries', target);
  target._appendEntry(entry);
  if (method === 'appendLabelChange') target._buildIndex();
  return id;
}

/** Remove only messages owned by the caller's durable outbox. */
export function discardPendingNextTurnMessages(session: AgentSession, matches: (message: CustomMessage) => boolean) {
  const native = session as any;
  assertPiMembers('pendingInputs', native);
  native._pendingNextTurnMessages = native._pendingNextTurnMessages.filter((message: CustomMessage) => !matches(message));
}

/** Bind the maintenance snapshot to both native readers, then rebuild Pi's
 * finalized projection. The caller holds the exclusive maintenance lease. */
export function rebindSessionManager(session: AgentSession, manager: SessionManager) {
  const native = session as any;
  assertPiMembers('maintenance', native);
  native.sessionManager = manager;
  (session.extensionRunner as any).sessionManager = manager;
  native._refreshFinalizedContext();
}
