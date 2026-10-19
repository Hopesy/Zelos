<script setup lang="ts">
import { ref, watch } from "vue";
import { api, post, remove } from "@/lib/api";
import { useZelos, type StoredFile } from "@/stores/zelos";
import { fileSize } from "@/lib/files";
import { copyText } from '@/lib/clipboard';
const props = defineProps<{ file: StoredFile | null }>();
const emit = defineEmits<{ close: [] }>();
type Share = {
  id: string;
  url: string | null;
  version: number;
  expires: string;
  revoked: string | null;
};
const data = ref<{
    available: boolean;
    reason: string;
    shares: Share[];
  } | null>(null),
  days = ref(7),
  busy = ref(false),
  error = ref("");
const zelos = useZelos();
let generation = 0;
watch(
  () => props.file?.id,
  async (id) => {
    const current = ++generation;
    data.value = null;
    error.value = "";
    busy.value = false;
    if (!id) return;
    try {
      const result = await api(`/files/${id}/shares`);
      if (current === generation) data.value = result;
    } catch (e) {
      if (current === generation) error.value = (e as Error).message;
    }
  },
  { immediate: true },
);
async function publish() {
  if (!props.file || busy.value) return;
  busy.value = true;
  error.value = "";
  const current = generation,
    id = props.file.id;
  try {
    const share = await post<Share>(`/files/${id}/shares`, {
      days: Number(days.value),
      publish: true,
    });
    if (current === generation) data.value?.shares.unshift(share);
  } catch (e) {
    if (current === generation) error.value = (e as Error).message;
  } finally {
    if (current === generation) busy.value = false;
  }
}
async function revoke(share: Share) {
  try {
    await remove(`/artifact-shares/${share.id}`);
    share.revoked = new Date().toISOString();
  } catch (e) {
    zelos.fail(e);
  }
}
async function copy(url: string) {
  try {
    await copyText(url);
    zelos.notify("分享链接已复制");
  } catch {
    zelos.notify("复制失败，请手动选择下方链接");
  }
}
</script>
<template>
  <Modal
    :open="!!file"
    title="分享成果"
    description="发布当前文件的只读副本。之后修改原文件，不会改变这个分享版本。"
    @update:open="!$event && emit('close')"
  >
    <div v-if="file" class="artifact-share-file">
      <Icon name="FileText" :size="24" />
      <div>
        <b>{{ file.name }}</b
        ><small>{{ fileSize(file.size) }} · 版本 {{ file.version || 1 }}</small>
      </div>
      <Icon name="Lock" :size="16" />
    </div>
    <p v-if="error" role="alert" class="form-error">{{ error }}</p>
    <p v-else-if="!data" class="muted">正在加载分享设置…</p>
    <template v-if="data"
      ><p v-if="!data.available" class="artifact-notice">{{ data.reason }}</p>
      <template v-else
        ><div class="artifact-share-settings">
          <span>访问权限</span><b>获得链接的人 · 可查看和下载</b>
        </div>
        <label class="artifact-share-settings"
          >有效期<AppSelect
            v-model="days"
            :options="[
              { value: 1, label: '1 天' },
              { value: 7, label: '7 天' },
              { value: 30, label: '30 天' },
            ]"
          /></label
        ><Button :disabled="busy" class="w-full" @click="publish">{{
          busy ? "正在发布…" : "发布并创建分享链接"
        }}</Button></template
      >
      <div v-if="data.shares.length" class="artifact-shares">
        <h4>分享记录</h4>
        <div
          v-for="share in data.shares"
          :key="share.id"
          class="artifact-share-entry"
        >
          <div>
            <small
              >版本 {{ share.version }} ·
              {{
                share.revoked
                  ? "已撤销"
                  : new Date(share.expires).getTime() <= Date.now()
                    ? "已到期"
                    : "到期 " + new Date(share.expires).toLocaleDateString()
              }}</small
            ><button
              v-if="!share.revoked"
              class="tool-text"
              @click="revoke(share)"
            >
              撤销
            </button>
          </div>
          <template
            v-if="
              !share.revoked &&
              share.url &&
              new Date(share.expires).getTime() > Date.now()
            "
            ><input readonly :value="share.url" aria-label="分享链接" />
            <div>
              <button class="tool-text" @click="copy(share.url!)">
                <Icon name="Copy" :size="14" />复制链接</button
              ><a
                class="tool-text"
                :href="share.url"
                target="_blank"
                rel="noopener noreferrer"
                ><Icon name="ExternalLink" :size="14" />浏览器打开</a
              >
            </div></template
          >
        </div>
      </div>
    </template>
  </Modal>
</template>
