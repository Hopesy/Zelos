import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, readdir, stat, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { verifyDesktopFootprint } from './desktop-footprint.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'release');
const manifestPath = join(output, 'desktop-package.json');
const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));

export async function sha256(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
export async function inventory(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(join(directory, prefix), { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) files.push(...await inventory(directory, path + '/'));
    else {
      assert.ok(entry.isFile(), `Unexpected package link: ${path}`);
      const full = join(directory, path);
      files.push({ path, bytes: (await stat(full)).size, sha256: await sha256(full) });
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
}
function signature(path) {
  // Paths travel through an environment variable, never PowerShell source interpolation.
  // PowerShell 7's module search path cannot be inherited by Windows PowerShell 5.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PSMODULEPATH'));
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); $s = Get-AuthenticodeSignature -FilePath ([WildcardPattern]::Escape($env:ZELOS_SIGNATURE_FILE)); [pscustomobject]@{status=[string]$s.Status;subject=$s.SignerCertificate.Subject;thumbprint=$s.SignerCertificate.Thumbprint} | ConvertTo-Json -Compress"],
  { encoding: 'utf8', windowsHide: true, env: { ...env, ZELOS_SIGNATURE_FILE: path } });
  assert.equal(result.status, 0, result.stderr);
  const value = JSON.parse(result.stdout.replace(/^\uFEFF/, ''));
  assert.ok(['Valid', 'NotSigned'].includes(value.status), `Invalid signature: ${value.status}`);
  if (process.env.ZELOS_REQUIRE_CODE_SIGNING === '1') assert.equal(value.status, 'Valid', 'A trusted code signature is required for this release');
  return value;
}
export function sameGeneratedCommandShim(expected, actual) {
  const normalize = value => value.replace(/\n# cmd-shim-target=[^\r\n]+\r?\n?$/, '\n');
  return expected.startsWith('#!/bin/sh\n') && actual.startsWith('#!/bin/sh\n') && normalize(expected) === normalize(actual);
}
async function matchesBuild(directory, prefix, payload, unpacked, allowAdditional = false) {
  const expected = (await inventory(directory)).filter(file => !file.path.endsWith('.map') &&
    !/(?:^|\/)\.env[^/]*$|(?:^|\/)\.encryption-key$|(?:^|\/)node_modules\/.*\/(?:test|tests|__tests__|example|examples)\//.test(file.path));
  const actual = payload.filter(file => file.path.startsWith(prefix)).map(file => ({ ...file, path: file.path.slice(prefix.length) }));
  const actualMap = new Map(actual.map(file => [file.path, file]));
  if (allowAdditional) {
    // Desktop staging replaces heavyweight skill payloads with content-bound
    // capability references. Verify the detached payload and the exact source
    // index before accepting this explicit packaging transformation.
    for(const item of actual.filter(file=>/^builtin-skills\/[^/]+\.json$/.test(file.path))){
      const bundle=JSON.parse(await readFile(join(unpacked,prefix,item.path),'utf8'));
      const runtimeFile=bundle.files.find(file=>file.path==='runtime.json');if(!runtimeFile)continue;
      const runtime=JSON.parse(Buffer.from(runtimeFile.data,'base64').toString());if(!runtime.native?.length)continue;
      assert.equal(runtime.format,'zelos.skill-runtime.v2');
      for(const reference of runtime.native){
        const manifestFile=join(output,'capabilities',reference.manifest.sha256+'.capability.json');
        assert.equal(await sha256(manifestFile),reference.manifest.sha256);assert.equal((await stat(manifestFile)).size,reference.manifest.bytes);
        const manifest=JSON.parse(await readFile(manifestFile,'utf8')),archive=join(output,'capabilities',manifest.archive.sha256+'.zip');
        assert.equal(await sha256(archive),manifest.archive.sha256);assert.equal((await stat(archive)).size,manifest.archive.bytes);
        assert.equal(manifest.sourceIndex.checksum,runtime.checksum);
        for(const [path,digest]of Object.entries(manifest.sourceIndex.files)){
          const file=manifest.files.find(value=>value.path===path);assert.equal(file?.sha256,digest);
          actualMap.set(`skill-runtimes/${bundle.name}/${path}`,{sha256:digest,bytes:file.bytes});
        }
        const index=Buffer.from(JSON.stringify(manifest.sourceIndex));
        actualMap.set(`skill-runtimes/${bundle.name}/runtime-manifest.json`,{sha256:createHash('sha256').update(index).digest('hex'),bytes:index.length});
      }
      const original=JSON.parse(await readFile(join(directory,item.path),'utf8')),sourceFile=original.files.find(file=>file.path==='runtime.json');
      const source=JSON.parse(Buffer.from(sourceFile.data,'base64').toString());
      const {native,format,...rest}=runtime;assert.deepEqual(rest,((({format,...rest})=>rest)(source)));
      runtimeFile.data=sourceFile.data;assert.deepEqual(bundle,original);
      actualMap.set(item.path,expected.find(file=>file.path===item.path));
    }
    for (const item of actual.filter(file => file.path.endsWith('/native-runtime.json'))) {
      const bundle=JSON.parse(await readFile(join(unpacked,prefix,item.path),'utf8'));
      const folder=item.path.slice(0,-'native-runtime.json'.length);
      for(const file of bundle.files)actualMap.set(folder+file.path,file);
    }
  }
  const differences = [];
  for (const file of expected) {
    const packed = actualMap.get(file.path);
    if (packed?.sha256 === file.sha256 && packed?.bytes === file.bytes) continue;
    // Package-manager shims may rebase their trailing source-location comment
    // when the runtime moves. Compare executable text; the release inventory
    // still records the exact bytes and SHA256 of every shipped file.
    if (packed && /(?:^|\/)node_modules\/\.bin\/[^/]+$/.test(file.path) && sameGeneratedCommandShim(
      await readFile(join(directory, file.path), 'utf8'),
      await readFile(join(unpacked, prefix, file.path), 'utf8'))) continue;
    differences.push(file.path);
  }
  if (!allowAdditional) { const paths = new Set(expected.map(file => file.path)); differences.push(...actual.filter(file => !paths.has(file.path)).map(file => '+' + file.path)); }
  assert.equal(differences.length, 0, `Packaged ${prefix} differs from the current build (${differences.length}): ${differences.slice(0, 20).join(', ')}`);
}

export async function recordDesktopPackage({ installerRequired = true, installerFormat = null, payloadDirectory = join(output, 'win-unpacked'), workingPayloadDirectory = join(output,'win-unpacked') } = {}) {
  assert.equal(process.platform, 'win32', 'Record the Windows package on Windows');
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const unpacked = resolve(payloadDirectory);
  const asar = require('@electron/asar');
  const archive = join(unpacked, 'resources', 'app.asar');
  const packaged = JSON.parse(asar.extractFile(archive, 'package.json').toString());
  assert.equal(packaged.main, 'apps/desktop/main.cjs');
  assert.equal(packaged.version, pkg.version);
  const config = require('js-yaml').load(await readFile(join(root, 'apps/desktop/electron-builder.yml'), 'utf8'));
  for (const file of config.files.filter(file => file !== 'package.json'))
    assert.ok(asar.extractFile(archive, join(...file.split('/'))).equals(await readFile(join(root, file))), `Stale or missing desktop resource: ${file}`);
  const payload = await inventory(unpacked);
  assert.ok(!payload.some(file => file.path.startsWith('resources/service/node_modules/')&&/\/node_modules\/(?:@dmytro-prototypes\/dwg-mcp-server|tesseract\.js(?:-core)?|@tesseract\.js-data\/[^/]+|@sylphx\/anymd(?:-[^/]+)?|@electric-sql\/pglite|pdfjs-dist|pdfkit|exceljs|docx|pptxgenjs|mammoth|ssf)\//.test(file.path)), 'On-demand dependencies found in the base package');
  const assetManifest=JSON.parse(await readFile(join(root,'apps/web/src/data/asset-provenance.json'),'utf8'));
  const obsoleteAssets=new Set(Object.values(assetManifest).filter(item=>item.optimizedFrom).map(item=>'resources/web/assets/'+item.optimizedFrom));
  assert.ok(!payload.some(file=>file.path.startsWith('resources/web/fonts/pingfang/')||obsoleteAssets.has(file.path)),'Obsolete frontend resources found in the package');
  const builtinCapabilities=JSON.parse(await readFile(join(unpacked,'resources/service/dist/builtin-capabilities.json'),'utf8'));
  assert.equal(builtinCapabilities.schema,1);
  for(const name of ['cad','ocr','documents','pdf-connector','legacy-storage']){
    const reference=builtinCapabilities.capabilities[name],file=join(output,'capabilities',reference.manifest.sha256+'.capability.json');
    assert.equal(await sha256(file),reference.manifest.sha256);assert.equal((await stat(file)).size,reference.manifest.bytes);
    const manifest=JSON.parse(await readFile(file,'utf8')),archive=join(output,'capabilities',manifest.archive.sha256+'.zip');
    assert.equal(await sha256(archive),manifest.archive.sha256);assert.equal((await stat(archive)).size,manifest.archive.bytes);
  }
  assert.ok(!payload.some(file => /(?:^|\/)(?:zelos-cad(?:\.[^/]*)?|ACadSharp\.dll|(?:lib)?(?:coreclr|hostfxr|hostpolicy)\.(?:dll|so|dylib)|cad_native)(?:\/|$)/i.test(file.path)), 'Removed CAD converter or .NET runtime found in the package');
  await matchesBuild(join(root, 'apps/server/dist'), 'resources/service/dist/', payload, unpacked, true);
  await matchesBuild(join(root, 'apps/desktop/.stage/service/dist'), 'resources/service/dist/', payload, unpacked);
  await matchesBuild(join(root, 'apps/web/dist'), 'resources/web/', payload, unpacked);
  const workingPayload = resolve(workingPayloadDirectory);
  if (unpacked !== workingPayload) {
    for (const file of payload.filter(file => /(?:^|\/)node_modules\/\.bin\/[^/]+$/.test(file.path))) {
      const source = join(unpacked, file.path), target = join(workingPayload, file.path);
      if (await sha256(target) === file.sha256) continue;
      assert.ok(sameGeneratedCommandShim(await readFile(source, 'utf8'), await readFile(target, 'utf8')), `Changed command shim: ${file.path}`);
      // Keep desktop:verify's working copy byte-identical to the installer.
      await copyFile(source, target);
    }
  }
  for (const file of ['bin/zelos.cmd', 'resources/service/cli-entry.mjs', 'resources/service/cli-registration.cjs', 'resources/runtime/node.exe', 'resources/service/desktop-entry.mjs', 'resources/service/pi-runtime.json', 'resources/service/dist/document-mcp.js', 'resources/service/dist/document-mcp-command.mjs', 'resources/service/dist/document-service-packages.mjs', 'resources/web/index.html'])
    assert.ok(payload.some(item => item.path === file && item.bytes > 0), `Missing runtime resource: ${file}`);
  assert.ok(!payload.some(file=>/^resources\/service\/dist\/(?:cad-mcp\.mjs|terminal-verifier\.js|builtin-skills\/terminal-strip\.json)(?:\.map)?$/.test(file.path)), 'Retired document bridge found in the package');
  for (const file of ['cli-entry.mjs', 'cli-registration.cjs'])
    assert.equal(await sha256(join(unpacked, 'resources/service', file)), await sha256(join(root, 'apps/server', file)), `Stale CLI entry: ${file}`);
  assert.equal(await sha256(join(unpacked, 'bin/zelos.cmd')), await sha256(join(root, 'apps/desktop/.stage/bin/zelos.cmd')));
  assert.ok(!payload.some(file => /(?:^|\/)\.env(?:\.|$)|(?:^|\/)\.encryption-key$/.test(file.path)), 'Credentials found in the package');
  const installerName = `Zelos-${pkg.version}-win-x64-setup.exe`;
  let installer = null;
  if (installerRequired) {
    const path = join(output, installerName);
    installer = { file: installerName, format: installerFormat, bytes: (await stat(path)).size, sha256: await sha256(path), signature: signature(path) };
    assert.ok(installer.bytes > 1_000_000, 'Installer is incomplete or still contains only the uninstaller helper');
    await writeFile(path + '.sha256', `${installer.sha256}  ${installerName}\n`);
  }
  const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).stdout?.trim();
  const desktop = JSON.parse(await readFile(join(root, 'apps/desktop/package.json'), 'utf8'));
  const footprint = verifyDesktopFootprint(payload, installer, JSON.parse(await readFile(join(root, 'apps/desktop/packaging-budget.json'), 'utf8')));
  const report = { schema: 1, version: pkg.version, electron: desktop.devDependencies.electron, builder: desktop.devDependencies['electron-builder'], createdAt: new Date().toISOString(),
    build: JSON.parse(await readFile(join(unpacked, 'resources/build-info.json'), 'utf8')),
    source: { revision: git(['rev-parse', 'HEAD']) || null, dirty: Boolean(git(['status', '--porcelain'])) },
    executable: { file: 'Zelos.exe', signature: signature(join(unpacked, 'Zelos.exe')) }, installer, footprint, payload };
  await writeFile(manifestPath, JSON.stringify(report, null, 2) + '\n');
  console.log(`Package recorded: ${payload.length} files; ${installer ? installerName : 'unpacked'}; executable signature ${report.executable.signature.status}`);
  return report;
}

export async function verifyDesktopPayload(exe, file = manifestPath) {
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(manifest.schema, 1);
  assert.ok(Array.isArray(manifest.payload) && manifest.payload.length > 0);
  const directory = dirname(resolve(exe));
  async function verifyFile(item) {
    assert.ok(typeof item.path === 'string' && item.path.split('/').every(part => part && part !== '.' && part !== '..' && !/[\\:]/.test(part)), 'Invalid manifest path');
    const path = join(directory, item.path);
    assert.equal((await stat(path)).size, item.bytes, `Package file size mismatch: ${item.path}`);
    assert.equal(await sha256(path), item.sha256, `Package file checksum mismatch: ${item.path}`);
  }
  for (let index = 0; index < manifest.payload.length; index += 8)
    await Promise.all(manifest.payload.slice(index, index + 8).map(verifyFile));
  console.log(`Package integrity passed: ${manifest.payload.length} files match desktop-package.json`);
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--verify') await verifyDesktopPayload(process.argv[3]);
  else await recordDesktopPackage({ installerRequired: process.argv[2] !== '--unpacked' });
}
