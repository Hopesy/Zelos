// Shared by the bundled Node backend and release/launch scripts. No npm dependencies.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$(?![\s\S])/;
const digestPattern = /^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$(?![\s\S])/;
const sourceLabel = 'io.zelos.runtime-source';

function validateRelease(value, expectedVersion) {
  if (!value || value.schema !== 1 || !versionPattern.test(value.version || '') ||
      (expectedVersion && value.version !== expectedVersion) || !/^[a-f0-9]{40}$/.test(value.revision || '') ||
      !/^\d+\.\d+\.\d+$/.test(value.piVersion || '') || !/^[a-f0-9]{64}$/.test(value.runtimeSource || '') ||
      !Array.isArray(value.platforms) || value.platforms.length !== 1 || value.platforms[0] !== 'linux/amd64')
    throw Error('发布清单版本或兼容信息无效');
  for (const key of ['app', 'runtime', 'postgres', 'caddy'])
    if (!digestPattern.test(value.images?.[key] || '')) throw Error(`发布清单缺少固定摘要的 ${key} 镜像`);
  return value;
}

function loadRelease(directory, expectedVersion) {
  let raw;
  try { raw = readFileSync(join(directory, 'release-manifest.json'), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  return validateRelease(JSON.parse(raw), expectedVersion);
}

function releaseImage(manifest, override) {
  validateRelease(manifest);
  // The old default may be left in a user's environment by a development build.
  if (!override || ['zelos-app:0.1.0', 'zelos-runtime:0.1.0'].includes(override)) return manifest.images.runtime;
  if (!digestPattern.test(override)) throw Error('发布执行镜像必须使用不可变摘要');
  return override;
}

async function ensureRuntimeImage({ image, expectedSource, docker, log = () => {} }) {
  if (!digestPattern.test(image || '')) throw Error('发布执行镜像必须使用不可变摘要');
  const run = docker || (async args => (await promisify(execFile)('docker', args, {
    windowsHide: true, timeout: args[0] === 'pull' ? 30 * 60000 : 15000, maxBuffer: 4 * 1024 * 1024,
  })).stdout);
  // Do not turn daemon/permission failures into downloads or source builds.
  await run(['version', '--format', '{{.Server.Version}}']);
  const inspect = async () => JSON.parse(await run(['image', 'inspect', image, '--format', '{{json .Config.Labels}}'])) || {};
  let labels;
  try { labels = await inspect(); }
  catch (error) {
    if (!/No such image|image .* not found/i.test(String(error.stderr || error.message))) throw error;
    log('正在下载此版本的执行环境，完成后即可使用云端工具…');
    await run(['pull', image]);
    labels = await inspect();
  }
  if (expectedSource && labels[sourceLabel] !== expectedSource) throw Error('执行镜像与发布版本不匹配');
  log('此版本的执行环境已就绪');
  return image;
}

module.exports = { versionPattern, digestPattern, sourceLabel, validateRelease, loadRelease, releaseImage, ensureRuntimeImage };
