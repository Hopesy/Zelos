import assert from 'node:assert/strict';

/** Logical shipped bytes; hardlinks in staging are counted at every path. */
export function desktopFootprint(payload, installer) {
  const groups = {};
  for (const file of payload) {
    const group = file.path.startsWith('resources/service/node_modules/') ? 'serviceDependencies'
      : file.path.startsWith('resources/service/dist/skill-runtimes/') ? 'skillRuntimes'
      : file.path.startsWith('resources/service/executor-tools/') ? 'executionTools'
      : file.path.startsWith('resources/service/') ? 'service'
      : file.path.startsWith('resources/runtime/') ? 'nodeRuntime'
      : file.path.startsWith('resources/web/') ? 'web' : 'desktop';
    groups[group] ??= { bytes: 0, files: 0 };
    groups[group].bytes += file.bytes; groups[group].files++;
  }
  return { payloadBytes: payload.reduce((sum, file) => sum + file.bytes, 0), payloadFiles: payload.length,
    installerBytes: installer?.bytes ?? null, groups };
}

export function verifyDesktopFootprint(payload, installer, budget) {
  assert.equal(budget.schema, 1, 'Unsupported desktop size budget');
  for (const key of ['maxPayloadMiB', 'maxPayloadFiles', 'maxInstallerMiB', 'maxServiceDependenciesMiB'])
    assert.ok(Number.isFinite(budget[key]) && budget[key] > 0, `Invalid desktop budget: ${key}`);
  const result = desktopFootprint(payload, installer), mib = 1024 ** 2;
  assert.ok(result.payloadBytes <= budget.maxPayloadMiB * mib, `Desktop payload exceeds ${budget.maxPayloadMiB} MiB`);
  assert.ok(result.payloadFiles <= budget.maxPayloadFiles, `Desktop payload exceeds ${budget.maxPayloadFiles} files`);
  assert.ok((result.groups.serviceDependencies?.bytes ?? 0) <= budget.maxServiceDependenciesMiB * mib,
    `Desktop server dependencies exceed ${budget.maxServiceDependenciesMiB} MiB`);
  if (installer) assert.ok(installer.bytes <= budget.maxInstallerMiB * mib, `Desktop installer exceeds ${budget.maxInstallerMiB} MiB`);
  const unused = payload.filter(file => file.path.startsWith('resources/service/node_modules/') &&
    (/\.d\.(?:ts|mts|cts)$|\.map$|\.tsbuildinfo$/.test(file.path) || /\/pi-web-access\/pi-web-fetch-demo\.mp4$/.test(file.path)));
  assert.equal(unused.length, 0, `Unpruned desktop dependency resources: ${unused.slice(0, 5).map(file => file.path).join(', ')}`);
  return result;
}
