<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import { post } from "@/lib/api";
import ReferenceImage from "@/components/ReferenceImage.vue";
import SkillPackages from '@/components/SkillPackages.vue';
import {
  experts,
  featuredSkills,
  skills,
  connectors,
  type MarketItem,
} from "@/data/market";
const route = useRoute(),
  router = useRouter(),
  zelos = useZelos(),
  search = ref(""),
  category = ref("全部"),
  subtab = ref("推荐"),
  onlyInstalled = ref(false),
  selected = ref<MarketItem | null>(null),
  createOpen = ref(false),
  customName = ref(""),
  customDescription = ref(""),
  sort = ref("综合"),
  sceneOffset = ref(0);
const kind = computed(() => String(route.params.kind)),
  isExperts = computed(() => kind.value === "experts"),
  label = computed(() =>
    isExperts.value ? "专家" : kind.value === "skills" ? "技能" : "连接器",
  );
const customItems = computed<MarketItem[]>(() =>
  zelos.userSkills
    .filter(
      (s) =>
        !s.native && s.kind === (isExperts.value ? "expert" : "skill") &&
        ![...experts, ...skills].some((t) => t.name === s.name),
    )
    .map((s) => ({
      name: s.name,
      description: s.instructions,
      icon: "Sparkles",
      color: "#00b493",
      author: "我创建的",
      tags: ["自定义"],
    })),
);
const categories = [
  "全部",
  "OPC·一人公司",
  "办公协同",
  "开发工具",
  "投资理财",
  "效率工具",
  "内容创作",
  "信息资讯",
  "教育学习",
  "数据分析",
  "网站部署",
];
const expertCategories = [
  "全部",
  "OPC·一人公司",
  "高校新生攻略",
  "腾讯专家",
  "产品设计",
  "技术工程",
  "金融投资",
  "全球发展",
  "教育学习",
  "游戏空间",
  "数据分析",
];
const scenes = [
  {
    name: "开学季",
    style: "school",
    people: ["校园求职教练", "论文写作导师", "校园活动策划与执行顾问"],
  },
  {
    name: "内容创作",
    style: "writing",
    people: ["内容创作专家团", "内容创作专家", "小红书运营专家"],
  },
  {
    name: "投资分析",
    style: "finance",
    people: ["交易分析团队", "股票研究专家", "腾讯自选股股票投研专家团"],
  },
  {
    name: "法律咨询",
    style: "law",
    people: ["法律顾问", "资深合同专家", "财税合规专家"],
  },
];
const sceneCards = computed(() => [
  ...scenes.slice(sceneOffset.value),
  ...scenes.slice(0, sceneOffset.value),
]);
const scenePosition: Record<string, number> = {
  school: 288,
  writing: 546,
  finance: 804,
  law: 1062,
};
function avatarPosition(name: string) {
  const i = experts.findIndex((e) => e.name === name);
  return i >= 0 && i < 6
    ? { x: [308, 606, 904][i % 3]!, y: i < 3 ? 500 : 666 }
    : null;
}
const items = computed(() => {
  let all = [
    ...(isExperts.value
      ? experts
      : kind.value === "skills"
        ? skills
        : connectors),
    ...customItems.value,
  ];
  if (onlyInstalled.value)
    all = all.filter((i) => zelos.installed.includes(i.name));
  if (category.value !== "全部")
    all = all.filter(
      (i) =>
        i.tags?.includes(category.value) ||
        i.description.includes(category.value.slice(0, 2)) ||
        i.name.includes(category.value.slice(0, 2)),
    );
  all = all.filter((i) =>
    (i.name + i.description).toLowerCase().includes(search.value.toLowerCase()),
  );
  return sort.value === "最新" ? [...all].reverse() : all;
});
watch(kind, () => {
  search.value = "";
  category.value = "全部";
  onlyInstalled.value = false;
});
async function create() {
  if (!customName.value.trim()) return;
  if (!zelos.requireLogin()) return;
  try {
    await post("/skills", {
      name: customName.value,
      instructions: customDescription.value,
      kind: isExperts.value ? "expert" : "skill",
    });
    await zelos.refresh();
    createOpen.value = false;
    zelos.notify("提示词已保存并启用");
  } catch (e) {
    zelos.fail(e);
  }
}
async function useExpert(prompt = "") {
  if (kind.value === "connectors") {
    zelos.notify("该连接器尚未接入授权服务");
    return;
  }
  if (!zelos.requireLogin()) return;
  if (!zelos.modelConfig.configured) {
    selected.value = null;
    zelos.openSettings("models");
    return;
  }
  try {
    const id = await zelos.createTask(
      `请以${selected.value?.name || "专业助理"}的角色帮助我。${selected.value?.description || ""}\n\n${prompt || "请先介绍你能如何帮助我，并询问我的目标。"}`,
    );
    selected.value = null;
    router.push("/task/" + id);
  } catch (e) {
    zelos.fail(e);
  }
}
function install(item: MarketItem) {
  if (kind.value === "connectors") {
    zelos.notify("该连接器第三方互联暂缓开发");
    return;
  }
  return zelos.toggleInstall(
    item.name,
    item.description,
    isExperts.value ? "expert" : "skill",
  );
}
</script>
<template>
  <section class="market-page">
    <header class="market-toolbar">
      <div class="pill-nav">
        <RouterLink
          v-for="item in [
            ['experts', 'Bot', '专家'],
            ['skills', 'WandSparkles', '技能'],
            ['connectors', 'Link', '连接器'],
          ]"
          :to="'/market/' + item[0]"
          :class="{ active: kind === item[0] }"
          ><Icon :name="item[1]!" />{{ item[2] }}</RouterLink
        >
      </div>
      <div class="flex-1" />
      <SearchBox
        v-model="search"
        :placeholder="'搜索' + label + (isExperts ? '职称或描述' : '')"
      /><Button
        v-if="kind !== 'connectors'"
        variant="outline"
        :class="{ pressed: onlyInstalled }"
        @click="onlyInstalled = !onlyInstalled"
        ><Icon :name="isExperts ? 'Bot' : 'CheckSquare'" />{{
          isExperts ? "我的专家" : "我安装的"
        }}<span v-if="!isExperts" class="count-badge">{{
          zelos.installed.length
        }}</span></Button
      ><Button
        v-if="kind !== 'connectors'"
        variant="outline"
        @click="
          customName = '';
          customDescription = '';
          createOpen = true;
        "
        ><Icon name="Plus" />{{
          kind === "skills" ? "添加提示词" : "自定义专家"
        }}</Button
      >
    </header>
    <div class="market-scroll scroll-page">
      <SkillPackages v-if="kind === 'skills'" />
      <p class="capability-note">
        {{
          kind === "connectors"
            ? "连接器目录仅供了解，第三方互联暂缓开发。"
            : "下方为可复用的提示词模板，启用后加入任务指令。技能页另支持原生 SKILL.md 包；第三方服务与多智能体执行仍未接入。"
        }}
      </p>
      <template v-if="isExperts && !onlyInstalled && !search"
        ><h2 class="market-section-title">精选场景</h2>
        <div class="scene-card-track">
          <article
            v-for="scene in sceneCards"
            :class="['expert-scene', 'scene-' + scene.style]"
          >
            <ReferenceImage
              class="scene-photo"
              source="experts"
              :x="scenePosition[scene.style]!"
              :y="146"
              :width="scene.style === 'law' ? 106 : 246"
              :height="49"
            />
            <h3>{{ scene.name }}</h3>
            <button
              v-for="(person, i) in scene.people"
              @click="
                selected = {
                  name: person,
                  description:
                    '为你提供专业、实用的' +
                    scene.name +
                    '建议，帮助你更高效地完成工作。',
                  icon: 'User',
                  color: '#9bbdb3',
                  author: 'Zelos',
                  tags: [scene.name],
                }
              "
            >
              <ReferenceImage
                class="mini-avatar"
                source="experts"
                :x="scenePosition[scene.style]! + 20"
                :y="242 + i * 38"
                :width="24"
                :height="24"
              />{{ person }}
            </button>
          </article>
          <button
            class="scene-next"
            aria-label="下一个精选场景"
            @click="sceneOffset = (sceneOffset + 1) % 4"
          >
            <Icon name="ChevronRight" />
          </button></div
      ></template>
      <template v-if="kind === 'skills' && !onlyInstalled && !search"
        ><div class="section-heading">
          <h2>精选技能</h2>
          <button
            class="muted flex items-center gap-1"
            @click="zelos.notify('已是最新精选技能')"
          >
            <Icon name="RefreshCw" :size="13" />换一换
          </button>
        </div>
        <div class="market-grid featured-skills">
          <article
            v-for="item in featuredSkills"
            class="market-card skill-card"
          >
            <div class="market-card-heading">
              <span class="service-icon" :style="{ color: item.color }"
                ><Icon :name="item.icon" :size="28" /></span
              ><b @click="selected = item">{{ item.name }}</b
              ><button
                :aria-label="'添加' + item.name"
                class="install-button"
                @click="install(item)"
              >
                <Icon
                  :name="zelos.installed.includes(item.name) ? 'Check' : 'Plus'"
                  :size="15"
                />
              </button>
            </div>
            <p>{{ item.description }}</p>
          </article>
        </div></template
      >
      <template v-if="kind !== 'connectors'"
        ><div class="market-heading">
          <div class="market-subtabs">
            <button
              v-for="name in isExperts
                ? ['专家', '专家团']
                : ['推荐', 'SkillHub', '套件']"
              :class="{ active: isExperts ? name === '专家' : subtab === name }"
              @click="
                subtab = name;
                isExperts &&
                  name === '专家团' &&
                  zelos.notify('已显示专家与专家团');
              "
            >
              {{ name }}
            </button>
          </div>
          <div v-if="isExperts" class="sort-pills">
            <button
              v-for="s in ['综合', '最热', '最新']"
              :class="{ active: sort === s }"
              @click="sort = s"
            >
              {{ s }}
            </button>
          </div>
        </div>
        <div class="category-row">
          <button
            v-for="name in isExperts ? expertCategories : categories"
            :class="{ active: category === name }"
            @click="category = name"
          >
            {{ name }}
          </button>
        </div></template
      >
      <div
        :class="['market-grid', { 'connector-grid': kind === 'connectors' }]"
      >
        <article
          v-for="item in items"
          :key="item.name"
          :class="['market-card', isExperts ? 'expert-card' : 'skill-card']"
        >
          <div class="market-card-heading">
            <button
              :class="['service-icon', { 'expert-avatar': isExperts }]"
              :style="{
                color: isExperts ? '#fff' : item.color,
                background: isExperts ? item.color : 'transparent',
              }"
              :aria-label="'查看' + item.name"
              @click="selected = item"
            >
              <ReferenceImage
                v-if="isExperts && avatarPosition(item.name)"
                source="experts"
                :x="avatarPosition(item.name)!.x"
                :y="avatarPosition(item.name)!.y"
                :width="36"
                :height="36"
              /><img
                v-else-if="item.asset"
                :src="asset(item.asset)"
                alt=""
              /><Icon v-else :name="item.icon" :size="isExperts ? 22 : 28" />
            </button>
            <div class="market-card-title" @click="selected = item">
              <b>{{ item.name }}</b
              ><small v-if="item.author">{{ item.author }}</small>
            </div>
            <button
              v-if="!isExperts"
              :aria-label="'添加' + item.name"
              class="install-button"
              @click="install(item)"
            >
              <Icon
                :name="zelos.installed.includes(item.name) ? 'Check' : 'Plus'"
                :size="15"
              />
            </button>
          </div>
          <p @click="selected = item">{{ item.description }}</p>
          <div v-if="isExperts" class="tag-row">
            <span v-for="tag in item.tags">{{ tag }}</span>
          </div>
        </article>
      </div>
      <EmptyState
        v-if="!items.length"
        icon="Search"
        :title="onlyInstalled ? '还没有添加' + label : '没有找到相关' + label"
        description="试试其他关键词或分类"
      />
    </div>
  </section>
  <Modal
    :open="!!selected"
    @update:open="!$event && (selected = null)"
    :title="selected?.name || '详情'"
    class="expert-detail-modal"
    ><template v-if="selected"
      ><div class="expert-detail-header">
        <span class="detail-avatar" :style="{ background: selected.color }"
          ><ReferenceImage
            v-if="avatarPosition(selected.name)"
            source="experts"
            :x="avatarPosition(selected.name)!.x"
            :y="avatarPosition(selected.name)!.y"
            :width="36"
            :height="36" /><Icon
            v-else
            :name="selected.icon"
            :size="32" /></span
        ><span
          ><h2>{{ selected.name }}</h2>
          <small>{{ selected.author || "Zelos 官方" }}</small></span
        ><Button
          class="ml-auto"
          :disabled="kind === 'connectors'"
          @click="isExperts ? useExpert() : install(selected)"
          >{{
            isExperts
              ? "使用专家"
              : zelos.installed.includes(selected.name)
                ? "已添加"
                : "添加" + label
          }}</Button
        >
      </div>
      <p class="expert-description">{{ selected.description }}</p>
      <div class="tag-row">
        <span v-for="tag in selected.tags || ['效率工具', '官方推荐']">{{
          tag
        }}</span>
      </div>
      <h4 v-if="kind !== 'connectors'">你可以这样开始</h4>
      <button
        v-for="prompt in kind === 'connectors'
          ? []
          : [
              '介绍一下你的专业能力',
              '帮我分析当前工作中的问题',
              '根据我的目标，制定一份详细的行动计划',
            ]"
        class="expert-example"
        @click="useExpert(prompt)"
      >
        {{ prompt }}<Icon name="ArrowUp" :size="15" /></button></template
  ></Modal>
  <Modal v-model:open="createOpen" :title="'添加' + label"
    ><label class="field-label"
      >名称<Input v-model="customName" :placeholder="label + '名称'" /></label
    ><label class="field-label"
      >描述<Textarea
        v-model="customDescription"
        placeholder="介绍它的能力与使用方式"
    /></label>
    <div class="modal-actions">
      <Button variant="outline" @click="createOpen = false">取消</Button
      ><Button :disabled="!customName.trim()" @click="create">添加</Button>
    </div></Modal
  >
</template>
