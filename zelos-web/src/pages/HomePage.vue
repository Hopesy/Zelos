<script setup lang="ts">
import { computed, ref } from "vue";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import Composer from "@/components/Composer.vue";
const zelos = useZelos(),
  composer = ref<InstanceType<typeof Composer> | null>(null),
  chipOffset = ref(0);
const scenes = [
  ["office", "Coffee", "日常办公"],
  ["code", "Code2", "代码开发"],
  ["design", "Palette", "设计创意"],
];
const chips: Record<string, string[][]> = {
  code: [
    ["Code2", "日常开发"],
    ["Globe", "网站开发"],
    ["Share2", "小程序"],
    ["Bot", "Agent 应用"],
    ["WandSparkles", "Skill 开发"],
    ["Share2", "CI/CD"],
    ["Terminal", "代码审查"],
  ],
  office: [
    ["FileText", "文档处理"],
    ["ChartNoAxesCombined", "金融服务"],
    ["ChartNoAxesCombined", "数据分析及可视化"],
    ["LayoutGrid", "个人工作台"],
    ["Presentation", "幻灯片"],
    ["Search", "研究调研"],
  ],
  design: [
    ["Image", "生成图片"],
    ["Video", "生成视频"],
    ["Palette", "品牌设计"],
    ["PenTool", "视觉海报"],
    ["Image", "运营海报"],
    ["Presentation", "PPT 设计"],
  ],
};
const activeChips = computed(() => {
  const c = chips[zelos.settings.scene] || chips.code!;
  return [...c.slice(chipOffset.value), ...c.slice(0, chipOffset.value)].slice(
    0,
    6,
  );
});
function scene(id: string) {
  zelos.settings.scene = id;
  chipOffset.value = 0;
}
</script>
<template>
  <section class="home-page">
    <button class="reward-pill" @click="zelos.openSettings('models')">
      <Icon name="CheckSquare" :size="14" />{{
        zelos.modelConfig.configured
          ? "模型已就绪，开始你的工作"
          : "配置模型，开启你的 AI 工作"
      }}<Icon name="ChevronRight" :size="11" />
    </button>
    <div class="home-container">
      <div class="home-main">
        <h1>Zelos, 我帮你</h1>
        <div class="scene-track" role="tablist" aria-label="工作场景">
          <button
            v-for="s in scenes"
            :key="s[0]"
            role="tab"
            :aria-selected="zelos.settings.scene === s[0]"
            :class="{ active: zelos.settings.scene === s[0] }"
            @click="scene(s[0]!)"
          >
            <Icon :name="s[1]!" />{{ s[2] }}
          </button>
        </div>
        <div class="home-input-area">
          <div class="suggestion-row">
            <button
              v-for="chip in activeChips"
              :key="chip[1]"
              class="suggestion-chip"
              @click="composer?.setPrompt('帮我' + chip[1])"
            >
              <Icon :name="chip[0]!" />{{ chip[1] }}</button
            ><button
              class="chip-next"
              aria-label="更多场景"
              @click="
                chipOffset =
                  (chipOffset + 1) % (chips[zelos.settings.scene]?.length || 6)
              "
            >
              <Icon name="ChevronRight" :size="14" />
            </button>
          </div>
          <div class="mascot">
            <img :src="asset('zelos-orbit')" alt="Zelos Agent" />
          </div>
          <Composer
            ref="composer"
            :design="zelos.settings.scene === 'design'"
          />
        </div>
      </div>
    </div>
  </section>
</template>
