<script setup lang="ts">
import {computed} from 'vue';
const props=withDefaults(defineProps<{provider:string;size?:number}>(),{size:18});
const marks:Record<string,string>={
 'amazon-bedrock':'aws','ant-ling':'antgroup',anthropic:'model:anthropic','azure-openai-responses':'azure',
 baseten:'baseten',cerebras:'cerebras','cloudflare-ai-gateway':'cloudflare','cloudflare-workers-ai':'cloudflare',
 deepseek:'model:deepseek',fireworks:'fireworks','github-copilot':'githubcopilot',google:'google','google-vertex':'google',
 groq:'groq',huggingface:'huggingface','kimi-coding':'kimi',meta:'meta',minimax:'minimax','minimax-cn':'minimax',
 mistral:'mistral',moonshotai:'moonshot','moonshotai-cn':'moonshot',nvidia:'nvidia',openai:'openai','openai-codex':'openai',
 opencode:'opencode','opencode-go':'opencode',openrouter:'openrouter','qwen-token-plan':'model:qwen','qwen-token-plan-cn':'model:qwen',
 'qwen-token-plan-individual':'model:qwen',together:'together','vercel-ai-gateway':'vercel',xai:'xai',xiaomi:'xiaomi',
 'xiaomi-token-plan-ams':'xiaomi','xiaomi-token-plan-cn':'xiaomi','xiaomi-token-plan-sgp':'xiaomi',zai:'zai','zai-coding-cn':'zai',
};
const source=computed(()=>{const mark=marks[props.provider];return mark?mark.startsWith('model:')?`/model-icons/${mark.slice(6)}.svg`:`/provider-icons/${mark}.svg`:'';});
</script>
<template>
 <span class="provider-mark" :data-provider="provider" :style="{width:`${size}px`,height:`${size}px`}" aria-hidden="true">
  <span v-if="source" class="provider-mark-mask" :style="{maskImage:`url(${source})`,WebkitMaskImage:`url(${source})`}"/>
  <Icon v-else :name="provider==='llama.cpp'?'Cpu':'Blocks'" :size="size"/>
 </span>
</template>
<style scoped>
.provider-mark{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;color:currentColor}
.provider-mark-mask{width:100%;height:100%;background:currentColor;mask-size:contain;mask-repeat:no-repeat;mask-position:center}
</style>
