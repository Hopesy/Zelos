import { EventEmitter } from 'node:events';

const events = new EventEmitter();
events.setMaxListeners(0);
const reasons = new Set(['task-ended', 'resource-released', 'resource-uninstalled', 'pressure']);

/** Only authenticated host code emits hints; collection still rechecks every resource's leases and policy. */
/** @param {{path?:string,coordinator?:string,reason:string}} event */
export function requestStorageMaintenance({ path, coordinator, reason }) {
  if (!reasons.has(reason) || typeof (path || coordinator) !== 'string') throw Error('存储维护请求无效');
  events.emit('request', { path, coordinator, reason });
}
export function onStorageMaintenanceRequest(listener) {
  events.on('request', listener);
  return () => events.off('request', listener);
}
