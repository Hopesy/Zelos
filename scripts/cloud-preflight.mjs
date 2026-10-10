// Read-only release checks. Never prints credentials, starts services or deploys.
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
const file=process.argv[2];
if(!file)throw Error('Usage: node scripts/cloud-preflight.mjs /absolute/path/cloud.env [--host]');
const text=await readFile(file,'utf8'),values=Object.fromEntries(text.split(/\r?\n/).filter(l=>l.trim()&&!l.trim().startsWith('#')).map(l=>{const at=l.indexOf('=');return[l.slice(0,at).trim(),l.slice(at+1).trim()];}));
for(const name of ['ZELOS_APP_IMAGE','ZELOS_RUNTIME_IMAGE','ZELOS_POSTGRES_IMAGE','ZELOS_CADDY_IMAGE'])if(!/^[\w./:-]+@sha256:[a-f0-9]{64}$/.test(values[name]||''))throw Error(`${name} must use an immutable sha256 digest`);
if(!/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(values.ZELOS_DOMAIN||''))throw Error('Set a public DNS domain');
if(Buffer.from(values.ENCRYPTION_KEY||'','base64').length!==32)throw Error('ENCRYPTION_KEY must be 32 bytes in base64');
if(!/^[a-zA-Z0-9_-]{24,}$/.test(values.POSTGRES_PASSWORD||''))throw Error('Use a URL-safe database password of at least 24 characters');
if(!/^\d+$/.test(values.DOCKER_GID||''))throw Error('DOCKER_GID must be numeric');
if(!values.DOCKER_SOCKET?.startsWith('/run/user/'))throw Error('Use a dedicated rootless Docker daemon socket');
for(const name of ['AGENT_CONCURRENCY','CLOUD_ENVIRONMENT_CAPACITY','CLOUD_BROWSER_CAPACITY'])if(values[name]&&!/^[1-9]\d*$/.test(values[name]))throw Error(`${name} must be positive`);
const emailNames=['TENCENT_SES_SECRET_ID','TENCENT_SES_SECRET_KEY','TENCENT_SES_FROM','TENCENT_SES_TEMPLATE_ID'];
if(values.ALLOW_REGISTRATION==='true'||emailNames.some(name=>values[name])){
  for(const name of emailNames)if(!values[name])throw Error(`Set ${name} before enabling email registration`);
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.TENCENT_SES_FROM)||!/^[1-9]\d*$/.test(values.TENCENT_SES_TEMPLATE_ID))throw Error('Set a verified sender email and numeric template ID');
}
await new Promise((resolve,reject)=>{const child=spawn('docker',['compose','--env-file',file,'-f','compose.cloud.yml','config','--quiet'],{windowsHide:true,stdio:['ignore','ignore','pipe']});child.stderr.resume();child.on('error',()=>reject(Error('Docker Compose is unavailable')));child.on('exit',code=>code===0?resolve():reject(Error('Compose configuration validation failed')));});
if(process.argv.includes('--host')){
  const docker=args=>new Promise((resolve,reject)=>{const child=spawn('docker',args,{windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',part=>output+=part);child.stderr.resume();child.on('error',()=>reject(Error('Docker is unavailable')));child.on('exit',code=>code===0?resolve(output.trim()):reject(Error('Docker host verification failed')));});
  const endpoint=process.env.DOCKER_HOST||await docker(['context','inspect','--format','{{.Endpoints.docker.Host}}']);
  if(endpoint!==`unix://${values.DOCKER_SOCKET}`)throw Error('The current Docker client must use the configured dedicated rootless socket');
  const info=JSON.parse(await docker(['info','--format','{{json .}}']));
  if(info.OSType!=='linux'||!info.SecurityOptions?.some(v=>v.includes('rootless')))throw Error('A dedicated Linux rootless Docker daemon is required');
  if(info.CgroupVersion!=='2'||info.CgroupDriver!=='systemd')throw Error('Enable cgroup v2 and systemd delegation before running cloud workloads');
  for(const name of ['ZELOS_APP_IMAGE','ZELOS_RUNTIME_IMAGE','ZELOS_POSTGRES_IMAGE','ZELOS_CADDY_IMAGE'])await docker(['image','inspect',values[name],'--format','{{.Id}}']);
}
console.log('Cloud release configuration valid. No services changed.');
