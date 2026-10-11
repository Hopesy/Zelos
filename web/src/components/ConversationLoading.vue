<template>
  <div class="conversation-loading" role="status" aria-live="polite">
    <div class="conversation-loading-body">
      <p class="conversation-loading-status"><Icon name="LoaderCircle" :size="15" aria-hidden="true" /><span>正在加载会话…</span></p>
      <div class="conversation-loading-messages" aria-hidden="true">
        <div class="loading-user"><span /><span /></div>
        <div class="loading-answer">
          <div class="loading-author"><i /><span /></div>
          <div class="loading-lines"><span /><span /><span /></div>
        </div>
        <div class="loading-user loading-user-short"><span /></div>
        <div class="loading-answer loading-answer-short">
          <div class="loading-author"><i /><span /></div>
          <div class="loading-lines"><span /><span /></div>
        </div>
      </div>
    </div>
    <div class="conversation-loading-composer" aria-hidden="true">
      <div class="loading-editor"><span /><div class="loading-tools"><i /><span /><i /></div></div>
      <span class="loading-footnote" />
    </div>
  </div>
</template>

<style scoped>
.conversation-loading { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.conversation-loading-body { flex: 1; min-height: 0; overflow: hidden; padding: 30px 36px 24px; }
.conversation-loading-status { display: flex; align-items: center; gap: 8px; max-width: 760px; margin: 0 auto 28px; font-size: 12px; color: var(--wb-tertiary); }
.conversation-loading-status :deep(svg) { flex: none; animation: conversation-loading-spin 1s linear infinite; }
.conversation-loading-messages { max-width: 760px; margin: auto; animation: conversation-loading-pulse 1.8s ease-in-out infinite; }
.loading-user { width: 48%; margin-left: auto; padding: 17px 20px; border: 1px solid var(--wb-line); border-radius: 18px 18px 5px 18px; background: var(--wb-panel); }
.loading-user span, .loading-lines span, .loading-author span, .loading-editor > span, .loading-tools span, .loading-footnote { display: block; height: 7px; border-radius: 4px; background: var(--wb-hover); }
.loading-user span + span { width: 64%; margin-top: 12px; }
.loading-answer { margin: 30px 0 38px; }
.loading-author { display: flex; align-items: center; gap: 9px; margin-bottom: 18px; }
.loading-author i { width: 24px; height: 24px; border-radius: 50%; background: var(--wb-hover); }
.loading-author span { width: 52px; }
.loading-lines { display: grid; gap: 14px; }
.loading-lines span { width: 86%; }
.loading-lines span:nth-child(2) { width: 94%; }
.loading-lines span:last-child { width: 62%; }
.loading-user-short { width: 34%; }
.loading-answer-short { opacity: .6; }
.conversation-loading-composer { flex: none; width: min(800px, calc(100% - 72px)); align-self: center; padding: 10px 18px 0; margin-bottom: 12px; }
.loading-editor { height: 106px; padding: 20px 16px 12px; border: 1px solid var(--wb-line); border-radius: 18px; }
.loading-editor > span { width: 150px; max-width: 55%; }
.loading-tools { display: flex; align-items: center; gap: 12px; margin-top: 26px; }
.loading-tools i { width: 18px; height: 18px; border-radius: 6px; background: var(--wb-hover); }
.loading-tools span { width: 54px; }
.loading-tools i:last-child { width: 28px; height: 28px; margin-left: auto; border-radius: 50%; }
.loading-footnote { width: 100px; height: 5px; margin: 12px auto 7px; }
@keyframes conversation-loading-spin { to { transform: rotate(360deg); } }
@keyframes conversation-loading-pulse { 0%, 100% { opacity: .8; } 50% { opacity: .4; } }
@media (max-width: 760px) { .conversation-loading-body { padding: 24px 20px; } .conversation-loading-composer { width: 100%; padding: 8px 20px 0; } .loading-user { width: 65%; } .loading-user-short { width: 45%; } }
@media (max-width: 420px) { .conversation-loading-body { padding: 20px 14px; } .conversation-loading-composer { padding: 8px 14px 0; } }
@media (prefers-reduced-motion: reduce) { .conversation-loading-status :deep(svg), .conversation-loading-messages { animation: none; } }
</style>
