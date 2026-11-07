import { readFile, readdir } from './guarded-fs.mjs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillPackageSchema, validateSkillFiles, type PackageFile } from './skill-bundle.js';
import { coreImage } from './image-profile.js';

// Application-owned capabilities, bundled into dist for both Docker and Electron.
// No account mutation or network installation is involved in selecting a scene.
export const builtinSkillNames: readonly string[] = coreImage() ? [] : ['extract-terminal-strip-drawings', 'digitize-drawing'];
export const builtinSkillChoices = coreImage() ? [] : [
  { name: 'extract-terminal-strip-drawings', native: true, description: '使用 XDTerminal 同源规则与 RePDF/ReCAD MCP 识别图纸、核验并导出' },
  { name: 'digitize-drawing', native: true, description: '复用 XDTrace 工具将电气图数字化为 DXF 和 MCDESIGN 单 JSON，核对原图与连接' },
];
export async function builtinSkill(name: string) {
  if (!(builtinSkillNames as readonly string[]).includes(name)) throw Error(`未提供内置技能：${name}`);
  const files: PackageFile[] = [];
  if (new URL('.', import.meta.url).pathname.endsWith('/src/')) {
    const root = fileURLToPath(new URL(`../../../skills/${name}/`, import.meta.url));
    const ignored = new Set(['__pycache__', '.venv', '.git', 'bin', 'obj', 'runtime']);
    const runtimeManifest=await readFile(join(root,'runtime.json'),'utf8').then(JSON.parse).catch((error:any)=>{if(error.code==='ENOENT')return null;throw error;});
    if(runtimeManifest?.format==='zelos.skill-runtime.v2')ignored.delete('runtime');
    if(name==='digitize-drawing'){ignored.add('scripts');ignored.add('vendor');}
    async function walk(dir: string) {
      for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name))) {
        if (ignored.has(entry.name) || /\.py[co]$/.test(entry.name)) continue;
        const path = join(dir, entry.name);
        if (entry.isSymbolicLink()) throw Error('内置技能不能包含符号链接');
        if (entry.isDirectory()) await walk(path);
        else if (entry.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), data: (await readFile(path)).toString('base64') });
        else throw Error('内置技能不能包含特殊文件');
      }
    }
    await walk(root);
  } else {
    const bundle = skillPackageSchema.parse(JSON.parse(await readFile(new URL(`./builtin-skills/${name}.json`, import.meta.url), 'utf8')));
    if (bundle.name !== name) throw Error(`内置技能标识不匹配：${name}`);
    files.push(...bundle.files);
  }
  const bundle = skillPackageSchema.parse({ name, files });
  validateSkillFiles(bundle.files);
  return bundle;
}
