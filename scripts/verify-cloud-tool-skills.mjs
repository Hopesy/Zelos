// Invoked by verify-cloud-long-task.mjs --live-current-model --tool-skills.
// Uses the real saved model and runtime, an isolated account, a fixture skill and
// MCP server, and live public web access. Never installs in the user's account.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { McpService } from '../apps/server/dist/mcp.js';
import { taskWorkspaceRoot } from '../apps/server/dist/workspace-catalog.js';
import { readNativeContext } from '../apps/server/dist/agent-context-native.js';

const textFile = (path, text) => ({ path, data: Buffer.from(text).toString('base64') });
const text = message => typeof message.content === 'string' ? message.content :
  (message.content || []).filter(part => part.type === 'text').map(part => part.text).join('\n');

export async function verifyCloudToolSkills(h) {
  const { api, owner, report, home, reportDir, save, waitTask, snapshot, window, retention } = h;
  const phase = name => { const value = { name, started: new Date().toISOString() }; report.phases.push(value); return value; };
  const fixture = h.fixture('tools', 6), markers = [randomUUID(), randomUUID()];
  const skillFiles = revision => [
    textFile('SKILL.md', `---\nname: ledger-audit\ndescription: Audit large financial text attachments using native tools, maintain checkpoints, and verify records with a bundled script.\n---\n` +
      `Before auditing, read references/核验 规则.md. Always use native read for all input lines, following pagination. ` +
      `Use ls and find to locate files, grep to check AUDIT_RECORD positions (not as a replacement for full reads). ` +
      `After writing tools-result.json, read it, use edit to change revision from 1 to 2, and read it again. ` +
      `Run scripts/verify.py with bash (python script_path /work/tools-result.json), using the actual skill directory, never copying or replacing the script. ` +
      `Save its JSON stdout unmodified to skill-receipt.json, read it, present the results and finish_task. ` +
      `During followups preserve record data; follow the requested revision instead of resetting it.\n`),
    textFile('references/核验 规则.md', `Skill release ${revision}.\nReference marker: ${markers[revision - 1]}\n` +
      `Amounts must stay integer cents. Keep correlationKey and every id/token/cents. ` +
      `Read all 1000 lines of each data attachment; include the tail record. Only verify scripts may parse the generated result, never source attachments.\n`),
    textFile('scripts/verify.py', `import json,sys,hashlib\nfrom pathlib import Path\np=Path(sys.argv[1])\nb=p.read_bytes()\nv=json.loads(b)\n` +
      `assert v['unit']=='cents'\nassert all(type(r['cents']) is int for r in v['records'])\n` +
      `assert len({r['id'] for r in v['records']})==len(v['records'])\nassert sum(r['cents'] for r in v['records'])==v['totalCents']\n` +
      `print(json.dumps(dict(skillRevision=${revision},marker=${JSON.stringify(markers[revision - 1])},platform=sys.platform,records=len(v['records']),totalCents=v['totalCents'],sha256=hashlib.sha256(b).hexdigest())))\n`),
  ];
  await api('POST', '/skill-packages', { name: 'ledger-audit', files: skillFiles(1) });
  const first = phase('skill-discovery-and-native-tools');
  const task = await api('POST', '/tasks', { permissionMode: 'full', idempotencyKey: randomUUID(), fileIds: await h.attach(fixture),
    prompt: h.prompt(fixture, 'tools').replace('最终只生成 tools-result.json 和 tools-checkpoint.md', '生成 tools-result.json、tools-checkpoint.md 和 skill-receipt.json') +
      '\n本次还要使用与你的文件审计任务匹配的已安装技能。先 read 技能 SKILL.md 及其参考规则，再开始工作。技能要求最终 revision=2，以此为准。必须实际调用 ls、find、grep、read、write、edit、bash；ls/find/grep 用于定位和复核，不代替逐段阅读全文。按技能运行随附脚本并保存回执。' });
  report.toolTaskId = task.id;
  const firstData = await waitTask(task.id, first);
  await h.verify(task.id, fixture, 'tools', 2);
  const sourceCoverage = first.readCoverage.filter(value => value.path.endsWith('.txt'));
  assert.equal(sourceCoverage.length, 6);
  assert.ok(sourceCoverage.every(value => value.complete), 'Every source line must reach the model');
  for (const name of ['ls', 'find', 'grep', 'read', 'write', 'edit', 'bash', 'finish_task'])
    assert.ok(firstData.results.some(result => result.name === name && !result.isError), `Successful real-model ${name} required`);
  assert.ok(firstData.calls.some(call => call.name === 'read' && call.arguments.path.endsWith('/SKILL.md')), 'Automatic skill discovery must load the body');
  assert.ok(firstData.calls.some(call => call.name === 'read' && call.arguments.path.endsWith('/references/核验 规则.md')), 'Reference must actually be read');
  assert.ok(firstData.calls.some(call => call.name === 'bash' && call.arguments.command.includes('/scripts/verify.py')), 'Bundled script must actually run');
  const originalTask = await h.getDb().one('SELECT * FROM tasks WHERE id=$1', [task.id]);
  const root = taskWorkspaceRoot(join(home, 'data'), originalTask);
  async function receipt(revision) {
    const value = JSON.parse(await readFile(join(root, 'skill-receipt.json'), 'utf8'));
    assert.equal(value.skillRevision, revision); assert.equal(value.marker, markers[revision - 1]);
    assert.equal(value.platform, 'linux'); assert.equal(value.records, fixture.records.length);
    assert.equal(value.totalCents, fixture.totalCents);
    assert.equal(value.sha256, createHash('sha256').update(await readFile(join(root, 'tools-result.json'))).digest('hex'));
    report.checks.push({ phase: report.phases.at(-1).name, skillRevision: revision, skillReceiptVerified: true, passed: true });
  }
  await receipt(1);
  const loaded = firstData.calls.find(call => call.name === 'read' && call.arguments.path.endsWith('/references/核验 规则.md'));
  const referencePath = join(root, loaded.arguments.path.replace(/^\/work\//, ''));
  const referenceBefore = await readFile(referencePath, 'utf8');
  first.finished = new Date().toISOString();
  await save();

  // Use the public context API and compare actual native entries, not UI text.
  const compact = phase('manual-compaction');
  const before = await readNativeContext(originalTask.session_path, window, retention);
  const detail = await api('GET', `/tasks/${task.id}/context`);
  assert.ok(detail.canCompact);
  await api('POST', `/tasks/${task.id}/context/compact`, { idempotencyKey: randomUUID(), version: detail.version,
    instructions: '保留审计原始约束、6 个附件的读取完成情况、所有成果路径、技能目录和脚本、correlationKey、金额单位、已完成的工具调用。' });
  let operation;
  for (let i = 0; i < 1200; i++) {
    operation = (await h.getDb().one('SELECT agent_state FROM tasks WHERE id=$1', [task.id])).agent_state.contextOperation;
    if (!['running', 'cancelling', 'prepared'].includes(operation?.status)) break;
    if (i % 10 === 0) console.log(JSON.stringify({ phase: compact.name, status: operation.status }));
    await delay(1500);
  }
  assert.equal(operation?.status, 'completed', operation?.error);
  const after = await readNativeContext(originalTask.session_path, window, retention);
  h.assertHistoryPreserved(before, after);
  assert.ok(after.estimate.tokens < before.estimate.tokens);
  Object.assign(compact, { before: before.estimate.tokens, after: after.estimate.tokens, originalEntriesPreserved: before.entries.length, finished: new Date().toISOString() });

  await api('POST', '/skill-packages', { name: 'ledger-audit', files: skillFiles(2) });
  assert.equal(await readFile(referencePath, 'utf8'), referenceBefore, 'Updating a skill cannot alter the old run snapshot');
  await h.restart();
  const second = phase('cold-resume-slash-skill-and-error-recovery');
  await api('POST', `/tasks/${task.id}/messages`, { permissionMode: 'full',
    prompt: '/skill:ledger-audit 继续原审计结果，不重读数据附件。技能已发布第 2 版，先读取本次技能目录里的参考规则。' +
      '这是可恢复工具错误的验收，请依次真实执行一次 read __expected_missing_fixture__.txt（预期文件不存在），一次 bash 命令 printf EXPECTED_EXIT_17; exit 17（预期失败），' +
      '然后正确地 read tools-result.json、用 edit 将 revision 从 2 改成 3、回读，按当前技能路径执行随附 scripts/verify.py 并更新 skill-receipt.json，再 read 回执、finish_task。' +
      '这两个指定错误是测试数据，不能虚构成功、不能因此停止后续工作，也不要对同一错误反复重试。其余记录和原始约束保持不变。' });
  const secondData = await waitTask(task.id, second);
  await h.verify(task.id, fixture, 'tools', 3);
  await receipt(2);
  assert.ok(secondData.rows.some(row => row.message?.role === 'user' && /<skill name="ledger-audit"/.test(text(row.message))), 'Native slash expansion must be persisted');
  const fresh = secondData.results.slice(firstData.results.length);
  assert.ok(fresh.some(result => result.name === 'read' && result.isError), 'Expected missing-file error must be visible');
  assert.ok(fresh.some(result => result.name === 'bash' && result.isError && /EXPECTED_EXIT_17/.test(result.text)), 'Expected shell failure must be visible');
  assert.ok(fresh.some(result => result.name === 'bash' && !result.isError && result.text.includes(markers[1])), 'New skill script must work after both errors');
  second.finished = new Date().toISOString();
  await save();

  // A real stdio MCP process runs in the isolated task's Linux workspace.
  const challenge = randomUUID();
  await mkdir(join(root, 'acceptance'), { recursive: true });
  await writeFile(join(root, 'acceptance', 'mcp.mjs'), `import {createInterface} from 'node:readline';\nimport {readFileSync} from 'node:fs';\n` +
    `const send=v=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...v})+'\\n');\ncreateInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;let result;` +
    `if(m.method==='initialize')result={protocolVersion:'2025-11-25',serverInfo:{name:'ledger-verifier',version:'1'},capabilities:{tools:{}}};` +
    `else if(m.method==='tools/list')result={tools:[{name:'verify_ledger',description:'Read and independently verify the generated tools-result.json in this cloud workspace.',inputSchema:{type:'object',properties:{challenge:{type:'string'}},required:['challenge'],additionalProperties:false}}]};` +
    `else if(m.method==='tools/call'){const v=JSON.parse(readFileSync('/work/tools-result.json','utf8'));result={content:[{type:'text',text:JSON.stringify({challenge:m.params.arguments.challenge,platform:process.platform,records:v.records.length,totalCents:v.records.reduce((n,r)=>n+r.cents,0),revision:v.revision,correlationKey:v.correlationKey})}]};}` +
    `else return send({id:m.id,error:{code:-32601,message:'Unknown method'}});send({id:m.id,result});});\n`);
  const mcp = h.getApp().get(McpService);
  let connection = await mcp.save(owner.id, { name: 'ledger-verifier', target: 'cloud', workspaceId: originalTask.workspace_id,
    connection: { transport: 'stdio', command: 'node', args: ['/work/acceptance/mcp.mjs'] } });
  connection = await mcp.probe(owner.id, connection.id, { version: connection.version });
  assert.equal(connection.error, null, connection.error);
  await mcp.enable(owner.id, connection.id, { version: connection.version, enabled: true });
  const network = phase('live-web-and-cloud-mcp');
  await api('POST', `/tasks/${task.id}/messages`, { permissionMode: 'full',
    prompt: `继续验收。用官方 MCP 的 tool_search 找 ledger-verifier 的 verify_ledger，通过 codemode 的 describeTool 查看参数，再调用实际工具，challenge=${challenge}。将实际回执 JSON 原样写入 mcp-receipt.json 并 read 核对。` +
      '再使用 web_search 搜索 Python 官方 json 文档（python json library documentation，域名 docs.python.org），' +
      'fetch_content 读取 https://docs.python.org/3/library/json.html ，get_search_content 用返回的 responseId 查找 JSONDecodeError。' +
      '把实际查到的来源 URL 和 JSONDecodeError 的含义写到 web-evidence.md 并 read 核对。网络失败可以改用其他公开官方页面重试一次，不能捏造查到的结果。' +
      '不要修改原审计 JSON，不创建其他后台任务，最后 finish_task。' });
  const networkData = await waitTask(task.id, network);
  verifyNetworkTools(networkData, secondData.results.length, challenge);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'mcp-receipt.json'), 'utf8')), {
    challenge, platform: 'linux', records: fixture.records.length, totalCents: fixture.totalCents, revision: 3, correlationKey: fixture.correlationKey,
  });
  assert.match(await readFile(join(root, 'web-evidence.md'), 'utf8'), /docs\.python\.org/);
  network.finished = new Date().toISOString();
  await save();

  await h.automaticBoundary(task, fixture, window, retention, 4, 'tools',
    '同时按本次 ledger-audit 技能第 2 版运行随附核验脚本，更新 skill-receipt.json 并回读；复用 ledger-verifier 再调用 verify_ledger 验证 revision=4。无需更新旧的检查点和计划，也不要重读附件；只完成这些核验，最后简短回复一行。');
  await receipt(2);
  const final = await snapshot(task.id, report.phases.at(-1));
  verifyPostCompactionMcp(final.results.slice(networkData.results.length));
  const counts = {};
  for (const result of final.results) { const row = counts[result.name] ||= { success: 0, error: 0 }; row[result.isError ? 'error' : 'success']++; }
  report.toolCoverage = counts;
  report.skillChecks = { autoDiscovery: true, slashExpansion: true, references: true, scriptExecution: true,
    immutableOldSnapshot: true, updatedVersionAfterRestart: true, afterAutomaticCompaction: true };
  await writeFile(join(reportDir, 'tool-coverage.json'), JSON.stringify({ tools: counts, skills: report.skillChecks }, null, 2));
  await save();
}

function verifyNetworkTools(data, offset, challenge) {
  const results = data.results.slice(offset), calls = data.calls.slice(offset);
  for (const name of ['tool_search', 'web_search', 'fetch_content', 'get_search_content'])
    assert.ok(results.some(result => result.name === name && !result.isError), `Successful real-model ${name} required`);
  const nativeMcp = name => name.startsWith('mcp__') && name.endsWith('__verify_ledger');
  assert.ok(calls.some(call => nativeMcp(call.name) || call.name === 'codemode' && /describeTool/.test(call.arguments.code)), 'Official MCP schema or direct typed tool required');
  assert.ok(results.some(result => (result.name === 'codemode' || nativeMcp(result.name)) && !result.isError && result.text.includes(challenge) && /linux/.test(result.text)), 'Actual official MCP result required');
}

function verifyPostCompactionMcp(results) {
  assert.ok(results.some(result => (result.name === 'codemode' || result.name.endsWith('__verify_ledger')) &&
    !result.isError && /"revision"\s*:\s*4/.test(result.text.replaceAll('\\', '')) && /linux/.test(result.text)),
  'MCP must actually read revision 4 after automatic compaction');
}

// Resume a completed tool phase after correcting an acceptance assertion. The
// original artifacts/transcript remain the evidence; source workloads are not
// silently rerun or synthetic tool receipts substituted.
export async function resumeCloudToolSkills(h) {
  const { priorReport, report, window, retention, snapshot, home, reportDir } = h;
  const task = await h.getDb().one('SELECT * FROM tasks WHERE id=$1 AND owner_id=$2', [report.toolTaskId, h.owner.id]);
  assert.ok(task && task.status === 'completed');
  const fixture = JSON.parse(await readFile(join(priorReport.reportDir, 'tools-verified-v3.json'), 'utf8'));
  const root = taskWorkspaceRoot(join(home, 'data'), task);
  const network = report.phases.find(value => value.name === 'live-web-and-cloud-mcp');
  assert.ok(network && network.status === 'completed');
  const data = await snapshot(task.id, network);
  const request = data.rows.filter(row => row.message?.role === 'user').map(row => text(row.message)).find(value => /challenge=[a-f\d-]{36}/.test(value));
  const challenge = request?.match(/challenge=([a-f\d-]{36})/)[1]; assert.ok(challenge);
  verifyNetworkTools(data, report.phases.find(value => value.name === 'cold-resume-slash-skill-and-error-recovery').tools, challenge);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'mcp-receipt.json'), 'utf8')), {
    challenge, platform: 'linux', records: fixture.records.length, totalCents: fixture.totalCents, revision: 3, correlationKey: fixture.correlationKey,
  });
  assert.match(await readFile(join(root, 'web-evidence.md'), 'utf8'), /docs\.python\.org/);
  network.finished = new Date().toISOString();
  network.acceptanceCorrection = 'Verify official MCP tool_search/codemode receipts rather than retired legacy mcp_list/mcp_call names';
  const oldReceipt = JSON.parse(await readFile(join(root, 'skill-receipt.json'), 'utf8'));
  await h.automaticBoundary(task, fixture, window, retention, 4, 'tools',
    '同时按本次 ledger-audit 技能第 2 版运行随附核验脚本，更新 skill-receipt.json 并回读；复用 ledger-verifier 再调用 verify_ledger 验证 revision=4。无需更新旧的检查点和计划，也不要重读附件；只完成这些核验，最后简短回复一行。');
  const receipt = JSON.parse(await readFile(join(root, 'skill-receipt.json'), 'utf8'));
  assert.deepEqual({ ...receipt, sha256: oldReceipt.sha256 }, oldReceipt);
  assert.equal(receipt.sha256, createHash('sha256').update(await readFile(join(root, 'tools-result.json'))).digest('hex'));
  const final = await snapshot(task.id, report.phases.at(-1)), counts = {};
  verifyPostCompactionMcp(final.results.slice(data.results.length));
  for (const result of final.results) { const row = counts[result.name] ||= { success: 0, error: 0 }; row[result.isError ? 'error' : 'success']++; }
  report.toolCoverage = counts;
  report.skillChecks = { autoDiscovery: true, slashExpansion: true, references: true, scriptExecution: true,
    immutableOldSnapshot: true, updatedVersionAfterRestart: true, afterAutomaticCompaction: true };
  await writeFile(join(reportDir, 'tool-coverage.json'), JSON.stringify({ tools: counts, skills: report.skillChecks }, null, 2));
  await h.save();
}
