<script setup lang="ts">
import { computed } from 'vue';
import type { AgentToolView, ExecutionState } from '@/lib/agent-types';
import { toolRequestArgs } from '@/lib/tool-detail';
const props = defineProps<{
  question: NonNullable<ExecutionState['question']>;
  tool?: AgentToolView;
  busy: boolean;
  disabled: boolean;
  selected: string;
  error: string;
  submitted: boolean;
  remaining?: number;
  readOnly?: boolean;
}>();
const emit = defineEmits<{ choose: [option: string] }>();
const args = computed(() => props.tool ? toolRequestArgs(props.tool) : {});
const command = computed(() => typeof args.value.command === 'string' ? args.value.command : '');
const title = computed(() => props.question.title.replace(/^需要你的允许[：:]\s*/, '').split('\n')[0]);
const context = computed(() => props.question.title.split('\n').slice(1).join('\n'));
const target = computed(() => props.tool?.mcp ? `${props.tool.mcp.server} / ${props.tool.mcp.tool}` : props.tool?.label || props.question.tool || '工具调用');
const scope = computed(() => props.question.tool === 'mcp_call'
  ? '“本对话允许”仅适用于当前 MCP 服务的这个工具。'
  : props.question.tool === 'run_plugin' || props.question.tool === 'connect_workspace_mcp'
    ? '“本对话允许”仅适用于当前配置版本；配置变化后重新确认。'
    : '“本对话允许”适用于本对话后续的同类操作。');
const parameters = computed(() => {
  const redact = (value: unknown, key = ''): unknown => /token|password|secret|api.?key|authorization/i.test(key) ? '••••••'
    : Array.isArray(value) ? value.map(item => redact(item))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, k)])) : value;
  const value = { ...args.value }; delete value.command;
  return Object.keys(value).length ? JSON.stringify(redact(value), null, 2) : '';
});
const kind = (option: string) => option.startsWith('拒绝') ? 'deny' : option === '总是允许' ? 'session' : 'once';
const label = (option: string) => kind(option) === 'deny' ? '拒绝' : kind(option) === 'session' ? '本对话允许' : '允许一次';
</script>
<template>
  <div class="permission-card" :aria-busy="busy">
    <header>
      <span class="permission-icon"><Icon name="ShieldCheck" :size="17" /></span>
      <div class="permission-heading"><strong>操作授权</strong><span>{{ target }}</span></div>
      <span class="permission-status" role="status">{{ submitted ? '已提交' : remaining === 0 ? '已过期' : '等待确认' }}</span>
    </header>
    <div class="permission-body">
      <p class="permission-title">{{ title }}</p>
      <p v-if="context" class="permission-context">{{ context }}</p>
      <pre v-if="command" class="permission-command" aria-label="待执行命令"><code>{{ command }}</code></pre>
      <details v-if="parameters" class="permission-details"><summary>查看调用参数</summary><pre>{{ parameters }}</pre></details>
    </div>
    <footer>
      <p class="permission-scope">{{ scope }}</p>
      <p v-if="remaining !== undefined" class="permission-expiry">{{ remaining > 0 ? `${remaining} 秒后过期` : '此请求已过期，请等待任务更新。' }}</p>
      <div v-if="!readOnly" class="permission-actions">
        <button v-for="option in question.options" :key="option" type="button" :class="kind(option)" :disabled="disabled" @click="emit('choose', option)">
          <Icon v-if="selected === option && (busy || submitted)" :name="busy ? 'LoaderCircle' : 'Check'" :size="13" :class="{ spinning: busy }" />
          {{ label(option) }}
        </button>
      </div>
      <p v-else class="permission-scope">等待任务发起人处理</p>
      <p v-if="error" class="permission-error" role="alert">{{ error }}</p>
    </footer>
  </div>
</template>
<style scoped>
.permission-card{overflow:hidden;border:1px solid var(--z-border-strong);border-radius:13px;background:var(--wb-surface);color:var(--wb-text);box-shadow:0 4px 16px -4px rgba(15,17,21,0.06);font-size:13px}
header{display:flex;align-items:center;gap:10px;padding:12px 15px;border-bottom:1px solid var(--wb-line)}
.permission-icon{display:grid;place-items:center;flex:none;width:32px;height:32px;border-radius:8px;background:var(--z-caution-soft);color:var(--z-caution)}
.permission-heading{display:flex;flex:1;min-width:0;flex-direction:column;gap:2px}.permission-heading strong{font-size:13px;font-weight:600}.permission-heading>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:11px/1.5 var(--z-mono);color:var(--wb-tertiary)}
.permission-status{flex:none;font-size:11px;font-weight:500;color:var(--z-caution);padding:2px 7px;border-radius:5px;background:var(--z-caution-soft)}
.permission-body{padding:12px 15px}.permission-title{margin:0;line-height:1.65;overflow-wrap:anywhere}.permission-context{margin:6px 0 0;color:var(--wb-secondary);font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}
pre{font:12px/1.65 var(--z-mono);white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto;margin:9px 0 0;padding:10px 12px;border:1px solid var(--wb-line);border-radius:7px;background:var(--wb-panel)}
.permission-details{margin-top:9px}.permission-details summary{cursor:pointer;color:var(--wb-secondary);font-size:12px;width:fit-content}.permission-details summary:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:3px}
footer{padding:11px 15px 13px;border-top:1px solid var(--wb-line);background:var(--wb-panel)}.permission-scope,.permission-expiry{margin:0;color:var(--wb-tertiary);font-size:11px;line-height:1.6}.permission-expiry{margin-top:4px}
.permission-actions{display:flex;flex-wrap:wrap;gap:7px;margin-top:11px}.permission-actions button{display:flex;align-items:center;justify-content:center;gap:6px;min-height:31px;padding:5px 12px;border:1px solid var(--z-border-strong);border-radius:7px;background:var(--wb-surface);font-size:12px;font-weight:500;transition:background .15s,opacity .15s}
.permission-actions .once{background:var(--wb-primary);border-color:var(--wb-primary);color:var(--wb-on-primary)}.permission-actions .deny{margin-left:auto;border-color:transparent;color:var(--wb-secondary);background:transparent}.permission-actions button:hover:not(:disabled){opacity:.9}.permission-actions .deny:hover:not(:disabled){background:var(--wb-hover);color:var(--wb-text);opacity:1}.permission-actions button:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:2px}.permission-actions button:disabled{opacity:.55;cursor:default}
.permission-error{margin:9px 0 0;color:var(--z-danger);font-size:12px;overflow-wrap:anywhere}.spinning{animation:permission-spin 1s linear infinite}@keyframes permission-spin{to{transform:rotate(360deg)}}
@media(max-width:420px){header,.permission-body,footer{padding-left:12px;padding-right:12px}.permission-actions button{flex:1;padding:6px 8px}.permission-actions .deny{margin-left:0}}
@media(prefers-reduced-motion:reduce){.spinning{animation:none}.permission-actions button{transition:none}}
</style>
