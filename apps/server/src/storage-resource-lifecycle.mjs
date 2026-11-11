import { lstat } from 'node:fs/promises';
import { resolve, relative, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { storageLocation } from './storage-governance.mjs';
import { openStorageLedger, safeStorageDirectory } from './storage-ledger.mjs';
import { resolveStorageBudget } from './storage-budget.mjs';
import { StorageResources } from './storage-resources.mjs';
import { preparationLock } from './resource-preparation.mjs';
import { requestStorageMaintenance } from './storage-maintenance-events.mjs';

const fail = (code, message) => Object.assign(Error(message), { code });
const same = (left, right) => process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;

/** A consumer owns leases through the actual worker/process lifetime, independently of preparation. */
export class StorageResourceUse {
  /** @param {{consumer?:string,writer?:'host'|'external',processLifetime?:boolean,generation?:string,onRetain?:(reference:any)=>Promise<void>}} options */
  constructor({ consumer = 'use:' + randomUUID(), writer = 'external', processLifetime = false, generation, onRetain } = {}) {
    this.consumer = consumer; this.writer = writer; this.processLifetime = processLifetime;
    this.generation=generation;this.onRetain=onRetain;this.retaining=new Set();
    this.groups = new Map(); this.controller = new AbortController(); this.signal = this.controller.signal;
    this.closed = false; this.pending = null; this.timer = null; this.closing = null;
  }
  retain(reference, options = {}) {
    const work=this.retainOne(reference,options);this.retaining.add(work);
    return work.finally(()=>this.retaining.delete(work));
  }
  async retainOne(reference, { ledger, mutationTokens = [], signal } = {}) {
    if (this.closed) throw fail('STORAGE_USE_CLOSED', '资源消费者已结束');
    this.signal.throwIfAborted();
    await this.onRetain?.(reference);
    if(this.closed)throw fail('STORAGE_USE_CLOSED', '资源消费者已结束');
    const owned = !ledger;
    ledger ||= await this.open(reference.coordinator);
    try {
      if (!same(ledger.file, join(reference.coordinator, 'control.sqlite'))) throw fail('STORAGE_COORDINATOR_MISMATCH', '资源协调目录不一致');
      const combined = signal ? AbortSignal.any([signal, this.signal]) : this.signal;
      let leases;
      for (let attempt = 0; ; attempt++) {
        combined.throwIfAborted();
        try { leases = await new StorageResources(ledger).acquire([reference.resourceId], this.consumer, { writer: this.writer, mutationTokens, generation:this.generation }); break; }
        catch (error) { if (error.code !== 'STORAGE_RESOURCE_PREPARING' || attempt >= 100) throw error; await delay(50, undefined, { signal: combined }); }
      }
      if (this.closed) { new StorageResources(ledger).release(leases.map(item => item.token)); throw fail('STORAGE_USE_CLOSED', '资源消费者已结束'); }
      let group = this.groups.get(reference.coordinator);
      if (!group) { group = new Map(); this.groups.set(reference.coordinator, group); }
      for (const lease of leases) group.set(lease.resourceId, lease.token);
      if (!this.processLifetime && !this.timer) {
        this.timer = setInterval(() => {
          if (this.pending || this.closed) return;
          this.pending = this.renew().catch(error => this.controller.abort(error)).finally(() => { this.pending = null; });
        }, 30000);
        this.timer.unref();
      }
      return reference;
    } finally { if (owned) ledger.close(); }
  }
  async open(directory) {
    await safeStorageDirectory(directory);
    await lstat(join(directory, 'control.sqlite')); // Existing consumer state must never initialize a missing coordinator.
    return openStorageLedger(directory);
  }
  async renew() {
    for (const [directory, tokens] of this.groups) {
      const ledger = await this.open(directory);
      try { new StorageResources(ledger).renew([...tokens.values()]); } finally { ledger.close(); }
    }
  }
  /** reclaimed=false retains leases when an external process tree's exit is still unconfirmed. */
  close({ reclaimed = true } = {}) {
    if (this.closing) return this.closing;
    this.closed = true; clearInterval(this.timer);
    return this.closing = (async () => {
      await this.pending;
      await Promise.allSettled([...this.retaining]);
      if (reclaimed) for (const [directory, tokens] of this.groups) {
        const ledger = await this.open(directory);
        try { new StorageResources(ledger).release([...tokens.values()]); } finally { ledger.close(); }
        requestStorageMaintenance({coordinator:directory,reason:'resource-released'});
      }
      this.groups.clear();
    })().finally(()=>{this.closing=null;});
  }
}

// Loaded modules remain usable until host exit. No timer keeps the process alive or recreates removed state.
export const hostProcessResources = new StorageResourceUse({ writer: 'host', processLifetime: true });
export const externalProcessResources = new StorageResourceUse({ writer: 'external', processLifetime: true });

/** The existing publication lock and ledger mutation marker cover validation, replacement and registration together. */
export async function lockManagedResource(areaPath, target, metadata, signal) {
  const area = await safeStorageDirectory(areaPath, { create: true }), location = await storageLocation(area);
  target = resolve(target);
  const releaseFile = await preparationLock(area, target + '.lock', signal);
  let ledger, resources, token;
  try {
    signal?.throwIfAborted();
    ledger = await openStorageLedger(location.directory);
    const root = await ledger.registerAccountingRoot(location.root, { instanceId: location.instanceId, policy: resolveStorageBudget(location.settings),widen:false }),rootId=root.id;
    resources = new StorageResources(ledger);
    const areaId = await resources.registerArea(rootId, relative(root.path, area), [metadata.category]);
    token = resources.beginMutation(rootId, relative(root.path, target));
    let released = false;
    return {
      assertMutable() { signal?.throwIfAborted(); resources.assertMutable(token); },
      async ready(use, dependencies = []) {
        signal?.throwIfAborted();
        const row = await resources.register(areaId, relative(area, target), { ...metadata, mutationToken: token });
        if (dependencies.some(item => !same(item.coordinator, location.directory))) throw fail('STORAGE_COORDINATOR_MISMATCH', '资源依赖需要共用协调账本');
        if (dependencies.length) resources.setDependencies(row.id, dependencies.map(item => item.resourceId));
        const reference = { coordinator: location.directory, rootId, resourceId: row.id, path: target };
        if (use) await use.retain(reference, { ledger, mutationTokens: [token], signal });
        return reference;
      },
      async release() {
        if (released) return; released = true;
        try { resources.endMutation(token); } finally { try { ledger.close(); } finally { await releaseFile(); } }
      },
    };
  } catch (error) {
    try { if (token) resources.endMutation(token); } finally { try { ledger?.close(); } finally { await releaseFile(); } }
    throw error;
  }
}
