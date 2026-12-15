import { PI_COMPATIBILITY_VERSION } from '../src/pi/contracts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {execFileSync} from 'node:child_process';
import {
  createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition,
  createBashToolDefinition, createPowerShellToolDefinition, createLsToolDefinition,
  createGrepToolDefinition, createFindToolDefinition,
  DEFAULT_MAX_LINES, DEFAULT_MAX_BYTES, truncateHead, truncateTail,
} from '@earendil-works/pi-coding-agent';

// Characterization tests against the dependency we actually ship. These are the
// compatibility gate for a future remote executor, not a reimplementation of Pi.
const packageFile = resolve(dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent'))), '../package.json');
// Never download helper executables during these local compatibility checks.
process.env.PI_OFFLINE = '1';
const text = result => result.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
const invoke = (tool, args, signal, update, ctx) => tool.execute('contract-call', args, signal, update, ctx);
const lines = count => Array.from({ length: count }, (_, i) => `line-${i + 1}`).join('\n');
const fixture = async t => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-pi-contract-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
};
const trackLog = (t, path, prefix = 'pi-bash-') => {
  assert.equal(dirname(resolve(path)), resolve(tmpdir()));
  assert.ok(basename(path).startsWith(prefix));
  assert.ok(path.endsWith('.log'));
  t.after(() => rm(path, { force: true }));
};
const mockBash = (root, output, exitCode = 0, error) => createBashToolDefinition(root, {
  exposeSessionEnvironment: false,
  operations: { exec: async (_command, _cwd, options) => {
    for (const chunk of Array.isArray(output) ? output : [Buffer.from(output)]) options.onData(chunk);
    if (error) throw Error(error);
    return { exitCode };
  } },
});

test('Pi dependency version and independent output limits are pinned', async () => {
  assert.equal(JSON.parse(await readFile(packageFile, 'utf8')).version, PI_COMPATIBILITY_VERSION);
  assert.equal(DEFAULT_MAX_LINES, 2000);
  assert.equal(DEFAULT_MAX_BYTES, 50 * 1024);
});

test('read keeps the head and can continue without skipping a line', async t => {
  const root = await fixture(t), source = lines(2505), tool = createReadToolDefinition(root);
  await writeFile(join(root, 'large.txt'), source);
  const first = await invoke(tool, { path: 'large.txt' });
  assert.equal(text(first), lines(2000) + '\n\n[Showing lines 1-2000 of 2505. Use offset=2001 to continue.]');
  assert.equal(first.details.truncation.truncatedBy, 'lines');
  assert.equal(first.details.truncation.outputLines, 2000);
  assert.equal(first.details.fullOutputPath, undefined);
  const rest = await invoke(tool, { path: 'large.txt', offset: 2001 });
  assert.equal(text(rest), source.split('\n').slice(2000).join('\n'));
  assert.equal(rest.details, undefined);
});

test('read offset is 1-based; a user limit gives a continuation notice', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'range.txt'), lines(10));
  const tool = createReadToolDefinition(root);
  const result = await invoke(tool, { path: 'range.txt', offset: 3, limit: 2 });
  assert.equal(text(result), 'line-3\nline-4\n\n[6 more lines in file. Use offset=5 to continue.]');
  assert.equal(result.details, undefined);
  await assert.rejects(invoke(tool, { path: 'range.txt', offset: 11 }), /beyond end of file \(10 lines total\)/);
});

test('read byte limit wins for Chinese text and never cuts a complete line', async t => {
  const root = await fixture(t), row = '中'.repeat(1000);
  await writeFile(join(root, '字节.txt'), Array(30).fill(row).join('\n'));
  const result = await invoke(createReadToolDefinition(root), { path: '字节.txt' });
  assert.equal(result.details.truncation.truncatedBy, 'bytes');
  assert.equal(result.details.truncation.outputLines, 17);
  assert.ok(result.details.truncation.outputBytes <= DEFAULT_MAX_BYTES);
  assert.ok(text(result).endsWith('[Showing lines 1-17 of 30 (50.0KB limit). Use offset=18 to continue.]'));
  assert.ok(!text(result).includes('\uFFFD'));
});

test('read oversized first line emits a fallback, not a partial line or a temp copy', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'long.txt'), '中'.repeat(18000) + '\nnext');
  const result = await invoke(createReadToolDefinition(root), { path: 'long.txt' });
  assert.equal(result.details.truncation.firstLineExceedsLimit, true);
  assert.equal(result.details.truncation.outputLines, 0);
  assert.match(text(result), /^\[Line 1 is .*Use bash: sed/);
  assert.equal(result.details.fullOutputPath, undefined);
});

test('read trailing newline and empty-file behavior are characterized', async t => {
  const root = await fixture(t), tool = createReadToolDefinition(root);
  await writeFile(join(root, 'newline.txt'), 'first\n');
  await writeFile(join(root, 'empty.txt'), '');
  assert.equal(text(await invoke(tool, { path: 'newline.txt', offset: 2 })), '');
  assert.equal(text(await invoke(tool, { path: 'empty.txt' })), '');
  assert.equal(text(await invoke(tool, { path: 'newline.txt', limit: 1 })), 'first\n\n[1 more lines in file. Use offset=2 to continue.]');
});

test('read detects images by bytes and preserves image content blocks', async t => {
  const root = await fixture(t);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6MZcAAAAASUVORK5CYII=', 'base64');
  await writeFile(join(root, 'image.bin'), png);
  await writeFile(join(root, 'fake.png'), 'plain text');
  const tool = createReadToolDefinition(root, { autoResizeImages: false });
  const result = await invoke(tool, { path: 'image.bin' });
  assert.ok(result.content.some(c => c.type === 'image' && c.mimeType === 'image/png' && c.data));
  assert.equal(text(await invoke(tool, { path: 'fake.png' })), 'plain text');
});

test('read rejects cancellation before filesystem access', async t => {
  const root = await fixture(t), controller = new AbortController();
  controller.abort();
  let touched = false;
  const tool = createReadToolDefinition(root, { operations: {
    access: async () => { touched = true; }, readFile: async () => Buffer.from('forbidden'),
  } });
  await assert.rejects(invoke(tool, { path: 'any' }, controller.signal), /aborted/);
  assert.equal(touched, false);
});

test('write creates parents and overwrites exact UTF-8 content', async t => {
  const root = await fixture(t), tool = createWriteToolDefinition(root), path = '目录/深层/file.txt';
  await invoke(tool, { path, content: '旧文件' });
  const result = await invoke(tool, { path, content: '\uFEFF新文件\r\n' });
  assert.equal(await readFile(join(root, path), 'utf8'), '\uFEFF新文件\r\n');
  assert.equal(text(result), `Successfully wrote to ${path}`);
  assert.equal(result.details, undefined);
});

test('mutation queue stays locked until an aborted write actually settles', async t => {
  const root = await fixture(t), controller = new AbortController();
  let release, started;
  const entered = new Promise(r => { started = r; });
  const held = new Promise(r => { release = r; });
  const calls = [];
  const tool = createWriteToolDefinition(root, { operations: {
    mkdir: async () => {},
    writeFile: async (_path, content) => {
      calls.push(content);
      if (content === 'first') { started(); await held; }
    },
  } });
  const first = invoke(tool, { path: 'queue.txt', content: 'first' }, controller.signal);
  const rejected = assert.rejects(first, /aborted/);
  await entered;
  controller.abort();
  const second = invoke(tool, { path: 'queue.txt', content: 'second' });
  await new Promise(r => setTimeout(r, 15));
  assert.deepEqual(calls, ['first']);
  release();
  await rejected;
  await second;
  assert.deepEqual(calls, ['first', 'second']);
});

test('edit applies disjoint changes against original content and supplies both diff formats', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'edit.txt'), 'alpha\nmiddle\nomega\n');
  const result = await invoke(createEditToolDefinition(root), { path: 'edit.txt', edits: [
    { oldText: 'alpha', newText: 'first' }, { oldText: 'omega', newText: 'last' },
  ] });
  assert.equal(await readFile(join(root, 'edit.txt'), 'utf8'), 'first\nmiddle\nlast\n');
  assert.match(result.details.diff, /\+1 first/);
  assert.match(result.details.patch, /@@/);
  assert.equal(result.details.firstChangedLine, 1);
});

test('edit failures are all-or-nothing: missing, duplicate, overlap and no-op', async t => {
  const root = await fixture(t), tool = createEditToolDefinition(root), original = 'alpha beta\ndup\ndup';
  await writeFile(join(root, 'edit.txt'), original);
  const cases = [
    [{ oldText: 'alpha', newText: 'changed' }, { oldText: 'missing', newText: 'x' }],
    [{ oldText: 'dup', newText: 'x' }],
    [{ oldText: 'alpha beta', newText: 'x' }, { oldText: 'beta', newText: 'y' }],
    [{ oldText: 'alpha', newText: 'alpha' }],
    [{ oldText: '', newText: 'x' }],
    [],
  ];
  for (const edits of cases) {
    await assert.rejects(invoke(tool, { path: 'edit.txt', edits }));
    assert.equal(await readFile(join(root, 'edit.txt'), 'utf8'), original);
  }
});

test('edit does not match a later replacement against an earlier replacement result', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'edit.txt'), 'original');
  await assert.rejects(invoke(createEditToolDefinition(root), { path: 'edit.txt', edits: [
    { oldText: 'original', newText: 'generated' }, { oldText: 'generated', newText: 'final' },
  ] }), /Could not find/);
  assert.equal(await readFile(join(root, 'edit.txt'), 'utf8'), 'original');
});

test('edit preserves BOM, CRLF and untouched Unicode during fuzzy matching', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'edit.txt'), '\uFEFF标题：保留  \r\n“你好”  \r\n末尾—保留\r\n');
  await invoke(createEditToolDefinition(root), { path: 'edit.txt', edits: [{ oldText: '"你好"', newText: '修改' }] });
  assert.equal(await readFile(join(root, 'edit.txt'), 'utf8'), '\uFEFF标题：保留  \r\n修改\r\n末尾—保留\r\n');
});

test('edit prepareArguments normalizes legacy and model-generated argument shapes', async t => {
  const root = await fixture(t), tool = createEditToolDefinition(root);
  const expected = { path: 'file', edits: [{ oldText: 'a', newText: 'b' }] };
  assert.deepEqual(await tool.prepareArguments({ path: 'file', oldText: 'a', newText: 'b' }), expected);
  assert.deepEqual(await tool.prepareArguments({ path: 'file', edits: '{"oldText":"a","newText":"b"}' }), expected);
  assert.deepEqual(await tool.prepareArguments({ path: 'file', edits: { oldText: 'a', newText: 'b' } }), expected);
});

test('bash keeps the tail and saves the ENTIRE output for subsequent read calls', async t => {
  const root = await fixture(t), output = lines(2505);
  const updates = [];
  const result = await invoke(mockBash(root, output), { command: 'fixture' }, undefined, update => updates.push(update));
  const log = result.details.fullOutputPath;
  trackLog(t, log);
  assert.equal(await readFile(log, 'utf8'), output);
  assert.equal(result.details.truncation.outputLines, 2000);
  assert.equal(result.details.truncation.truncatedBy, 'lines');
  assert.ok(text(result).startsWith('line-506\n'));
  assert.ok(text(result).endsWith(`[Showing lines 506-2505 of 2505. Full output: ${log}]`));
  assert.deepEqual(updates[0], { content: [], details: undefined });
  assert.ok(updates.at(-1).details.fullOutputPath);
  const read = await invoke(createReadToolDefinition(root), { path: log, offset: 1, limit: 2 });
  assert.ok(text(read).startsWith('line-1\nline-2\n'));
});

test('bash 2000 trailing-newline-terminated rows do not count as 2001', async t => {
  const root = await fixture(t), output = lines(2000) + '\n';
  const result = await invoke(mockBash(root, output), { command: 'fixture' });
  assert.equal(text(result), output);
  assert.equal(result.details, undefined);
});

test('bash decodes UTF-8 split between stream chunks', async t => {
  const root = await fixture(t), buffer = Buffer.from('中文🙂\n');
  const chunks = Array.from(buffer, byte => Buffer.from([byte]));
  assert.equal(text(await invoke(mockBash(root, chunks), { command: 'fixture' })), '中文🙂\n');
});

test('bash oversized single line returns its UTF-8-safe suffix and a full log', async t => {
  const root = await fixture(t), output = '中'.repeat(25000);
  const result = await invoke(mockBash(root, output), { command: 'fixture' });
  trackLog(t, result.details.fullOutputPath);
  assert.equal(result.details.truncation.lastLinePartial, true);
  assert.ok(result.details.truncation.outputBytes <= DEFAULT_MAX_BYTES);
  assert.ok(!text(result).includes('\uFFFD'));
  assert.match(text(result), /Showing last .* of line 1/);
  assert.equal(await readFile(result.details.fullOutputPath, 'utf8'), output);
});

test('bash no-output, nonzero and null exit status preserve failure semantics', async t => {
  const root = await fixture(t);
  assert.equal(text(await invoke(mockBash(root, ''), { command: 'fixture' })), '(no output)');
  const failed = await invoke(mockBash(root, 'stderr message', 2), { command: 'fixture' });
  assert.equal(failed.isError, true);
  assert.match(text(failed), /stderr message\n\nCommand exited with code 2/);
  assert.equal(failed.structuredContent.exit_code, 2);
  assert.equal(failed.structuredContent.output, 'stderr message');
  await assert.rejects(invoke(mockBash(root, 'partial', null), { command: 'fixture' }), /terminated without an exit code/);
});

for (const [reason, status] of [['timeout:3', 'Command timed out after 3 seconds'], ['aborted', 'Command aborted']]) {
  test(`bash ${reason} preserves partial output, truncation notice and readable log`, async t => {
    const root = await fixture(t), output = lines(2100);
    let failure;
    await assert.rejects(invoke(mockBash(root, output, 0, reason), { command: 'fixture' }), error => {
      failure = error;
      return error instanceof Error;
    });
    assert.ok(failure.message.endsWith(status));
    assert.ok(failure.message.startsWith('line-101\n'));
    const log = failure.message.match(/Full output: ([^\r\n]+)\]/)?.[1];
    assert.ok(log);
    trackLog(t, log);
    assert.equal(await readFile(log, 'utf8'), output);
  });
}

test('tools honor ctx.cwd instead of the factory cwd', async t => {
  const root = await fixture(t), other = join(root, 'other');
  await mkdir(other);
  await writeFile(join(root, 'file.txt'), 'root');
  await writeFile(join(other, 'file.txt'), 'other');
  assert.equal(text(await invoke(createReadToolDefinition(root), { path: 'file.txt' }, undefined, undefined, { cwd: other })), 'other');
});

test('ls includes dotfiles, directories and entry-limit continuation', async t => {
  const root = await fixture(t);
  await mkdir(join(root, 'directory'));
  await writeFile(join(root, '.hidden'), '');
  const tool = createLsToolDefinition(root);
  const result = await invoke(tool, {});
  assert.match(text(result), /\.hidden/);
  assert.match(text(result), /directory\//);
  assert.match(text(await invoke(tool, { limit: 1 })), /Use limit=2/);
});

test('PowerShell shares shell truncation semantics and uses its own log prefix', async t => {
  const root = await fixture(t), output = lines(2100);
  const tool = createPowerShellToolDefinition(root, { exposeSessionEnvironment: false, operations: {
    exec: async (_command, _cwd, { onData }) => { onData(Buffer.from(output)); return { exitCode: 0 }; },
  } });
  const result = await invoke(tool, { command: 'fixture' });
  trackLog(t, result.details.fullOutputPath, 'pi-powershell-');
  assert.ok(text(result).startsWith('line-101\n'));
  assert.equal(await readFile(result.details.fullOutputPath, 'utf8'), output);
});

test('truncateHead and truncateTail count UTF-8 bytes, not JavaScript characters', () => {
  const head = truncateHead('中文\n末尾', { maxBytes: 7 });
  const tail = truncateTail('前面\n中文', { maxBytes: 7 });
  assert.equal(head.content, '中文');
  assert.equal(tail.content, '中文');
  assert.equal(head.outputBytes, 6);
  assert.equal(tail.outputBytes, 6);
});

test('real bash merges stdout/stderr and does not persist cd between calls', { timeout: 15000 }, async t => {
  const root = await fixture(t), tool = createBashToolDefinition(root, { exposeSessionEnvironment: false });
  await mkdir(join(root, 'sub'));
  const output = text(await invoke(tool, { command: "printf 'stdout-marker\\n'; printf 'stderr-marker\\n' >&2; cd sub", timeout: 5 }));
  assert.match(output, /stdout-marker/);
  assert.match(output, /stderr-marker/);
  const next = text(await invoke(tool, { command: "test -d sub && printf 'original-cwd'", timeout: 5 }));
  assert.equal(next, 'original-cwd');
});

test('real bash timeout retains partial output and terminates execution', { timeout: 15000 }, async t => {
  const root = await fixture(t), tool = createBashToolDefinition(root, { exposeSessionEnvironment: false });
  await assert.rejects(invoke(tool, { command: "printf 'before-timeout\\n'; sleep 10; printf 'should-not-run'", timeout: 0.5 }), error =>
    error.message.includes('before-timeout') && error.message.includes('Command timed out after 0.5 seconds') && !error.message.includes('should-not-run'));
});

test('real bash cancellation after streaming retains partial output', { timeout: 15000 }, async t => {
  const root = await fixture(t), controller = new AbortController();
  const tool = createBashToolDefinition(root, { exposeSessionEnvironment: false });
  await assert.rejects(invoke(tool, { command: "printf 'ready-to-cancel\\n'; sleep 10", timeout: 5 }, controller.signal, update => {
    if (text(update).includes('ready-to-cancel')) controller.abort();
  }), /ready-to-cancel[\s\S]*Command aborted/);
});

test('real shell rejects invalid timeout values before spawning a command', async t => {
  const root = await fixture(t), tool = createBashToolDefinition(root, { exposeSessionEnvironment: false });
  for (const timeout of [0, -1, Infinity, NaN, 2147484])
    await assert.rejects(invoke(tool, { command: 'echo should-not-run', timeout }), /Invalid timeout/);
});

test('real PowerShell returns Chinese output as UTF-8', { timeout: 15000, skip: process.platform !== 'win32' }, async t => {
  const root = await fixture(t), tool = createPowerShellToolDefinition(root, { exposeSessionEnvironment: false });
  const result = await invoke(tool, { command: "Write-Output '中文输出'; [Console]::Error.WriteLine('stderr-marker')", timeout: 5 });
  assert.match(text(result), /中文输出/);
  assert.match(text(result), /stderr-marker/);
  assert.ok(!text(result).includes('\uFFFD'));
});

test('grep preserves filename/line number, literal flag-like patterns and context', async t => {
  const root = await fixture(t), tool = createGrepToolDefinition(root);
  await writeFile(join(root, 'search.txt'), 'before\n--needle [literal]\nafter\n');
  const result = await invoke(tool, { pattern: '--needle [literal]', literal: true, path: 'search.txt', context: 1 });
  assert.match(text(result), /search\.txt:2: --needle \[literal\]/);
  assert.match(text(result), /search\.txt-1- before/);
  assert.match(text(result), /search\.txt-3- after/);
  assert.equal(text(await invoke(tool, { pattern: 'absent', path: 'search.txt' })), 'No matches found');
});

test('grep limits matches and long lines independently, with actionable notices', async t => {
  const root = await fixture(t), tool = createGrepToolDefinition(root);
  await writeFile(join(root, 'search.txt'), Array.from({ length: 110 }, () => 'needle ' + 'x'.repeat(700)).join('\n'));
  const result = await invoke(tool, { pattern: 'needle', path: 'search.txt' });
  assert.equal(result.details.matchLimitReached, 100);
  assert.equal(result.details.linesTruncated, true);
  assert.match(text(result), /Use limit=200/);
  assert.match(text(result), /Use read tool to see full lines/);
  // Prefixes and per-line truncation notices also consume the 50 KiB budget.
  // Matching 100 rows does not promise that all 100 rows fit in the final output.
  assert.equal(result.details.truncation.truncatedBy, 'bytes');
  assert.equal(text(result).split('\n').filter(line => line.startsWith('search.txt:')).length, result.details.truncation.outputLines);
  assert.ok(result.details.truncation.outputLines < 100);
  await writeFile(join(root, 'short.txt'), Array(110).fill('needle').join('\n'));
  const short = await invoke(tool, { pattern: 'needle', path: 'short.txt' });
  assert.equal(text(short).split('\n').filter(line => line.startsWith('short.txt:')).length, 100);
});

test('find probes once beyond its default limit and returns normalized paths', async t => {
  const root = await fixture(t);
  let received;
  const tool = createFindToolDefinition(root, { operations: {
    exists: async () => true,
    glob: async (pattern, cwd, options) => { received = { pattern, cwd, ...options }; return [join(root, '目录', 'file.ts')]; },
  } });
  const result = await invoke(tool, { pattern: '**/*.ts' });
  assert.equal(received.limit, 1001);
  assert.deepEqual(received.ignore, ['**/node_modules/**', '**/.git/**']);
  assert.equal(text(result), '目录/file.ts');
});

test('read custom operations receive full-file requests before output pagination', async t => {
  const root = await fixture(t), source = Buffer.from(lines(2505));
  let transferred = 0;
  const tool = createReadToolDefinition(root, { operations: {
    access: async () => {},
    readFile: async () => { transferred += source.length; return source; },
  } });
  const result = await invoke(tool, { path: 'remote.txt', offset: 2001, limit: 1 });
  assert.ok(text(result).startsWith('line-2001\n'));
  assert.equal(transferred, source.length);
});

test('native paths accept absolute/file URLs and Windows shell drive paths', async t => {
  const root = await fixture(t), path = join(root, '中文 文件.txt'), tool = createReadToolDefinition(root);
  await writeFile(path, 'path-proof');
  const variants = [path, pathToFileURL(path).href, '@' + path];
  if (process.platform === 'win32') {
    const shellPath = path.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_match, drive) => '/' + drive.toLowerCase());
    variants.push(shellPath, '/mnt' + shellPath, '/cygdrive' + shellPath);
  }
  for (const path of variants) assert.equal(text(await invoke(tool, { path })), 'path-proof');
});

test('native cwd is not a sandbox: parent paths and directory links are followed', async t => {
  const root = await fixture(t), workspace = join(root, 'workspace'), outside = join(root, 'outside');
  await mkdir(workspace); await mkdir(outside);
  await writeFile(join(outside, 'proof.txt'), 'outside-workspace');
  await symlink(outside, join(workspace, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  const tool = createReadToolDefinition(workspace);
  assert.equal(text(await invoke(tool, { path: '../outside/proof.txt' })), 'outside-workspace');
  assert.equal(text(await invoke(tool, { path: 'linked/proof.txt' })), 'outside-workspace');
});

test('grep gitignore behavior follows both inherited and local Git worktrees', async t => {
  const root = await fixture(t), tool = createGrepToolDefinition(root);
  await writeFile(join(root, '.gitignore'), 'ignored.txt\n');
  await writeFile(join(root, 'ignored.txt'), 'unique-needle');
  await writeFile(join(root, '.hidden'), 'unique-needle');
  let inherited=false;try{inherited=execFileSync('git',['-C',root,'rev-parse','--is-inside-work-tree'],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','ignore']}).trim()==='true';}catch{}
  const withoutGit = text(await invoke(tool, { pattern: 'unique-needle' }));
  if(inherited)assert.doesNotMatch(withoutGit,/ignored\.txt/);else assert.match(withoutGit, /ignored\.txt/);
  await mkdir(join(root, '.git'));
  const withGit = text(await invoke(tool, { pattern: 'unique-needle' }));
  assert.ok(!withGit.includes('ignored.txt'));
  assert.match(withGit, /\.hidden/);
});

test('ls sorts without case sensitivity, is nonrecursive and ignores .gitignore rules', async t => {
  const root = await fixture(t), tool = createLsToolDefinition(root);
  await mkdir(join(root, 'folder'));
  await writeFile(join(root, 'folder', 'nested.txt'), '');
  await writeFile(join(root, '.gitignore'), 'z-last.txt\n');
  await writeFile(join(root, 'z-last.txt'), '');
  await writeFile(join(root, 'A-first.txt'), '');
  const output = text(await invoke(tool, {}));
  assert.ok(output.includes('z-last.txt'));
  assert.ok(output.indexOf('A-first.txt') < output.indexOf('z-last.txt'));
  assert.ok(!output.includes('nested.txt'));
  assert.match(output, /folder\//);
  await assert.rejects(invoke(tool, { path: 'A-first.txt' }), /Not a directory/);
  await assert.rejects(invoke(tool, { path: 'absent' }), /Path not found/);
});

test('find only reports truncation when a custom glob returns more than the requested limit', async t => {
  const root = await fixture(t);
  const tool = createFindToolDefinition(root, { operations: {
    exists: async () => true,
    glob: async () => ['first.txt', 'second.txt', 'third.txt'],
  } });
  const output = await invoke(tool, { pattern: '*.txt', limit: 1 });
  assert.equal(text(output), 'first.txt\n\n[1 results limit reached]');
  assert.equal(output.details.resultLimitReached, 1);
  const exact = await invoke(tool, { pattern: '*.txt', limit: 3 });
  assert.equal(text(exact), 'first.txt\nsecond.txt\nthird.txt');
  assert.equal(exact.details, undefined);
});
