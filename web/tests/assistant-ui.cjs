const { app, BrowserWindow } = require("electron");
const { readFileSync, mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path"),
  assert = require("node:assert/strict");
const output = join(__dirname, "../qa/assistant-2026-10-08");
mkdirSync(output, { recursive: true });
app.setPath("userData", join(__dirname, "../../desktop/.qa/assistant-profile"));
app.disableHardwareAcceleration();
app
  .whenReady()
  .then(async () => {
    const runtime = JSON.parse(readFileSync(process.argv[2], "utf8")),
      checks = [],
      errors = [];
    const win = new BrowserWindow({
      width: 1120,
      height: 860,
      show: false,
      webPreferences: {
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
      },
    });
    const evaluate = (source) => win.webContents.executeJavaScript(source);
    win.webContents.on("console-message", (event) => {
      if (event.level === "error") errors.push(event.message);
    });
    const wait = async (source) => {
      for (let i = 0; i < 400; i++) {
        if (await evaluate(`Boolean(${source})`)) return;
        await new Promise((done) => setTimeout(done, 60));
      }
      throw Error(
        "Timed out " +
          source +
          "\n" +
          (await evaluate("document.body.innerText")),
      );
    };
    const click = (selector) =>
      evaluate(
        `document.querySelector(${JSON.stringify(selector)}).click();void 0`,
      );
    const snapshot = async (name) => {
      await new Promise((done) => setTimeout(done, 200));
      writeFileSync(
        join(output, name + ".png"),
        (await win.webContents.capturePage()).toPNG(),
      );
    };
    await win.loadURL(runtime.fixtureUrl);
    await wait(
      "document.querySelector('.assistant-pending-work .agent-question')",
    );
    assert.equal(
      await evaluate(
        "document.querySelectorAll('.composer-footer [aria-label*=工作空间]').length",
      ),
      0,
    );
    assert.match(
      await evaluate("document.querySelector('.page-topbar').textContent"),
      /云端助手/,
    );
    await snapshot("main-with-inline-permission");
    checks.push(
      "Fixed main conversation opens with a shared inline approval and no workspace selector.",
    );
    await click('[aria-label="查看持续事项"]');
    await wait("document.querySelector('.assistant-work-popover')?.textContent.includes('持续跟进产品发布')");
    await snapshot('responsibilities');
    await evaluate("[...document.querySelectorAll('.assistant-work-popover nav button')].find(b=>b.textContent.includes('工作记录')).click();void 0");
    await wait("document.querySelector('.assistant-work-popover')?.textContent.includes('以官方发布记录')");
    await snapshot('work-notes');
    await click('[aria-label="遗忘记录：release/source"]');
    await wait("!document.querySelector('[aria-label=\"遗忘记录：release/source\"]')");
    await click('[aria-label="查看持续事项"]');
    await click('[aria-label="打开云端电脑"]');
    await wait("document.querySelector('.assistant-computer-dialog')");
    await snapshot('cloud-computer');
    await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));void 0");
    await wait("!document.querySelector('.assistant-computer-dialog')");
    checks.push('Persistent goals, sourced notes, forgetting, and the compact cloud computer panel are available.');
    await click('[aria-label="查看助手活动"]');
    await wait("document.querySelector('.assistant-activity-popover')");
    assert.equal(
      await evaluate(
        "document.querySelectorAll('.assistant-activity-row').length",
      ),
      21,
    );
    await snapshot("activity-and-wakeup");
    await click(".assistant-more");
    await wait(
      "document.querySelectorAll('.assistant-activity-row').length===25",
    );
    await evaluate(
      "document.querySelector('[aria-label=\"查看助手活动\"]').click();void 0",
    );
    await evaluate(
      "{const buttons=[...document.querySelectorAll('.assistant-pending-work .question-options button')];buttons.find(button=>button.textContent.includes('总是允许')).click();}void 0",
    );
    await wait("!document.querySelector('.assistant-pending-work')");
    const detail = await evaluate(
      `fetch('/api/tasks/${runtime.taskId}').then(response=>response.json())`,
    );
    assert.equal(
      detail.events.filter(
        (event) =>
          event.type === "question_answer" &&
          event.data.questionId === runtime.questionId,
      ).length,
      1,
    );
    assert.equal(
      detail.messages.filter(
        (message) => message.role === "user" && message.content === "总是允许",
      ).length,
      0,
    );
    checks.push(
      "Activity pagination works and always-allow answers the original task question once, without a user message/avatar.",
    );
    await wait(
      "document.querySelector('.composer textarea')&&!document.querySelector('[aria-label=\"暂停执行\"]')",
    );
    await evaluate("{const input=document.querySelector('.composer textarea');input.value='/';input.focus();input.setSelectionRange(1,1);input.dispatchEvent(new Event('input',{bubbles:true}));}void 0");
    await wait("document.querySelector('.slash-commands')");
    assert.doesNotMatch(await evaluate("document.querySelector('.slash-commands').textContent"),/加载插件命令与补全|\/tree/);
    await evaluate("document.querySelector('.composer textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));void 0");
    await evaluate(
      "{const input=document.querySelector('.composer textarea');input.value='请继续跟进这件事情';input.dispatchEvent(new Event('input',{bubbles:true}));}void 0",
    );
    await wait("!document.querySelector('[aria-label=\"发送任务\"]').disabled");
    await click('[aria-label="发送任务"]');
    await wait(
      "document.querySelector('.conversation-content').textContent.includes('请继续跟进这件事情')",
    );
    await wait("!document.querySelector('[aria-label=\"暂停执行\"]')");
    const before = await evaluate(
      "fetch('/api/assistant').then(response=>response.json())",
    );
    await win.reload();
    await wait(
      "document.querySelector('.conversation-content')?.textContent.includes('请继续跟进这件事情')",
    );
    const after = await evaluate(
      "fetch('/api/assistant').then(response=>response.json())",
    );
    assert.equal(before.main_task_id, after.main_task_id);
    checks.push(
      "A submitted message persists in the same main conversation after reloading.",
    );
    await click('[aria-label="查看助手活动"]');
    await wait("document.querySelector('.assistant-activity-footer button')");
    await click(".assistant-activity-footer button");
    await wait("document.querySelector('.assistant-paused')");
    await snapshot("assistant-paused");
    assert.equal(
      await evaluate("document.querySelector('.composer textarea').disabled"),
      true,
    );
    await click('[aria-label="查看助手活动"]');
    await click(".assistant-paused button");
    await wait("!document.querySelector('.assistant-paused')");
    checks.push(
      "Pause is explicit and disables new input; resume restores the same conversation.",
    );
    win.setSize(430, 900);
    await evaluate(
      "document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('zelos').settings.theme='dark';void 0",
    );
    await snapshot("main-mobile-dark");
    assert.equal(
      await evaluate("document.documentElement.scrollWidth>innerWidth+1"),
      false,
    );
    assert.deepEqual(errors, []);
    await evaluate("document.querySelector('.composer textarea').blur();document.dispatchEvent(new KeyboardEvent('keydown',{key:'n',ctrlKey:true,bubbles:true}));void 0");
    await wait("location.hash==='#/'");
    await evaluate("location.hash='#/cloud';void 0");
    await wait("document.querySelector('.conversation-content')?.textContent.includes('请继续跟进这件事情')");
    checks.push('Coordinator command suggestions respect its role, and creating an ordinary task preserves the assistant conversation.');
    writeFileSync(
      join(output, "checks.json"),
      JSON.stringify({ checks, errors }, null, 2),
    );
    console.log(JSON.stringify({ ok: true, checks, output }));
    win.destroy();
    app.quit();
  })
  .catch((error) => {
    console.error(error.stack);
    app.exit(1);
  });
