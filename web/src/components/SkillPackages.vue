<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useZelos, type Skill } from "@/stores/zelos";
import { api, post, patch, remove } from "@/lib/api";
import LocalResources from './LocalResources.vue';
import {
  catalogDate,
  skillCatalog,
  matchesCatalog,
  type SkillCatalogItem,
} from "@/catalog/plugins";
const zelos = useZelos();
const windowDesktop = !!window.zelosDesktop?.resources;
const view = ref("discover"),
  query = ref(""),
  category = ref("全部");
const selected = ref<SkillCatalogItem | null>(null),
  preview = ref<any>(null);
const open = ref(false),
  creating = ref(false),
  name = ref(""),
  description = ref(""),
  instructions = ref("");
const busy = ref(false),
  error = ref(""),
  files = ref<{ path: string; data: string }[]>([]);
const directory = ref<HTMLInputElement | null>(null),
  documentInput = ref<HTMLInputElement | null>(null);
const categories = ["全部", "办公", "创作", "开发", "效率"];
const catalog = computed(() =>
  skillCatalog.filter(
    (item) =>
      (category.value === "全部" || category.value === item.category) &&
      matchesCatalog(query.value, item.name, item.description, item.id),
  ),
);
const packages = computed(() =>
  zelos.userSkills.filter((item) =>
    matchesCatalog(query.value, item.name, item.instructions),
  ),
);
let epoch = 0;
watch(
  () => zelos.user?.id,
  () => {
    epoch++;
    busy.value = false;
    open.value = creating.value = false;
    selected.value = preview.value = null;
    files.value = [];
    name.value =
      description.value =
      instructions.value =
      error.value =
      query.value =
        "";
  },
);
onBeforeUnmount(() => epoch++);
function encode(text: string | Uint8Array) {
  const bytes =
    typeof text === "string" ? new TextEncoder().encode(text) : text;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
async function mutate(action: () => Promise<unknown>, complete: () => void) {
  if (busy.value || !zelos.requireLogin()) return;
  const version = epoch;
  busy.value = true;
  error.value = "";
  try {
    await action();
    if (version !== epoch) return;
    await zelos.refresh();
    if (version !== epoch) return;
    complete();
  } catch (cause) {
    if (version === epoch) error.value = (cause as Error).message;
  } finally {
    if (version === epoch) busy.value = false;
  }
}
function beginImport() {
  if (busy.value) return;
  selected.value = null;
  if (!zelos.requireLogin()) return;
  selected.value = null;
  name.value = "";
  files.value = [];
  error.value = "";
  open.value = true;
}
function beginCreate() {
  if (busy.value) return;
  if (!zelos.requireLogin()) return;
  name.value = description.value = instructions.value = error.value = "";
  creating.value = true;
}
async function select(event: Event) {
  const input = event.target as HTMLInputElement,
    list = [...(input.files || [])],
    version = epoch;
  error.value = "";
  files.value = [];
  try {
    if (!list.length) return;
    if (
      list.length > 80 ||
      list.reduce((sum, file) => sum + file.size, 0) > 1024 * 1024
    )
      throw Error("技能包最多 80 个文件、合计 1 MB");
    const values = [];
    for (const file of list) {
      const path = file.webkitRelativePath
        ? file.webkitRelativePath.split("/").slice(1).join("/")
        : file.name;
      values.push({
        path,
        data: encode(new Uint8Array(await file.arrayBuffer())),
      });
    }
    const manifest = values.find((file) => file.path === "SKILL.md");
    if (!manifest) throw Error("请选择根目录包含 SKILL.md 的技能文件夹");
    const text = new TextDecoder().decode(
      Uint8Array.from(atob(manifest.data), (c) => c.charCodeAt(0)),
    );
    if (version !== epoch) return;
    name.value = text.match(/^name:\s*["']?([a-z0-9-]+)/m)?.[1] || "";
    files.value = values;
  } catch (cause) {
    if (version === epoch) error.value = (cause as Error).message;
  } finally {
    input.value = "";
  }
}
function installed() {
  open.value = creating.value = false;
  files.value = [];
  view.value = "mine";
  query.value = "";
  zelos.notify("技能已保存，将在下一轮任务中生效");
}
function install() {
  return mutate(
    () =>
      post("/skill-packages", { name: name.value.trim(), files: files.value }),
    installed,
  );
}
function create() {
  const text = `---\nname: ${name.value.trim()}\ndescription: ${JSON.stringify(description.value.trim())}\n---\n\n${instructions.value.trim()}\n`;
  return mutate(
    () =>
      post("/skill-packages", {
        name: name.value.trim(),
        files: [{ path: "SKILL.md", data: encode(text) }],
      }),
    installed,
  );
}
function toggle(skill: Skill, enabled: boolean) {
  return mutate(
    () => patch("/skill-packages/" + skill.id, { enabled }),
    () => {},
  );
}
async function inspect(skill: Skill) {
  if (busy.value) return;
  const version = epoch;
  busy.value = true;
  error.value = "";
  try {
    const value = skill.native
      ? await api("/skill-packages/" + skill.id)
      : { ...skill, package_files: [] };
    if (version === epoch) preview.value = value;
  } catch (cause) {
    if (version === epoch) error.value = (cause as Error).message;
  } finally {
    if (version === epoch) busy.value = false;
  }
}
function uninstall() {
  if (preview.value)
    return mutate(
      () => remove("/skills/" + preview.value.id),
      () => {
        preview.value = null;
      },
    );
}
const manifestText = computed(() => {
  const file = preview.value?.package_files?.find(
    (item: any) => item.path === "SKILL.md",
  );
  return file
    ? new TextDecoder().decode(
        Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0)),
      )
    : preview.value?.instructions || "";
});
const existing = computed(() =>
  zelos.userSkills.some((skill) => skill.name === name.value.trim()),
);
</script>
<template>
  <div class="plugin-section-heading">
    <div>
      <h2>让工作流程成为技能</h2>
      <p>发现常用技能，或把自己的方法保存下来反复使用。</p>
    </div>
    <div class="skill-heading-actions">
      <Button variant="outline" @click="beginImport"
        ><Icon name="FolderUp" :size="15" />导入技能</Button
      ><Button @click="beginCreate"
        ><Icon name="Plus" :size="15" />创建技能</Button
      >
    </div>
  </div>
  <div class="plugin-filterbar">
    <div class="plugin-views" aria-label="技能视图">
      <button
        :class="{ active: view === 'discover' }"
        @click="
          view = 'discover';
          query = '';
        "
      >
        发现技能</button
      ><button
        :class="{ active: view === 'mine' }"
        @click="
          view = 'mine';
          query = '';
        "
      >
        我的技能 <small>{{ zelos.userSkills.length }}</small>
      </button>
      <button v-if="windowDesktop" :class="{ active: view === 'local' }" @click="view = 'local'; query = ''">从本机导入</button>
    </div>
    <SearchBox v-if="view !== 'local'" v-model="query" placeholder="搜索技能" />
  </div>
  <p
    v-if="error && !open && !creating && !preview"
    class="form-error"
    role="alert"
  >
    {{ error }}
  </p>
  <LocalResources v-if="view === 'local'" kind="skill" />
  <template v-else-if="view === 'discover'">
    <div class="plugin-category-tabs">
      <button
        v-for="item in categories"
        :key="item"
        :class="{ active: category === item }"
        @click="category = item"
      >
        {{ item }}
      </button>
    </div>
    <div class="plugin-card-grid">
      <button
        v-for="item in catalog"
        :key="item.id"
        class="plugin-card"
        @click="selected = item"
      >
        <div class="plugin-card-top">
          <span class="plugin-icon" :style="{ color: item.color }"
            ><Icon :name="item.icon" :size="24" /></span
          ><span class="plugin-card-status">{{ item.category }}</span>
        </div>
        <h3>{{ item.name }}</h3>
        <p>{{ item.description }}</p>
        <footer>
          <small>OpenAI</small><Icon name="ChevronRight" :size="15" />
        </footer>
      </button>
    </div>
    <EmptyState
      v-if="!catalog.length"
      icon="Search"
      title="没有找到相关技能"
      description="换个关键词，或导入自己的技能包"
    />
    <p class="plugin-source">
      目录来源：ChatGPT 可用技能 ·
      {{ catalogDate }}。导入对应技能包后，可在“我的技能”中启用。
    </p>
  </template>
  <template v-else>
    <div class="plugin-card-grid">
      <article
        v-for="skill in packages"
        :key="skill.id"
        class="plugin-card installed-skill"
      >
        <div class="plugin-card-top">
          <span class="plugin-icon"
            ><Icon
              :name="skill.native ? 'Package' : 'FileText'"
              :size="23" /></span
          ><span
            class="plugin-card-status"
            :class="{ enabled: skill.enabled }"
            >{{ skill.enabled ? "已启用" : "已停用" }}</span
          >
        </div>
        <button
          class="plugin-card-title"
          :disabled="busy"
          @click="inspect(skill)"
        >
          <h3>{{ skill.name }}</h3>
        </button>
        <p>{{ skill.instructions }}</p>
        <footer>
          <Button variant="ghost" :disabled="busy" @click="inspect(skill)">{{
            skill.native ? "查看文件" : "查看指令"
          }}</Button
          ><Switch
            :model-value="skill.enabled"
            :disabled="busy"
            :aria-label="`启用 ${skill.name}`"
            @update:model-value="toggle(skill, $event)"
          />
        </footer>
      </article>
    </div>
    <EmptyState
      v-if="!packages.length"
      icon="WandSparkles"
      :title="query ? '没有找到相关技能' : '还没有添加技能'"
      :description="
        query ? '试试其他关键词' : '导入 SKILL.md 技能包，或创建自己的工作流程'
      "
    />
  </template>
  <Modal
    :open="!!selected"
    :title="selected?.name || '技能'"
    class="plugin-detail-modal"
    @update:open="!$event && (selected = null)"
    ><template v-if="selected"
      ><div class="plugin-detail-meta">
        <span class="plugin-icon" :style="{ color: selected.color }"
          ><Icon :name="selected.icon" :size="26" /></span
        ><span>{{ selected.sourceName }}</span>
      </div>
      <p class="plugin-detail-description">{{ selected.description }}</p>
      <p class="plugin-detail-description">
        导入该技能的 SKILL.md 和配套文件后，在 Zelos
        中启用。涉及图像、桌面操作或外部服务的技能，还需提供它所依赖的工具。
      </p>
      <div class="modal-actions">
        <a
          class="text-link"
          href="https://learn.chatgpt.com/docs/build-skills"
          target="_blank"
          rel="noopener noreferrer"
          >了解技能格式</a
        ><Button @click="beginImport">导入技能包</Button>
      </div></template
    ></Modal
  >
  <Modal
    :open="open"
    title="导入技能包"
    class="plugin-detail-modal"
    @update:open="!busy && (open = $event)"
  >
    <p class="plugin-detail-description">
      选择包含 SKILL.md 的文件夹，保留参考资料和脚本；也可以只导入一个 SKILL.md
      文件。
    </p>
    <input
      ref="directory"
      type="file"
      webkitdirectory
      multiple
      hidden
      @change="select"
    /><input
      ref="documentInput"
      type="file"
      accept=".md"
      hidden
      @change="select"
    />
    <div class="package-picker">
      <Button variant="outline" :disabled="busy" @click="directory?.click()"
        >选择技能文件夹</Button
      ><Button
        variant="outline"
        :disabled="busy"
        @click="documentInput?.click()"
        >选择 SKILL.md</Button
      >
    </div>
    <label class="field-label"
      >技能名称<Input
        v-model="name"
        :disabled="busy"
        placeholder="例如 report-review"
    /></label>
    <div v-if="files.length" class="package-file-list">
      <code v-for="file in files" :key="file.path">{{ file.path }}</code>
    </div>
    <p v-if="existing" class="settings-hint">
      同名技能已存在，导入会更新它的文件并启用。
    </p>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <div class="modal-actions">
      <Button variant="outline" :disabled="busy" @click="open = false"
        >取消</Button
      ><Button
        :disabled="busy || !files.length || !name.trim()"
        @click="install"
        >{{ busy ? "正在导入…" : "导入并启用" }}</Button
      >
    </div>
  </Modal>
  <Modal
    :open="creating"
    title="创建技能"
    class="plugin-detail-modal"
    @update:open="!busy && (creating = $event)"
  >
    <form class="skill-create-form" @submit.prevent="create">
      <label class="field-label"
        >名称<Input
          v-model="name"
          required
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          maxlength="64"
          placeholder="例如 weekly-report"
          :disabled="busy" /></label
      ><label class="field-label"
        >什么时候使用<Input
          v-model="description"
          required
          maxlength="1024"
          placeholder="描述技能的用途和适用场景"
          :disabled="busy" /></label
      ><label class="field-label"
        >工作指令<Textarea
          v-model="instructions"
          required
          rows="7"
          placeholder="写下工作步骤、要求和交付标准"
          :disabled="busy"
      /></label>
      <p v-if="existing" class="settings-hint">
        保存会替换同名技能的全部文件，并启用新指令。
      </p>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <div class="modal-actions">
        <Button
          type="button"
          variant="outline"
          :disabled="busy"
          @click="creating = false"
          >取消</Button
        ><Button
          type="submit"
          :disabled="
            busy || !name.trim() || !description.trim() || !instructions.trim()
          "
          >{{ busy ? "正在保存…" : "保存并启用" }}</Button
        >
      </div>
    </form>
  </Modal>
  <Modal
    :open="!!preview"
    :title="preview?.name || '技能详情'"
    class="plugin-detail-modal"
    @update:open="!busy && !$event && (preview = null)"
  >
    <p class="plugin-detail-description">
      {{
        preview?.package_files?.length
          ? `${preview.package_files.length} 个文件 · /skill:${preview.name}`
          : "自定义指令"
      }}
    </p>
    <div v-if="preview?.package_files?.length" class="package-file-list">
      <code v-for="file in preview.package_files" :key="file.path">{{
        file.path
      }}</code>
    </div>
    <pre class="skill-manifest">{{ manifestText }}</pre>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <div class="modal-actions">
      <Button variant="outline" :disabled="busy" @click="uninstall"
        >卸载技能</Button
      ><Button :disabled="busy" @click="preview = null">完成</Button>
    </div>
  </Modal>
</template>
<style scoped>
.skill-heading-actions,
.package-picker {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
.skill-create-form {
  display: grid;
  gap: 16px;
}
.installed-skill > p {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.package-file-list {
  max-height: 150px;
  overflow: auto;
  display: grid;
  gap: 6px;
  padding: 12px;
  background: var(--wb-panel);
  border-radius: 8px;
  font-size: 11px;
  overflow-wrap: anywhere;
}
.skill-manifest {
  font:
    12px/1.7 ui-monospace,
    Consolas,
    monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 320px;
  overflow: auto;
  padding: 12px;
  background: var(--wb-panel);
  border-radius: 8px;
}
</style>
