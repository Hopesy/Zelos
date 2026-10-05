const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function createNotifications({ Notification, win, account }) {
  const active = new Map();
  let generation = 0;
  return {
    reset() { generation++; for (const value of active.values()) value.close(); active.clear(); },
    async show(input) {
      const notice = input?.notice;
      if (!uuid.test(input?.ownerId || '') || !uuid.test(notice?.id || '') || typeof notice?.title !== 'string' || notice.title.length > 160) throw Error('通知无效');
      for (const key of ['task_id','schedule_id','job_id']) if (notice[key] && !uuid.test(notice[key])) throw Error('通知来源无效');
      const current = generation, user = await account();
      if (current !== generation || user.id !== input.ownerId || user.settings?.clientNotifications === false) return { shown:false };
      const target = win();
      if (!target || target.isDestroyed() || (target.isFocused() && !target.isMinimized()) || !Notification.isSupported()) return { shown:false };
      const key = input.ownerId + ':' + notice.id;
      if (active.has(key)) return { shown:true };
      const labels = { completed:'任务已完成', failed:'任务未完成', interrupted:'任务已中断', cancelled:'任务已停止' };
      const notification = new Notification({ title:'Zelos · ' + (labels[notice.status] || '新通知'), body:notice.title, silent:true });
      active.set(key, notification);
      notification.on('close', () => active.delete(key));
      notification.on('click', async () => {
        try {
          if (current !== generation || (await account()).id !== input.ownerId || target.isDestroyed()) return;
          if (target.isMinimized()) target.restore(); target.show(); target.focus();
          target.webContents.send('notification:open', { ownerId:input.ownerId, notice });
        } catch { /* Expired sessions cannot open another account's task. */ }
      });
      notification.on('failed', () => active.delete(key));
      notification.show();
      return { shown:true };
    },
  };
}
module.exports = { createNotifications };
