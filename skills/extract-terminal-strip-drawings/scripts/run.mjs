/** Run the unchanged Python Skill from long, space-containing cache paths.
 * Node is provided by the host; Python is caller-owned or explicitly prepared.
 * No shell, script copies or global environment changes are involved.
 */
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';

const args = process.argv.slice(2);
let python = process.env.XDTERMINAL_PYTHON || 'python';
let runtime;
if (args[0] === '--runtime') {
  runtime=JSON.parse(await readFile(args[1],'utf8'));
  if(runtime.format!=='xdterminal.python.v1'||!path.isAbsolute(runtime.python)||!Array.isArray(runtime.paths)||runtime.paths.some(value=>typeof value!=='string'||!path.isAbsolute(value)))throw Error('Python 运行环境配置无效');
  python=runtime.python;
  args.splice(0,2);
}
if (args[0] === '--python') {
  python = args[1];
  args.splice(0, 2);
}
if (!python || !args.length) {
  console.error('用法：node <skill>/scripts/run.mjs [--python <解释器> | --runtime <环境配置>] <脚本.py> [参数]');
  process.exit(2);
}
const launcher = path.toNamespacedPath(path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.py'));
const bootstrap='import sys,json,runpy; sys.path[:0]=json.loads(sys.argv[1]); sys.argv=sys.argv[2:]; runpy.run_path(sys.argv[0],run_name="__main__")';
const launch=runtime?['-I','-B','-X','utf8','-c',bootstrap,JSON.stringify(runtime.paths.map(value=>path.toNamespacedPath(value))),launcher,...args]:[launcher,...args];
const child = spawn(python, launch, {
  stdio: 'inherit', windowsHide: true,
  env: {...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1'},
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', error => { console.error(`Python 启动失败：${error.message}`); process.exitCode = 1; });
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 143); });
