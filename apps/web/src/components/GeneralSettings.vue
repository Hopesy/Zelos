<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useZelos } from '@/stores/zelos';
import type { GeneralPreferences } from '@/desktop';
import SettingRow from './SettingRow.vue';
import SettingsSelect from './SettingsSelect.vue';
import StorageSettings from './StorageSettings.vue';
import { playNotificationSound } from '@/lib/notification-sound';
const zelos = useZelos(), bridge = window.zelosDesktop?.general;
const native = ref<GeneralPreferences>(), busy = ref(false), error = ref(''), notice = ref('');
const proxyMode = ref('system'), proxyUrl = ref('');
function accept(value: GeneralPreferences) { native.value = value; proxyMode.value = value.proxyMode; proxyUrl.value = value.proxyUrl; }
onMounted(async () => { if (bridge) try { accept(await bridge.status()); } catch (e) { error.value = (e as Error).message; } });
async function save(value: Partial<GeneralPreferences>) {
  if (!bridge || busy.value) return;
  busy.value = true; error.value = ''; notice.value = '';
  try { accept(await bridge.save(value)); notice.value = '已保存'; }
  catch (e) { if (native.value && value.proxyMode !== 'manual') accept(native.value); error.value = (e as Error).message; }
  finally { busy.value = false; }
}
function selectProxy(mode: string) { proxyMode.value = mode; if (mode !== 'manual') void save({ proxyMode: mode as GeneralPreferences['proxyMode'] }); }
function selectSound(value: string) { zelos.settings.notificationSound = value; void playNotificationSound(value); }
</script>
<template>
  <h3>常规</h3>
  <div class="settings-card">
    <SettingRow title="语言"><span class="language-value">简体中文</span></SettingRow>
    <SettingRow title="主题"><div class="theme-toggle" role="group" aria-label="主题"><button v-for="theme in [{id:'light',name:'浅色',icon:'Sun'},{id:'dark',name:'深色',icon:'Moon'}]" :key="theme.id" type="button" :class="{ selected: zelos.settings.theme === theme.id }" :aria-pressed="zelos.settings.theme === theme.id" @click="zelos.settings.theme = theme.id"><Icon :name="theme.icon" :size="15" />{{ theme.name }}</button></div></SettingRow>
    <SettingRow title="链接打开方式" :description="bridge ? '按需模式在应用内打开本地预览，其他链接使用系统浏览器。按住 Ctrl 点击可在系统浏览器打开。' : '网页中的链接会在浏览器新标签页打开。'"><SettingsSelect v-if="bridge" v-model="zelos.settings.linkOpenMode" label="链接打开方式" :options="[{value:'auto',label:'按需（默认）'},{value:'internal',label:'应用内打开'},{value:'browser',label:'系统浏览器'}]" /><span v-else class="muted">浏览器</span></SettingRow>
    <SettingRow title="字体大小"><div class="font-slider"><input v-model.number="zelos.settings.fontSize" aria-label="字体大小" type="range" min="12" max="20" step="1" /><div><span>小</span><span>{{ zelos.settings.fontSize }} px</span><span>大</span></div></div></SettingRow>
  </div>
  <template v-if="windowDesktop">
    <h3>运行与网络</h3>
    <div class="settings-card">
      <SettingRow title="允许锁屏运行" description="保持应用运行，让后台任务继续执行。主动休眠或关机仍会中断本机任务。"><SettingsSelect :model-value="native?.lockRun || 'off'" label="允许锁屏运行" :disabled="busy || !native" :options="[{value:'off',label:'关闭'},{value:'background',label:'后台运行'},{value:'screen',label:'保持屏幕唤醒'}]" @update:model-value="(value: string) => save({lockRun:value as GeneralPreferences['lockRun']})" /></SettingRow>
      <SettingRow title="开机自启" :description="!native ? '正在读取启动设置…' : native.supportsAutoStart ? '登录电脑后自动启动 Zelos。' : '当前运行环境不支持开机自启。'"><Switch :model-value="native?.autoStart || false" aria-label="开机自启" :disabled="busy || !native?.supportsAutoStart" @update:model-value="(value: boolean) => save({autoStart:!!value})" /></SettingRow>
      <SettingRow title="网络代理" description="设置桌面应用的网络连接方式，保存后立即生效。"><SettingsSelect :model-value="proxyMode" label="网络代理" :disabled="busy || !native" :options="[{value:'system',label:'跟随系统'},{value:'direct',label:'直接连接'},{value:'manual',label:'手动设置'}]" @update:model-value="selectProxy" /></SettingRow>
      <form v-if="proxyMode === 'manual'" class="proxy-form" @submit.prevent="save({proxyMode:'manual',proxyUrl})"><label for="proxy-address">代理地址</label><div><Input id="proxy-address" v-model="proxyUrl" placeholder="http://127.0.0.1:7890" :disabled="busy" autocomplete="off" /><Button type="submit" variant="outline" :disabled="busy || !proxyUrl.trim()">保存</Button></div></form>
    </div>
    <p v-if="!bridge" class="settings-hint">重启桌面应用后可使用这些设置。</p>
  </template>
  <p v-if="error" class="form-error" role="alert">{{ error }}</p><p v-else-if="notice" class="settings-hint" role="status">{{ notice }}</p>
  <StorageSettings />
  <h3>通知</h3>
  <div class="settings-card">
    <SettingRow title="客户端通知" description="仅在需要授权、答复或处理异常时提醒一次。普通结果保留在通知中心。"><Switch v-model="zelos.settings.clientNotifications" aria-label="客户端通知" :disabled="!zelos.authenticated" /></SettingRow>
    <SettingRow title="通知提示音" description="仅用于应用内的必要提醒，默认静音；选择后可试听。"><SettingsSelect :model-value="zelos.settings.notificationSound" label="通知提示音" :disabled="!zelos.authenticated" :options="[{value:'lively',label:'灵动'},{value:'sunny',label:'晴朗'},{value:'calm',label:'沉稳'},{value:'none',label:'无音效'}]" @update:model-value="selectSound" /></SettingRow>
  </div>
</template>
<script lang="ts">
const windowDesktop = Boolean(window.zelosDesktop);
</script>
<style scoped>
.theme-toggle{display:flex;align-items:center;gap:3px;padding:3px;border:1px solid var(--wb-line);border-radius:9px;background:var(--wb-panel)}.theme-toggle button{display:flex;align-items:center;justify-content:center;gap:7px;padding:6px 13px;border-radius:6px;color:var(--wb-tertiary);font-size:12px;font-weight:500;transition:all 120ms ease}.theme-toggle button.selected{background:var(--wb-surface);color:var(--wb-text);box-shadow:0 1px 2.5px rgba(0,0,0,.08),0 0 0 1px var(--wb-line)}.language-value{font-size:12px;color:var(--wb-secondary);padding-right:10px}.proxy-form{display:grid;gap:8px;padding:0 16px 18px;font-size:12px}.proxy-form>div{display:flex;gap:8px}.proxy-form input{min-width:0;flex:1}
</style>
