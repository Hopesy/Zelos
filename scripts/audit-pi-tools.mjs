import { readFile, writeFile, mkdir, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// This audit reads source and dependency code only. It does not invoke any tool,
// start an Agent, download helper binaries, or read user/model configuration.
const root = fileURLToPath(new URL('../', import.meta.url));
const sourceRoot = process.argv[2] ? resolve(process.argv[2]) : undefined;
const packageRoot = await realpath(join(root, 'apps/server/node_modules/@earendil-works/pi-coding-agent'));
const requireSdk = createRequire(join(packageRoot, 'package.json'));
const coreRoot = dirname(requireSdk.resolve('@earendil-works/pi-agent-core/package.json'));
const pkg = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
const corePkg = JSON.parse(await readFile(join(coreRoot, 'package.json'), 'utf8'));
const sourceVersions = sourceRoot ? Object.fromEntries(await Promise.all(
  ['coding-agent', 'agent'].map(async name => [name,
    JSON.parse(await readFile(join(sourceRoot, `packages/${name}/package.json`), 'utf8')).version]),
)) : null;
const sdk = await import(pathToFileURL(join(packageRoot, 'dist/index.js')).href);
const factories = {
  read: sdk.createReadToolDefinition, write: sdk.createWriteToolDefinition,
  edit: sdk.createEditToolDefinition, bash: sdk.createBashToolDefinition,
  powershell: sdk.createPowerShellToolDefinition, grep: sdk.createGrepToolDefinition,
  find: sdk.createFindToolDefinition, ls: sdk.createLsToolDefinition,
};
const hash = value => createHash('sha256').update(value).digest('hex');
const tools = Object.entries(factories).map(([name, factory]) => {
  const definition = factory(root);
  return {
    name, description: definition.description, parameters: definition.parameters,
    constrainedSampling: definition.constrainedSampling ?? null,
    prepareArguments: typeof definition.prepareArguments === 'function',
    executionMode: definition.executionMode ?? 'inherit-agent-default',
    promptSnippet: definition.promptSnippet ?? null,
    promptGuidelines: definition.promptGuidelines ?? [],
    hasCallRenderer: typeof definition.renderCall === 'function',
    hasResultRenderer: typeof definition.renderResult === 'function',
  };
});
const files = [
  ...['read', 'write', 'edit', 'edit-diff', 'bash', 'powershell', 'grep', 'find', 'ls',
    'truncate', 'output-accumulator', 'file-mutation-queue', 'path-utils', 'tool-definition-wrapper']
    .map(name => ['coding-agent', `core/tools/${name}`]),
  ...['image-process', 'mime', 'paths', 'tool-result-images', 'shell', 'tools-manager']
    .map(name => ['coding-agent', `utils/${name}`]),
  ['agent', 'agent-loop'], ['agent', 'agent'],
];
let transform;
if (sourceRoot) {
  // Reuse the compiler from the server's declared tsx toolchain.
  const requireServer = createRequire(join(root, 'apps/server/package.json'));
  const requireTsx = createRequire(requireServer.resolve('tsx'));
  ({ transform } = await import(pathToFileURL(requireTsx.resolve('esbuild')).href));
}
const normalize = async (source, loader) => (await transform(
  source.replace(/\.ts(["'])/g, '.js$1'), {
    loader, target: 'es2023', format: 'esm', minifyWhitespace: true,
    minifySyntax: false, minifyIdentifiers: false, legalComments: 'none',
  },
)).code;
const checks = [];
for (const [packageName, name] of files) {
  const installed = await readFile(join(packageName === 'agent' ? coreRoot : packageRoot, `dist/${name}.js`), 'utf8');
  const entry = { package: packageName, path: `${name}.js`, sha256: hash(installed) };
  if (sourceRoot) {
    const source = await readFile(join(sourceRoot, `packages/${packageName}/src/${name}.ts`), 'utf8');
    entry.sourceSha256 = hash(source);
    entry.normalizedMatch = await normalize(source, 'ts') === await normalize(installed, 'js');
  }
  checks.push(entry);
}
const result = {
  auditedAt: new Date().toISOString(), codingAgentVersion: pkg.version,
  agentCoreVersion: corePkg.version, sourceRoot: sourceRoot ?? null,
  sourceVersions,
  limits: { maxLines: sdk.DEFAULT_MAX_LINES, maxBytes: sdk.DEFAULT_MAX_BYTES },
  toolSchemaSha256: hash(JSON.stringify(tools)), tools, files: checks,
  note: 'Normalized source comparison is a build-output check, not a proof of behavioral equivalence. Run the contract tests as well.',
};
const output = join(root, 'apps/web/qa/PI-TOOLS-AUDIT.json');
await mkdir(resolve(output, '..'), { recursive: true });
await writeFile(output, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ output, tools: tools.length, checkedFiles: checks.length,
  sourceMatches: checks.filter(check => check.normalizedMatch === true).length,
  mismatches: checks.filter(check => check.normalizedMatch === false).map(check => `${check.package}/${check.path}`),
}));
if (checks.some(check => check.normalizedMatch === false)) process.exitCode = 1;
