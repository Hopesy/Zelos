// Exercise the shipped document probe with a detached base and real capabilities.
// This checks package wiring locally; installer lifecycle has its own verifier.
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { packageDesktopDependencies } from './package-desktop-service.mjs';
import { prepareDocumentCapabilities } from './prepare-document-capabilities.mjs';
import { withBuildScratch, requireBuildSpace } from './build-scratch.mjs';
import { importCapability } from '../apps/server/src/capability-artifacts.mjs';
import { desktopDocumentProbeInput } from './desktop-document-probe-input.mjs';

const root=resolve(import.meta.dirname,'..'),scratch=join(root,'apps/desktop/.stage/document-probe');
const reportPath=resolve(process.argv[2]||join(root,'logs/desktop-document-probe.json'));
const report={startedAt:new Date().toISOString(),node:process.version,ok:false,scratchCleaned:false};
await requireBuildSpace(scratch);
try {
  await withBuildScratch(scratch,'verify-',async directory=>{
    const service=join(directory,'service'),source=join(root,'apps/server'),cache=join(directory,'cache');
    await packageDesktopDependencies(source,service);
    await cp(join(source,'dist'),join(service,'dist'),{recursive:true,filter:path=>!path.endsWith('.map')&&!/[\\/](?:builtin-skills|skill-runtimes)(?:[\\/]|$)/.test(path)});
    for(const file of (await readdir(source)).filter(file=>file.endsWith('.cjs')))await cp(join(source,file),join(service,file));
    const require=createRequire(join(service,'package.json'));
    for(const name of ['zelos-recad/mcp','zelos-repdf/mcp','pdfkit','tesseract.js','@electric-sql/pglite'])assert.throws(()=>require.resolve(name));
    const entries=await prepareDocumentCapabilities(source,join(directory,'resources'),undefined,
      {names:['cad','pdf-connector','ocr','documents'],descriptorDirectory:join(service,'dist'),scratchRoot:join(directory,'build')});
    for(const entry of entries)await importCapability(join(directory,'resources/capabilities',entry.manifest),cache);
    const probe=await desktopDocumentProbeInput(root);
    report.probeSha256=createHash('sha256').update(probe).digest('hex');
    report.capabilities=entries.map(({name,bytes,reference})=>({name,bytes,reference}));
    const env={ZELOS_HOME:join(directory,'home'),ZELOS_CAPABILITY_CACHE:cache,ZELOS_DOCUMENT_PROBE_ROOT:join(directory,'中文 空格图纸')};
    for(const name of ['SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','COMSPEC'])if(process.env[name])env[name]=process.env[name];
    Object.assign(env,{PATH:join(directory,'empty-path'),Path:join(directory,'empty-path'),LOCALAPPDATA:join(directory,'home'),APPDATA:join(directory,'home'),USERPROFILE:join(directory,'home')});
    report.cadPython='private plugin interpreter; system Python hidden';
    const output=await new Promise((done,reject)=>{
      const child=spawn(process.execPath,['--input-type=module','-'],{cwd:service,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
      let stdout='',stderr='';
      child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
      child.once('error',reject);child.stdin.on('error',()=>{});
      child.once('close',code=>code===0?done(stdout):reject(Error(`Desktop document probe exited ${code}: ${stderr}\n${stdout}`)));
      child.stdin.end(probe);
    });
    assert.match(output,/packaged-documents-passed/);
    report.probe=JSON.parse(output.trim().split(/\r?\n/).find(line=>line.startsWith('{')));
    report.ok=true;
  });
} catch(error) { report.error=error.stack||String(error);process.exitCode=1; }
finally {
  report.scratchCleaned=(await readdir(scratch)).length===0;
  report.finishedAt=new Date().toISOString();await mkdir(resolve(reportPath,'..'),{recursive:true});
  await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
}
