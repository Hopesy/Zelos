import test from "node:test";
import assert from "node:assert/strict";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";
import { useZelos } from "../src/stores/zelos.ts";
import { useNotifications } from "../src/stores/notifications.ts";
const response = (value) => new Response(JSON.stringify(value));
const notice = (id, extra = {}) => ({
  id,
  title: id,
  created: "2026-10-10T03:00:00Z",
  kind: "question",
  status: "waiting",
  task_id: "task",
  question_id: id,
  ...extra,
});
const page = (items, pending = items) => ({
  items,
  pending,
  unread: items.filter((n) => !n.read_at).length,
  next: null,
  hasMore: false,
});
function fresh() {
  setActivePinia(createPinia());
  const z = useZelos();
  z.user = { id: "owner" };
  z.authenticated = true;
  return { z, n: useNotifications() };
}
test("one shared sync request updates the menu, badge and delivery queue; reading leaves the action pending", async () => {
  let data = page([notice("old")]),
    gets = 0;
  globalThis.fetch = async (url, options = {}) => {
    if (url.endsWith("/sync")) {
      gets++;
      return response(data);
    }
    if (url.endsWith("/read-all")) {
      data = page(data.items.map((n) => ({ ...n, read_at: "now" })));
      return response({ ok: true });
    }
    throw Error(url);
  };
  const { n } = fresh();
  await Promise.all([n.refresh(), n.refresh()]);
  assert.equal(gets, 1);
  assert.equal(n.candidates.length, 0);
  data = page([notice("new"), notice("old")]);
  await n.refresh();
  assert.deepEqual(
    n.candidates.map((n) => n.id),
    ["new"],
  );
  assert.equal(n.unread, 2);
  await n.read();
  assert.equal(n.unread, 0);
  assert.equal(n.pending.length, 2);
  assert.equal(n.candidates.length, 0);
  assert.ok(n.items.every((n) => n.read_at));
});
test("stale sync and claim responses cannot cross accounts", async () => {
  const oldSync = Promise.withResolvers();
  globalThis.fetch = () => oldSync.promise;
  const { z, n } = fresh(),
    pending = n.refresh();
  globalThis.fetch = async () => response(page([]));
  z.user = { id: "other" };
  await nextTick();
  await n.refresh();
  oldSync.resolve(response(page([notice("private")])));
  await pending;
  assert.deepEqual(n.items, []);
  globalThis.fetch = async () => response(page([notice("other-request")]));
  await n.refresh();
  const claim = Promise.withResolvers();
  globalThis.fetch = () => claim.promise;
  const operation = n.claim(["other-request"]);
  globalThis.fetch = async () => response(page([]));
  z.user = { id: "third" };
  await nextTick();
  await n.refresh();
  claim.resolve(response({ ids: ["other-request"] }));
  assert.deepEqual(await operation, []);
  assert.deepEqual(n.candidates, []);
});
test("a resolved older request leaves the pending list even when outside the latest history page", async () => {
  const old = notice("old");
  globalThis.fetch = async () => response(page([old]));
  const { n } = fresh();
  await n.refresh();
  globalThis.fetch = async () => response(page([notice("new")], []));
  await n.refresh();
  assert.equal(n.pending.length, 0);
  assert.ok(n.items.find((n) => n.id === "old").resolved_at);
  assert.ok(n.items.find((n) => n.id === "old").read_at);
});
test("visibility requires focused content and is suppressed by settings or dialogs", async () => {
  globalThis.fetch = async () => response(page([]));
  let focused = true,
    modal = false;
  globalThis.document = {
    visibilityState: "visible",
    hasFocus: () => focused,
    querySelector: () => (modal ? {} : null),
  };
  const { z, n } = fresh();
  await n.refresh();
  n.setVisible("question", { taskId: "task", questionId: "q" });
  assert.equal(n.isVisible(notice("q")), true);
  focused = false;
  assert.equal(n.isVisible(notice("q")), false);
  focused = true;
  z.settingsOpen = true;
  assert.equal(n.isVisible(notice("q")), false);
  z.settingsOpen = false;
  modal = true;
  assert.equal(n.isVisible(notice("q")), false);
  modal = false;
  n.setVisible("question");
  assert.equal(n.isVisible(notice("q")), false);
  delete globalThis.document;
});

test("a burst beyond the recent page reconnects pagination to the gap above loaded history", async () => {
  const cursor = (id) => ({ created: "2026-10-10T00:00:00.123456Z", id });
  let head = {
    ...page([notice("first")], []),
    next: cursor("first"),
    hasMore: true,
  };
  let tail = {
    ...page([notice("older")], []),
    next: cursor("older"),
    hasMore: true,
  };
  let requested;
  globalThis.fetch = async (url) => {
    if (url.endsWith("/sync")) return response(head);
    requested = url;
    return response(tail);
  };
  const { n } = fresh();
  await n.refresh();
  await n.loadMore();
  assert.equal(n.next.id, "older");
  head = {
    ...page([notice("burst")], []),
    next: cursor("burst"),
    hasMore: true,
  };
  await n.refresh();
  assert.equal(n.next.id, "burst");
  tail = {
    ...page([notice("gap"), notice("first")], []),
    next: cursor("first"),
    hasMore: true,
  };
  await n.loadMore();
  assert.match(requested, /beforeId=burst/);
  assert.ok(n.items.some((n) => n.id === "gap"));
  assert.equal(n.items.filter((n) => n.id === "first").length, 1);
});
