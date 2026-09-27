<script setup lang="ts">
import { ref, computed } from "vue";
import { useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import { formatDate } from "@/lib/api";
const zelos = useZelos(),
  router = useRouter(),
  search = ref(""),
  createOpen = ref(false),
  name = ref(""),
  description = ref("");
const projects = computed(() =>
  zelos.projects.filter((x) => x.title.includes(search.value)),
);
const templates = [
  ["产品需求全流程", "从需求规划、PRD 到开发测试验收"],
  ["市场调研与竞品分析", "深度调研、竞品拆解、报告评审"],
  ["团队知识库", "持续沉淀 SOP、经验和 FAQ"],
  ["项目交付", "管理客户需求、计划、风险和周报"],
  ["Bug 跟踪/测试验收", "持续跟踪 Bug，统一测试用例和验收结论"],
];
function enter(id: string) {
  zelos.visitedProject = true;
  router.push("/projects/" + id);
}
async function create() {
  if (!name.value.trim()) return;
  if (!zelos.requireLogin()) return;
  try {
    const project = await zelos.createProject(
      name.value.trim(),
      description.value,
    );
    createOpen.value = false;
    enter(project.id);
  } catch (error) {
    zelos.fail(error);
  }
}
</script>
<template>
  <section class="projects-page scroll-page">
    <div class="project-hero">
      <div>
        <h1>项目</h1>
        <p>组织任务与资料，让工作持续推进</p>
        <Button
          @click="
            name = '';
            description = '';
            createOpen = true;
          "
          ><Icon name="Plus" />新建项目</Button
        >
      </div>
      <img :src="asset('landing-hero-')" alt="与 AI 团队共同推进项目" />
    </div>
    <div class="section-heading">
      <h2>我的项目</h2>
      <SearchBox v-model="search" placeholder="搜索项目" />
    </div>
    <div class="project-grid">
      <button
        v-for="project in projects"
        class="project-card"
        @click="enter(project.id)"
      >
        <span class="project-card-icon"><Icon name="Share2" :size="20" /></span
        ><span
          ><b>{{ project.title }}</b
          ><small>{{ formatDate(project.created) }}</small></span
        ><Icon name="Ellipsis" :size="15" class="ml-auto muted" />
      </button>
    </div>
    <p v-if="!projects.length" class="muted py-6">没有找到项目</p>
    <h2 class="template-heading">从模板创建</h2>
    <div class="project-grid">
      <button
        v-for="template in templates"
        class="project-card"
        @click="
          name = template[0]!;
          description = template[1]!;
          createOpen = true;
        "
      >
        <span class="project-card-icon"><Icon name="Share2" :size="20" /></span
        ><span
          ><b>{{ template[0] }}</b
          ><small>{{ template[1] }}</small></span
        >
      </button>
    </div>
  </section>
  <Modal
    v-model:open="createOpen"
    title="新建项目"
    description="创建一个空间，让工作持续推进"
    ><label class="field-label"
      >项目名称<Input
        v-model="name"
        placeholder="给项目起个名字"
        maxlength="50"
        @keydown.enter="create" /></label
    ><label class="field-label"
      >项目描述<Textarea
        v-model="description"
        placeholder="介绍项目的目标与背景"
    /></label>
    <div class="modal-actions">
      <Button variant="outline" @click="createOpen = false">取消</Button
      ><Button :disabled="!name.trim()" @click="create">创建项目</Button>
    </div></Modal
  >
</template>
