import { resolve, relative, isAbsolute } from 'node:path';
export const executionAreas = Object.freeze(['workspaces', 'plugins', 'connectors', 'browser-profiles', 'browser-downloads', 'skill-runs']);
export const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function canonicalExecutionPath(input) {
  if (typeof input !== 'string') return input;
  const p=input.split('/');
  if(p[0]==='accounts' && uuid.test(p[1]||'')) {
    const owner=p[1];
    if(p[2]==='projects' && (uuid.test(p[3]||'')||p[3]==='_account') && p[4]==='workspace')return ['workspaces',owner,p[3],...p.slice(5)].join('/');
    if(p[2]==='plugins' && ['packages','legacy'].includes(p[3]))return ['plugins',owner,p[3]==='packages'?'_account':'_personal',...p.slice(4)].join('/');
    if(p[2]==='state' && ['connectors','browsers'].includes(p[3]))return [p[3]==='browsers'?'browser-profiles':'connectors',owner,...p.slice(4)].join('/');
    if(p[2]==='cache' && p[3]==='downloads')return ['browser-downloads',owner,...p.slice(4)].join('/');
  }
  if(p[0]==='cache' && p[1]==='skill-runs')return p.slice(1).join('/');
  return input;
}
export function executionPath(input, allowArea = false) {
  if (typeof input !== 'string' || input.length > 4096 || /[\\\x00-\x1f:,]/.test(input)) throw Error('Invalid execution storage path');
  if(input.split('/').some(p=>!p||p==='.'||p==='..'))throw Error('Invalid execution path component');
  const parts = canonicalExecutionPath(input).split('/');
  if (parts.some(p => !p || p === '.' || p === '..') || !executionAreas.includes(parts[0]) ||
      (parts.length < 2 ? !allowArea : !uuid.test(parts[1]))) throw Error('Invalid execution storage scope');
  return { path: input, area: parts[0], owner: parts[1], parts };
}
export function relativeExecutionPath(dataDir, path, allowArea = false) {
  if (typeof path !== 'string') return undefined;
  const sub = relative(resolve(dataDir), resolve(path)).replaceAll('\\', '/');
  if (isAbsolute(sub) || sub.startsWith('../') || !executionAreas.includes(canonicalExecutionPath(sub).split('/')[0])) return undefined;
  return executionPath(sub, allowArea).path;
}
export function logicalMount(path, target, readOnly = false) {
  executionPath(path);
  return `type=zelos,source=${path},target=${target}${readOnly ? ',readonly' : ''}`;
}
export function decodeMount(value) {
  const fields = value.split(','), result = {};
  for (const field of fields) {
    const [key, ...rest] = field.split('=');
    if (!['type', 'source', 'target', 'readonly'].includes(key) || key in result) throw Error('Invalid execution mount');
    result[key] = rest.length ? rest.join('=') : true;
  }
  if (result.type !== 'zelos' || typeof result.target !== 'string') throw Error('Host mounts are not accepted by the execution service');
  executionPath(result.source);
  return { path: result.source, target: result.target, readOnly: result.readonly === true };
}
export function validateContainerSpec(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec) || Object.keys(spec).some(k => !['role', 'name', 'mounts', 'labels', 'cwd','image'].includes(k)) || !['workspace', 'plugin', 'installer', 'mcp', 'browser', 'files','skill'].includes(spec.role) ||
      typeof spec.name !== 'string' || !/^zelos-[a-z0-9-]{1,120}$/.test(spec.name)) throw Error('Invalid execution role');
  const physicalMounts = spec.mounts;
  const mounts = Array.isArray(physicalMounts) ? physicalMounts.map(m=>({...m,path:canonicalExecutionPath(m?.path)})) : physicalMounts;
  if (!Array.isArray(mounts) || !mounts.length || mounts.length > 4) throw Error('Invalid execution mounts');
  const owner = executionPath(mounts[0]?.path).owner, seen = new Set();
  for (const mount of mounts) {
    if (!mount || typeof mount !== 'object' || Object.keys(mount).some(k => !['path', 'target', 'readOnly'].includes(k)) || typeof mount.target !== 'string' || typeof mount.readOnly !== 'boolean' ||
        executionPath(mount.path).owner !== owner || seen.has(mount.target)) throw Error('Cross-account or invalid execution mount');
    seen.add(mount.target);
  }
  const target = name => mounts.find(m => m.target === name);
  const work = target('/work'), input = target('/work/input');
  if (spec.role === 'browser') {
    const profile = target('/profile'), downloads = target('/downloads');
    if (mounts.length !== 2 || !profile || !downloads || profile.readOnly || downloads.readOnly ||
        !new RegExp(`^browser-profiles/${owner}/[1-9][0-9]*$`).test(profile.path) || downloads.path !== `browser-downloads/${owner}`)
      throw Error('Invalid browser scope');
  } else {
    const parts = work?.path.split('/');
    if (!work || !input || !input.readOnly || input.path !== work.path + '/input' ||
        !['workspaces', 'connectors'].includes(parts[0]) || (!uuid.test(parts[2]) && !(parts[0] === 'workspaces' && parts[2] === '_account')) ||
        !(parts.length === 3 || parts.length === 5 && parts[0] === 'workspaces' && parts[3] === '.zelos-tasks' && uuid.test(parts[4]))) throw Error('Invalid workspace scope');
    if (work.readOnly !== ['installer', 'files'].includes(spec.role)) throw Error('Invalid workspace access');
    if (['workspace', 'mcp', 'files'].includes(spec.role) && mounts.length !== 2) throw Error('Unexpected workspace mount');
    if(spec.role==='skill'){
      const privateMount=target('/private');
      if(mounts.length!==3||!privateMount||privateMount.readOnly||!new RegExp(`^skill-runs/${owner}/[a-f0-9-]{36}$`).test(privateMount.path)||!/^sha256:[a-f0-9]{64}$/.test(spec.image||''))throw Error('Invalid skill runtime scope');
    }else if(spec.image!==undefined)throw Error('Unexpected runtime image');
    if (spec.role === 'plugin') {
      const account = target('/account-plugins'), personal = target('/personal-plugins');
      if (mounts.length !== 4 || !account?.readOnly || !personal?.readOnly || account.path !== `plugins/${owner}/_account` || personal.path !== `plugins/${owner}/_personal`) throw Error('Invalid plugin resources');
    }
    if (spec.role === 'installer') {
      const packageMount = mounts.find(m => m.target.startsWith('/account-plugins/'));
      if (mounts.length !== 3 || !packageMount || packageMount.readOnly ||
          packageMount.target.split('/').length !== 4 || !packageMount.target.split('/').slice(2).every(part => uuid.test(part)) ||
          packageMount.path !== `plugins/${owner}/_account/` + packageMount.target.slice('/account-plugins/'.length)) throw Error('Invalid installer generation');
    }
  }
  if (spec.cwd !== undefined && (typeof spec.cwd !== 'string' || /[\\\x00-\x1f]/.test(spec.cwd) || !/^\/work(?:\/.*)?$/.test(spec.cwd) || spec.cwd.split('/').some(p => p === '..' || p === '.'))) throw Error('Invalid execution cwd');
  if (!Array.isArray(spec.labels) || spec.labels.length !== 1 || !/^zelos\.(workspace|plugin|mcp|browser|files|skill)=[a-f0-9]{12,20}$/.test(spec.labels[0])) throw Error('Invalid execution label');
  const expected = ['plugin', 'installer'].includes(spec.role) ? 'plugin' : spec.role;
  if (!spec.labels[0].startsWith(`zelos.${expected}=`)) throw Error('Execution label does not match role');
  for(const mount of physicalMounts)executionPath(mount.path);
  return { ...spec, mounts: physicalMounts.map(m => ({ ...m })) };
}
