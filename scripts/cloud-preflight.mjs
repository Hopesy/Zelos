// Read-only release checks. Never prints credentials, starts services or deploys.
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {parseEnv, promisify} from 'node:util';
import {resolve, dirname} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {validateSandboxHost} from '../apps/server/src/sandbox-policy.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export function validateCloudConfiguration(values,{isolated=false}={}) {
if((values.ZELOS_SANDBOX_RUNTIME||'runsc')!=='runsc')throw Error('The public cloud deployment requires ZELOS_SANDBOX_RUNTIME=runsc');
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
if(isolated) {
  const token=values.ZELOS_SANDBOX_BROKER_TOKEN;
  if(!/^[A-Za-z0-9_-]{43,128}$/.test(token||'')||[values.ENCRYPTION_KEY,values.POSTGRES_PASSWORD].includes(token))
    throw Error('Set a separate random ZELOS_SANDBOX_BROKER_TOKEN (at least 32 random bytes, encoded as hex or base64url)');
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(values.ZELOS_EXECUTION_DATA_VOLUME||''))throw Error('Set the existing named ZELOS_EXECUTION_DATA_VOLUME');
  const capacity=values.ZELOS_SANDBOX_BROKER_CAPACITY||'2';
  if(!/^[1-9]\d*$/.test(capacity)||Number(capacity)>64)throw Error('ZELOS_SANDBOX_BROKER_CAPACITY must be between 1 and 64');
}
}
export function cloudComposeArguments(file,{isolated=false}={}) {
  return ['compose','--project-directory',root,'--env-file',resolve(file),'-f',resolve(root,'deploy/compose.cloud.yml'),
    ...(isolated?['-f',resolve(root,'deploy/compose.cloud.isolated.yml')]:[])];
}
export function validateIsolatedCompose(config,values) {
  const app=config.services?.app,execution=config.services?.execution;
  const expected=(condition)=>{if(!condition)throw Error('Resolved Compose configuration does not preserve the isolated execution boundary');};
  expected(app&&execution);
  const env=app.environment||{},brokerEnv=execution.environment||{};
  expected(env.ZELOS_SANDBOX_BROKER_MODE==='all'&&env.DOCKER_HOST==='unix:///unavailable/docker.sock');
  expected(env.ZELOS_SANDBOX_BROKER_SOCKET==='/execution-ipc/execution.sock'&&env.ZELOS_SANDBOX_BROKER_TOKEN===values.ZELOS_SANDBOX_BROKER_TOKEN);
  expected(!(app.group_add||[]).length&&app.volumes?.length===2);
  expected(app.volumes.some(m=>m.type==='volume'&&m.source==='cloud-data'&&m.target==='/app/data'&&!m.read_only));
  expected(app.volumes.some(m=>m.type==='volume'&&m.source==='cloud-execution-ipc'&&m.target==='/execution-ipc'&&m.read_only===true));
  expected(app.depends_on?.execution?.condition==='service_healthy');
  expected(execution.image===values.ZELOS_APP_IMAGE&&brokerEnv.SANDBOX_IMAGE===values.ZELOS_RUNTIME_IMAGE&&brokerEnv.ZELOS_SANDBOX_RUNTIME==='runsc');
  expected(brokerEnv.ZELOS_SANDBOX_BROKER_MODE==='all'&&brokerEnv.ZELOS_SANDBOX_BROKER_SOCKET===env.ZELOS_SANDBOX_BROKER_SOCKET&&brokerEnv.ZELOS_SANDBOX_BROKER_TOKEN===env.ZELOS_SANDBOX_BROKER_TOKEN);
  expected(brokerEnv.ZELOS_EXECUTION_DATA_VOLUME===values.ZELOS_EXECUTION_DATA_VOLUME&&brokerEnv.ZELOS_EXECUTION_DATA_ROOT==='/execution-data');
  expected(!['DATABASE_URL','ENCRYPTION_KEY','AGENT_API_KEY','TENCENT_SES_SECRET_KEY'].some(key=>brokerEnv[key]));
  expected(execution.network_mode==='none'&&execution.user==='1000:1000'&&execution.read_only===true&&!execution.privileged&&!(execution.ports||[]).length);
  expected(execution.volumes?.length===3&&execution.volumes.some(m=>m.type==='bind'&&m.source===values.DOCKER_SOCKET&&m.target==='/var/run/docker.sock'));
  expected(execution.volumes.some(m=>m.type==='volume'&&m.source==='cloud-data'&&m.target==='/execution-data'&&!m.read_only));
  expected(execution.volumes.some(m=>m.type==='volume'&&m.source==='cloud-execution-ipc'&&m.target==='/execution-ipc'&&!m.read_only));
  expected(config.volumes?.['cloud-data']?.name===values.ZELOS_EXECUTION_DATA_VOLUME&&config.volumes['cloud-data'].external===true);
}
export async function cloudPreflight(file,{isolated=false,host=false,docker}={}) {
  const values=parseEnv(await readFile(file,'utf8'));
  validateCloudConfiguration(values,{isolated});
  docker ||= async args=>{
    try {return (await promisify(execFile)('docker',args,{windowsHide:true,timeout:30000,maxBuffer:8*1024*1024})).stdout.trim();}
    catch {throw Error('Docker configuration or host verification failed; check Compose >= 2.24.4 and the configured daemon');}
  };
  const config=JSON.parse(await docker([...cloudComposeArguments(file,{isolated}),'config','--format','json']));
  if(isolated)validateIsolatedCompose(config,values);
  if(host){
  const endpoint=process.env.DOCKER_HOST||await docker(['context','inspect','--format','{{.Endpoints.docker.Host}}']);
  if(endpoint!==`unix://${values.DOCKER_SOCKET}`)throw Error('The current Docker client must use the configured dedicated rootless socket');
  const info=JSON.parse(await docker(['info','--format','{{json .}}']));
  validateSandboxHost(info,values.ZELOS_SANDBOX_RUNTIME||'runsc');
  for(const name of ['ZELOS_APP_IMAGE','ZELOS_RUNTIME_IMAGE','ZELOS_POSTGRES_IMAGE','ZELOS_CADDY_IMAGE'])await docker(['image','inspect',values[name],'--format','{{.Id}}']);
  if(isolated){
    const [volume]=JSON.parse(await docker(['volume','inspect',values.ZELOS_EXECUTION_DATA_VOLUME]));
    if(volume?.Name!==values.ZELOS_EXECUTION_DATA_VOLUME||volume.Driver!=='local'||Object.keys(volume.Options||{}).length)
      throw Error('Execution data requires an existing plain local named volume');
  }
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const file=process.argv[2];
  if(!file||file.startsWith('--')||process.argv.slice(3).some(arg=>!['--host','--isolated'].includes(arg)))
    throw Error('Usage: node scripts/cloud-preflight.mjs /absolute/path/cloud.env [--host] [--isolated]');
  await cloudPreflight(file,{host:process.argv.includes('--host'),isolated:process.argv.includes('--isolated')});
  console.log('Cloud release configuration valid. No services changed.');
}
