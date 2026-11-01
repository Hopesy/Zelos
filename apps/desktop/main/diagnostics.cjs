// Export a whitelist; task text, directory paths, model credentials and logs stay out.
function diagnosticReport(status) {
  const build = value => value ? Object.fromEntries(['version','buildId','builtAt','channel'].filter(key => typeof value[key] === 'string').map(key => [key, value[key].slice(0,100)])) : null;
  return { schema: 1, createdAt: new Date().toISOString(), desktop: build(status.desktop), service: build(status.service?.build),
    mode: status.mode, api: { ok: status.service?.ok === true, latencyMs: status.service?.latencyMs ?? null },
    execution: { online: status.execution?.online === true, phase: status.execution?.phase, activeCalls: status.execution?.activeCalls || 0,
      directories: (status.execution?.workspaces || []).map(item => ({ state: item.directoryState || 'unknown' })) },
    activity: status.activity ? { active: status.activity.active, scheduled: status.activity.scheduled, unknown: status.activity.unknown === true } : null,
    processes: (status.processes || []).map(item => ({ type: item.type, workingSetMiB: item.workingSetMiB })),
    browser:status.browser?{source:status.browser.source,pageCount:status.browser.pages?.length||0,active:status.browser.pages?.filter(page=>page.busy).length||0,
      human:status.browser.pages?.filter(page=>page.mode==='human').length||0,workingSetMiB:status.browser.workingSetMiB,limits:status.browser.limits}:undefined,
  };
}
module.exports = { diagnosticReport };
