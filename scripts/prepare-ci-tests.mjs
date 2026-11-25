import {appendFile,mkdir,realpath,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';

// GitHub's Windows TEMP may contain an 8.3 alias. Use canonical paths for all
// test processes so path identity checks see the same spelling as realpath.
const name=process.argv[2];
if(!name||!/^[a-z0-9-]+$/.test(name)||!process.env.GITHUB_ENV)throw Error('Expected CI job name and GITHUB_ENV');
// OS-style temporary data must also stay outside the checkout's Git boundary.
const root=resolve(process.env.RUNNER_TEMP||'.','.Zelos-temp','ci-'+name);
await mkdir(root,{recursive:true});
const base=await realpath(root),values={TEMP:join(base,'tmp'),TMP:join(base,'tmp'),TMPDIR:join(base,'tmp'),ZELOS_TEST_TEMP:join(base,'fixtures'),ZELOS_HOME:join(base,'agent-home'),ZELOS_USER_DATA:join(base,'agent-home'),ZELOS_TEST_USER_HOME:join(base,'user-home'),XDG_CONFIG_HOME:join(base,'user-home','.config'),XDG_CACHE_HOME:join(base,'user-home','.cache')};
// Match OS temp behavior: fixtures choose their own module format, rather than
// inheriting the repository's type=module through their parent directories.
await writeFile(join(base,'package.json'),JSON.stringify({private:true})+'\n');
for(const path of new Set(Object.values(values)))await mkdir(path,{recursive:true});
await appendFile(process.env.GITHUB_ENV,Object.entries(values).map(([name,value])=>`${name}=${value}\n`).join(''));
console.log('Isolated CI runtime: '+base);
