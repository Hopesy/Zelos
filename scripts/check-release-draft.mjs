import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import releaseRuntime from '../apps/server/release-runtime.cjs';
export async function checkReleaseDraft() {
  const { RELEASE_TAG: tag, GITHUB_REPOSITORY: repository, GH_TOKEN: token } = process.env;
  if (!tag?.startsWith('v') || !releaseRuntime.versionPattern.test(tag.slice(1)) || !/^[\w.-]+\/[\w.-]+$/.test(repository || '') || !token)
    throw Error('Missing valid release tag, repository or GitHub token');
  const response = await fetch(`https://api.github.com/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw Error(`Cannot inspect release: HTTP ${response.status}`);
  const value = await response.json();
  if (!value.draft) throw Error(`${tag} is already published; create a new version instead of replacing it`);
  return value;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await checkReleaseDraft();
