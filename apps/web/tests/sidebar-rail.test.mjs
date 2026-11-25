import { real } from "./helpers/vue-dom.mjs";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

registerHooks({
  load(url, context, next) {
    if (url.endsWith(".json")) {
      return { format: "json", shortCircuit: true, source: readFileSync(fileURLToPath(url), "utf8") };
    }
    return next(url, context);
  },
});

for (const component of [
  "AppShell.vue",
  "Sidebar.vue",
  "SidebarToggle.vue",
  "NotificationMenu.vue",
  "AccountMenu.vue",
  "Popover.vue",
  "PopoverTrigger.vue",
  "PopoverContent.vue",
]) {
  real.add(component);
}

const { createApp, h, nextTick } = await import("vue");
const { createPinia } = await import("pinia");
const { createRouter, createMemoryHistory } = await import("vue-router");
const { useZelos } = await import("../src/stores/zelos.ts");
const { useNotifications } = await import("../src/stores/notifications.ts");
const { default: AppShell } = await import("../src/AppShell.vue");

const settle = async () => {
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
};

globalThis.fetch = async () => Response.json({});

async function mountShell(authenticated = false) {
  const pinia = createPinia();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: "/:path(.*)*", component: { render: () => h("div", { class: "page-view" }) } }],
  });
  await router.push("/");
  await router.isReady();

  const zelos = useZelos(pinia);
  zelos.ready = true;
  zelos.authenticated = authenticated;
  if (authenticated) {
    zelos.user = { id: "u-1", email: "qa-ego@zelos.local" };
    zelos.settings.nickname = "QA Ego";
  }

  const notices = useNotifications(pinia);
  notices.unread = authenticated ? 2 : 0;
  notices.items = authenticated
    ? [
        {
          id: "n-1",
          kind: "question",
          title: "确认短接",
          summary: "请核对 X0",
          created: new Date().toISOString(),
          read_at: null,
        },
      ]
    : [];

  const app = createApp({ render: () => h(AppShell) });
  const errors = [];
  app.config.errorHandler = (error) => {
    errors.push(error);
    console.error(error);
  };
  app.use(pinia).use(router);
  app.component("Icon", {
    props: ["name", "size"],
    setup(props) {
      return () => h("svg", { "data-icon": props.name, "data-size": props.size });
    },
  });

  const host = document.createElement("div");
  document.body.append(host);
  app.mount(host);
  await settle();

  return {
    host,
    zelos,
    notices,
    router,
    unmount() {
      app.unmount();
      host.remove();
      assert.deepEqual(errors, []);
    },
  };
}

test("closing the sidebar switches to a full single-icon rail and preserves navigation, actions, and focus", async () => {
  const view = await mountShell(false);
  try {
    assert.ok(view.host.querySelector(".sidebar"));
    assert.equal(view.host.querySelector(".sidebar-rail"), null);
    assert.equal(view.host.querySelectorAll(".sidebar-toggle").length, 1);

    // Collapse via toggle button
    view.host.querySelector(".sidebar-toggle").click();
    await settle();

    assert.equal(view.host.querySelector(".sidebar"), null);
    const rail = view.host.querySelector(".sidebar-rail");
    assert.ok(rail);
    assert.equal(view.host.querySelectorAll("#workspace-sidebar").length, 1);
    assert.equal(view.host.querySelectorAll(".sidebar-toggle").length, 1);
    assert.equal(document.activeElement?.getAttribute("aria-label"), "展开侧边栏");

    const controls = [...rail.querySelectorAll("button, a")];
    assert.deepEqual(
      controls.map((el) => el.getAttribute("aria-label")),
      [
        "展开侧边栏",
        "新建任务",
        "搜索历史聊天记录",
        "云端助理",
        "扩展中心",
        "定时任务",
        "更多",
        "通知",
        "登录",
      ],
    );
    for (const el of controls) {
      assert.ok(el.getAttribute("data-tooltip"), `Expected data-tooltip on ${el.getAttribute("aria-label")}`);
      assert.equal(el.textContent.trim(), "", `Collapsed rail control ${el.getAttribute("aria-label")} should be icon-only`);
    }

    // Route navigation and selected highlight work directly from the collapsed rail
    assert.equal(rail.querySelector('[aria-label="新建任务"]').classList.contains("selected"), true);
    rail.querySelector('[aria-label="扩展中心"]').click();
    await settle();
    assert.equal(view.router.currentRoute.value.path, "/market/experts");
    assert.equal(rail.querySelector('[aria-label="扩展中心"]').classList.contains("selected"), true);

    // Guest clicking 新建任务 opens login prompt; authenticated navigates back to /
    rail.querySelector('[aria-label="新建任务"]').click();
    await settle();
    assert.equal(view.zelos.loginOpen, true);
    view.zelos.loginOpen = false;
    await settle();

    // Search and Guest Login actions work directly from the collapsed rail
    rail.querySelector('[aria-label="搜索历史聊天记录"]').click();
    await settle();
    assert.equal(view.zelos.searchOpen, true);
    view.zelos.searchOpen = false;
    await settle();

    rail.querySelector('[aria-label="登录"]').click();
    await settle();
    assert.equal(view.zelos.loginOpen, true);
    view.zelos.loginOpen = false;
    await settle();

    // Ctrl+B expands back to full sidebar and focuses the toggle
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true }));
    await settle();
    assert.ok(view.host.querySelector(".sidebar"));
    assert.equal(view.host.querySelector(".sidebar-rail"), null);
    assert.equal(document.activeElement?.getAttribute("aria-label"), "收起侧边栏");
  } finally {
    view.unmount();
  }
});

test("authenticated collapsed rail renders compact avatar and unread notification badge without text labels", async () => {
  const view = await mountShell(true);
  try {
    view.zelos.sidebar = false;
    await settle();

    const rail = view.host.querySelector(".sidebar-rail");
    assert.ok(rail);
    const accountBtn = rail.querySelector('[aria-label="个人中心"]');
    assert.ok(accountBtn);
    assert.equal(accountBtn.classList.contains("account-trigger-compact"), true);
    assert.equal(accountBtn.getAttribute("data-tooltip"), "QA Ego");
    assert.equal(accountBtn.textContent.trim(), "");

    const noticeBtn = rail.querySelector('[aria-label="通知"]');
    assert.ok(noticeBtn);
    assert.equal(noticeBtn.classList.contains("rail-item"), true);
    assert.equal(noticeBtn.querySelector(".notice-badge")?.textContent?.trim(), "2");
    assert.equal(noticeBtn.getAttribute("data-tooltip"), "2 条未读通知");

    await view.router.push("/schedules");
    await settle();
    assert.equal(rail.querySelector('[aria-label="定时任务"]').classList.contains("selected"), true);
    rail.querySelector('[aria-label="新建任务"]').click();
    await settle();
    assert.equal(view.router.currentRoute.value.path, "/");
    assert.equal(rail.querySelector('[aria-label="新建任务"]').classList.contains("selected"), true);
  } finally {
    view.unmount();
  }
});
