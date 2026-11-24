<script setup lang="ts">
import { inject, ref } from 'vue';
import type { ToolChange } from '@/lib/tool-changes';
import { fileName } from '@/lib/tool-activity';
import { displayFilePath } from '@/lib/activity-text';
import { replyFilesKey } from '@/lib/reply-files';
import { copyText } from '@/lib/clipboard';
import { useReplyPreference } from '@/lib/reply-disclosure';
const props = defineProps<{ changes: ToolChange[]; identity: string }>();
const files = inject(replyFilesKey, undefined);
const collapsed = useReplyPreference<number[]>(() => 'diff-collapsed:' + props.identity, []);
const wrapped = useReplyPreference(() => 'diff-wrapped:' + props.identity, false);
const copied = ref(''), copyError = ref('');
function toggle(index: number) { collapsed.value = collapsed.value.includes(index) ? collapsed.value.filter(value => value !== index) : [...collapsed.value, index]; }
function directory(path: string) { const normalized = displayFilePath(path).replace(/\\/g, '/'); return normalized.slice(0, normalized.lastIndexOf('/') + 1); }
function size(bytes?: number) { return bytes === undefined ? '' : bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`; }
async function copyPath(path: string) { copyError.value = ''; try { await copyText(path); copied.value = path; } catch { copied.value = ''; copyError.value = '路径复制失败，请重试。'; } }
</script>
<template>
  <div class="diff-list">
    <article v-for="(change, index) in changes" :key="change.path + ':' + index" class="file-diff">
      <header class="file-diff-header">
        <button class="file-heading" type="button" :aria-expanded="!collapsed.includes(index)" :aria-label="`${collapsed.includes(index) ? '展开' : '折叠'} ${change.path} 的变更`" :title="change.path" @click="toggle(index)">
          <Icon name="ChevronRight" :size="12" class="file-chevron" :class="{ rotated: !collapsed.includes(index) }" />
          <Icon :name="change.kind === 'created' ? 'FilePlus2' : 'FilePenLine'" :size="16" />
          <span class="file-identity"><b>{{ fileName(change.path) }}</b><code v-if="directory(change.path)">{{ directory(change.path) }}</code></span>
        </button>
        <span class="file-kind">{{ change.kind === 'created' ? '新建' : change.kind === 'deleted' ? '删除' : '修改' }}</span>
        <span v-if="change.added || change.removed" class="diff-stats" :title="change.truncated ? '当前片段的增删行数' : '增删行数'"><span v-if="change.truncated" class="partial-stats">片段</span><span class="added" :aria-label="`新增 ${change.added} 行`">+{{ change.added }}</span><span class="removed" :aria-label="`删除 ${change.removed} 行`">−{{ change.removed }}</span></span>
        <button class="file-action" type="button" :aria-label="copied === change.path ? '路径已复制' : '复制文件路径'" :title="copied === change.path ? '路径已复制' : '复制文件路径'" @click="copyPath(change.path)"><Icon :name="copied === change.path ? 'Check' : 'Copy'" :size="13" /></button>
      </header>
      <template v-if="!collapsed.includes(index)">
        <div class="diff-toolbar"><span>{{ change.binary ? '文件大小' : '变更预览' }}</span><code v-if="change.beforeBytes !== undefined">{{ size(change.beforeBytes) }} → {{ size(change.afterBytes) }}</code><button v-if="!change.binary && change.lines.length" type="button" :aria-pressed="wrapped" @click="wrapped = !wrapped">自动换行</button><button v-if="files?.available(change.path)" type="button" @click="files?.open(change.path)">打开文件<Icon name="PanelRightOpen" :size="12" /></button></div>
        <div v-if="!change.binary && change.lines.length" class="diff-scroll" :class="{ wrapped }" tabindex="0" role="region" :aria-label="`${change.path} 文件差异，左侧为原行号，右侧为新行号`">
          <pre class="diff-code"><code><span v-for="(line, n) in change.lines" :key="n" class="diff-line" :class="`diff-${line.kind}`"><span class="line-number" aria-hidden="true">{{ line.oldLine }}</span><span class="line-number" aria-hidden="true">{{ line.newLine }}</span><span class="line-sign" aria-hidden="true">{{ line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : line.kind === 'gap' ? '⋯' : ' ' }}</span><span class="line-content">{{ line.kind === 'gap' ? '未更改的内容' : line.text || ' ' }}</span></span></code></pre>
        </div>
        <pre v-else class="diff-empty"><code>{{ change.binary ? '此文件不支持文本差异预览，可打开文件查看。' : '未提供逐行差异，可查看执行结果或打开文件。' }}</code></pre>
        <footer v-if="change.truncated">当前仅展示部分差异，增删统计也仅对应此片段。完整内容请打开文件查看。</footer>
      </template>
    </article>
    <p v-if="copyError" class="copy-error" role="alert">{{ copyError }}</p>
  </div>
</template>
<style scoped>
.diff-list {
  --tool-add-bg: rgba(42, 122, 83, 0.08);
  --tool-add-text: #216643;
  --tool-remove-bg: rgba(201, 74, 79, 0.08);
  --tool-remove-text: #b33b41;
  display:grid; gap:12px; min-width:0;
}
:global(.dark) .diff-list {
  --tool-add-bg: rgba(94, 186, 138, 0.12);
  --tool-add-text: #7ed4a6;
  --tool-remove-bg: rgba(224, 118, 122, 0.13);
  --tool-remove-text: #eb9397;
}
.copy-error { margin:0; color:var(--tool-remove-text); font-size:11px; }
.file-diff { min-width:0; overflow:hidden; border:1px solid var(--tool-border); border-radius:10px; background:var(--tool-code-bg); }
.file-diff-header { display:flex; align-items:center; gap:10px; padding:9px 12px; background:var(--tool-header-bg); border-bottom:1px solid var(--tool-border); }
.file-heading { display:flex; align-items:center; gap:8px; min-width:0; flex:1; text-align:left; color:var(--tool-code-text); }
.file-heading > svg { flex-shrink:0; color:var(--tool-summary); }.file-chevron { opacity:0; transition:opacity 160ms ease,transform 160ms ease; }.rotated { transform:rotate(90deg); }
.file-heading:hover .file-chevron,.file-heading:focus-visible .file-chevron { opacity:1; }
.file-identity { display:grid; gap:2px; min-width:0; }.file-identity b { font:600 12px/1.5 var(--z-mono); overflow-wrap:anywhere; }.file-identity code { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font:10px/1.5 var(--z-mono); color:var(--tool-muted); }
.file-kind { padding:2px 6px; border:1px solid var(--tool-border); border-radius:5px; background:var(--wb-surface); color:var(--tool-summary); font-size:10px; white-space:nowrap; }
.diff-stats { display:flex; align-items:center; gap:7px; font:11px/1.5 var(--z-mono); white-space:nowrap; }.added { color:var(--tool-add-text); }.removed { color:var(--tool-remove-text); }.partial-stats { color:var(--tool-muted); font:10px var(--wb-font); }
.file-action { padding:4px; color:var(--tool-muted); border-radius:4px; }
.diff-toolbar { display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:7px 12px; color:var(--tool-muted); font-size:10px; border-bottom:1px solid var(--tool-border); }.diff-toolbar code { font:10px var(--z-mono); }.diff-toolbar button { display:flex; align-items:center; gap:4px; padding:2px 5px; border-radius:4px; }.diff-toolbar button:first-of-type { margin-left:auto; }.diff-toolbar button[aria-pressed=true] { background:var(--tool-header-bg); color:var(--tool-code-text); }
button:hover { color:var(--tool-code-text); }button:focus-visible,.diff-scroll:focus-visible { outline:2px solid var(--tool-summary); outline-offset:-2px; }
.diff-scroll { overflow:auto; max-height:380px; overscroll-behavior:contain; }.diff-code { margin:0; padding:6px 0; min-width:100%; width:max-content; color:var(--tool-code-text); font:12px/1.85 var(--z-mono); tab-size:2; }.diff-code > code { display:block; font:inherit; }
.diff-line { display:grid; grid-template-columns:38px 38px 22px minmax(0,1fr); min-height:22px; }.line-number { padding-right:9px; text-align:right; user-select:none; color:var(--tool-muted); font-size:10px; border-right:1px solid var(--tool-border); background:var(--tool-gutter); }.line-sign { text-align:center; user-select:none; }.line-content { padding-right:16px; white-space:pre; }
.diff-add { background:var(--tool-add-bg); color:var(--tool-add-text); box-shadow:inset 2px 0 0 var(--z-success); }.diff-remove { background:var(--tool-remove-bg); color:var(--tool-remove-text); box-shadow:inset 2px 0 0 var(--z-danger); }.diff-add .line-number,.diff-remove .line-number { color:inherit; }.diff-gap { color:var(--tool-muted); background:var(--tool-header-bg); font-size:11px; }
.wrapped .diff-code { width:100%; }.wrapped .line-content { white-space:pre-wrap; overflow-wrap:anywhere; }
.diff-empty { padding:16px; margin:0; color:var(--tool-muted); white-space:pre-wrap; font:12px/1.7 var(--z-mono); }footer { padding:8px 12px; border-top:1px solid var(--tool-border); color:var(--tool-muted); font-size:11px; line-height:1.6; }
@media(max-width:600px) { .file-diff-header { gap:6px; padding:9px 8px; }.file-kind,.file-action { display:none; }.file-identity b { font-size:11px; }.diff-line { grid-template-columns:30px 30px 18px minmax(0,1fr); }.diff-code { font-size:11px; }.diff-toolbar { padding:6px 8px; } }
@media(prefers-reduced-motion:reduce) { .file-chevron { transition:none; } }
</style>
