// Copied into an isolated service package by verify-detached-runtime.mjs.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {OfficeService} from './dist/office.js';
import {DocumentsService} from './dist/documents.js';
import {PdfService} from './dist/pdf.js';
import {renderPdf} from './dist/executor/pdf-render.mjs';
import {readOfficeWorkbook} from './dist/office-workbook.js';
import {McpRuntime} from './dist/mcp-runtime.js';
import {importBuiltinDependency} from './dist/builtin-capabilities.mjs';
import {databaseSchema} from './dist/database.js';
import {migrateSqliteStorage} from './dist/sqlite-migration.js';
import {SqliteDatabase} from './dist/sqlite-database.mjs';

const root=fileURLToPath(new URL('.',import.meta.url)),require=createRequire(import.meta.url),checks=[];
const prepareHome=join(root,'prepare-home');await mkdir(join(prepareHome,'state'),{recursive:true});
await writeFile(join(prepareHome,'state/layout.json'),JSON.stringify({version:2,scope:'local'}));
const prepared=spawnSync(process.execPath,['cli-entry.mjs','storage','prepare','--home',prepareHome,'--from',process.env.ZELOS_TEST_STORAGE_MANIFEST],{
  cwd:root,encoding:'utf8',windowsHide:true,timeout:60000,env:{...process.env,ZELOS_HOME:prepareHome,ZELOS_CAPABILITY_CACHE:join(prepareHome,'cache/capabilities')},
});
assert.equal(prepared.status,0,prepared.stderr);assert.equal(JSON.parse(prepared.stdout).status,'ready');
assert.equal(JSON.parse(await readFile(join(prepareHome,'state/layout.json'),'utf8')).version,2);
checks.push('CLI imports the pinned legacy capability before backend startup and preserves the old layout');
for(const name of ['pdfjs-dist','pdfkit','exceljs','docx','pptxgenjs','mammoth','zelos-recad/mcp','zelos-repdf/mcp','@electric-sql/pglite'])
  assert.throws(()=>require.resolve(name),{code:'MODULE_NOT_FOUND'});
checks.push('base service has no document or legacy database dependencies');
const inputs={
  docx:{title:'能力包验收',sections:[{heading:'验收',paragraphs:['预算 12800 元']} ]},
  xlsx:{title:'能力包验收',sheets:[{name:'预算',headers:['项目','金额'],rows:[['验收',12800]]}]},
  pptx:{title:'能力包验收',slides:[{title:'预算',bullets:['预算 12800 元']}]},
};
const documents=new DocumentsService(),office=new OfficeService();
try{
  for(const [kind,input]of Object.entries(inputs)){
    const file=join(root,'验收.'+kind);await writeFile(file,await office.generate(kind,input));
    assert.match((await documents.read(file,'验收.'+kind)).content,/12800/);
  }
  const workbook=await readOfficeWorkbook(join(root,'验收.xlsx'));
  assert.ok(workbook.sheets[0].cells.some(cell=>/12,?800/.test(cell.text)));
  checks.push('detached Word, Excel and PowerPoint generation and nested parsing workers');
  if(process.platform==='win32'){
    const file=join(root,'验收.pdf');await writeFile(file,await new PdfService().create('能力包验收','预算 12800 元'));
    assert.match((await documents.read(file,'验收.pdf')).content,/12800/);
    const rendered=await renderPdf(file);assert.ok(rendered.pages[0].bytes.length>1000);
    const runtime=new McpRuntime();
    try{
      const result=await runtime.request({connection:{transport:'stdio',command:'zelos-document-mcp',args:['pdf'],env:{}},cwd:root,stateDir:join(root,'mcp-state'),cloud:false,timeoutMs:20000,sessionKey:'detached-pdf',operation:{action:'scan'}});
      assert.ok(result.tools.some(tool=>tool.name==='pdf_open_document'));
    }finally{await runtime.close();}
    checks.push('detached Chinese PDF creation, text extraction, rendering and native MCP connector');
  }
}finally{await documents.onApplicationShutdown();}
const home=join(root,'legacy-home');await mkdir(join(home,'state'),{recursive:true});
await writeFile(join(home,'state/layout.json'),JSON.stringify({version:2,scope:'local'}));
const {PGlite}=await importBuiltinDependency('legacy-storage','@electric-sql/pglite');
const old=new PGlite(join(home,'state/postgres'));
try{await old.exec(databaseSchema);await old.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','detached@test','保留用户','hash')");}
finally{await old.close();}
const report=await migrateSqliteStorage(home);assert.equal(report.status,'completed');
const sqlite=new SqliteDatabase(join(home,'state/state.sqlite'));
try{assert.equal((await sqlite.query('SELECT name FROM users')).rows[0].name,'保留用户');}finally{await sqlite.close();}
assert.ok((await readdir(report.backup)).includes('state'));
assert.equal((await migrateSqliteStorage(home)).status,'current');
checks.push('detached PGlite migration to SQLite, preserved data and rollback backup');
console.log(JSON.stringify({ok:true,checks}));
