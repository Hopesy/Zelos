function createLifecycle({ activity, choose, background, quit, show, onError = () => {} }) {
  let approved = false, pending;
  async function request(kind = 'close') {
    if (approved) { quit(); return 'quit'; }
    if (pending) return pending;
    pending = (async () => {
      let state;
      try { state = await activity(); } catch { state = { unknown: true }; }
      if (state.unknown || state.active > 0 || state.scheduled > 0) {
        const choice = await choose({ ...state, background: kind === 'close' });
        if (choice === 'background' && kind === 'close') { await background(); return 'background'; }
        if (choice !== 'quit') { show(); return 'cancel'; }
      }
      approved = true; quit(); return 'quit';
    })().catch(error => { onError(error); show(); return 'cancel'; }).finally(() => { pending = undefined; });
    return pending;
  }
  return { request, approved: () => approved, approve: () => { approved = true; } };
}
module.exports = { createLifecycle };
