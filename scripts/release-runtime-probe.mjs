// Runs inside disposable, network-disabled images. No model credentials or user files.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, writeFile, access, readdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
const exec = promisify(execFile);
const root = await mkdtemp('/tmp/zelos-release-');
const report = {};
const role = process.env.ZELOS_PROBE_ROLE;
const home = role === 'app' ? '/app/server' : '/opt/zelos';
report.profile = process.env.ZELOS_IMAGE_PROFILE;
assert.equal(report.profile, 'core');
const inventory = JSON.parse(await readFile(home + '/container-profile.json', 'utf8'));
const imageInventory = JSON.parse(await readFile('/app/server/image-inventory.json', 'utf8'));
assert.deepEqual(imageInventory.roles, ['app', 'runtime']);
const sharedSdk = '/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
assert.equal((await stat('/app/server' + sharedSdk)).ino, (await stat('/opt/zelos' + sharedSdk)).ino,
  'The unified image must retain cross-role dependency hardlinks');
report.sharedImageRoles = true;
assert.ok(inventory.optimization.sharedBytes > 0);
let linkedFiles = 0;
for (const path of await readdir(home + '/node_modules', {recursive:true})) {
  assert.doesNotMatch(path, /\.d\.(ts|mts|cts)$|\.map$|\.tsbuildinfo$/);
  const info = await stat(home + '/node_modules/' + path);
  if (info.isFile() && info.nlink > 1) linkedFiles++;
}
assert.ok(linkedFiles > 0, 'Docker COPY must preserve deduplicated file links');
report.optimization = inventory.optimization;
{
  const require = createRequire(home + '/package.json');
  for (const name of ['zelos-recad/mcp', 'zelos-repdf/mcp', '@dmytro-prototypes/dwg-mcp-server', '@sylphx/anymd', 'tesseract.js', 'pdfjs-dist', 'exceljs', 'playwright-core'])
    assert.throws(() => require.resolve(name), undefined, `Unexpected dependency: ${name}`);
  for (const path of ['/usr/bin/python3', '/usr/bin/chromium', '/usr/bin/libreoffice', '/opt/zelos/cad', '/app/server/dist/skill-runtimes'])
    await assert.rejects(access(path), undefined, `Unexpected bundled tool: ${path}`);
  report.excludedBusinessTools = true;
}
if (role === 'runtime') {
  // Exercise the plugin worker's SDK adapter imports in the packaged layout.
  const { workerRegistrations } = await import('/opt/zelos/plugin-registrations-worker.mjs');
  assert.deepEqual(workerRegistrations(() => {}, () => new AbortController().signal).ids(), []);
  report.pluginSdkAdapters = true;
  const packages = root + '/packages', plugin = packages + '/probe';
  await mkdir(plugin + '/skills/release', { recursive: true });
  await writeFile(packages + '/settings.json', JSON.stringify({ packages: [plugin] }));
  await writeFile(plugin + '/package.json', JSON.stringify({ name: 'zelos-release-probe', version: '1.0.0', type: 'module',
    pi: { extensions: ['index.ts'], skills: ['skills'] } }));
  await writeFile(plugin + '/skills/release/SKILL.md', '---\nname: release\ndescription: Release skill probe\n---\nUse the release tool.\n');
  await writeFile(plugin + '/index.ts', `export default function(pi) {
    pi.registerTool({name:'release_tool',label:'Release probe',description:'Verify packaged extension execution',
      parameters:{type:'object',properties:{}},execute:async()=>({content:[{type:'text',text:'plugin-proof-42'}],details:{answer:42}})});
  }`);
  const { PluginProcess } = await import('/app/server/dist/plugin-process.js');
  const worker = new PluginProcess(process.execPath, ['/opt/zelos/plugin-worker.mjs'], root, { ...process.env, HOME: root });
  try {
    const signal = AbortSignal.timeout(30000);
    const catalog = await worker.request({ type: 'load', cwd: root, packages: [{ directory: packages }] }, signal);
    assert.deepEqual(catalog.errors, []);
    assert.equal(catalog.extensions[0].tools[0].name, 'release_tool');
    assert.equal(catalog.skills[0].name, 'release');
    const result = await worker.request({ type: 'tool', extension: 0, name: 'release_tool', toolCallId: 'release', args: {}, snapshot: {} }, signal);
    assert.equal(result.details.answer, 42);
    report.pluginToolAndSkill = true;
  } finally { await worker.close(); }
  // Test the worker used by the isolated broker, including Pi's real fd flags.
  await writeFile('/work/search-probe.txt', 'isolated-search-proof\n');
  for (const [tool, args] of [['find', {pattern:'*.txt'}], ['grep', {pattern:'isolated-search-proof'}]]) {
    const child = spawn('node', ['/opt/zelos/file-tools.mjs'], {stdio:['pipe','pipe','pipe']});
    let output = '', errors = '';
    child.stdout.on('data', data => output += data); child.stderr.on('data', data => errors += data);
    const closed = new Promise((resolve,reject) => { child.once('error',reject); child.once('close',resolve); });
    child.stdin.end(JSON.stringify({tool,args}) + '\n');
    assert.equal(await closed, 0, errors + output);
    const result = JSON.parse(output).result;
    assert.ok(!result.isError, output);
    assert.match(JSON.stringify(result), /search-probe.txt/);
  }
  report.isolatedSearch = true;
}
if (role === 'app') {
  // Import the actual Nest graph with the packaged closure, without starting it.
  await import('/app/server/dist/app.js');
  const { createCanvas } = createRequire(home + '/package.json')('@napi-rs/canvas');
  const { visionImage } = await import('/app/server/dist/vision.js');
  const picture = await visionImage(createCanvas(16, 16).toBuffer('image/png'));
  assert.equal(picture.width, 16); assert.equal(picture.image.type, 'image');
  report.imageInput = true;
  {
    const { builtinSkillChoices } = await import('/app/server/dist/builtin-skills.js');
    assert.deepEqual(builtinSkillChoices, []);
    const { DocumentsService } = await import('/app/server/dist/documents.js');
    await writeFile(root + '/text.txt', 'text-proof');
    assert.equal((await new DocumentsService().read(root + '/text.txt', 'text.txt')).content, 'text-proof');
    await writeFile(root + '/input.pdf', '%PDF-test');
    await assert.rejects(new DocumentsService().read(root + '/input.pdf', 'input.pdf'), /核心服务镜像/);
    report.coreServiceImports = true;
  }
  const sdk = await import('/app/server/node_modules/@earendil-works/pi-coding-agent/dist/index.js');
  await writeFile(root + '/probe.txt', 'release-search-proof\n');
  for (const [name, factory, args] of [
    ['grep', sdk.createGrepTool, { pattern: 'release-search-proof', path: root }],
    ['find', sdk.createFindTool, { pattern: '*.txt', path: root }],
    ['ls', sdk.createLsTool, { path: root }],
  ]) {
    const result = await factory(root).execute('release-' + name, args, new AbortController().signal);
    assert.ok(!result.isError);
    assert.match(result.content.filter(p => p.type === 'text').map(p => p.text).join('\n'), /probe.txt/);
    report[name] = true;
  }
} else {
  const { stdout } = await exec('bash', ['-lc', `printf core-proof > '${root}/probe.txt'; node -e 'console.log(6*7)'`]);
  assert.match(stdout, /42/);
  await exec('git', ['--version']);
  assert.match((await exec('rg', ['core-proof', root])).stdout, /probe.txt/);
  assert.match((await exec('fd', ['probe', root])).stdout, /probe.txt/);
  const sdk = await import('/opt/zelos/node_modules/@earendil-works/pi-coding-agent/dist/index.js');
  assert.ok(sdk.createGrepToolDefinition);
  report.nodeShellGitSearch = true;
  // Exercise the same protocol used by SandboxService, including artifact export.
  const child = spawn('node', ['/opt/zelos/runner.mjs'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '', errors = '';
  child.stdout.on('data', data => output += data);
  child.stderr.on('data', data => errors += data);
  const exit = new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
  child.stdin.end(JSON.stringify({ kind: 'code', language: 'javascript', code: "require('fs').writeFileSync('/work/result.json',JSON.stringify({answer:42})); console.log('runner-proof')" }) + '\n');
  assert.equal(await exit, 0, errors + output);
  assert.match(output, /runner-proof/);
  assert.match(output, /result.json/);
  report.runnerArtifacts = true;
}
console.log(JSON.stringify(report));
