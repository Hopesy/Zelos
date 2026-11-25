import { lstat, realpath, opendir, open, statfs } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve, join, relative, parse } from 'node:path';
import { hostname } from 'node:os';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { resolveStorageBudget, evaluateStorageBudget } from './storage-budget.mjs';
import { resolveStorageRetention } from './storage-retention.mjs';

export const inventoryDefaults = Object.freeze({ maxEntries: 200000, maxDepth: 64, timeoutMs: 15000, maxAreas: 4096 });
const bounds = { maxEntries: 2000000, maxDepth: 128, timeoutMs: 120000, maxAreas: 20000 };
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const identity = info => `${info.dev}:${info.ino}`;
const metadata = (info, path, stable = false) => [path, String(info.dev), String(info.ino), String(info.mode), String(info.nlink), String(info.size), String(info.mtimeNs), stable ? '' : String(info.ctimeNs)];
export const storageEntryFingerprint = (info, path) => createHash('sha256').update(JSON.stringify(metadata(info,path))).digest('hex');
const empty = () => ({ bytes: 0, files: 0, directories: 0, links: 0, specialFiles: 0, uniqueFileBytes: 0, hardlinkFiles: 0, allocatedBytes: process.platform === 'win32' ? null : 0, modifiedAt: null });
const retention = category => ['preview-cache', 'download-cache', 'capability-cache', 'tool-cache'].includes(category) ? 'regenerable-after-reference-check' : category === 'unclassified' || category === 'development-artifacts' ? 'review-required' : 'durable-or-policy-managed';

export async function readStorageDescriptor(root, parts, maxBytes) {
  let parent = root, handle;
  try {
    if (!samePath(await realpath(root), root)) throw Object.assign(Error(), { code: 'LINKED_DESCRIPTOR' });
    for (const part of parts.slice(0, -1)) {
      parent = join(parent, part);
      const info = await lstat(parent, { bigint: true });
      if (info.isSymbolicLink() || !info.isDirectory() || !samePath(await realpath(parent), parent)) throw Object.assign(Error(), { code: 'LINKED_DESCRIPTOR' });
    }
    const file = join(parent, parts.at(-1)), before = await lstat(file, { bigint: true });
    if (!before.isFile() || before.isSymbolicLink() || before.size > BigInt(maxBytes)) throw Object.assign(Error(), { code: 'INVALID_DESCRIPTOR_FILE' });
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    if (identity(await handle.stat({ bigint: true })) !== identity(before)) throw Object.assign(Error(), { code: 'DESCRIPTOR_CHANGED' });
    const buffer = Buffer.alloc(maxBytes + 1);
    let bytesRead = 0;
    while (bytesRead < buffer.length) {
      const part = await handle.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead);
      if (!part.bytesRead) break;
      bytesRead += part.bytesRead;
    }
    if (bytesRead > maxBytes) throw Object.assign(Error(), { code: 'DESCRIPTOR_TOO_LARGE' });
    const after = await handle.stat({ bigint: true });
    if (after.size !== before.size || after.mtimeNs !== before.mtimeNs || !samePath(await realpath(file), file)) throw Object.assign(Error(), { code: 'DESCRIPTOR_CHANGED' });
    return JSON.parse(buffer.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, ''));
  } finally { await handle?.close(); }
}

/** Path-derived ownership is an inventory hint; live references and deletion authority stay with the host. */
export function classifyStoragePath(path, layout, kind = 'home') {
  const parts = path.split('/').filter(Boolean);
  let offset = 0, ownerId = null, workspaceId = null, taskId = null, deviceId = null;
  if (kind === 'development') return { name: parts[0] || '.', category: 'development-artifacts', ownerId, workspaceId, taskId, deviceId };
  if (layout?.scope === 'accounts' && parts[0] === 'accounts' && parts[1]) { ownerId = parts[1]; offset = 2; }
  const p = parts.slice(offset);
  let category = 'unclassified', depth = offset + 1;
  if (p[0] === 'projects' && p[1]) {
    workspaceId = p[1]; depth = offset + Math.min(p.length, 3);
    category = p[2] === 'workspace' ? 'project-files' : 'project-state';
    if (p[2] === 'workspace' && p[3] === 'deliverables') { depth = offset + 4; category = 'deliverables'; }
    if (p[2] === 'sessions' && p[3]) { taskId = p[3]; depth = offset + 4; category = 'session-state'; }
  } else if (p[0] === 'workspaces' && p[1]) {
    ownerId = p[1]; workspaceId = p[2] || null; depth = offset + Math.min(p.length, 3); category = 'project-files';
  } else if (p[0] === 'runtime' && p[1]) {
    ownerId = p[1]; taskId = p[2] || null; depth = offset + Math.min(p.length, 3); category = 'legacy-runtime';
  } else if (p[0] === 'cache') {
    depth = offset + Math.min(p.length, 2);
    category = /^(previews|office-previews|project-previews|preview-manifests)$/.test(p[1] || '') ? 'preview-cache'
      : p[1] === 'capabilities' ? 'capability-cache' : p[1] === 'downloads' ? 'download-cache'
        : p[1] === 'tools' ? 'tool-cache' : 'other-cache';
  } else if (p[0] === 'state') {
    depth = offset + Math.min(p.length, 2);
    category = ({ backups: 'backups', browsers: 'browser-state', connectors: 'connector-state',
      checkpoints: 'checkpoints', uploads: 'upload-staging', auth: 'configuration' })[p[1]] || 'service-state';
    if (p[1] === 'executors' && p[2]) {
      deviceId = p[2]; depth = offset + Math.min(p.length, 4); category = 'executor-state';
      if (p[3] === 'projects' && p[4]) {
        workspaceId = p[4]; depth = offset + Math.min(p.length, 6); category = 'executor-project-state';
        if (p[5] === 'tasks' && p[6]) { taskId = p[6]; depth = offset + 7; category = 'task-runtime'; }
      }
    }
  } else if (['browser-profiles', 'browser-downloads', 'connectors', 'checkpoints', 'uploads'].includes(p[0])) {
    ownerId = p[1] || ownerId; depth = offset + Math.min(p.length, 2);
    category = ({ 'browser-profiles': 'browser-state', 'browser-downloads': 'download-cache',
      connectors: 'connector-state', checkpoints: 'checkpoints', uploads: 'upload-staging' })[p[0]];
  } else {
    category = ({ objects: 'content-objects', plugins: 'plugins', skills: 'skills', logs: 'logs', backups: 'backups',
      deliverables: 'deliverables', deployments: 'deployment-state', executor: 'legacy-runtime',
      'office-engine': 'tool-cache', artifacts: 'download-cache', data: 'legacy-data',
      'local-previews': 'preview-cache', 'office-previews': 'preview-cache', 'project-preview-cache': 'preview-cache' })[p[0]] || 'unclassified';
    if (p.length === 1 && /^(settings|models|mcp|container-deployment)\.json$|^\.?env$|\.env$/.test(p[0])) category = 'configuration';
  }
  return { name: parts.slice(0, depth).join('/') || '.', category, ownerId, workspaceId, taskId, deviceId };
}

/** Metadata-only inventory. It never initializes storage, reads business content, or writes scan state. */
export async function inspectStorage(root, options = {}) {
  const excluded = options.excludePaths || [];
  if(!Array.isArray(excluded)||excluded.length>64||excluded.some(path=>typeof path!=='string'||!path||/[\\\x00-\x1f]/.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..')))throw Error('存储计量排除路径无效');
  const limits = { ...inventoryDefaults };
  for (const key of Object.keys(limits)) {
    if (options[key] !== undefined) limits[key] = options[key];
    if (!Number.isSafeInteger(limits[key]) || limits[key] < 1 || limits[key] > bounds[key]) throw Error(`storage inspect ${key} 应为 1–${bounds[key]} 的整数`);
  }
  const kind = options.kind || 'home';
  if (!['home', 'development'].includes(kind)) throw Error('storage inspect kind 应为 home 或 development');
  root = resolve(root);
  const started = performance.now(), startedAt = new Date().toISOString();
  const totals = empty(), groups = new Map(), areas = new Map(), seen = new Set(), errors = [], skipped = [];
  const metadataSum = Buffer.alloc(32);
  const metadataEntries = options.collectMetadata ? [] : null;
  let errorCount = 0, skippedCount = 0, entries = 0, status = 'complete', stopReason = null, layout = null, volume = null, rootInfo, canonicalRoot;
  let budgetPolicy = resolveStorageBudget(), budgetError = null;
  let retentionPolicy = resolveStorageRetention(), retentionError = null;
  function problem(path, operation, code) {
    errorCount++; if (errors.length < 100) errors.push({ path, operation, code });
    status = 'partial';
  }
  function skip(path, reason) {
    skippedCount++; if (skipped.length < 100) skipped.push({ path, reason });
    status = 'partial';
  }
  function stopped() {
    if (!stopReason && options.signal?.aborted) stopReason = 'cancelled';
    if (!stopReason && performance.now() - started >= limits.timeoutMs) stopReason = 'time-limit';
    if (!stopReason && entries >= limits.maxEntries) stopReason = 'entry-limit';
    if (stopReason) status = 'partial';
    return Boolean(stopReason);
  }
  function result() {
    return { version: 2, root, realPath: canonicalRoot || null, kind, host: hostname(), platform: process.platform, layout,
      status, startedAt, completedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - started), limits,
      entries, stopReason, ...totals, volume, groups: [...groups.values()].sort((a, b) => b.bytes - a.bytes),
      ...(excluded.length||options.countLinks?{scanScope:{excludedPaths:excluded,links:options.countLinks?'entry-only':'unmeasured'}}:{}),
      areas: [...areas.values()].sort((a, b) => b.bytes - a.bytes), errors, errorCount, skipped, skippedCount,
      references: { status: 'not-inspected', source: 'host-resource-registry-required' },
      budget: kind === 'development' ? null : budgetError ? { state: 'unknown', mode: 'assessment-only', error: budgetError } : evaluateStorageBudget(budgetPolicy, { volume, scanStatus: status, bytes: totals.bytes }),
      retention: kind === 'development' ? null : retentionError ? { error: retentionError } : retentionPolicy,
      metadataFingerprint: rootInfo ? createHash('sha256').update(JSON.stringify(metadata(rootInfo, '.'))).update(metadataSum).digest('hex') : null,
      renameStableFingerprint: rootInfo ? createHash('sha256').update(JSON.stringify(metadata(rootInfo, '.', true))).update(metadataSum).digest('hex') : null,
      ...(metadataEntries ? { metadataEntries } : {}),
      reclaimableBytes: null, measurement: { logical: 'lstat-size', unique: 'device-inode-within-scan', allocated: process.platform === 'win32' ? 'unavailable' : 'lstat-blocks-times-512', consistency: 'live-best-effort', deletionAuthority: false } };
  }
  // Check every component before opening the root; a symlinked ancestor would otherwise hide an external scan.
  let current = parse(root).root;
  try {
    for (const component of ['', ...relative(current, root).split(/[\\/]/)].filter((part, index) => index === 0 || part)) {
      if (component) current = join(current, component);
      const info = await lstat(current, { bigint: true });
      if (info.isSymbolicLink()) { skip(relative(root, current) || '.', 'linked-root'); return result(); }
    }
    canonicalRoot = await realpath(root); rootInfo = await lstat(root, { bigint: true });
    if (!rootInfo.isDirectory() || !samePath(canonicalRoot, root)) { skip('.', 'root-not-canonical-directory'); return result(); }
  } catch (error) {
    problem('.', 'root', error.code || 'ROOT_ERROR'); status = error.code === 'ENOENT' ? 'missing' : 'error'; return result();
  }
  try {
    const fs = await statfs(root, { bigint: true });
    volume = { device: String(rootInfo.dev), type: String(fs.type), totalBytes: Number(fs.blocks * fs.bsize),
      freeBytes: Number(fs.bfree * fs.bsize), availableBytes: Number(fs.bavail * fs.bsize),
      totalFiles: fs.files > 0n ? Number(fs.files) : null, freeFiles: fs.files > 0n ? Number(fs.ffree) : null, measuredAt: new Date().toISOString() };
  } catch (error) { problem('.', 'statfs', error.code || 'STATFS_ERROR'); }

  // Read bounded layout and budget configuration after validating ancestors and handle identity.
  if (kind === 'home') {
    try {
      const value = await readStorageDescriptor(root, ['state', 'layout.json'], 65536);
      if (![2, 3].includes(value.version) || !['local', 'accounts'].includes(value.scope)) throw Object.assign(Error(), { code: 'INVALID_LAYOUT' });
      layout = { version: value.version, scope: value.scope };
    } catch (error) { if (error.code !== 'ENOENT') problem('state/layout.json', 'layout', error.code || 'INVALID_LAYOUT'); }
    try {
      const settings = await readStorageDescriptor(root, ['settings.json'], 1024 * 1024);
      try { budgetPolicy = resolveStorageBudget(settings); }
      catch { budgetError = 'INVALID_BUDGET_SETTINGS'; problem('settings.json', 'budget-settings', budgetError); }
      try { retentionPolicy = resolveStorageRetention(settings); }
      catch { retentionError = 'INVALID_RETENTION_SETTINGS'; problem('settings.json', 'retention-settings', retentionError); }
    }
    catch (error) {
      if (error.code !== 'ENOENT') { budgetError = retentionError = error.code || 'INVALID_STORAGE_SETTINGS'; problem('settings.json', 'storage-settings', budgetError); }
    }
  }

  const stack = [{ path: root, relative: '', depth: 0, info: rootInfo, dir: null }];
  try {
    while (stack.length && !stopped()) {
      const frame = stack.at(-1);
      if (!frame.dir) {
        try {
          const info = await lstat(frame.path, { bigint: true });
          if (info.isSymbolicLink() || !info.isDirectory() || identity(info) !== identity(frame.info) || !samePath(await realpath(frame.path), frame.path)) {
            skip(frame.relative || '.', 'directory-changed'); stack.pop(); continue;
          }
          frame.dir = await opendir(frame.path, { bufferSize: 32 });
        } catch (error) { problem(frame.relative || '.', 'opendir', error.code || 'READ_ERROR'); stack.pop(); continue; }
      }
      let entry;
      try { entry = await frame.dir.read(); }
      catch (error) { problem(frame.relative || '.', 'readdir', error.code || 'READ_ERROR'); }
      if (!entry) {
        try {
          const after = await lstat(frame.path, { bigint: true });
          if (identity(after) !== identity(frame.info) || after.mtimeNs !== frame.info.mtimeNs) skip(frame.relative || '.', 'directory-changed-during-scan');
        } catch (error) { problem(frame.relative || '.', 'recheck', error.code || 'READ_ERROR'); }
        await frame.dir.close(); stack.pop(); continue;
      }
      entries++;
      const path = join(frame.path, entry.name), rel = frame.relative ? frame.relative + '/' + entry.name : entry.name;
      if(excluded.includes(rel))continue;
      let info;
      try {
        // Revalidate the open directory's pathname before following it to a child.
        const parent = await lstat(frame.path, { bigint: true });
        if (parent.isSymbolicLink() || identity(parent) !== identity(frame.info) || !samePath(await realpath(frame.path), frame.path)) {
          skip(frame.relative || '.', 'directory-changed'); await frame.dir.close(); stack.pop(); continue;
        }
        info = await lstat(path, { bigint: true });
      } catch (error) { problem(rel, 'lstat', error.code || 'READ_ERROR'); continue; }
      const entryHash = createHash('sha256').update(JSON.stringify(metadata(info, rel))).digest();
      for (let i = 0; i < metadataSum.length; i++) metadataSum[i] ^= entryHash[i];
      const ipcSpecial = !info.isFile() && !info.isDirectory() && !info.isSymbolicLink() && (info.isSocket() || info.isFIFO());
      const countedEntry = info.isFile() || options.countLinks && (info.isSymbolicLink() || ipcSpecial);
      const countedBytes = info.isFile() || options.countLinks && info.isSymbolicLink() ? Number(info.size) : 0;
      metadataEntries?.push({ path: rel, kind: countedEntry ? 'file' : info.isDirectory() ? 'directory' : 'other',
        identity: identity(info), fingerprint: entryHash.toString('hex'), bytes: countedBytes });
      const top = rel.split('/')[0];
      if (!groups.has(top)) groups.set(top, { name: top, ...empty() });
      const classification = classifyStoragePath(rel, layout, kind);
      if (!areas.has(classification.name)) {
        if (areas.size >= limits.maxAreas) { stopReason = 'area-limit'; status = 'partial'; break; }
        areas.set(classification.name, { ...classification, ownershipSource: classification.ownerId || classification.workspaceId || classification.deviceId ? 'layout-path' : 'unresolved',
          retention: retention(classification.category), ...empty() });
      }
      const buckets = [totals, groups.get(top), areas.get(classification.name)];
      const update = (key, value = 1) => { for (const bucket of buckets) bucket[key] += value; };
      for (const bucket of buckets) if (!bucket.modifiedAt || Number(info.mtimeMs) > Date.parse(bucket.modifiedAt)) bucket.modifiedAt = new Date(Number(info.mtimeMs)).toISOString();
      if (info.isSymbolicLink()) {
        update('links');
        if(!options.countLinks){skip(rel,'link');continue;}
        // Quota scans charge the link entry itself and never follow its target.
      }
      if (info.dev !== rootInfo.dev) { skip(rel, 'mount-boundary'); continue; }
      if (ipcSpecial) {
        update('specialFiles');
        if (!options.countLinks) { skip(rel, 'special-file'); continue; }
      }
      if (countedEntry) {
        const bytes = countedBytes;
        if (!Number.isSafeInteger(bytes) || !Number.isSafeInteger(totals.bytes + bytes)) { problem(rel, 'size', 'UNSAFE_BYTE_COUNT'); continue; }
        update('bytes', bytes); update('files');
        if (info.nlink > 1n) update('hardlinkFiles');
        const key = identity(info);
        if (info.ino === 0n || !seen.has(key)) {
          update('uniqueFileBytes', bytes);
          if (info.ino !== 0n) seen.add(key);
          if (process.platform !== 'win32') {
            if (typeof info.blocks === 'bigint') {
              for (const bucket of buckets) if (bucket.allocatedBytes !== null) bucket.allocatedBytes += Number(info.blocks * 512n);
            } else for (const bucket of buckets) bucket.allocatedBytes = null;
          }
        }
      } else if (info.isDirectory()) {
        update('directories');
        if (frame.depth + 1 >= limits.maxDepth) skip(rel, 'depth-limit');
        else stack.push({ path, relative: rel, depth: frame.depth + 1, info, dir: null });
      } else { update('specialFiles'); skip(rel, 'special-file'); }
    }
  } finally {
    for (const frame of stack) if (frame.dir) await frame.dir.close().catch(() => {});
  }
  return result();
}
