import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { builtinSkill } from './builtin-skills.js';
import {verificationDiagnostic} from './project-contracts.js';

export const deliveryPath = z.string().min(1).max(220).transform(path => path.replaceAll('\\','/')).refine(path =>
  !path.split('/').some(part => !part || part === '.' || part === '..' || /[:\x00-\x1f]/.test(part)), '成果路径必须位于子任务目录内');
export const verificationRequest = z.object({ directory: deliveryPath, sourcePath: deliveryPath,
  sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().nonnegative(),
  recognitionInput: deliveryPath.optional(), conversionManifest: deliveryPath.optional(),
  requireQualityAudit:z.boolean().optional(), requireConnectivity:z.boolean().optional(),
  visualImageHashes:z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(10000).optional() }).strict();
export type VerificationRequest = z.infer<typeof verificationRequest>;
export const verificationReport = z.object({ schema_version: z.literal('zelos.drawing-delivery.v1'),
  source_id: z.string(), delivery_valid: z.boolean(), recognition_accuracy_verified: z.literal(false),
  result_json_sha256: z.string().regex(/^[a-f0-9]{64}$/), errors: z.array(z.string()), warnings: z.array(z.string()),
  diagnostics:z.array(verificationDiagnostic).default([]),
  scope: z.object({ kind: z.enum(['pdf','image','cad']), pageCount: z.number().int().positive() }).passthrough(),
  files: z.array(z.object({ path: deliveryPath, size_bytes: z.number().int().positive(), sha256: z.string().regex(/^[a-f0-9]{64}$/) })).min(1).max(10000),
}).passthrough();

async function trustedBundle() {
  const complete = await builtinSkill('terminal-strip');
  const required = new Set(['requirements.txt','references/terminal-result.schema.json','references/layout.schema.json',
    ...['runtime','runtime_support','cad_diagnostics','quality_audit','verify_project_delivery','verify_delivery','export_results','prepare_pages','build_review','terminal_common'].map(name=>`scripts/${name}.py`)]);
  const bundle = {...complete,files:complete.files.filter(file=>required.has(file.path)||file.path.startsWith('scripts/cad_native/')||
    ['__init__','coverage','quality','renderer','sheets','mtext'].some(name=>file.path===`scripts/drawing_conversion/${name}.py`))};
  return { bundle, checksum: createHash('sha256').update(JSON.stringify(bundle)).digest('hex') };
}

/** Uses installed dependencies only. Never imports executable files from the
 * task workspace, nor silently installs Python packages or uploads documents. */
export async function verifyLocalDelivery(root: string, raw: unknown, signal: AbortSignal) {
  const request = verificationRequest.parse(raw), {bundle,checksum} = await trustedBundle();
  const temporary = await mkdtemp(join(tmpdir(),'zelos-delivery-verifier-'));
  try {
    for (const file of bundle.files) {
      const path = join(temporary,file.path); await mkdir(dirname(path),{recursive:true});
      await writeFile(path,Buffer.from(file.data,'base64'),{flag:'wx'});
    }
    const parameters = join(temporary,'host-request.json');
    await writeFile(parameters,JSON.stringify({...request,root}),{flag:'wx'});
    const result = await promisify(execFile)(process.env.ZELOS_TERMINAL_PYTHON || (process.platform==='win32'?'python':'python3'),
      [join(temporary,'scripts/runtime.py'),'run','verify_project_delivery','--request',parameters],
      { signal, windowsHide:true, cwd:temporary, maxBuffer:32*1024*1024, encoding:'utf8' });
    return {...verificationReport.parse(JSON.parse(result.stdout)),verifierChecksum:checksum};
  } finally { await rm(temporary,{recursive:true,force:true,maxRetries:3}); }
}

/** Run the same trusted bundle inside the existing cloud workspace sandbox.
 * Payloads are base64 data, not shell interpolation or task-provided scripts. */
export async function cloudVerificationCode(raw: unknown) {
  const request = verificationRequest.parse(raw), {bundle,checksum} = await trustedBundle();
  const data = gzipSync(Buffer.from(JSON.stringify({bundle,request:{...request,root:'/work'}}))).toString('base64');
  const code = `import base64,gzip,json,pathlib,subprocess,sys,tempfile\n`+
    `payload=json.loads(gzip.decompress(base64.b64decode('${data}')))\n`+
    `with tempfile.TemporaryDirectory(prefix='zelos-delivery-verifier-') as temporary:\n`+
    ` root=pathlib.Path(temporary)\n`+
    ` for file in payload['bundle']['files']:\n`+
    `  path=root/file['path']; path.parent.mkdir(parents=True,exist_ok=True); path.write_bytes(base64.b64decode(file['data']))\n`+
    ` params=root/'host-request.json'; params.write_text(json.dumps(payload['request']),encoding='utf-8')\n`+
    ` code=subprocess.run([sys.executable,str(root/'scripts/runtime.py'),'run','verify_project_delivery','--request',str(params)],cwd=root).returncode\n`+
    ` sys.exit(code)\n`;
  if(Buffer.byteLength(code)>120000)throw Error('内置交付校验包超过执行器参数容量');
  return {code,checksum};
}
