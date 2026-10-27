import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pdfFixture } from '../apps/server/test/document-fixtures.mjs';

export async function verifyCliSkill(installation, directory, env = process.env) {
  const service = join(installation, 'resources/service'), node = join(installation, 'resources/runtime/node.exe');
  const workspace = join(directory, 'skill-workspace'); await mkdir(workspace, { recursive: true });
  await writeFile(join(workspace, 'original.pdf'), pdfFixture('Packaged digitization skill'));
  const script = `import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {SkillRuntime} from './dist/skill-runtime.js';
const root=process.env.ZELOS_SKILL_PROBE_ROOT, runtime=new SkillRuntime(root+'/state');
const run=(command,args)=>runtime.execute(root,{id:randomUUID(),taskId:randomUUID(),ownerId:randomUUID(),args:{skill:'digitize-drawing',command,args}},AbortSignal.timeout(120000));
try {
  const doctor=(await run('doctor',{})).value;
  assert.equal(doctor.ready,true);assert.equal(doctor.recad.ready,true);assert.ok(doctor.symbolCount>0 && doctor.fontCount>0);
  assert.ok(doctor.python.startsWith(process.cwd()));
  const prepared=await run('prepare',{source:'original.pdf',output:'prepared'});
  assert.ok(prepared.receipt.files['prepared/input-manifest.json']);
  console.log(JSON.stringify({ready:true,recad:doctor.recad.ready,dependencies:doctor.dependencies,symbolCount:doctor.symbolCount,fontCount:doctor.fontCount,receipt:prepared.receipt.id}));
} finally {await runtime.close();}`;
  const result = await new Promise((accept, reject) => {
    const child = spawn(node, ['--input-type=module', '-'], { cwd: service, windowsHide: true,
      env: { ...env, ZELOS_SKILL_PROBE_ROOT: workspace } });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', data => stdout += data); child.stderr.setEncoding('utf8').on('data', data => stderr += data);
    child.stdin.on('error', () => {}); child.stdin.end(script);
    const timer = setTimeout(() => child.kill(), 180000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); accept({ code, stdout, stderr }); });
  });
  await writeFile(join(directory, 'skill-probe.log'), result.stdout + result.stderr);
  assert.equal(result.code, 0, result.stderr);
  const value = JSON.parse(result.stdout.trim().split('\n').at(-1)); assert.equal(value.ready, true);
  await writeFile(join(directory, 'skill-verification.json'), JSON.stringify(value, null, 2) + '\n');
  console.log('PASS Packaged skill Python, Recad, symbol library, fonts and PDF preparation');
  return value;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = resolve(process.argv[3]); await mkdir(directory, { recursive: true });
  await verifyCliSkill(resolve(process.argv[2]), directory, { ...process.env, PATH: join(process.env.SystemRoot || 'C:/Windows', 'System32') });
}
