<script setup lang="ts">
import Composer from "@/components/Composer.vue";
import { useZelos } from "@/stores/zelos";
const zelos = useZelos();
</script>
<template>
  <section class="assistant-page">
    <div class="assistant-status">
      <b>云端助理</b
      ><span :class="zelos.modelConfig.configured ? 'brand' : 'muted'"
        >{{ zelos.modelConfig.configured ? "就绪" : "待配置" }}：</span
      ><button @click="zelos.openSettings('models')">
        {{
          zelos.modelConfig.configured
            ? zelos.modelConfig.model
            : "配置模型服务，开始远程任务"
        }}
      </button>
    </div>
    <div class="bottom-composer">
      <Composer compact placeholder="给助理发消息，开始远程任务" />
      <p class="ai-disclaimer">内容由 AI 生成，请仔细甄别</p>
    </div>
  </section>
</template>
