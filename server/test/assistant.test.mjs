import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

const until = async (read, predicate, label) => {
  for (let n = 0; n < 1000; n++) {
    const value = await read();
    if (predicate(value)) return value;
    await delay(20);
  }
  throw Error("Timed out: " + label + ": " + JSON.stringify(await read(),(key,value)=>key==='model_catalog'?undefined:value));
};

test(
  "persistent assistant: independent coordinator, durable events, grants and backup",
  { timeout: 120000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "zelos-assistant-")),
      directory = join(root, "source"),
      requests = [];
    let releaseBackground = () => {},
      backgroundReached = false;
    let releaseMain = () => {},
      mainReached = false;
    let holdRestart = true, restartReached = false, releaseRestart = () => {};
    const remote = createServer(async (req, res) => {
      let raw = "";
      for await (const part of req) raw += part;
      const body = JSON.parse(raw);
      if (answerTitleRequest(body, res)) return;
      const coordinator = body.tools?.some(
          (tool) => tool.function?.name === "start_background_task",
        );
      requests.push({ body, coordinator });
      const last = body.messages
          .filter(
            (message) =>
              !JSON.stringify(message.content).includes(
                "[ZELOS_TASK_CHECKPOINT]",
              ),
          )
          .at(-1),
        content =
          typeof last?.content === "string"
            ? last.content
            : JSON.stringify(last?.content);
      let text = "FOLLOWUP_ACK",
        tool;
      if (!coordinator && JSON.stringify(body.messages).includes('RESTART_SAFE_WORK')) {
        restartReached=true;
        if(holdRestart)await new Promise(resolve=>{releaseRestart=resolve;});
        text='RESTART_WORK_COMPLETED';
      } else if (
        coordinator &&
        last?.role !== "tool" &&
        content?.includes("DELEGATE_ONE")
      ) {
        tool = { index: 0, id: "call_initial_state", type: "function",
          function: { name: "get_task_state", arguments: "{}" } };
      } else if (coordinator && last?.role === "tool" && content?.includes('"inputTotal"')) {
        tool = {
          index: 0,
          id: "call_background_one",
          type: "function",
          function: {
            name: "start_background_task",
            arguments: JSON.stringify({
              title: "Independent research",
              prompt: "BACKGROUND_GATE_ONE: produce a factual response",
              readOnly: true,
            }),
          },
        };
      } else if (
        !coordinator &&
        JSON.stringify(body.messages).includes("BACKGROUND_GATE_ONE")
      ) {
        backgroundReached = true;
        if(!JSON.stringify(body.messages).includes('ADDED_REQUIREMENT'))await new Promise((resolve) => {
          releaseBackground = resolve;
        });
        text = "BACKGROUND_VERIFIED_RESULT";
      } else if (coordinator && content?.includes("HOLD_MAIN")) {
        mainReached = true;
        await new Promise((resolve) => {
          releaseMain = resolve;
        });
      } else if (coordinator && content?.includes("task_result"))
        text = "REPORT_COMPLETED";
      else if (coordinator && last?.role === "tool" && content?.includes('"status":"queued"') && content?.includes('Independent research'))
        tool = {index:0,id:'call_background_plan',type:'function',function:{name:'update_plan',arguments:JSON.stringify({steps:[
          {id:'dispatch',title:'派发后台任务',status:'completed',evidence:'start_background_task returned the accepted task ID'},
          {id:'report',title:'收到后台结果后汇报',status:'pending'},
        ]})}};
      else if (coordinator && last?.role === 'tool' && content?.includes('"steps"') && content?.includes('收到后台结果后汇报'))
        tool = {index:0,id:'call_dispatch_verified',type:'function',function:{name:'finish_task',arguments:JSON.stringify({outcome:'completed',summary:'后台任务已派发，本轮答复结束；等待真实结果事件',checks:[{label:'派发已保存',passed:true,evidence:'start_background_task 返回真实任务 ID 和 queued 状态'}]})}};
      else if (coordinator && last?.role === "tool")
        text = "BACKGROUND_ACCEPTED";
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(
        "data: " +
          JSON.stringify({
            id: randomUUID(),
            object: "chat.completion.chunk",
            created: 1,
            model: "fixture",
            choices: [
              {
                index: 0,
                delta: tool
                  ? { role: "assistant", tool_calls: [tool] }
                  : { role: "assistant", content: text },
                finish_reason: tool ? "tool_calls" : "stop",
              },
            ],
            usage: {
              prompt_tokens: 20,
              completion_tokens: 8,
              total_tokens: 28,
            },
          }) +
          "\n\ndata: [DONE]\n\n",
      );
    });
    await new Promise((resolve) => remote.listen(0, "127.0.0.1", resolve));
    const databaseUrl = process.env.ASSISTANT_TEST_DATABASE_URL || "",
      restoredUrl = process.env.ASSISTANT_TEST_RESTORE_URL || "";
    Object.assign(process.env, {
      DATA_DIR: directory,
      DATABASE_URL: databaseUrl,
      NODE_ENV: "test",
      ALLOW_REGISTRATION: "true",
      PI_OFFLINE: "1",
      AGENT_MODEL: "fixture",
      AGENT_API_KEY: "assistant-fixture-key",
      AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`,
      AGENT_CONCURRENCY: "1",
    });
    const { createApp } = await import("../dist/app.js"),
      { Database } = await import("../dist/database.js"),
      { AssistantStore } = await import("../dist/assistant-store.js"),
      { AssistantController } = await import("../dist/assistant.js"),
      { TasksService } = await import("../dist/tasks.js"),
      { AuthService } = await import("../dist/auth.js");
    const { enqueueExtensionInput } =
      await import("../dist/extension-inputs.js");
    let app = await createApp(true),
      http = app.getHttpAdapter().getInstance(),
      db = app.get(Database),
      store = app.get(AssistantStore),
      tasks = app.get(TasksService),
      cookie;
    const api = async (method, path, payload, token = cookie) => {
      const response = await http.inject({
        method,
        url: "/api" + path,
        payload,
        headers: token ? { cookie: token } : {},
      });
      return {
        status: response.statusCode,
        data: response.json(),
        cookie: response.cookies
          .map((item) => item.name + "=" + item.value)
          .join("; "),
      };
    };
    const registered = await api("POST", "/auth/register", {
      email: "assistant@fixture.test",
      name: "Assistant",
      password: randomUUID(),
    });
    cookie = registered.cookie;
    const owner = registered.data.id;
    const other = await api("POST", "/auth/register", {
      email: "other-assistant@fixture.test",
      name: "Other",
      password: randomUUID(),
    });
    let assistant, child;
    try {
      await t.test(
        "concurrent initialization has a stable identity and stays out of ordinary history",
        async () => {
          assert.equal((await api("GET", "/assistant")).data, null);
          const initialized = await Promise.all(
            Array.from({ length: 6 }, () =>
              api("POST", "/assistant/initialize", {}),
            ),
          );
          assert.ok(
            initialized.every((value) => value.status === 201),
            JSON.stringify(initialized),
          );
          assistant = initialized[0].data;
          assert.equal(
            new Set(initialized.map((value) => value.data.main_task_id)).size,
            1,
          );
          assert.equal(
            (
              await db.one(
                "SELECT count(*)::int AS n FROM assistants WHERE owner_id=$1",
                [owner],
              )
            ).n,
            1,
          );
          const main = await db.one("SELECT * FROM tasks WHERE id=$1", [
            assistant.main_task_id,
          ]);
          assert.equal(main.workspace_id, null);
          assert.equal(main.status, "completed");
          assert.ok(
            !(await api("GET", "/tasks")).data.some(
              (task) => task.id === main.id,
            ),
          );
          assert.equal((await api("DELETE", "/tasks/" + main.id)).status, 409);
          assert.equal(
            (await api("PATCH", "/tasks/" + main.id, { archived: true }))
              .status,
            409,
          );
          assert.equal(
            (await api("GET", "/tasks/" + main.id, undefined, other.cookie))
              .status,
            404,
          );
          assert.equal(
            (await api("GET", "/assistant", undefined, other.cookie)).data,
            null,
          );
        },
      );
      await t.test(
        "a long background run does not block the main conversation even with one worker",
        async () => {
          const input = {
            prompt: "DELEGATE_ONE",
            idempotencyKey: randomUUID(),
          };
          const first = await api("POST", "/assistant/messages", input);
          assert.equal(first.status, 201, JSON.stringify(first.data));
          const retry = await api("POST", "/assistant/messages", input);
          assert.equal(retry.data.taskId, assistant.main_task_id);
          assert.equal(
            (
              await api("POST", "/assistant/messages", {
                ...input,
                prompt: "CONFLICT",
              })
            ).status,
            409,
          );
          await until(
            async () => ({
              reached: backgroundReached,
              tasks: await db.rows(
                "SELECT title,status,error FROM tasks WHERE assistant_id=$1",
                [assistant.id],
              ),
              requests: requests.map((request) => ({
                coordinator: request.coordinator,
                tools: request.body.tools?.map((tool) => tool.function.name),
                last: request.body.messages.at(-1),
              })),
            }),
            (value) => value.reached,
            "background starts",
          );
          const main = await until(
            () =>
              db.one("SELECT * FROM tasks WHERE id=$1", [
                assistant.main_task_id,
              ]),
            (row) => row.status === "completed",
            "initial coordinator completes",
          );
          assert.equal(main.output, "BACKGROUND_ACCEPTED");
          assert.equal(main.agent_state.steps.find(step => step.id === 'report')?.status, 'pending',
            'the main response may settle while background work remains honestly pending');
          const initial = requests.find(request => request.coordinator && JSON.stringify(request.body.messages).includes('DELEGATE_ONE'));
          const checkpointMessage = initial.body.messages.find(message => JSON.stringify(message.content).includes('[ZELOS_TASK_CHECKPOINT]'));
          assert.ok(checkpointMessage, 'first provider request includes an authoritative checkpoint');
          const checkpointText = typeof checkpointMessage.content === 'string' ? checkpointMessage.content : checkpointMessage.content.map(part => part.text || '').join('\n');
          const checkpoint = JSON.parse(checkpointText.slice(checkpointText.indexOf('\n') + 1));
          assert.equal(checkpoint.inputs.find(item => item.key === input.idempotencyKey)?.delivered, true,
            'a consumed initial instruction must not be labelled pending in the first provider request');
          const stateReply = requests.flatMap(request => request.body.messages).find(message => message.role === 'tool' && message.content?.includes('"inputTotal"'));
          const stateInput = JSON.parse(stateReply.content).inputs.find(item => item.key === input.idempotencyKey);
          assert.equal(stateInput.delivered, true, 'get_task_state agrees before the first tool turn settles');
          assert.equal(stateInput.notice, undefined);
          child = await db.one(
            "SELECT * FROM tasks WHERE assistant_id=$1 AND kind='assistant_background'",
            [assistant.id],
          );
          assert.equal(child.workspace_id, null);
          assert.equal(child.parent_task_id, null);
          assert.equal(child.permission_mode, "plan");
          assert.equal(child.status, "running");
          const second = await api("POST", "/assistant/messages", {
            prompt: "SECOND_INDEPENDENT_REQUEST",
            idempotencyKey: randomUUID(),
          });
          assert.equal(second.status, 201, JSON.stringify(second.data));
          await until(
            () => db.one("SELECT * FROM tasks WHERE id=$1", [main.id]),
            (row) =>
              row.status === "completed" && row.output === "FOLLOWUP_ACK",
            "main responds while background runs",
          );
          assert.equal(
            (await db.one("SELECT status FROM tasks WHERE id=$1", [child.id]))
              .status,
            "running",
          );
          const directive=await store.controlTask(await db.one('SELECT * FROM tasks WHERE id=$1',[main.id]),'test:steer',{
            action:'steer',taskId:child.id,prompt:'ADDED_REQUIREMENT: include supporting evidence',mode:'steer',version:1,
          });
          assert.equal(directive.version,2);
          assert.equal(await tasks.dispatchAssistantInput(child.id),true);
          assert.equal(
            (
              await db.one(
                "SELECT count(*)::int AS n FROM messages WHERE task_id=$1 AND role='user' AND content='DELEGATE_ONE'",
                [main.id],
              )
            ).n,
            1,
          );
          const allowed = new Set([
            "read",
            "read_file",
            "ask_user",
            "get_task_state",
            "update_plan",
            "finish_task",
            "suggest_memory",
            "start_background_task",
            "list_background_tasks",
            "get_background_task",
            "schedule_wakeup",
            "list_assistant_work",
            "save_responsibility",
            "schedule_followup",
            "cancel_followup",
            "save_work_note",
            "steer_background_task",
            "stop_background_task",
            "checkpoint_context",
          ]);
          for (const request of requests.filter((value) => value.coordinator))
            for (const tool of request.body.tools || [])
              assert.ok(allowed.has(tool.function.name), tool.function.name);
        },
      );
      await t.test('coordinator reads registered background artifacts with versioning, pagination and ownership checks', async()=>{
        const {FilesService}=await import('../dist/files.js');
        const {assistantTools}=await import('../dist/assistant-tools.js');
        const {documentSlice}=await import('../dist/documents.js');
        const files=app.get(FilesService);
        await files.put(owner,'orders.csv',Buffer.from('old'),{taskId:child.id,kind:'artifact',relativePath:'orders.csv'});
        const latest=await files.put(owner,'orders.csv',Buffer.from('订单,金额\nA,200\n合计,590\n'),{taskId:child.id,kind:'artifact',relativePath:'orders.csv'});
        const main=await db.one('SELECT * FROM tasks WHERE id=$1',[assistant.main_task_id]);
        let reads=0;
        const tool=assistantTools(store,main,undefined,async(id,offset)=>{reads++;return documentSlice(await files.content(owner,id),offset);}).find(tool=>tool.name==='get_background_task');
        const call=async args=>JSON.parse((await tool.execute('inspect',args)).content[0].text);
        const result=await call({taskId:child.id});
        assert.deepEqual(result.files.map(file=>file.id),[latest.id]);
        assert.equal(result.files[0].version,2);
        assert.equal(result.files[0].downloadUrl,`/api/files/${latest.id}/download`);
        assert.equal(result.files[0].previewUrl,`#/task/${child.id}?file=${latest.id}`);
        assert.equal(result.files[0].path,undefined,'host paths are not exposed');
        const read=await call({taskId:child.id,fileId:latest.id});
        assert.match(read.document.content,/合计,590/);
        assert.equal(read.document.nextOffset,null);
        assert.equal((await call({taskId:child.id,fileId:latest.id,offset:3})).document.content,read.document.content.slice(3));
        assert.equal(reads,2);
        assert.equal((await call({taskId:child.id,filesOffset:1})).files.length,0);
        const foreign=await files.put(other.data.id,'private.txt',Buffer.from('private'));
        await assert.rejects(call({taskId:child.id,fileId:foreign.id}),/不存在/);
        await assert.rejects(store.backgroundTask(other.data.id,child.id),/不存在/);
        await assert.rejects(call({taskId:main.id}),/不存在/);
        assert.equal(reads,2,'invalid ownership never invokes content extraction');
      });
      await t.test(
        "last-client logout preserves accepted work and result delivery is durable and unique",
        async () => {
          assert.equal((await api("POST", "/auth/logout", {})).status, 201);
          assert.equal((await store.get(owner)).state, "active");
          releaseBackground();
          await until(
            () => db.one("SELECT * FROM tasks WHERE id=$1", [child.id]),
            (row) => row.status === "completed",
            "background completes without client",
          );
          const main = await until(
            () =>
              db.one("SELECT * FROM tasks WHERE id=$1", [
                assistant.main_task_id,
              ]),
            (row) =>
              row.status === "completed" && row.output.includes("REPORT_COMPLETED"),
            "background result wakes main",
          );
          assert.equal(
            (
              await db.one(
                "SELECT count(*)::int AS n FROM assistant_events WHERE task_id=$1 AND kind='task_result'",
                [child.id],
              )
            ).n,
            1,
          );
          assert.ok(requests.some(request=>!request.coordinator&&JSON.stringify(request.body.messages).includes('ADDED_REQUIREMENT')),'native steering reaches the next provider turn');
          await store.tick();
          await store.tick();
          assert.equal(
            (
              await db.one(
                "SELECT count(*)::int AS n FROM messages WHERE task_id=$1 AND content='REPORT_COMPLETED'",
                [main.id],
              )
            ).n,
            1,
          );
          const transcript = await readFile(main.session_path, "utf8");
          assert.match(transcript, /BACKGROUND_VERIFIED_RESULT/);
          await enqueueExtensionInput(db, owner, child.id, {
            kind: "custom",
            content: {
              customType: "check",
              content: "AUTHORIZED_WITHOUT_COOKIE",
              display: false,
            },
            options: { triggerTurn: true },
          });
          await tasks.cancel(owner, child.id);
        },
      );
      await t.test(
        "reused provider call IDs create distinct requested jobs; stopping the answer leaves background work intact",
        async () => {
          await store.message(owner, {
            prompt: "DELEGATE_ONE",
            idempotencyKey: randomUUID(),
          });
          const second = await until(
            () =>
              db.one(
                "SELECT * FROM tasks WHERE assistant_id=$1 AND kind='assistant_background' AND id<>$2 ORDER BY created DESC LIMIT 1",
                [assistant.id, child.id],
              ),
            (row) => row?.status === "running",
            "second background task",
          );
          await until(
            () =>
              db.one("SELECT status FROM tasks WHERE id=$1", [
                assistant.main_task_id,
              ]),
            (row) => row.status === "completed",
            "second delegation accepted",
          );
          assert.notEqual(second.id, child.id);
          assert.equal(
            (await tasks.list(owner)).some((task) => task.assistant_id),
            false,
            "assistant work stays in its activity list",
          );
          await store.message(owner, {
            prompt: "HOLD_MAIN",
            idempotencyKey: randomUUID(),
          });
          await until(
            () => Promise.resolve(mainReached),
            Boolean,
            "coordinator enters a response",
          );
          await tasks.cancel(owner, assistant.main_task_id);
          await until(
            () =>
              db.one("SELECT status FROM tasks WHERE id=$1", [
                assistant.main_task_id,
              ]),
            (row) => row.status === "cancelled",
            "current answer stops",
          );
          assert.equal(
            (await db.one("SELECT status FROM tasks WHERE id=$1", [second.id]))
              .status,
            "running",
          );
          releaseMain();
          releaseBackground();
          await until(
            () => db.one("SELECT status FROM tasks WHERE id=$1", [second.id]),
            (row) => row.status === "completed",
            "independent work completes after main stop",
          );
          await store.tick();
          assert.equal(
            (
              await db.one("SELECT status FROM tasks WHERE id=$1", [
                assistant.main_task_id,
              ])
            ).status,
            "cancelled",
            "old events do not revive a stopped answer",
          );
        },
      );
      // Remaining transactional tests control the dispatcher to inject failures
      // at durable boundaries, without racing the wall-clock polling interval.
      await t.test('a real Pi background conversation resumes after backend restart and reports once',async()=>{
        await until(()=>db.one('SELECT * FROM tasks WHERE id=$1',[assistant.main_task_id]),row=>row.status!=='running','main stops before restart fixture');
        await db.query("UPDATE tasks SET status='running',stop_requested_at=NULL WHERE id=$1",[assistant.main_task_id]);
        const parent=await db.one('SELECT * FROM tasks WHERE id=$1',[assistant.main_task_id]);
        const work=await store.startTask(parent,'restart-fixture',{title:'Restart research',prompt:'RESTART_SAFE_WORK',readOnly:true});
        await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[assistant.main_task_id]);
        await until(()=>Promise.resolve(restartReached),Boolean,'background provider begins');
        const before=await db.one('SELECT * FROM tasks WHERE id=$1',[work.id]);
        assert.ok(before.session_path);
        await app.close();app=undefined;
        holdRestart=false;releaseRestart();
        app=await createApp(true);http=app.getHttpAdapter().getInstance();db=app.get(Database);store=app.get(AssistantStore);tasks=app.get(TasksService);
        const completed=await until(()=>db.one('SELECT * FROM tasks WHERE id=$1',[work.id]),row=>row.status==='completed','background recovered');
        assert.equal(completed.output,'RESTART_WORK_COMPLETED');assert.equal(completed.session_path,before.session_path);
        assert.equal(completed.execution_epoch,2);
        assert.equal((await db.one("SELECT count(*)::int AS n FROM task_attempts WHERE task_id=$1",[work.id])).n,2);
        // Other accepted task events may be drained in this same native run.
        // Assert this task's durable event and transcript delivery exactly once,
        // rather than assuming its response is the run's entire output string.
        const results=await db.rows("SELECT id FROM assistant_events WHERE task_id=$1 AND payload->>'status'='completed'",[work.id]);assert.equal(results.length,1);
        await until(()=>db.one(`SELECT e.data FROM events e WHERE e.task_id=$1 AND e.type='agent_input'
          AND strpos(e.data->>'prompt',$2)>0 AND EXISTS (SELECT 1 FROM events receipt WHERE receipt.task_id=e.task_id
          AND receipt.type='input_delivered' AND receipt.data->>'key'=e.data->>'key')`,[assistant.main_task_id,results[0].id]),Boolean,'this recovered result persisted in the native conversation');
        const reported=await until(()=>db.one('SELECT * FROM tasks WHERE id=$1',[assistant.main_task_id]),row=>row.status==='completed'&&row.output.includes('REPORT_COMPLETED'),'recovered result delivered');
        const inputs=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='agent_input' AND strpos(data->>'prompt',$2)>0",[assistant.main_task_id,results[0].id]);assert.equal(inputs.length,1);
        const entries=(await readFile(reported.session_path,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
        assert.equal(entries.filter(entry=>entry.type==='custom_message'&&entry.customType==='assistant-event'&&JSON.stringify(entry.content).includes(results[0].id)).length,1);
      });
      clearInterval(tasks.timer);
      clearInterval(app.get(AssistantController).timer);
      await t.test(
        "dispatch retry returns the same task; plan authority cannot become write authority",
        async () => {
          await db.query(
            "UPDATE tasks SET status='running',permission_mode='plan' WHERE id=$1",
            [assistant.main_task_id],
          );
          const main = await db.one("SELECT * FROM tasks WHERE id=$1", [
            assistant.main_task_id,
          ]);
          const spec = {
            title: "Retry fixture",
            prompt: "Read the available material",
            readOnly: false,
          };
          const [first, second] = await Promise.all([
            store.startTask(main, "crashed-before-tool-result", spec),
            store.startTask(main, "crashed-before-tool-result", spec),
          ]);
          assert.equal(first.id, second.id);
          assert.equal(
            (
              await db.one("SELECT permission_mode FROM tasks WHERE id=$1", [
                first.id,
              ])
            ).permission_mode,
            "plan",
          );
          await assert.rejects(
            store.startTask(main, "crashed-before-tool-result", {
              ...spec,
              prompt: "conflicting retry",
            }),
            /标识/,
          );
          await assert.rejects(
            store.wakeup(main, "forbidden-plan-wake", {
              at: new Date(Date.now() + 60000).toISOString(),
              reason: "no authority",
            }),
            /计划模式/,
          );
          await db.query(
            "UPDATE tasks SET status='completed',permission_mode='default' WHERE id=$1",
            [main.id],
          );
          await tasks.cancel(owner, first.id);
        },
      );
      await t.test(
        "one-time wakeup, cancellation, stale versions and pause have explicit scope",
        async () => {
          const main = await db.one("SELECT * FROM tasks WHERE id=$1", [
            assistant.main_task_id,
          ]);
          const at = new Date(Date.now() + 60000).toISOString(),
            wake = await store.wakeup(main, "wake-1", {
              at,
              reason: "Follow up once",
            });
          assert.equal(
            (
              await store.wakeup(main, "wake-1", {
                at,
                reason: "Follow up once",
              })
            ).id,
            wake.id,
          );
          await assert.rejects(
            store.cancelWakeup(other.data.id, wake.id),
            /不存在/,
          );
          await db.query(
            "UPDATE assistant_wakeups SET due_at=now() WHERE id=$1",
            [wake.id],
          );
          await store.cancelWakeup(owner, wake.id);
          await store.tick();
          assert.equal(
            (
              await db.one(
                "SELECT count(*)::int AS n FROM assistant_events WHERE source_key=$1",
                ["wake:" + wake.id],
              )
            ).n,
            0,
          );
          const second = await store.wakeup(main, "wake-2", {
            at,
            reason: "Survives restart",
          });
          const state = await store.get(owner);
          await app
            .get(AssistantController)
            .changeState(owner, "paused", state.version);
          await db.query(
            "UPDATE assistant_wakeups SET due_at=now() WHERE id=$1",
            [second.id],
          );
          await store.tick();
          assert.equal(
            (
              await db.one("SELECT state FROM assistant_wakeups WHERE id=$1", [
                second.id,
              ])
            ).state,
            "scheduled",
          );
          await assert.rejects(
            app
              .get(AssistantController)
              .changeState(owner, "active", state.version),
            /状态已变化/,
          );
          await app
            .get(AssistantController)
            .changeState(owner, "active", (await store.get(owner)).version);
          await store.tick();
          await store.tick();
          assert.equal(
            (
              await db.one(
                "SELECT count(*)::int AS n FROM assistant_events WHERE source_key=$1",
                ["wake:" + second.id],
              )
            ).n,
            1,
          );
          await assert.rejects(
            store.cancelWakeup(owner, second.id),
            /已经开始/,
          );
        },
      );
      await t.test(
        "security revocation blocks tools and clears permission grants without reviving old tasks",
        async () => {
          await db.query(
            "INSERT INTO task_tool_permissions(task_id,name,digest,allowed) VALUES($1,'bash','always:fixture',true)",
            [assistant.main_task_id],
          );
          await app.get(AuthService).revoke(owner);
          const revoked = await store.get(owner);
          assert.equal(revoked.state, "disabled");
          assert.equal(revoked.authorization_version, 2);
          await assert.rejects(store.assertActive(db, child), /授权已撤销/);
          assert.equal(
            (
              await db.one(
                "SELECT count(*)::int AS n FROM task_tool_permissions WHERE task_id=$1",
                [assistant.main_task_id],
              )
            ).n,
            0,
          );
          await app.get(AssistantController).changeState(owner, "active");
          assert.equal(
            (
              await db.one("SELECT permission_mode FROM tasks WHERE id=$1", [
                assistant.main_task_id,
              ])
            ).permission_mode,
            "default",
          );
          await assert.rejects(store.assertActive(db, child), /授权已撤销/);
          const { pendingInputSql } =
            await import("../dist/agent-input-state.js");
          assert.equal(
            (await db.rows(pendingInputSql, [assistant.main_task_id])).length,
            0,
            "old inputs cannot revive after grant re-enablement",
          );
        },
      );
      await t.test(
        "activity cursor follows creation time rather than random UUID order",
        async () => {
          for (let i = 0; i < 25; i++)
            await db.query(
              "INSERT INTO tasks(id,owner_id,title,prompt,status,kind,assistant_id,assistant_version,created) VALUES($1,$2,$3,'','completed','assistant_background',$4,2,$5)",
              [
                randomUUID(),
                owner,
                "History " + i,
                assistant.id,
                new Date(1700000000000 + i * 1000),
              ],
            );
          const first = await store.activity(owner),
            second = await store.activity(owner, first.next);
          assert.equal(first.items.length, 20);
          assert.ok(second.items.length > 0);
          assert.equal(
            new Set([...first.items, ...second.items].map((item) => item.id))
              .size,
            first.items.length + second.items.length,
          );
          const times = [...first.items, ...second.items].map((item) =>
            new Date(item.created).getTime(),
          );
          assert.deepEqual(
            times,
            [...times].sort((a, b) => b - a),
          );
        },
      );
      await t.test(
        "password changes revoke assistant authority in the same transaction, before runtime callbacks",
        async () => {
          const auth = app.get(AuthService),
            password = randomUUID();
          const account = await auth.register(
            "atomic-grant@fixture.test",
            password,
            "Atomic grant",
          );
          await store.initialize(account.id);
          const original = (
            await db.one("SELECT password_hash FROM users WHERE id=$1", [
              account.id,
            ])
          ).password_hash;
          const transaction = db.transaction.bind(db);
          let checked = false;
          db.transaction = (operation) =>
            transaction(async (tx) => {
              const result = await operation(tx);
              const current = (
                await tx.query("SELECT password_hash FROM users WHERE id=$1", [
                  account.id,
                ])
              ).rows[0];
              if (!checked && current.password_hash !== original) {
                assert.equal(
                  (
                    await tx.query(
                      "SELECT state FROM assistants WHERE owner_id=$1",
                      [account.id],
                    )
                  ).rows[0].state,
                  "disabled",
                );
                checked = true;
              }
              return result;
            });
          try {
            await auth.changePassword(account, password, randomUUID(), {
              setCookie() {},
            });
            assert.equal(checked, true);
          } finally {
            db.transaction = transaction;
          }
        },
      );
      await t.test(
        "backup round-trip preserves main identity and restores assistant paused",
        async () => {
          const r=await store.work.save(owner,randomUUID(),{title:'Backup responsibility',goal:'Keep verified records',criteria:'Restore all records'});
          const message=(await db.rows("SELECT id FROM messages WHERE task_id=$1 ORDER BY created LIMIT 1",[assistant.main_task_id]))[0];
          const memory=(await store.work.list(owner)).memoryVersion;
          await store.work.note(owner,randomUUID(),{key:'backup/note',kind:'fact',content:'Durable sourced note',memoryVersion:memory,responsibilityId:r.id,sourceTaskId:assistant.main_task_id,sourceMessageId:message?.id});
          await store.work.followup(owner,randomUUID(),{responsibilityId:r.id,responsibilityVersion:1,reason:'Backup followup',timing:{frequency:'每天',time:'09:00',timezone:'Asia/Shanghai'}});
          const cancelled=await store.work.followup(owner,randomUUID(),{responsibilityId:r.id,responsibilityVersion:1,reason:'Cancelled before backup',timing:{frequency:'每天',time:'10:00',timezone:'Asia/Shanghai'}});
          await store.work.cancel(owner,randomUUID(),{id:cancelled.id,kind:'periodic'});
          const trigger=randomUUID(),triggerTask=randomUUID(),creationKey=randomUUID();
          await db.query("INSERT INTO assistant_events(id,assistant_id,source_key,kind,payload,authorization_version,state) VALUES($1,$2,$1,'followup','{}',1,'delivered')",[trigger,assistant.id]);
          await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,kind,assistant_id,trigger_event_id) VALUES($1,$2,'Backup trigger reference','','completed','assistant_background',$3,$4)",[triggerTask,owner,assistant.id,trigger]);
          const {AssistantSubscriptions}=await import('../dist/assistant-subscriptions.js');
          const subscription=await app.get(AssistantSubscriptions).create(owner,{name:'Backup source',responsibilityId:r.id,responsibilityVersion:r.version,idempotencyKey:creationKey});
          await db.query("INSERT INTO assistant_browsers(assistant_id,mode,lease_id) VALUES($1,'human',$2)",[assistant.id,randomUUID()]);
          await app.close();
          app = undefined;
          const { createBackup, restoreBackup } =
            await import("../dist/backup.js");
          const archive = await createBackup(
            directory,
            databaseUrl,
            "Assistant-backup-passphrase-2026",
          );
          process.env.DATA_DIR = join(root, "restored");
          process.env.DATABASE_URL = restoredUrl;
          await restoreBackup(
            archive,
            "Assistant-backup-passphrase-2026",
            process.env.DATA_DIR,
            restoredUrl,
          );
          app = await createApp(true);
          db = app.get(Database);
          store = app.get(AssistantStore);
          const restored = await store.get(owner);
          assert.equal(restored.main_task_id, assistant.main_task_id);
          assert.equal(restored.state, "paused");
          assert.equal((await store.initialize(owner)).id, assistant.id);
          assert.deepEqual(await store.tick(), []);
          const work=await store.work.list(owner);assert.equal(work.responsibilities[0].id,r.id);assert.equal(work.notes[0].content,'Durable sourced note');assert.equal(work.followups.length,0);
          const browser=await db.one('SELECT * FROM assistant_browsers WHERE assistant_id=$1',[assistant.id]);assert.equal(browser.mode,'human');assert.equal(browser.lease_id,null);
          assert.equal((await db.one('SELECT trigger_event_id FROM tasks WHERE id=$1',[triggerTask])).trigger_event_id,trigger);
          assert.ok((await db.one('SELECT cancelled_at FROM assistant_followups WHERE id=$1',[cancelled.id])).cancelled_at);
          const source=await db.one('SELECT * FROM assistant_subscriptions WHERE id=$1',[subscription.id]);
          assert.equal(source.creation_key,creationKey);assert.ok(source.creation_digest);assert.equal(source.enabled,false);
        },
      );
    } finally {
      releaseMain();
      releaseRestart();
      releaseBackground();
      await app?.close();
      remote.closeAllConnections();
      await new Promise((resolve) => remote.close(resolve));
      await rm(root, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 100,
      });
    }
  },
);
