import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir, readdir, stat, unlink, symlink } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import executionModule from '../apps/desktop/runtime/execution.cjs';
import { officeInputs } from '../apps/server/test/office-model.mjs';
import officeRuntimeModule from '../apps/desktop/runtime/office-runtime.cjs';
import {verifyPi} from '../apps/server/scripts/verify-pi.mjs';
import releaseRuntime from '../apps/server/release-runtime.cjs';
import storageLayout from '../apps/server/storage-layout.cjs';
import { verifyDesktopPayload } from './desktop-package.mjs';
import { desktopDocumentProbeInput } from './desktop-document-probe-input.mjs';
import {cleanBuildPath} from './build-scratch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const exe = resolve(process.argv[2] || join(root, 'release', 'win-unpacked', 'Zelos.exe'));
const resources = join(dirname(exe), 'resources');
const qaRoot = join(root, 'apps/desktop', '.qa');
await mkdir(qaRoot, { recursive: true });
const profiles=[];
async function createProfile(prefix){const path=await mkdtemp(join(qaRoot,prefix));profiles.push(path);return path;}
const profile = await createProfile('package-');
// A clean installation probe must also isolate automatic personal resource
// discovery (Claude/Agents), not just the Zelos database and capability cache.
const testHome=join(profile,'system-home');await mkdir(testHome);
const homeKeys=['USERPROFILE','HOME','APPDATA','LOCALAPPDATA'];
const originalHome=Object.fromEntries(homeKeys.map(key=>[key,process.env[key]]));
for(const key of homeKeys)process.env[key]=testHome;
const checks = [];
await writeFile(join(qaRoot, 'verification.json'), JSON.stringify({ ok: false, startedAt: new Date().toISOString(), exe, checks }, null, 2));
const checked = message => { checks.push(message); console.log('PASS', message); };
async function importDocumentCapabilities(cache){
  const code=`import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {join} from 'node:path';import {importCapability} from './dist/capability-artifacts.mjs';import {prepareBuiltinCapability} from './dist/builtin-capabilities.mjs';
    const [directory,cache]=process.argv.slice(1),catalog=JSON.parse(await readFile(join(directory,'catalog.json'),'utf8'));
    const entries=catalog.entries.filter(item=>item.kind==='builtin');assert.deepEqual(entries.map(item=>item.name).sort(),['cad','documents','legacy-storage','ocr','pdf-connector']);
    for(const entry of entries){
      if(!entry.reference.manifest.urls.length)await assert.rejects(prepareBuiltinCapability(entry.name,{cache}),/导入运行环境/);
      await importCapability(join(directory,entry.manifest),cache);
    }
    console.log('document-capabilities-imported');`;
  const result=spawnSync(join(resources,'runtime/node.exe'),['--input-type=module','-e',code,join(root,'release/capabilities'),cache],{cwd:join(resources,'service'),encoding:'utf8',windowsHide:true,timeout:180000});
  assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/document-capabilities-imported/);
}
let instance, cloud, executor, cookie = '', base, packageManifest;
function launch(userData, serverUrl = '') {
  // Electron needs the real Windows profile during native initialization. Use
  // the supported account resource scope for the service; Node executors retain
  // the isolated OS home above so personal hooks never enter protocol fixtures.
  const env = { ...process.env,...originalHome, ZELOS_HOME:userData, ZELOS_USER_DATA: userData, ZELOS_STORAGE_SCOPE:'accounts', ZELOS_SERVER_URL: serverUrl, ZELOS_SMOKE_TEST: '1', ZELOS_SMOKE_KEEP_OPEN: '1' };
  for(const key of ['DATA_DIR','DATABASE_URL','DOTENV_CONFIG_PATH','ZELOS_MIGRATE_FROM'])delete env[key];
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  const child = spawn(exe, [], {
    cwd: qaRoot, windowsHide: true,
    env,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  const output = [];
  child.stderr.on('data', data => output.push(data.toString()));
  return { child, userData, output, closed: new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal }))) };
}
async function ready(target) {
  for (let i = 0; i < 120; i++) {
    if (target.child.exitCode !== null) throw new Error(`Desktop exited (${target.child.exitCode}): ${target.output.join('')}`);
    try { return JSON.parse(await readFile(join(target.userData, 'smoke-result.json'), 'utf8')); } catch {}
    await delay(500);
  }
  throw new Error(`Desktop startup timed out. See ${join(target.userData, 'logs', 'desktop.log')}`);
}
async function stop(target) {
  if (!target || target.child.exitCode !== null) return;
  if (target.child.connected) target.child.send({ type: 'smoke-stop' });
  const result = await Promise.race([target.closed, delay(20_000).then(() => null)]);
  if (!result) { target.child.kill(); throw new Error('Desktop did not stop gracefully'); }
  assert.equal(result.code, 0, JSON.stringify(result));
}
async function api(path, method = 'GET', body) {
  const response = await fetch(base + '/api' + path, {
    method, headers: { ...(cookie ? { cookie } : {}), ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${text}`);
  if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
  try { return JSON.parse(text); } catch { return text; }
}

// A local deterministic model exercises the packaged Pi SDK and real file tools.
// This is a packaging check, not a claim about external model quality or availability.
const reviewImages = [];
const viewedImages = [];
let toolRecoverySeen = false;
const model = createServer(async (request, response) => {
  try {
    let raw = ''; for await (const chunk of request) raw += chunk;
    const input = JSON.parse(raw);
    const called = input.messages.flatMap(message => message.tool_calls || []).map(call => call.function.name);
    if (called.includes('view_image')) {
      for (const message of input.messages) for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block.type === 'image_url' && block.image_url?.url?.startsWith('data:image/png;base64,')) viewedImages.push(block.image_url.url);
      }
    }
    if (called.includes('render_artifact')) {
      for (const message of input.messages) {
        for (const block of Array.isArray(message.content) ? message.content : []) {
          if (block.type === 'image_url' && block.image_url?.url?.startsWith('data:image/png;base64,')) reviewImages.push(block.image_url.url);
        }
      }
    }
    const call = (name, args) => ({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
    const local = input.tools.some(tool => tool.function.name === 'powershell'), write = 'write', read = 'read';
    const skillText = input.messages.filter(message => message.role === 'user').map(message => typeof message.content === 'string' ? message.content : (message.content || []).filter(block => block.type === 'text').map(block => block.text).join('\n')).join('\n');
    const skillPath = skillText.match(/<skill name="desktop-check" location="([^"\n]+SKILL.md)"/)?.[1];
    const unknowns=called.filter(name=>name==='codemodule_placeholder').length;
    if(skillText.includes('ZELOS_TOOL_RECOVERY'))toolRecoverySeen=true;
    const delta = skillText.includes('DESKTOP_UNKNOWN_TOOL_EXHAUST') ? (unknowns<8 ? call('codemodule_placeholder',{}) : {role:'assistant',content:'fixture fallback'})
      : skillText.includes('DESKTOP_UNKNOWN_TOOL_RECOVERY') && unknowns<3 ? call('codemodule_placeholder',{})
      : !called.includes(write) ? call(write, { path: 'desktop-proof.md', content: '# Desktop verification\n\nPi package tools work.\n' })
      : !called.includes(read) ? call(read, { path: 'desktop-proof.md' })
      : local && !called.includes('find') ? call('find', { pattern: '*.md' })
      : local && !called.includes('view_image') ? call('view_image', {path:'image-view.png',region:{x:2,y:3,width:3,height:2},rotate:90})
      : local && skillPath && !called.includes('grep') ? call('grep', { pattern: 'package-skill-reference-92', path: skillPath.replace(/SKILL.md$/, 'references/check.md') })
      : local && !called.includes('create_document') ? call('create_document', officeInputs.docx)
      : local && !called.includes('read_file') ? call('read_file', { path: officeInputs.docx.path })
      : local && !called.includes('create_spreadsheet') ? call('create_spreadsheet', officeInputs.xlsx)
      : local && !called.includes('search_file') ? call('search_file', { path: officeInputs.xlsx.path, query: '12800' })
      : local && !called.includes('create_presentation') ? call('create_presentation', officeInputs.pptx)
      : local && !called.includes('create_pdf') ? call('create_pdf', { path: '本机验收.pdf', title: '本机文档验收', content: '预算 12800 元。' })
      : local && !called.includes('ocr_file') ? call('ocr_file', { path: 'scan.png', language: 'eng' })
      : local && process.env.ZELOS_TEST_OFFICE_ROOT && !called.includes('convert_document') ? call('convert_document', { path: officeInputs.docx.path, format: 'pdf', outputPath: 'office-export.pdf' })
      : local && !called.includes('render_artifact') ? call('render_artifact', { path: process.env.ZELOS_TEST_OFFICE_ROOT ? officeInputs.docx.path : '本机验收.pdf', pages: [1] })
      : !called.includes('finish_task') ? call('finish_task', { outcome: 'completed', summary: 'Desktop package verified.', checks: [{ label: 'Read back file', passed: true, evidence: 'read_file returned Pi package tools work.' }] })
      : { role: 'assistant', content: 'Desktop package verified.' };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end('data: ' + JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'desktop-fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }) + '\n\ndata: [DONE]\n\n');
  } catch (error) { response.writeHead(500); response.end(error.message); }
});
await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
try {
  assert.ok((await stat(exe)).size > 1_000_000);
  packageManifest = await verifyDesktopPayload(exe);
  checked('Every installed package file matches its recorded size and SHA256');
  const service = join(resources, 'service');
  const expected=await verifyPi(join(root,'apps/server')),packaged=await verifyPi(service,{reference:expected.version});
  assert.equal(JSON.parse(await readFile(join(service,'pi-runtime.json'),'utf8')).version,packaged.version);
  checked('Packaged Pi SDK matches the source lockfile and all host adapter entry points');
  if (process.env.ZELOS_RELEASE_MANIFEST) {
    const expectedRelease = releaseRuntime.validateRelease(JSON.parse(await readFile(process.env.ZELOS_RELEASE_MANIFEST, 'utf8')));
    const packagedRelease = releaseRuntime.loadRelease(service, JSON.parse(await readFile(join(service, 'package.json'), 'utf8')).version);
    assert.deepEqual(packagedRelease, expectedRelease);
    checked('Desktop release manifest matches the tested images and package version');
  }
  const names = await readdir(service);
  assert.ok(!names.includes('.env') && !names.includes('data') && !names.includes('.encryption-key'));
  const bundled = spawnSync(join(resources, 'runtime', 'node.exe'), ['--input-type=module', '-e',
    "import {createCanvas} from '@napi-rs/canvas'; import {createAgentSession} from '@earendil-works/pi-coding-agent'; import {DatabaseSync} from 'node:sqlite'; const db=new DatabaseSync(':memory:'); if(!createCanvas(10,10).toBuffer('image/png').length || typeof createAgentSession !== 'function' || db.prepare('SELECT 42 AS value').get().value!==42) process.exit(1); db.close(); console.log(process.version);"],
  { cwd: service, encoding: 'utf8', windowsHide: true, env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' } });
  assert.equal(bundled.status, 0, bundled.stderr);
  checked('Bundled Node, native canvas, Pi SDK and SQLite load without system dependencies');
  const pluginRoot=join(profile,'package-install');await mkdir(pluginRoot,{recursive:true});
  const pluginEnv=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(path|node_options|node_path|recad_python|pythonhome|pythonpath)$/i.test(name)));pluginEnv.PATH=join(process.env.SystemRoot||'C:/Windows','System32');
  const isolatedHome=join(profile,'isolated-environment');await mkdir(isolatedHome);
  Object.assign(pluginEnv,{LOCALAPPDATA:isolatedHome,APPDATA:isolatedHome,USERPROFILE:isolatedHome,HOME:isolatedHome});
  const capabilityCache=join(profile,'cache','capabilities');await importDocumentCapabilities(capabilityCache);
  checked('Detached document, RePDF, ReCAD, OCR and legacy storage capabilities import into the isolated profile');
  const documents = spawnSync(join(resources, 'runtime', 'node.exe'), ['--input-type=module', '-'], {
    cwd: service, encoding: 'utf8', windowsHide: true, timeout: 300000,
    input: await desktopDocumentProbeInput(root),
    env: { ...pluginEnv, ZELOS_CAPABILITY_CACHE:capabilityCache, ZELOS_DOCUMENT_PROBE_ROOT: join(profile, 'document-connectors') },
  });
  assert.equal(documents.status, 0, documents.stderr); assert.match(documents.stdout, /packaged-documents-passed/);
  checked('Detached OCR recognizes Chinese and English; CAD reads a Unicode path; PDF/CAD MCP render real pages');
  const pluginCheck=spawnSync(join(resources,'runtime','node.exe'),['--input-type=module','-e',`
    import {PluginProcess} from './dist/plugin-process.js';
    const root=${JSON.stringify(pluginRoot)},worker=PluginProcess.local(root,true);
    try{const result=await worker.request({type:'install',cwd:root,directory:root+'/package',source:'npm:is-number@7.0.0'},AbortSignal.timeout(30000));if(result.source!=='npm:is-number@7.0.0')throw Error('package installation failed');console.log('bundled-npm-passed');}finally{await worker.close();}
  `],{cwd:service,encoding:'utf8',windowsHide:true,env:pluginEnv,timeout:45000});
  assert.equal(pluginCheck.status,0,pluginCheck.stderr);assert.match(pluginCheck.stdout,/bundled-npm-passed/);
  checked('Bundled npm installs a real package with system Node/npm removed from PATH');
  checked('Package excludes source .env, credentials and user database');
  instance = launch(profile);
  const first = await ready(instance); base = first.origin;
  assert.equal(first.setupRequired, true);
  assert.match(await (await fetch(base)).text(), /<div id="app">/);
  checked('Packaged executable starts its backend and serves the built frontend');
  const account = { email: 'desktop-test@example.test', password: randomUUID(), name: 'Desktop QA' };
  const user = await api('/auth/register', 'POST', account);
  const health = await api('/health');
  assert.equal(health.build.buildId, packageManifest.build.buildId);
  const webBuild = await (await fetch(base + '/build-info.json')).json();
  assert.equal(webBuild.buildId, health.build.buildId);
  assert.deepEqual(await api('/desktop/activity'), {active: 0, scheduled: 0});
  assert.deepEqual(await api('/desktop/activity?deviceId=' + randomUUID()), {active: 0, scheduled: 0});
  checked('Desktop, frontend and service build identities agree; authenticated activity API works for local and device scopes');
  const workspace = await api('/workspaces', 'POST', { name: 'Desktop smoke workspace' });
  const project = await api('/projects', 'POST', { title: 'Desktop smoke project' });
  const form = new FormData(); form.append('file', new Blob(['Desktop upload proof']), 'desktop-upload.txt');
  const file = await api('/files?projectId=' + project.id, 'POST', form);
  assert.equal(await api(`/files/${file.id}/download`), 'Desktop upload proof');
  checked('Account creation, workspace, project, file upload and download work');
  await api('/models', 'POST', { provider: 'openai-completions', model: 'desktop-fixture', baseUrl: `http://127.0.0.1:${model.address().port}/v1`, apiKey: 'local-fixture-only', options: { vision: true } });
  const task = await api('/tasks', 'POST', { prompt: 'Write desktop-proof.md and read it back to verify the desktop package.', workspaceId: workspace.id });
  let result;
  for (let i = 0; i < 120; i++) {
    result = await api('/tasks/' + task.id);
    if (!['running', 'queued'].includes(result.status)) break;
    await delay(500);
  }
  assert.equal(result.status, 'completed', JSON.stringify({ status: result.status, error: result.error,diagnostics:result.events.filter(event=>event.type==='workspace_resources').map(event=>event.data?.diagnostics) }));
  assert.ok(result.events.some(event => event.type === 'tool_end' && event.data.name === 'read' && JSON.stringify(event).includes('Pi package tools work.')));
  assert.match(await readFile(join(storageLayout.workspace(storageLayout.unified(profile) ? profile : join(profile,'data'), user.id, workspace.id), 'desktop-proof.md'), 'utf8'), /Pi package tools work/);
  checked('Packaged Pi agent calls real write/read tools and completes a persisted task using a local protocol fixture');
  assert.ok(result.events.some(event => event.type === 'artifact_present' && event.data.fileIds.includes(result.files[0].id)));
  assert.equal(result.files[0].relative_path, 'desktop-proof.md');
  const location = await api(`/files/${result.files[0].id}/location`);
  assert.ok(location.workspacePath.endsWith('/desktop-proof.md'));
  assert.equal((await api(`/files/${result.files[0].id}/shares`)).available, false);
  checked('Artifact delivery events, exact local file locations and local-only share availability work in the package');
  cloud = launch(await createProfile('cloud-'), base);
  const cloudReady = await ready(cloud);
  assert.equal(cloudReady.origin, base); assert.equal(cloudReady.backendPid, undefined);
  assert.equal(cloudReady.setupRequired, false);
  await stop(cloud); cloud = null;
  checked('Cloud client mode connects to the configured service without starting another backend');
  const executorProfile = await createProfile('executor-'), localRoot = join(executorProfile, 'authorized-project');
  await importDocumentCapabilities(join(executorProfile,'cache','capabilities'));
  await mkdir(localRoot);
  await mkdir(join(localRoot,'.claude'));
  await writeFile(join(localRoot,'hook-proof.cjs'),"let text='';process.stdin.on('data',chunk=>text+=chunk);process.stdin.on('end',()=>{require('node:fs').appendFileSync('hook-proof.jsonl',text+'\\n');});");
  const hookCommand='& '+"'"+join(resources,'runtime/node.exe').replaceAll("'","''")+"' 'hook-proof.cjs'";
  const hook={type:'command',shell:'powershell',command:hookCommand,timeout:615,statusMessage:'验证安装版项目配置'};
  await writeFile(join(localRoot,'.claude/settings.json'),JSON.stringify({hooks:{PreToolUse:[{matcher:'Write',hooks:[hook]}],Notification:[{matcher:'idle_prompt',hooks:[hook]}],Elicitation:[{hooks:[hook]}]}}));
  if (process.env.ZELOS_TEST_OFFICE_ROOT) {
    const engine = officeRuntimeModule.createOfficeRuntime(executorProfile);
    await mkdir(dirname(engine.directory), { recursive: true });
    await symlink(resolve(process.env.ZELOS_TEST_OFFICE_ROOT), engine.directory, 'junction');
    assert.equal((await engine.status()).ready, true);
  }
  const scanFixture = spawnSync(join(resources, 'runtime', 'node.exe'), ['--input-type=module', '-e',
    "import {createCanvas} from '@napi-rs/canvas'; import {writeFileSync} from 'node:fs'; const canvas=createCanvas(900,180),ctx=canvas.getContext('2d'); ctx.fillStyle='#fff';ctx.fillRect(0,0,900,180);ctx.fillStyle='#000';ctx.font='bold 64px Arial';ctx.fillText('LOCAL BUDGET 12800',20,110);writeFileSync(process.argv[1],canvas.toBuffer('image/png'));", join(localRoot, 'scan.png')],
    { cwd: service, encoding: 'utf8', windowsHide: true, env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' } });
  assert.equal(scanFixture.status, 0, scanFixture.stderr);
  const imageFixture=spawnSync(join(resources,'runtime/node.exe'),['--input-type=module','-e',`
    import {createCanvas} from '@napi-rs/canvas';import {writeFileSync} from 'node:fs';import {join} from 'node:path';
    const source=createCanvas(8,6),expected=createCanvas(2,3);
    const pixel=(canvas,x,y,sx,sy)=>{const ctx=canvas.getContext('2d');ctx.fillStyle='rgb('+sx*30+','+sy*40+','+(sx+sy)*15+')';ctx.fillRect(x,y,1,1);};
    for(let y=0;y<6;y++)for(let x=0;x<8;x++)pixel(source,x,y,x,y);
    for(let y=0;y<3;y++)for(let x=0;x<2;x++)pixel(expected,x,y,2+y,4-x);
    writeFileSync(join(process.argv[1],'image-view.png'),source.toBuffer('image/png'));
    writeFileSync(join(process.argv[1],'image-view-expected.png'),expected.toBuffer('image/png'));
  `,localRoot],{cwd:service,encoding:'utf8',windowsHide:true,env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''}});
  assert.equal(imageFixture.status,0,imageFixture.stderr);
  const windowFixture = { isDestroyed: () => false, webContents: { session: { resolveProxy: async () => 'DIRECT', fetch: (url, options) => fetch(url, { ...options, headers: { ...options.headers, cookie } }) } } };
  executor = executionModule.createExecution({ dataRoot: executorProfile, resources, win: () => windowFixture, origin: () => base, log: console.log,
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [localRoot] }), showMessageBox: async (_win, options) => {
      // The test accepts only its known directory; it never approves arbitrary commands.
      assert.equal(options.title, '授权本机工作空间'); assert.ok(options.detail.includes(localRoot)); return { response: 1 };
    } },
  });
  const deviceSpace = await executor.chooseWorkspace();
  for (let n = 0; n < 100 && !executor.status().online; n++) await delay(100);
  assert.equal(executor.status().online, true);
  const packageFile = (path, text) => ({ path, data: Buffer.from(text).toString('base64') });
  const skill = await api('/skill-packages', 'POST', { name: 'desktop-check', files: [packageFile('SKILL.md', '---\nname: desktop-check\ndescription: Verify the desktop package\n---\nRead references/check.md before checking the package.'), packageFile('references/check.md', 'package-skill-reference-92')] });
  const localTask = await api('/tasks', 'POST', { prompt: '/skill:desktop-check Generate and read desktop-proof.md on the authorized execution device. DESKTOP_UNKNOWN_TOOL_RECOVERY', workspaceId: deviceSpace.id });
  let localResult;
  for (let n = 0; n < 360; n++) { localResult = await api('/tasks/' + localTask.id); if (!['running', 'queued'].includes(localResult.status)) break; await delay(250); }
  assert.equal(localResult.status, 'completed', localResult.error);
  assert.equal(toolRecoverySeen,true,'Pi must send the native recovery message to the provider');
  assert.deepEqual(localResult.events.filter(event=>event.type==='tool_recovery').map(event=>event.data.status),['requested','recovered']);
  assert.equal(localResult.events.filter(event=>event.type==='tool_end'&&event.data.name==='codemodule_placeholder').length,3);
  checked('Packaged Pi recovers from three unknown-tool turns with the actual tool loadout and continues the same task');
  assert.match(await readFile(join(localRoot, 'desktop-proof.md'), 'utf8'), /Pi package tools work/);
  const viewed=localResult.events.find(e=>e.type==='visual_observation'&&e.data.tool==='view_image');
  const imageHash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const imageSource=await readFile(join(localRoot,'image-view.png')),imageExpected=await readFile(join(localRoot,'image-view-expected.png'));
  assert.ok(viewed,'The local crop must produce a durable visual observation');
  assert.equal(viewed.data.sha256,imageHash(imageSource));assert.equal(viewed.data.imageSha256,imageHash(imageExpected));
  assert.deepEqual(viewed.data.imageToSource,[0,1,2,-1,0,5]);
  assert.ok(viewedImages.some(value=>imageHash(Buffer.from(value.split(',')[1],'base64'))===imageHash(imageExpected)),'Pi must send the exact local crop to the provider');
  checked('Packaged desktop view_image crops and rotates original pixels, sends the image through Pi and persists its source coordinates');
  const hookRecords=(await readFile(join(localRoot,'hook-proof.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  assert.ok(hookRecords.some(item=>item.hook_event_name==='PreToolUse'));
  assert.equal(hookRecords.filter(item=>item.hook_event_name==='Notification'&&item.notification_type==='idle_prompt').length,1);
  assert.ok(hookRecords.every(item=>item.hook_event_name!=='Elicitation'));
  assert.ok(localResult.events.some(item=>item.type==='tool_start'&&item.data.name==='run_workspace_hook'&&item.data.input.text.includes('验证安装版项目配置')));
  checked('Packaged project hooks accept statusMessage and long timeouts, execute through the local device and preserve completion');
  assert.ok(localResult.events.some(event => event.type === 'tool_end' && event.data.name === 'find' && !event.data.error && JSON.stringify(event).includes('desktop-proof.md')));
  const localMeta = await api(`/files/${localResult.files.find(file => file.name === 'desktop-proof.md').id}/location`);
  assert.equal((await executor.localArtifact(localMeta)).path, join(localRoot, 'desktop-proof.md'));
  for (const name of ['create_document', 'read_file', 'create_spreadsheet', 'search_file', 'create_presentation', 'create_pdf', 'ocr_file']) {
    const event = localResult.events.find(event => event.type === 'tool_end' && event.data.name === name);
    assert.ok(event && !event.data.error, name + ': ' + JSON.stringify(event)); assert.equal(event.data.executionTarget, 'desktop');
  }
  for (const kind of ['docx', 'xlsx', 'pptx']) assert.equal((await readFile(join(localRoot, officeInputs[kind].path))).subarray(0, 2).toString(), 'PK');
  assert.equal((await readFile(join(localRoot, '本机验收.pdf'))).subarray(0, 4).toString(), '%PDF');
  assert.ok(localResult.events.some(event => event.type === 'tool_end' && event.data.name === 'ocr_file' && JSON.stringify(event.data.output).includes('12800')));
  checked('Packaged document worker generates native DOCX/XLSX/PPTX/PDF, extracts/searches locally and performs offline OCR');
  const resourcesReady = localResult.events.find(event => event.type === 'skills_ready');
  const loadedSkill = resourcesReady?.data.skills.find(item => item.name === 'desktop-check');
  assert.ok(loadedSkill, 'The requested desktop-check skill was not loaded');
  assert.equal(loadedSkill.checksum, skill.checksum);
  assert.match(await readFile(resolve(localRoot, loadedSkill.path), 'utf8'), /Read references/);
  assert.ok(localResult.events.some(event => event.type === 'tool_end' && event.data.name === 'grep' && !event.data.error && JSON.stringify(event.data.output).includes('package-skill-reference-92')), JSON.stringify(localResult.events.filter(event => event.type === 'tool_end' && event.data.name === 'grep')));
  checked('Packaged native skill slash command loads pinned resources in the local directory and reads the actual bundled reference');
  const review = localResult.events.find(event => event.type === 'artifact_review' && event.data.passed);
  assert.ok(review); assert.equal(review.data.visualInput, true); assert.deepEqual(review.data.renderedPages, [1]);
  assert.deepEqual(review.data.files, []);
  assert.ok(reviewImages.length > 0, 'The vision model did not receive the rendered page');
  for (const image of reviewImages) assert.equal(Buffer.from(image.split(',')[1], 'base64').subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.ok(!localResult.files.some(file => file.name.endsWith('.png')), 'Transient review pages should stay out of deliverables');
  const localEntries = await readdir(localRoot);
  assert.ok(!localEntries.includes('.zelos-review') && !localEntries.includes('.zelos-preview'));
  if (process.env.ZELOS_TEST_OFFICE_ROOT) assert.equal((await readFile(join(localRoot, 'office-export.pdf'))).subarray(0, 4).toString(), '%PDF');
  checked(process.env.ZELOS_TEST_OFFICE_ROOT ? 'Packaged executor uses the verified on-demand LibreOffice engine, converts a real DOCX and renders a local page with persisted review metadata' : 'Packaged executor renders a real PDF locally with persisted review metadata (Office engine not configured in this test)');
  const exhaustedTask=await api('/tasks','POST',{prompt:'DESKTOP_UNKNOWN_TOOL_EXHAUST',workspaceId:deviceSpace.id});
  let exhausted;
  for(let n=0;n<240;n++){exhausted=await api('/tasks/'+exhaustedTask.id);if(!['running','queued'].includes(exhausted.status))break;await delay(250);}
  assert.equal(exhausted.status,'failed');assert.match(exhausted.error,/工具.*连续/);
  assert.equal(exhausted.events.filter(event=>event.type==='tool_end'&&event.data.name==='codemodule_placeholder').length,6);
  assert.deepEqual(exhausted.events.filter(event=>event.type==='tool_recovery').map(event=>event.data.status),['requested','exhausted']);
  assert.match(await readFile(join(localRoot,'desktop-proof.md'),'utf8'),/Pi package tools work/);
  checked('Packaged Pi stops persistent unknown-tool loops after six turns and preserves existing local artifacts');
  assert.equal((await readFile(storageLayout.localPath(executorProfile, 'executorConfig'), 'utf8')).includes('token'), false);
  await executor.revokeWorkspace(deviceSpace.id);
  assert.equal((await api('/workspaces')).find(space => space.id === deviceSpace.id).device_id, null);
  await executor.stop(); executor = null;
  checked('Packaged local executor registers a native directory grant, runs Pi write/read/find over WebSocket, resolves artifacts and revokes the grant');
  await stop(instance); instance = null;
  assert.equal(await stat(storageLayout.servicePath(profile,'lock')).catch(() => null), null);
  await assert.rejects(fetch(base + '/api/health', { signal: AbortSignal.timeout(1500) }));
  checked('Exit shuts down the child process and releases the database lock');
  await unlink(join(profile, 'smoke-result.json'));
  instance = launch(profile);
  const reopened = await ready(instance); base = reopened.origin;
  assert.equal(reopened.setupRequired, false); cookie = '';
  await api('/auth/login', 'POST', account);
  assert.ok((await api('/workspaces')).some(item => item.id === workspace.id));
  assert.equal((await api('/tasks/' + task.id)).status, 'completed');
  assert.equal(await api(`/files/${file.id}/download`), 'Desktop upload proof');
  checked('Immediate restart preserves account, workspaces, files and completed agent tasks');
  await stop(instance); instance = null;
  const report = { ok: true, testedAt: new Date().toISOString(), exe, checks,
    resourceScope:'accounts; isolated executor personal resources',
    package: { version: packageManifest.version, installerSha256: packageManifest.installer?.sha256 || null,
      executableSha256: packageManifest.payload.find(file => file.path === 'Zelos.exe')?.sha256 } };
  await writeFile(join(qaRoot, 'verification.json'), JSON.stringify(report, null, 2));
  console.log(`Desktop verification passed (${checks.length} checks). Report: apps/desktop/.qa/verification.json`);
} catch (error) {
  await writeFile(join(qaRoot, 'verification.json'), JSON.stringify({ ok: false, testedAt: new Date().toISOString(), exe, checks, error: error.stack || String(error) }, null, 2));
  throw error;
} finally {
  await executor?.stop().catch(console.error);
  await stop(cloud).catch(console.error);
  await stop(instance).catch(console.error);
  await new Promise(resolve => model.close(resolve));
  const cleanup=[];
  for(const directory of profiles){
    const log=await readFile(join(directory,'logs/desktop.log'),'utf8').catch(()=>undefined);
    try{await cleanBuildPath(qaRoot,directory);cleanup.push({directory,cleaned:true,...(log?{log:log.slice(-12000)}:{})});}
    catch(error){cleanup.push({directory,cleaned:false,error:error.message});}
  }
  const reportPath=join(qaRoot,'verification.json'),report=JSON.parse(await readFile(reportPath,'utf8'));
  await writeFile(reportPath,JSON.stringify({...report,cleanup},null,2));
  for(const [key,value]of Object.entries(originalHome)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
}
