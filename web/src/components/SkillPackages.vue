<script setup lang="ts">
import { computed, ref } from "vue";
import { useZelos } from "@/stores/zelos";
import { api, post, patch, remove } from "@/lib/api";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
const zelos = useZelos(),
  open = ref(false),
  name = ref(""),
  busy = ref(false),
  error = ref(""),
  files = ref<{ path: string; data: string }[]>([]),
  preview = ref<any>(null);
const directory = ref<HTMLInputElement | null>(null),
  document = ref<HTMLInputElement | null>(null);
const packages = computed(() => zelos.userSkills.filter((s) => s.native));
async function select(event: Event) {
  const input = event.target as HTMLInputElement,
    list = [...(input.files || [])];
  error.value = "";
  try {
    if (!list.length) return;
    if (
      list.length > 80 ||
      list.reduce((sum, f) => sum + f.size, 0) > 1024 * 1024
    )
      throw Error("技能包最多 80 个文件、合计 1 MB");
    const values = [];
    for (const file of list) {
      const path = file.webkitRelativePath
        ? file.webkitRelativePath.split("/").slice(1).join("/")
        : file.name;
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      values.push({ path, data: btoa(binary) });
    }
    const manifest = list.find((f) => f.name === "SKILL.md");
    if (!manifest) throw Error("请选择根目录包含 SKILL.md 的技能文件夹");
    const text = await manifest.text();
    name.value = text.match(/^name:\s*["']?([a-z0-9-]+)/m)?.[1] || "";
    files.value = values;
  } catch (e) {
    files.value = [];
    error.value = (e as Error).message;
  } finally {
    input.value = "";
  }
}
async function install() {
  if (!zelos.requireLogin() || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await post("/skill-packages", { name: name.value, files: files.value });
    await zelos.refresh();
    open.value = false;
    files.value = [];
    zelos.notify("原生技能包已导入，将在下一轮任务中加载");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function toggle(id: string, enabled: boolean) {
  try {
    await patch("/skill-packages/" + id, { enabled });
    await zelos.refresh();
  } catch (e) {
    zelos.fail(e);
  }
}
async function inspect(id: string) {
  try {
    preview.value = await api("/skill-packages/" + id);
  } catch (e) {
    zelos.fail(e);
  }
}
async function uninstall() {
  if (!preview.value) return;
  try {
    await remove("/skills/" + preview.value.id);
    preview.value = null;
    await zelos.refresh();
  } catch (e) {
    zelos.fail(e);
  }
}
function manifestText() {
  const file = preview.value?.package_files?.find(
    (f: any) => f.path === "SKILL.md",
  );
  if (!file) return "";
  return new TextDecoder().decode(
    Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0)),
  );
}
</script>
<template>
  <section class="native-skills">
    <header>
      <div>
        <h3>原生技能包</h3>
        <p>加载 SKILL.md、参考资料与脚本。本机任务会同步固定版本，更新或停用在下次运行生效。</p>
      </div>
      <Button variant="outline" @click="open = true"
        ><Icon name="FolderUp" :size="15" />导入技能包</Button
      >
    </header>
    <div v-for="skill in packages" :key="skill.id" class="native-skill">
      <Icon name="Package" :size="20" />
      <div>
        <b>{{ skill.name }}</b
        ><small>{{ skill.instructions }}</small
        ><code>/skill:{{ skill.name }}</code>
      </div>
      <Button variant="ghost" @click="inspect(skill.id)">查看文件</Button
      ><Switch
        :model-value="skill.enabled"
        :aria-label="`启用 ${skill.name}`"
        @update:model-value="toggle(skill.id, $event)"
      />
    </div>
    <p v-if="!packages.length" class="native-empty">
      尚未导入技能包。下方场景模板仍可直接使用。
    </p>
  </section>
  <Dialog v-model:open="open"
    ><DialogContent class="max-w-xl"
      ><DialogHeader
        ><DialogTitle>导入原生技能包</DialogTitle
        ><DialogDescription
          >选择包含 SKILL.md 的文件夹，或单独选择
          SKILL.md。本机工作空间的技能文件会同步到所选目录，脚本经桌面确认后以本机用户权限执行；云端工作空间使用隔离执行环境。</DialogDescription
        ></DialogHeader
      ><input
        ref="directory"
        type="file"
        webkitdirectory
        multiple
        hidden
        @change="select"
      /><input
        ref="document"
        type="file"
        accept=".md"
        hidden
        @change="select"
      />
      <div class="package-picker">
        <Button variant="outline" @click="directory?.click()"
          >选择技能文件夹</Button
        ><Button variant="outline" @click="document?.click()"
          >选择 SKILL.md</Button
        >
      </div>
      <label class="field-label"
        >技能名称<Input
          v-model="name"
          placeholder="例如 report-review"
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
      /></label>
      <div v-if="files.length" class="package-file-list">
        <div v-for="file in files" :key="file.path">
          <Icon name="File" :size="13" /><code>{{ file.path }}</code>
        </div>
      </div>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <div class="modal-actions">
        <Button variant="outline" @click="open = false">取消</Button
        ><Button :disabled="busy || !files.length || !name" @click="install">{{
          busy ? "正在导入…" : "导入并启用"
        }}</Button>
      </div></DialogContent
    ></Dialog
  >
  <Dialog :open="!!preview" @update:open="!$event && (preview = null)"
    ><DialogContent class="max-w-2xl"
      ><DialogHeader
        ><DialogTitle>{{ preview?.name }}</DialogTitle
        ><DialogDescription
          >{{ preview?.package_files?.length }} 个文件 · 任务中使用 /skill:{{
            preview?.name
          }}</DialogDescription
        ></DialogHeader
      >
      <div class="package-file-list">
        <code v-for="file in preview?.package_files" :key="file.path">{{
          file.path
        }}</code>
      </div>
      <pre class="skill-manifest">{{ manifestText() }}</pre>
      <div class="modal-actions">
        <Button variant="outline" @click="uninstall">卸载技能包</Button
        ><Button @click="preview = null">完成</Button>
      </div></DialogContent
    ></Dialog
  >
</template>
<style scoped>
.native-skills {
  padding: 18px;
  border: 1px solid var(--wb-line);
  border-radius: 12px;
  margin: 0 0 24px;
  background: var(--wb-surface);
}
.native-skills header {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
}
.native-skills h3 {
  font-size: 14px;
  font-weight: 600;
}
.native-skills header p,
.native-empty {
  font-size: 12px;
  color: var(--wb-tertiary);
  margin-top: 6px;
}
.native-empty {
  margin: 18px 0 0;
}
.native-skill {
  display: flex;
  align-items: center;
  gap: 13px;
  padding-top: 16px;
  margin-top: 16px;
  border-top: 1px solid var(--wb-line);
}
.native-skill > div {
  flex: 1;
  min-width: 0;
}
.native-skill b {
  font-size: 13px;
}
.native-skill small {
  display: block;
  color: var(--wb-tertiary);
  font-size: 11px;
  margin: 4px 0;
  overflow-wrap: anywhere;
}
.native-skill code {
  font-size: 10px;
  color: var(--wb-brand);
}
.package-picker {
  display: flex;
  gap: 10px;
}
.package-file-list {
  max-height: 150px;
  overflow: auto;
  display: grid;
  gap: 6px;
  padding: 10px;
  background: var(--wb-panel);
  border-radius: 8px;
  font-size: 11px;
}
.package-file-list > div {
  display: flex;
  gap: 8px;
  align-items: center;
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
@media (max-width: 600px) {
  .native-skills header {
    align-items: flex-start;
    flex-direction: column;
  }
  .native-skill {
    flex-wrap: wrap;
  }
}
</style>
