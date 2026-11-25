<script setup lang="ts">
import { computed } from 'vue';
import { useZelos } from '@/stores/zelos';
import { replyStyles as styles, replyStyleOptions } from '@/catalog/reply-styles';
import AppSelect from './AppSelect.vue';
const zelos = useZelos();
const selected = computed(() => styles.find(style => style.id === zelos.settings.replyStyle) || styles[0]!);
</script>
<template>
  <div class="personalization-page">
    <header class="personalization-heading"><h3>个性化</h3><p>设置表达方式，让回复更贴合你的习惯。</p></header>
    <section class="reply-style-panel" aria-label="回复风格设置">
      <div class="reply-style-row">
        <span class="reply-style-icon"><Icon :name="selected.icon" :size="18" /></span>
        <div class="reply-style-copy"><label for="personalization-reply-style">回复风格</label><p id="reply-style-description">{{ selected.description }}</p></div>
        <AppSelect id="personalization-reply-style" v-model="zelos.settings.replyStyle" class="reply-style-select" :options="replyStyleOptions" :disabled="!zelos.authenticated" aria-label="回复风格" aria-describedby="reply-style-description" />
      </div>
      <details class="style-example"><summary><Icon name="ChevronRight" :size="13" />查看风格示例<span>{{ selected.name }}</span></summary><div><span>如何开始一项新任务？</span><p>{{ selected.sample }}</p></div></details>
    </section>
    <section class="process-display-panel" aria-label="过程展示设置">
      <div class="reply-style-row">
        <span class="reply-style-icon"><Icon name="ListFilter" :size="18" /></span>
        <div class="reply-style-copy"><label for="personalization-process-display">过程展示</label><p id="process-display-description">{{ zelos.settings.processDisplay === 'detailed' ? '按顺序逐条显示思考和工具，内容默认折叠。' : '合并相邻的思考和工具为进度摘要，内容默认折叠。' }}</p></div>
        <AppSelect id="personalization-process-display" v-model="zelos.settings.processDisplay" class="reply-style-select" :options="[{value:'concise',label:'简洁'},{value:'detailed',label:'详细'}]" :disabled="!zelos.authenticated" aria-label="过程展示" aria-describedby="process-display-description" />
      </div>
    </section>
    <section class="personalization-section" aria-labelledby="personalization-instructions-title">
      <div class="personalization-section-title"><h4 id="personalization-instructions-title"><label for="personalization-instructions">自定义指令</label></h4><small>{{ zelos.settings.customInstructions.length }} / 12000</small></div>
      <p id="personalization-instructions-help" class="personalization-hint">补充你的习惯与要求，会与回复风格一起用于后续对话。</p>
      <Textarea id="personalization-instructions" v-model="zelos.settings.customInstructions" class="personalization-instructions" aria-describedby="personalization-instructions-help" placeholder="例如：先给结论；涉及专业术语时附上解释。" maxlength="12000" :disabled="!zelos.authenticated" />
    </section>
    <section class="personalization-section" aria-labelledby="personalization-about-title">
      <div class="personalization-section-title"><h4 id="personalization-about-title">关于你</h4></div>
      <p class="personalization-hint">帮助 Zelos 更好地称呼你，了解你的工作背景。</p>
      <div class="personalization-fields">
        <label for="personalization-nickname"><span>昵称</span><Input id="personalization-nickname" v-model="zelos.settings.nickname" placeholder="希望如何称呼你" maxlength="60" :disabled="!zelos.authenticated" /></label>
        <label for="personalization-role"><span>职业</span><Input id="personalization-role" v-model="zelos.settings.role" placeholder="例如：产品经理、设计师" maxlength="200" :disabled="!zelos.authenticated" /></label>
      </div>
    </section>
    <Button v-if="!zelos.authenticated" class="personalization-login" @click="zelos.requestLogin()">登录后设置</Button>
  </div>
</template>
<style scoped>
.personalization-page { container-type: inline-size; }
.personalization-heading { margin-bottom: 14px; }
.personalization-heading h3 { margin: 0; font-size: 17px; font-weight: 600; }
.personalization-heading p { margin: 4px 0 0; font-size: 12px; color: var(--wb-tertiary); }
.reply-style-panel,.process-display-panel { border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-surface); overflow: hidden; }
.process-display-panel { margin-top: 10px; }
.reply-style-row { display: flex; align-items: center; gap: 10px; padding: 12px 14px; }
.reply-style-icon { display: grid; place-items: center; width: 34px; height: 34px; flex-shrink: 0; border-radius: 9px; border: 1px solid var(--wb-line); color: var(--wb-secondary); background: var(--wb-panel); }
.reply-style-copy { min-width: 0; flex: 1; }
.reply-style-copy label { font-size: 13px; font-weight: 550; color: var(--wb-text); }
.reply-style-copy p { margin: 3px 0 0; font-size: 11px; line-height: 1.5; color: var(--wb-tertiary); }
.personalization-page :deep(.reply-style-select) { width: 112px; height: 32px; flex-shrink: 0; }
.style-example { border-top: 1px solid var(--wb-line); }
.style-example summary { display: flex; align-items: center; gap: 5px; padding: 8px 14px; list-style: none; cursor: pointer; font-size: 11px; color: var(--wb-secondary); }
.style-example summary::-webkit-details-marker { display: none; }
.style-example summary > span { margin-left: auto; color: var(--wb-tertiary); }
.style-example summary:hover { background: var(--wb-hover); }
.style-example summary:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: -3px; }
.style-example[open] summary > svg { transform: rotate(90deg); }
.style-example > div { margin: 0 14px 12px 32px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--wb-line); background: var(--wb-panel); }
.style-example > div > span { font-size: 11px; color: var(--wb-tertiary); }
.style-example p { margin: 5px 0 0; font-size: 12px; line-height: 1.7; color: var(--wb-secondary); }
.personalization-section { margin-top: 18px; }
.personalization-section-title { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.personalization-section-title h4 { margin: 0; font-size: 13px; font-weight: 550; color: var(--wb-text); }
.personalization-section-title small { font-size: 10px; color: var(--wb-tertiary); font-variant-numeric: tabular-nums; }
.personalization-hint { margin: 5px 0 10px; font-size: 11px; line-height: 1.6; color: var(--wb-tertiary); }
.personalization-page :deep(.personalization-instructions) { width: 100%; height: 104px; min-height: 88px; padding: 10px 12px; resize: vertical; font-size: 12px; line-height: 1.7; border-color: var(--z-border-strong); background: var(--wb-surface); }
.personalization-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; padding: 13px 14px; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-surface); }
.personalization-fields > label { display: grid; gap: 7px; min-width: 0; font-size: 12px; color: var(--wb-secondary); }
.personalization-fields :deep(input) { width: 100%; height: 34px; min-width: 0; font-size: 12px; border-color: var(--z-border-strong); background: var(--wb-canvas); }
.personalization-login { margin-top: 16px; }
@container(max-width: 380px) { .reply-style-row { flex-wrap: wrap; }.personalization-page :deep(.reply-style-select) { width: 100%; }.personalization-fields { grid-template-columns: 1fr; gap: 12px; } }
</style>
