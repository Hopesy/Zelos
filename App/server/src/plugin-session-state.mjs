import { SessionManager } from '@earendil-works/pi-coding-agent';

// Session history is append-only. Transfer it once, then only new entries;
// derive branch/tree/context locally using the same SDK as the host.
const histories = new Map();
export function receiveHistory(message) {
  if (message.reset) histories.set(message.key, { entries: [], partial: '' });
  const state = histories.get(message.key);
  if (!state) throw Error('插件会话快照尚未初始化');
  if (message.chunk !== undefined) {
    state.partial += message.chunk;
    if (message.end) { state.entries.push(JSON.parse(state.partial)); state.partial = ''; }
  }
}
export function clearHistories() { histories.clear(); }
export function releaseHistory(key) { histories.delete(key); }
export function mirrorSession(snapshot, cwd) {
  const entries = snapshot.entries || histories.get(snapshot.historyKey)?.entries || [];
  const manager = SessionManager.inMemory(cwd, undefined,
    structuredClone([...(snapshot.header ? [snapshot.header] : []), ...entries]));
  if (snapshot.leafId === null) manager.resetLeaf();
  else if (snapshot.leafId && manager.getEntry(snapshot.leafId)) manager.branch(snapshot.leafId);
  return manager;
}
