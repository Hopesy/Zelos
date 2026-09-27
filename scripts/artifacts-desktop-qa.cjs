// Development-only native acceptance entry. Uses the isolated API fixture account.
const { app, session } = require('electron');
const { readFileSync, mkdtempSync } = require('node:fs');
const { resolve, join } = require('node:path');
const root = resolve(__dirname, '..');
const runtime = JSON.parse(readFileSync(join(root, 'desktop/.qa/artifacts-runtime.json'), 'utf8'));
const profile = mkdtempSync(join(root, 'desktop/.qa/artifact-window-'));
process.env.ZELOS_USER_DATA = profile;
process.env.ZELOS_SERVER_URL = runtime.origin;
app.setPath('userData', profile);
app.whenReady().then(async () => {
  const split = runtime.cookie.indexOf('=');
  await session.defaultSession.cookies.set({ url: runtime.origin, name: runtime.cookie.slice(0, split), value: runtime.cookie.slice(split + 1), httpOnly: true, sameSite: 'lax' });
  require('../desktop/main.cjs');
});
