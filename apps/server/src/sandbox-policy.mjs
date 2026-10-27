export const sandboxPolicyLabel = 'io.zelos.sandbox-policy';
export function sandboxPolicyIdentity(env = process.env) {
  const runtime = env.ZELOS_SANDBOX_RUNTIME || '';
  if (runtime && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(runtime)) throw Error('Invalid sandbox runtime name');
  return `2:${runtime || 'default'}`;
}
// Host-owned flags only. A requested runtime must exist; Docker must never
// silently fall back to runc when stronger isolation was selected.
export function sandboxIsolation(role, env = process.env) {
  const profiles = { transient: [768, 1, 128], workspace: [1024, 2, 256], browser: [1024, 2, 256], plugin: [768, 1, 128], mcp: [768, 1, 128], skill: [2048, 2, 256] };
  const profile = profiles[role]; if (!profile) throw Error('Unknown sandbox role');
  const [memory, cpus, pids] = profile, identity = sandboxPolicyIdentity(env);
  return ['--label', `${sandboxPolicyLabel}=${identity}`, '--user', '1000:1000',
    ...(env.ZELOS_SANDBOX_RUNTIME ? ['--runtime', env.ZELOS_SANDBOX_RUNTIME] : []),
    '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--ipc', 'private', '--pids-limit', String(pids), '--memory', `${memory}m`, '--memory-swap', `${memory}m`, '--cpus', String(cpus)];
}
export function validateSandboxHost(info, runtime = 'runsc') {
  if (runtime !== 'runsc') throw Error('The public cloud deployment requires the runsc sandbox runtime');
  if (info.OSType !== 'linux' || !info.SecurityOptions?.some(value => value.includes('rootless')))
    throw Error('A dedicated Linux rootless Docker daemon is required');
  if (info.CgroupVersion !== '2' || info.CgroupDriver !== 'systemd')
    throw Error('Enable cgroup v2 and systemd delegation before running cloud workloads');
  for (const name of ['MemoryLimit', 'SwapLimit', 'PidsLimit', 'CpuCfsQuota'])
    if (info[name] !== true) throw Error(`Docker cannot enforce ${name}; fix host resource delegation`);
  if (!info.Runtimes?.[runtime]) throw Error('Install and register gVisor runsc on the execution host; no fallback is allowed');
}
