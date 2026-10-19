<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import ReferenceImage from "@/components/ReferenceImage.vue";
const zelos = useZelos(),
  router = useRouter(),
  query = ref(""),
  category = ref("全部"),
  onlyFavorites = ref(false),
  selected = ref<{
    title: string;
    desc: string;
    category: string;
    style: number;
  } | null>(null);
const cards = [
  {
    title: "打工人小账本",
    desc: "把工资、工时、支出和自由目标装进一个在线账本",
    category: "个人工作台",
    style: 0,
  },
  {
    title: "学习目标管理台",
    desc: "把有终点、有总量的学习目标拆成每天可完成的进度",
    category: "知识与学习",
    style: 1,
  },
  {
    title: "生活全能工作台",
    desc: "把记账、习惯、健康、日程与精神生活装进一个在线工作台",
    category: "个人工作台",
    style: 2,
  },
  {
    title: "装修工作台",
    desc: "施工进度、预算超支、灵感收藏一页管理，手机电脑都能用",
    category: "个人工作台",
    style: 3,
  },
  {
    title: "省省的记账本",
    desc: "一个月花光十个亿的记账工作台，轮盘抽花车、越花越有钱",
    category: "个人工作台",
    style: 4,
  },
  {
    title: "轻盈计划 · 减脂健身助手",
    desc: "单文件中英双语离线减脂追踪台，体重体脂趋势一目了然",
    category: "个人工作台",
    style: 5,
  },
  {
    title: "今日 AI 日报一键生成",
    desc: "一句话生成可交互 HTML AI 晨报，把当日 AI 精选整理成数据可视化表盘",
    category: "信息与资讯",
    style: 6,
  },
  {
    title: "团队 OKR 雷达图",
    desc: "多维度目标达成可视化，一图看清团队健康度",
    category: "办公协同",
    style: 7,
  },
  {
    title: "在大理，偷一间有风景的小院子",
    desc: "让旅行灵感成为可执行的行程方案",
    category: "精选",
    style: 8,
  },
  {
    title: "我的灵感收集板",
    desc: "记录灵感、整理素材，让创意触手可及",
    category: "内容创作",
    style: 9,
  },
  {
    title: "SaaS 服务协议差异报告",
    desc: "快速梳理协议内容和版本间的重要变化",
    category: "办公协同",
    style: 10,
  },
  {
    title: "海阳泥物集 · 纯粹境界",
    desc: "用设计与故事打造独特的品牌主页",
    category: "开发工具",
    style: 11,
  },
];
const filtered = computed(() =>
  cards.filter(
    (c) =>
      (category.value === "全部" || c.category === category.value) &&
      (c.title + c.desc).includes(query.value) &&
      (!onlyFavorites.value || zelos.favorites.includes(c.title)),
  ),
);
async function useIdea() {
  if (!selected.value) return;
  if (!zelos.requireLogin()) return;
  if (!zelos.modelConfig.configured) {
    selected.value = null;
    zelos.openSettings("models");
    return;
  }
  try {
    const id = await zelos.createTask(
      "帮我制作一个" +
        selected.value.title +
        "。请生成可下载的 HTML 或 Markdown 文件。",
    );
    selected.value = null;
    router.push("/task/" + id);
  } catch (e) {
    zelos.fail(e);
  }
}
</script>
<template>
  <section class="inspiration-page scroll-page">
    <div class="inspiration-heading">
      <div>
        <h1>灵感</h1>
        <p>常见工作流沉淀成可复用的任务起点</p>
      </div>
      <SearchBox v-model="query" placeholder="搜索灵感" /><Button
        variant="outline"
        :class="{ pressed: onlyFavorites }"
        @click="onlyFavorites = !onlyFavorites"
        ><Icon name="Star" />我的收藏</Button
      >
    </div>
    <div class="category-row">
      <button
        v-for="c in [
          '全部',
          '精选',
          '个人工作台',
          '办公协同',
          '投资理财',
          '内容创作',
          '数据分析',
          '效率工具',
          '开发工具',
          '知识与学习',
          '信息与资讯',
        ]"
        :class="{ active: category === c }"
        @click="category = c"
      >
        {{ c }}
      </button>
    </div>
    <div class="inspiration-grid">
      <article v-for="card in filtered" class="inspiration-card">
        <button
          :class="['inspiration-thumb', 'thumb-' + (card.style % 6)]"
          @click="selected = card"
        >
          <ReferenceImage
            source="inspiration"
            :x="card.style === 4 ? 340 : [288, 516, 744, 968][card.style % 4]!"
            :y="card.style < 4 ? 223 : card.style < 8 ? 459 : 695"
            :width="card.style === 4 ? 156 : 208"
            :height="card.style < 8 ? 117 : 104"
            :alt="card.title + '预览'"
          />
        </button>
        <div class="inspiration-card-content">
          <button @click="selected = card">
            <b>{{ card.title }}</b
            ><span class="type-badge">HTML</span>
          </button>
          <p>{{ card.desc }}</p>
          <div class="inspiration-author">
            <img :src="asset('creator-avatar-official-')" alt="" /><small
              >Zelos 官方</small
            ><button
              :aria-label="'收藏' + card.title"
              :class="{ brand: zelos.favorites.includes(card.title) }"
              @click="zelos.toggleFavorite(card.title)"
            >
              <Icon name="Star" :size="14" />
            </button>
          </div>
        </div>
      </article>
    </div>
    <EmptyState
      v-if="!filtered.length"
      icon="Search"
      title="没有找到相关灵感"
    />
  </section>
  <Modal
    :open="!!selected"
    @update:open="!$event && (selected = null)"
    :title="selected?.title || '灵感详情'"
    class="inspiration-detail"
    ><img :src="asset('inspiration-fallback-1-')" alt="灵感示例" />
    <p>{{ selected?.desc }}</p>
    <div class="modal-actions">
      <Button variant="outline" @click="selected = null">关闭</Button
      ><Button @click="useIdea"><Icon name="Sparkles" />试试这个灵感</Button>
    </div></Modal
  >
</template>
