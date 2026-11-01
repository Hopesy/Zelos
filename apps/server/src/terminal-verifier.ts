import {fileURLToPath} from 'node:url';
import {SkillRuntime,skillRuntimeManifest} from './skill-runtime.js';
import { mkdtemp, mkdir, writeFile, rm, readdir, stat, access } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { builtinSkill } from './builtin-skills.js';
import {verificationDiagnostic} from './project-contracts.js';
import {digitalReceipt} from './digitization.js';

export const deliveryPath = z.string().min(1).max(220).transform(path => path.replaceAll('\\','/')).refine(path =>
  !path.split('/').some(part => !part || part === '.' || part === '..' || /[:\x00-\x1f]/.test(part)), '成果路径必须位于子任务目录内');
export const verificationRequest = z.object({ directory: deliveryPath, sourcePath: deliveryPath,
  contract: z.literal('zelos.digitized-drawing.v1').optional(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().nonnegative(),
  recognitionInput: deliveryPath.optional(), conversionManifest: deliveryPath.optional(),
  requireQualityAudit:z.boolean().optional(), requireConnectivity:z.boolean().optional(),
  hostReceipts:z.array(digitalReceipt).max(2000).optional(),
  visualImageHashes:z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(10000).optional() }).strict();
export type VerificationRequest = z.infer<typeof verificationRequest>;
export const verificationReport = z.object({ schema_version: z.literal('zelos.drawing-delivery.v1'),
  source_id: z.string(), delivery_valid: z.boolean(), recognition_accuracy_verified: z.literal(false),
  result_json_sha256: z.string().regex(/^[a-f0-9]{64}$/), errors: z.array(z.string()), warnings: z.array(z.string()),
  diagnostics:z.array(verificationDiagnostic).default([]),
  scope: z.object({ kind: z.enum(['pdf','image','cad']), pageCount: z.number().int().positive() }).passthrough(),
  files: z.array(z.object({ path: deliveryPath, size_bytes: z.number().int().positive(), sha256: z.string().regex(/^[a-f0-9]{64}$/) })).min(1).max(10000),
}).passthrough();

async function trustedBundle(digital = false) {
  const complete = await builtinSkill('terminal-strip');
  const required = new Set(['requirements.txt','references/terminal-result.schema.json','references/layout.schema.json',
    ...['runtime','runtime_support','cad_mcp','cad_diagnostics','quality_audit','drawing_inventory','conductor_labels','verify_project_delivery','verify_delivery','export_results','prepare_pages','build_review','terminal_common'].map(name=>`scripts/${name}.py`)]);
  const bundle = {...complete,files:complete.files.filter(file=>required.has(file.path)||
    ['__init__','coverage','quality','renderer','sheets','mtext'].some(name=>file.path===`scripts/drawing_conversion/${name}.py`))};
  return { bundle, checksum: createHash('sha256').update(JSON.stringify(bundle)).digest('hex') };
}

export async function verifierPython(_digital: boolean) { return process.env.ZELOS_TERMINAL_PYTHON || (process.platform==='win32'?'python':'python3'); }

/** Uses installed dependencies only. Never imports executable files from the
 * task workspace, nor silently installs Python packages or uploads documents. */
export async function verifyLocalDelivery(root: string, raw: unknown, signal: AbortSignal) {
  const request = verificationRequest.parse(raw), digital = !!request.contract;
  if(digital){
    const state=await mkdtemp(join(tmpdir(),'zelos-skill-verifier-')),runtime=new SkillRuntime(state);
    try {const result=await runtime.execute(root,{id:randomUUID(),taskId:randomUUID(),args:{skill:'digitize-drawing',command:'verify',args:request}},signal);
      return {...verificationReport.parse(result.value),verifierChecksum:(await skillRuntimeManifest('digitize-drawing')).checksum};
    }finally{await runtime.close();await rm(state,{recursive:true,force:true});}
  }
  const {bundle,checksum} = await trustedBundle();
  const temporary = await mkdtemp(join(tmpdir(),'zelos-delivery-verifier-'));
  try {
    for (const file of bundle.files) {
      const path = join(temporary,file.path); await mkdir(dirname(path),{recursive:true});
      await writeFile(path,Buffer.from(file.data,'base64'),{flag:'wx'});
    }
    const parameters = join(temporary,'host-request.json');
    await writeFile(parameters,JSON.stringify({...request,root}),{flag:'wx'});
    const python = await verifierPython(digital);
    const command = digital ? ['-I','-B','-X','utf8',join(temporary,'scripts/verify_delivery.py'),'--request',parameters]
      : [join(temporary,'scripts/runtime.py'),'run','verify_project_delivery','--request',parameters];
    const result = await promisify(execFile)(python, command,
      { signal, windowsHide:true, cwd:temporary, maxBuffer:32*1024*1024, encoding:'utf8', env:{...process.env,ZELOS_CAD_MCP_NODE:process.execPath,ZELOS_CAD_MCP_BRIDGE:fileURLToPath(new URL('./cad-mcp.mjs',import.meta.url))} });
    return {...verificationReport.parse(JSON.parse(result.stdout)),verifierChecksum:checksum};
  } finally { await rm(temporary,{recursive:true,force:true,maxRetries:3}); }
}

/** Run the same trusted bundle inside the existing cloud workspace sandbox.
 * Payloads are base64 data, not shell interpolation or task-provided scripts. */
export async function cloudVerificationCode(raw: unknown) {
  if(verificationRequest.parse(raw).contract)throw Error('数字化核验请使用技能独立运行包');
  const request = verificationRequest.parse(raw), digital = !!request.contract, {bundle,checksum} = await trustedBundle(digital);
  // Compress source text directly: compressing base64 files inside JSON wastes
  // enough space to exceed the executor's single-argument limit as checks grow.
  const transportBundle = {...bundle,files:bundle.files.map(file=>{
    const bytes=Buffer.from(file.data,'base64'),text=bytes.toString('utf8');
    return Buffer.from(text,'utf8').equals(bytes)
      ? {...file,data:text,encoding:'utf8'} : {...file,encoding:'base64'};
  })};
  const data = gzipSync(Buffer.from(JSON.stringify({bundle:transportBundle,request:{...request,root:'/work'}})),{level:9}).toString('base64');
  const code = `import base64,gzip,json,pathlib,subprocess,sys,tempfile\n`+
    `payload=json.loads(gzip.decompress(base64.b64decode('${data}')))\n`+
    `with tempfile.TemporaryDirectory(prefix='zelos-delivery-verifier-') as temporary:\n`+
    ` root=pathlib.Path(temporary)\n`+
    ` for file in payload['bundle']['files']:\n`+
    `  path=root/file['path']; path.parent.mkdir(parents=True,exist_ok=True); path.write_bytes(file['data'].encode('utf-8') if file['encoding']=='utf8' else base64.b64decode(file['data']))\n`+
    ` params=root/'host-request.json'; params.write_text(json.dumps(payload['request']),encoding='utf-8')\n`+
    ` code=subprocess.run([sys.executable,${digital ? "'-I','-B','-X','utf8',str(root/'scripts/verify_delivery.py')" : "str(root/'scripts/runtime.py'),'run','verify_project_delivery'"},'--request',str(params)],cwd=root).returncode\n`+
    ` sys.exit(code)\n`;
  if(Buffer.byteLength(code)>120000)throw Error('内置交付校验包超过执行器参数容量');
  return {code,checksum};
}
