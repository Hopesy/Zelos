const {app,BrowserWindow}=require('electron');
const {mkdtempSync,mkdirSync,writeFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');const {join,relative,isAbsolute}=require('node:path');const assert=require('node:assert/strict');
const profile=mkdtempSync(join(tmpdir(),'zelos-email-ui-')),output=join(__dirname,'../qa/auth-email-2026-10-10');mkdirSync(output,{recursive:true});
app.setPath('userData',profile);app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const win=new BrowserWindow({width:980,height:850,show:false,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
  const evaluate=source=>win.webContents.executeJavaScript(source),checks=[];
  const wait=async source=>{for(let i=0;i<240;i++){if(await evaluate(`Boolean(${source})`))return;await new Promise(r=>setTimeout(r,50));}throw Error('Timed out '+source);};
  const click=label=>evaluate(`{const b=[...document.querySelectorAll('button')].find(e=>e.getClientRects().length&&e.textContent.trim()===${JSON.stringify(label)});if(!b||b.disabled)throw Error('Button unavailable');b.click();}void 0`);
  const input=(selector,value)=>evaluate(`{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));}void 0`);
  const snapshot=async name=>{await new Promise(r=>setTimeout(r,150));writeFileSync(join(output,name+'.png'),(await win.webContents.capturePage()).toPNG());};
  try{
    await win.loadURL(process.argv[2]);await wait("document.querySelector('.account-login-content')");
    await click('创建新账号');await wait("document.querySelector('.email-code-control')");
    await input('input[type=email]','person@zelos.test');await input('input[type=password]','correct-password');
    await click('获取验证码');await wait("document.body.textContent.includes('60s 后重发')");
    assert.equal(await evaluate("document.querySelector('.email-code-control button').disabled"),true);
    await snapshot('register-light');
    await input('input[autocomplete=one-time-code]','123456');await click('创建账号并登录');
    await wait("!document.querySelector('.account-login-content')");checks.push('registration sends and submits OTP; countdown disables resend');
    await wait("document.querySelector('.email-verification-settings button')");await click('验证邮箱');await click('获取验证码');
    await input('.email-verification-settings input','123456');await click('确认验证');await wait("document.querySelector('.email-verified')");checks.push('legacy email verification expands inline and completes');
    await snapshot('security-email');
    await evaluate('audit.zelos.loginOpen=true;void 0');await wait("document.querySelector('.account-login-content')");await click('忘记密码');
    await wait("document.querySelector('.email-code-control')");await click('使用恢复码');assert.equal(await evaluate("!!document.querySelector('input[placeholder=之前保存的一次性恢复码]')"),true);
    await click('使用邮箱验证');await input('input[type=email]','person@zelos.test');await click('获取验证码');
    await input('input[autocomplete=one-time-code]','123456');await input('.account-login-content input[type=password]','reset-password');
    await snapshot('recover-light');await click('重设密码');await wait("document.querySelector('.account-login-button').textContent.trim()==='登录'");checks.push('email password reset and recovery-code fallback');
    await click('创建新账号');await wait("document.querySelector('.email-code-control')");
    await evaluate("document.documentElement.classList.add('dark');document.documentElement.dataset.theme='dark';void 0");await snapshot('register-dark');
    win.setSize(420,780);await new Promise(r=>setTimeout(r,250));
    const geometry=await evaluate("(()=>{const r=document.querySelector('.account-login-dialog').getBoundingClientRect(),c=document.querySelector('.email-code-control').getBoundingClientRect();return {dialogFits:r.left>=0&&r.right<=innerWidth+1,fieldFits:c.left>=r.left&&c.right<=r.right,overflow:document.documentElement.scrollWidth>innerWidth+1}})()");
    assert.ok(geometry.dialogFits&&geometry.fieldFits&&!geometry.overflow);await snapshot('register-narrow');checks.push('light/dark and narrow layout');
    const paths=await evaluate('audit.requests.map(r=>r.url)');for(const path of ['/api/auth/email-code','/api/auth/register','/api/auth/email/verify','/api/auth/email-recover'])assert.ok(paths.includes(path));
    writeFileSync(join(output,'checks.json'),JSON.stringify({passed:true,checks},null,2));console.log(JSON.stringify({passed:true,checks}));
  }finally{win.destroy();}
}).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});
app.on('quit',()=>{const inside=relative(tmpdir(),profile);if(inside.startsWith('zelos-email-ui-')&&!inside.startsWith('..')&&!isAbsolute(inside))try{rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100});}catch{}});
