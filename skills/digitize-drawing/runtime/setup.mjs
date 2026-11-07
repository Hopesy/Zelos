// Skill-owned installation; dependencies stay beside this version of the skill.
import {spawnSync} from 'node:child_process';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {writeFileSync,readFileSync,existsSync,cpSync,copyFileSync,readdirSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url));
const seed=process.env.PYTHON|| (process.platform==='win32'?'python':'python3');
const run=(file,args,cwd=root)=>{const r=spawnSync(file,args,{cwd,stdio:'inherit',windowsHide:true});if(r.error)throw r.error;if(r.status!==0)throw Error(file+' exited '+r.status);};
const standalone=join(root,'.venv',process.platform==='win32'?'python.exe':'bin/python');
const reuse=existsSync(standalone);
if(!reuse)run(seed,['-I','-m','venv',join(root,'.venv')]);
const python=reuse?standalone:join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
run(python,['-I','-m','pip','install','--disable-pip-version-check','--no-cache-dir','--only-binary=:all:','-r',join(root,'requirements.lock')]);
if(process.platform==='win32'&&!reuse){
  const probe=spawnSync(seed,['-I','-c','import sys;print(sys.base_prefix)'],{encoding:'utf8',windowsHide:true});
  if(probe.status!==0)throw Error('Python distribution lookup failed');
  const base=probe.stdout.trim(),target=join(root,'.venv');
  for(const item of readdirSync(base))if(/^(python.*\.exe|python.*\.dll|vcruntime.*\.dll|LICENSE.*)$/i.test(item))copyFileSync(join(base,item),join(target,item));
  for(const dir of ['DLLs','Lib'])cpSync(join(base,dir),join(target,dir),{recursive:true,filter:path=>!path.split(/[\\/]/).includes('site-packages')&&!path.split(/[\\/]/).includes('__pycache__')});
  // A full private interpreter uses the already installed private site-packages.
  rmSync(join(target,'pyvenv.cfg'),{force:true});
}
const npm=process.env.NPM_CLI||join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
if(existsSync(npm))run(process.execPath,[npm,'ci','--omit=dev','--no-audit','--no-fund'],root);
else run('npm',['ci','--omit=dev','--no-audit','--no-fund'],root);
const digest=name=>createHash('sha256').update(readFileSync(join(root,name))).digest('hex');
writeFileSync(join(root,'ready.json'),JSON.stringify({platform:process.platform,arch:process.arch,python:standalone,node:process.version,
  requirementsSha256:digest('requirements.lock'),packageLockSha256:digest('package-lock.json')}));
