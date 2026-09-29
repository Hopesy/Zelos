// Launch the real desktop app against the isolated artifacts-ui-server fixture.
// Session setup uses only that fixture's synthetic account; UI actions are manual.
const { app, session } = require('electron');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const root = resolve(__dirname, '..');
const fixture = JSON.parse(readFileSync(join(root, 'desktop/.qa/artifacts-runtime.json'), 'utf8'));
if (fixture.origin !== 'http://127.0.0.1:3055') throw Error('Expected the isolated local UI fixture');
const profile = mkdtempSync(join(root, 'desktop/.qa/device-ui-'));
process.env.ZELOS_USER_DATA = profile;
delete process.env.ZELOS_SERVER_URL;
app.setPath('userData', profile);
writeFileSync(join(profile, 'desktop.json'), JSON.stringify({ serverUrl: fixture.origin }));
app.whenReady().then(async () => {
  const me = await fetch(fixture.origin + '/api/auth/me', { headers: { cookie: fixture.cookie } }).then(r => r.json());
  if (me.email !== 'artifact@zelos.test') throw Error('Unexpected fixture identity');
  const separator = fixture.cookie.indexOf('=');
  await session.defaultSession.cookies.set({ url: fixture.origin, name: fixture.cookie.slice(0, separator), value: fixture.cookie.slice(separator + 1), httpOnly: true, sameSite: 'lax' });
  require('../desktop/main.cjs');
}).catch(error => { console.error(error.message); app.quit(); });
