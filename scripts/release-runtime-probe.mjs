// Runs inside disposable, network-disabled images. No model credentials or user files.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const exec = promisify(execFile);
const root = await mkdtemp('/tmp/zelos-release-');
const report = {};
if (process.env.ZELOS_PROBE_ROLE === 'app') {
  const sdk = await import('/app/server/node_modules/@earendil-works/pi-coding-agent/dist/index.js');
  await writeFile(root + '/probe.txt', 'release-search-proof\n');
  for (const [name, factory, args] of [
    ['grep', sdk.createGrepTool, { pattern: 'release-search-proof', path: root }],
    ['find', sdk.createFindTool, { pattern: '*.txt', path: root }],
    ['ls', sdk.createLsTool, { path: root }],
  ]) {
    const result = await factory(root).execute('release-' + name, args, new AbortController().signal);
    assert.ok(!result.isError);
    assert.match(result.content.filter(p => p.type === 'text').map(p => p.text).join('\n'), /probe.txt/);
    report[name] = true;
  }
} else {
  await exec('python3', ['-I', '-c', `import jsonschema,openpyxl,pdfplumber,pdf2image,pypdf,PIL\nw=pypdf.PdfWriter();w.add_blank_page(width=200,height=200);w.write('${root}/probe.pdf')`]);
  report.python = true;
  await exec('pdftoppm', ['-singlefile', '-png', root + '/probe.pdf', root + '/page']);
  report.pdf = true;
  await exec('libreoffice', ['--version']); report.office = true;
  await writeFile(root + '/打包检查.dwg', cadFixture);
  await exec('zelos-cad', [root + '/打包检查.dwg', root + '/scene.json']);
  assert.ok(JSON.parse(await readFile(root + '/scene.json', 'utf8')).layouts.some(layout => layout.entities.length));
  report.cadConverter = true;
  const { chromium } = await import('/opt/zelos/node_modules/playwright-core/index.mjs');
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try { const page = await browser.newPage(); await page.setContent('<p>release probe</p>'); assert.ok((await page.screenshot()).length > 100); }
  finally { await browser.close(); }
  report.browser = true;
  const { resolveDocumentMcp } = await import('/opt/zelos/document-mcp-command.mjs');
  for (const kind of ['pdf', 'cad']) {
    const connection = resolveDocumentMcp({ command: 'zelos-document-mcp', args: [kind], env: {} }, root);
    const child = spawn(connection.command, connection.args, { cwd: root, env: { ...process.env, ...connection.env }, stdio: ['pipe', 'pipe', 'pipe'] });
    const pending = new Map(); let serial = 0, buffer = '', stderr = '';
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-2000); });
    child.stdout.on('data', data => {
      buffer += data; const lines = buffer.split('\n'); buffer = lines.pop();
      for (const line of lines) { if (!line.trim()) continue; const message = JSON.parse(line); pending.get(message.id)?.(message); }
    });
    const request = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++serial, timer = setTimeout(() => { pending.delete(id); reject(Error(`${kind} ${method} timed out: ${stderr}`)); }, 20000);
      pending.set(id, message => { clearTimeout(timer); pending.delete(id); message.error ? reject(Error(JSON.stringify(message.error))) : resolve(message.result); });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
    const exited = new Promise(resolve => child.once('close', resolve));
    try {
      await request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'zelos-release', version: '1.0.0' } });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      const list = await request('tools/list'); assert.ok(list.tools.length > 0);
      if (kind === 'pdf') {
        const rendered = await request('tools/call', { name: 'inspect', arguments: { operation: 'render_page', sources: [{ path: root + '/probe.pdf', pages: [1] }], include_image: true } });
        assert.ok(!rendered.isError, JSON.stringify(rendered)); assert.ok(rendered.content.some(p => p.type === 'image' && p.data.length > 100));
      } else {
        const opened = await request('tools/call', { name: 'dwg.open_file', arguments: { rootUri: pathToFileURL(root).href, relativePath: '打包检查.dwg' } });
        assert.ok(!opened.isError, JSON.stringify(opened));
        const rendered = await request('tools/call', { name: 'dwg.render_view', arguments: { documentId: opened.structuredContent.documentId,
          target: { kind: 'model' }, format: 'png', width: 600, height: 400, background: 'white' } });
        assert.ok(!rendered.isError, JSON.stringify(rendered)); assert.ok(rendered.content.some(p => p.type === 'image'));
      }
      report[kind + 'Mcp'] = true;
    } finally { child.kill(); await exited; }
  }
}
console.log(JSON.stringify(report));
