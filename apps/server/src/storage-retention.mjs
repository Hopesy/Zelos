const MiB = 1024 * 1024, DAY = 86400000;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const cleanupDefaults = Object.freeze({ enabled: true, intervalHours: 24, cacheDays: 7, logDays: 30, cacheMaxMiB: 1024, logMaxMiB: 128 });

/** Shared with the legacy idle cleanup path. Keep its units and minimums. */
export function resolveCleanupPolicy(value = {}) {
  if (!object(value)) throw Error('storage.cleanup 应为对象');
  const result = { ...cleanupDefaults };
  for (const key of Object.keys(result)) if (value[key] !== undefined) result[key] = value[key];
  if (typeof result.enabled !== 'boolean') throw Error('storage.cleanup.enabled 应为布尔值');
  for (const key of ['intervalHours', 'cacheDays', 'logDays', 'cacheMaxMiB', 'logMaxMiB']) {
    const multiplier = key.endsWith('MiB') ? MiB : key.endsWith('Days') ? DAY : 3600000;
    if (!Number.isFinite(result[key]) || result[key] < 1 || result[key] * multiplier > Number.MAX_SAFE_INTEGER) throw Error(`storage.cleanup.${key} 应为安全范围内且大于等于 1 的数值`);
  }
  return result;
}

export const durableStorageCategories = Object.freeze(['original', 'external-project', 'deliverable', 'checkpoint', 'session', 'object', 'configuration', 'backup']);
export function resolveStorageRetention(settings = {}) {
  if (!object(settings) || settings.storage !== undefined && !object(settings.storage)) throw Error('存储设置应为对象');
  const cleanup = resolveCleanupPolicy(settings.storage?.cleanup ?? {});
  const configured = settings.storage?.retention;
  const raw = configured === undefined ? {} : configured;
  if (!object(raw) || Object.keys(raw).some(key => !['version', 'categories'].includes(key)) || raw.version !== undefined && raw.version !== 1) throw Error('storage.retention 配置无效');
  const defaults = {
    staging: { days: 1, maxMiB: 256, maxFiles: 20000, keepVersions: 0 },
    temporary: { days: 1, maxMiB: 512, maxFiles: 20000, keepVersions: 0 },
    failure: { days: 7, maxMiB: 512, maxFiles: 20000, keepVersions: 0 },
    preview: { days: cleanup.cacheDays, maxMiB: cleanup.cacheMaxMiB, maxFiles: null, keepVersions: 0 },
    observation: { days: 7, maxMiB: 256, maxFiles: 20000, keepVersions: 0 },
    download: { days: 30, maxMiB: 2048, maxFiles: 20000, keepVersions: 0 },
    capability: { days: 30, maxMiB: 2048, maxFiles: 100000, keepVersions: 2 },
    log: { days: cleanup.logDays, maxMiB: cleanup.logMaxMiB, maxFiles: 20000, keepVersions: 0 },
  };
  if (raw.categories !== undefined && (!object(raw.categories) || Object.keys(raw.categories).some(key => !Object.hasOwn(defaults, key)))) throw Error('storage.retention.categories 配置无效');
  const categories = Object.fromEntries(Object.entries(defaults).map(([name, value]) => {
    const override = raw.categories?.[name];
    if (override !== undefined && (!object(override) || Object.keys(override).some(key => !Object.hasOwn(value, key)))) throw Error(`storage.retention.categories.${name} 配置无效`);
    const effective = { ...value, ...override };
    for (const [key, number] of Object.entries(effective)) {
      if (number === null && ['maxMiB', 'maxFiles'].includes(key)) continue;
      const multiplier = key === 'maxMiB' ? MiB : key === 'days' ? DAY : 1;
      if (!Number.isFinite(number) || number < (key === 'keepVersions' ? 0 : 1) || number * multiplier > Number.MAX_SAFE_INTEGER || ['maxFiles', 'keepVersions'].includes(key) && !Number.isSafeInteger(number)) throw Error(`storage.retention.categories.${name}.${key} 数值无效`);
    }
    const legacy = name === 'preview' || name === 'log';
    return [name, { ...effective, source: override ? 'storage.retention' : legacy && settings.storage?.cleanup ? 'storage.cleanup' : 'defaults' }];
  }));
  return { version: 1, enabled: cleanup.enabled, legacyCleanup: cleanup, categories, durable: [...durableStorageCategories],
    guards: ['registered-resource', 'no-references', 'verified-idle-leases', 'terminal-task', 'rollback-version', 'revalidate-before-delete'] };
}

/** Pure candidate decision; filesystem validation and deletion require the resource registry lock. */
export function evaluateStorageRetention(policy, resource, { now = Date.now(), categoryBytes = 0, categoryFiles = 0 } = {}) {
  if (![now, categoryBytes, categoryFiles].every(value => Number.isSafeInteger(value) && value >= 0)) throw Error('保留策略测量参数无效');
  const keep = reason => ({ eligible: false, reason });
  if (!policy.enabled) return keep('disabled');
  const category = Object.hasOwn(policy.categories, resource.category) ? policy.categories[resource.category] : null;
  if (!category) return keep(policy.durable.includes(resource.category) ? 'durable' : 'unclassified');
  if (resource.registered !== true) return keep('unregistered');
  if (!Number.isSafeInteger(resource.references) || resource.references < 0 || resource.references > 0) return keep('referenced-or-unknown');
  if (resource.leaseState !== 'verified-idle') return keep('active-or-unverified-lease');
  if (resource.taskId && !['completed', 'failed', 'cancelled'].includes(resource.taskState)) return keep('task-recovery');
  if (resource.pinned === true || resource.offlineRequired === true) return keep('pinned');
  if (category.keepVersions && (!Number.isSafeInteger(resource.newerVersions) || resource.newerVersions < category.keepVersions)) return keep('rollback-version');
  const age = now - Date.parse(resource.lastUsedAt);
  if (!Number.isFinite(age) || age < DAY) return keep('recent-or-unknown-use');
  const expired = age >= category.days * DAY;
  const pressure = category.maxMiB !== null && categoryBytes > category.maxMiB * MiB || category.maxFiles !== null && categoryFiles > category.maxFiles;
  return expired || pressure ? { eligible: true, reason: expired ? 'expired' : 'category-budget' } : keep('retained');
}
