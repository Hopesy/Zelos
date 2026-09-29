import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createPinia, setActivePinia } from "pinia";
import { useZelos } from "../src/stores/zelos.ts";
let storage;
function fresh() {
  setActivePinia(createPinia());
  const store = useZelos();
  store.notify = () => {};
  return store;
}
beforeEach(() => {
  storage = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
    },
  });
});

test("workspace selection is account-scoped and task submission keeps project and workspace separate", async () => {
  const store = fresh();
  store.acceptUser({ id: "account-a", name: "A", settings: {} });
  store.workspaces = [{ id: "workspace-a", name: "源码", created: "now" }];
  store.setComposerWorkspace("workspace-a");
  let sent;
  globalThis.fetch = async (_url, options) => { sent = JSON.parse(options.body); return new Response(JSON.stringify({ id: "task-a" })); };
  await store.createTask("继续工作", "project-a", [], { workspaceId: "workspace-a", permissionMode: "full" });
  assert.equal(sent.projectId, "project-a"); assert.equal(sent.workspaceId, "workspace-a"); assert.equal(sent.permissionMode, "full");
  store.clearAccount(); assert.deepEqual(store.workspaces, []); assert.equal(store.composerWorkspaceId, "");
  store.acceptUser({ id: "account-b", name: "B", settings: {} }); assert.equal(store.composerWorkspaceId, "");
  store.acceptUser({ id: "account-a", name: "A", settings: {} }); assert.equal(store.composerWorkspaceId, "workspace-a");
});
test("archiving the selected workspace cannot silently send the draft to a cloud fallback", async () => {
  const store = fresh(); store.acceptUser({id:'owner',name:'Owner',settings:{}});
  store.setWorkspaces([{id:'workspace',name:'本机资料',created:'now',execution_target:'desktop',device_id:'device'}]);
  store.setComposerWorkspace('workspace');
  store.setWorkspaces([{...store.workspaces[0],archived_at:'now'}]);
  assert.equal(store.composerWorkspaceId,'workspace');
  let sent=false; globalThis.fetch=async()=>{sent=true;return new Response('{}');};
  await assert.rejects(store.createTask('继续工作',undefined,[],{workspaceId:store.composerWorkspaceId}),/恢复工作空间/);
  assert.equal(sent,false);
  store.setWorkspaces([{...store.workspaces[0],archived_at:null,deleted_at:'now'}]);
  await assert.rejects(store.createTask('继续工作',undefined,[],{workspaceId:'workspace'}),/恢复工作空间/);
  store.setWorkspaces([{...store.workspaces[0],deleted_at:null}]);
  assert.equal(store.composerWorkspaceId,'workspace');
});

test("prototype login and tasks cannot impersonate a server account; old work is backed up", () => {
  const legacy = {
    authenticated: true,
    settings: { theme: "dark", nickname: "Prototype" },
    tasks: [{ id: "demo" }],
    projects: [{ id: "old-project" }],
  };
  storage.set("zelos-web-v1", JSON.stringify(legacy));
  const store = fresh();
  store.restore();
  store.persist();
  assert.equal(store.authenticated, false);
  assert.equal(store.settings.theme, "dark");
  assert.equal(store.tasks.length, 0);
  assert.deepEqual(
    JSON.parse(storage.get("zelos-prototype-backup-v1")),
    legacy,
  );
  assert.equal(
    JSON.parse(storage.get("zelos-web-v1")).authenticated,
    undefined,
  );
});
test("malformed browser preferences do not prevent startup", () => {
  storage.set("zelos-web-v1", "bad-json");
  const store = fresh();
  assert.doesNotThrow(() => store.restore());
  assert.equal(store.authenticated, false);
});
test("a failed task request never creates a fake task", async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ message: "Configure model first" }), {
      status: 400,
    });
  const store = fresh();
  await assert.rejects(store.createTask("real work"), /Configure model/);
  assert.equal(store.tasks.length, 0);
});
test("successful task requests use the server identity and include attachments", async () => {
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, body: JSON.parse(options.body) };
    return new Response(
      JSON.stringify({ id: "server-task", title: "work", status: "queued" }),
    );
  };
  const store = fresh();
  assert.equal(
    await store.createTask("work", "project-id", ["file-id"]),
    "server-task",
  );
  assert.equal(request.url, "/api/tasks");
  assert.deepEqual(request.body.fileIds, ["file-id"]);
  assert.ok(request.body.idempotencyKey);
  assert.equal(store.tasks[0].status, "queued");
});
test("upload and task responses cannot restore a previous account after a switch", async () => {
  for (const action of ["upload", "createTask"]) {
    const store = fresh();
    store.acceptUser({
      id: "owner-a",
      email: "a@example.test",
      name: "A",
      settings: {},
    });
    let release;
    globalThis.fetch = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    const pending =
      action === "upload"
        ? store.upload(new File(["private"], "private.txt"))
        : store.createTask("private task");
    store.acceptUser({
      id: "owner-b",
      email: "b@example.test",
      name: "B",
      settings: {},
    });
    release(
      new Response(
        JSON.stringify({
          id: "previous-owner-record",
          name: "private.txt",
          status: "queued",
        }),
      ),
    );
    await assert.rejects(pending, /账号已切换/);
    assert.equal(store.files.length, 0);
    assert.equal(store.tasks.length, 0);
  }
});
test("logout clears all account-specific data but keeps local appearance", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }));
  const store = fresh();
  store.acceptUser({
    id: "owner",
    email: "owner@example.test",
    name: "Owner",
    settings: {},
  });
  store.settings.theme = "dark";
  store.tasks = [{ id: "private" }];
  store.userSkills = [{ id: "private" }];
  store.files = [{ id: "private" }];
  await store.signOut();
  assert.equal(store.authenticated, false);
  assert.equal(store.tasks.length, 0);
  assert.equal(store.files.length, 0);
  assert.equal(store.userSkills.length, 0);
  assert.equal(store.settings.theme, "dark");
});
test("an in-flight refresh cannot restore another account after logout", async () => {
  const releases = [];
  globalThis.fetch = async () =>
    new Promise((resolve) =>
      releases.push(() => resolve(new Response(JSON.stringify([])))),
    );
  const store = fresh();
  store.acceptUser({
    id: "owner",
    email: "owner@example.test",
    name: "Owner",
    settings: {},
  });
  const pending = store.refresh();
  store.clearAccount();
  for (const release of releases) release();
  await pending;
  assert.equal(store.authenticated, false);
  assert.equal(store.tasks.length, 0);
  assert.equal(store.modelConfig.configured, false);
});
