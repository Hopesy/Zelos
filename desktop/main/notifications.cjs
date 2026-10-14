const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function createNotifications({ Notification, win, account }) {
  const active = new Map();
  let generation = 0;
  const quiet = (reason) => ({ shown: false, reason });
  function close(key, entry) {
    entry.retired = true;
    active.delete(key);
    entry.settle(quiet("expired"));
    entry.notification.close();
  }
  return {
    reset() {
      generation++;
      for (const [key, entry] of active) close(key, entry);
    },
    async sync(input) {
      if (
        !uuid.test(input?.ownerId || "") ||
        !Array.isArray(input.ids) ||
        input.ids.some((id) => !uuid.test(id))
      )
        return;
      const version = generation,
        user = await account();
      if (version !== generation || user.id !== input.ownerId) return;
      const ids = new Set(input.ids);
      for (const [key, entry] of active)
        if (
          entry.ownerId === input.ownerId &&
          entry.ids.some((id) => !ids.has(id))
        )
          close(key, entry);
    },
    async show(input) {
      const notice = input?.notice;
      if (
        !uuid.test(input?.ownerId || "") ||
        !uuid.test(notice?.id || "") ||
        typeof notice?.title !== "string" ||
        notice.title.length > 160
      )
        throw Error("通知无效");
      for (const key of ["task_id", "schedule_id", "job_id"])
        if (notice[key] && !uuid.test(notice[key])) throw Error("通知来源无效");
      const ids = input.ids || [notice.id];
      if (
        !Array.isArray(ids) ||
        !ids.length ||
        ids.length > 100 ||
        !ids.includes(notice.id) ||
        ids.some((id) => !uuid.test(id))
      )
        throw Error("通知无效");
      if (
        !["permission", "question", "failure"].includes(notice.kind) ||
        notice.resolved_at ||
        notice.read_at
      )
        return quiet("quiet");
      const current = generation,
        user = await account();
      if (current !== generation || user.id !== input.ownerId)
        return quiet("expired");
      if (user.settings?.clientNotifications === false)
        return quiet("disabled");
      const target = win();
      if (!target || target.isDestroyed()) return quiet("unavailable");
      if (target.isFocused() && !target.isMinimized()) return quiet("focused");
      if (!Notification.isSupported()) return quiet("unsupported");
      const key = input.ownerId + ":" + notice.id;
      if (active.has(key)) return active.get(key).result;
      const labels = {
        permission: "等待授权",
        question: "等待答复",
        failure: "需要检查",
      };
      const notification = new Notification({
        title:
          "Zelos · " +
          (ids.length > 1 ? ids.length + " 项需要你处理" : labels[notice.kind]),
        body: notice.title + (ids.length > 1 ? "等任务有待处理事项" : ""),
        silent: true,
      });
      let settle;
      const result = new Promise((resolve) => {
        let timer;
        settle = (value) => {
          clearTimeout(timer);
          resolve(value);
        };
        timer = setTimeout(() => {
          if (active.get(key)?.notification === notification)
            active.delete(key);
          settle(quiet("failed"));
          notification.close();
        }, 3000);
      });
      const entry = {
        notification,
        ownerId: input.ownerId,
        ids,
        result,
        settle,
      };
      active.set(key, entry);
      notification.on("show", () => settle({ shown: true }));
      notification.on("close", () => {
        if (active.get(key) === entry) active.delete(key);
        settle(quiet("closed"));
      });
      notification.on("click", async () => {
        try {
          const user = await account();
          if (
            current !== generation ||
            entry.retired ||
            user.id !== input.ownerId ||
            target.isDestroyed()
          )
            return;
          if (target.isMinimized()) target.restore();
          target.show();
          target.focus();
          target.webContents.send("notification:open", {
            ownerId: input.ownerId,
            notice,
            count: ids.length,
          });
        } catch {
          /* Expired sessions cannot open another account's task. */
        }
      });
      notification.on("failed", () => {
        entry.retired = true;
        if (active.get(key) === entry) active.delete(key);
        settle(quiet("failed"));
      });
      try {
        notification.show();
      } catch {
        active.delete(key);
        settle(quiet("failed"));
      }
      return result;
    },
  };
}
module.exports = { createNotifications };
