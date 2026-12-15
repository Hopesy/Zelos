import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// The publishing workflow may run on a different branch from the checked-out source.
// Only the newest full run for the actual source revision can authorize publication.
export function requireBusinessRun(runs, revision) {
  const run = runs.find(item => item.head_sha === revision && ['push', 'workflow_dispatch'].includes(item.event));
  if (!run) throw Error(`Run Business checks for ${revision} before publishing the image`);
  if (run.status !== 'completed' || run.conclusion !== 'success')
    throw Error(`Business checks for ${revision}: ${run.conclusion || run.status} (${run.html_url})`);
  return run.html_url;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8', windowsHide:true}).trim();
  const endpoint = new URL(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/business-checks.yml/runs`);
  endpoint.searchParams.set('head_sha', revision);
  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error(`Cannot verify Business checks: HTTP ${response.status}`);
  const {workflow_runs} = await response.json();
  console.log('Business checks passed:', revision, requireBusinessRun(workflow_runs, revision));
}
