<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { api, post } from '@/lib/api';
import { useZelos } from '@/stores/zelos';
import EmailCodeInput from './EmailCodeInput.vue';
const zelos=useZelos(), available=ref(false), verified=ref(false), expanded=ref(false), busy=ref(false), code=ref(''), error=ref('');
let generation=0;
watch(() => zelos.user?.id, async id => {
  const current=++generation;available.value=false;verified.value=false;expanded.value=false;busy.value=false;code.value='';error.value='';
  if (!id) return;
  try {const result=await api<{available:boolean;verified:boolean}>('/auth/email');if(current===generation){available.value=result.available;verified.value=result.verified;}}
  catch(e){if(current===generation)error.value=(e as Error).message;}
},{immediate:true});
onBeforeUnmount(() => {generation++;});
async function verify(){
  if(busy.value)return;const current=generation;busy.value=true;error.value='';
  try{await post('/auth/email/verify',{code:code.value});if(current===generation){verified.value=true;expanded.value=false;code.value='';}}
  catch(e){if(current===generation)error.value=(e as Error).message;}
  finally{if(current===generation)busy.value=false;}
}
</script>
<template>
  <section v-if="available||error" class="security-card email-verification-settings">
    <div class="security-heading"><span class="security-icon"><Icon name="Mail" :size="20"/></span><div><h4>邮箱验证</h4><p>{{verified?'已验证，可通过邮箱找回密码。':zelos.user?.email}}</p></div><span v-if="verified" class="email-verified"><Icon name="Check" :size="13"/>已验证</span><Button v-else-if="available&&!expanded" type="button" variant="outline" size="sm" @click="expanded=true">验证邮箱</Button></div>
    <form v-if="available&&expanded&&!verified" class="security-form" @submit.prevent="verify"><EmailCodeInput v-model="code" :email="zelos.user?.email||''" purpose="verify" :disabled="busy"/><div class="email-verification-actions"><Button type="button" variant="ghost" :disabled="busy" @click="expanded=false;code='';error=''">取消</Button><Button type="submit" :disabled="busy||code.length!==6">{{busy?'验证中…':'确认验证'}}</Button></div></form>
    <p v-if="error" class="form-error" role="alert">{{error}}</p>
  </section>
</template>
<style scoped>.security-heading>div{flex:1}.security-heading p{overflow-wrap:anywhere}.email-verified{display:flex;align-items:center;gap:4px;padding:2px 8px;border:1px solid var(--wb-line);border-radius:6px;background:var(--wb-panel);font-size:11px;font-weight:500;color:var(--wb-secondary);white-space:nowrap}.email-verification-actions{display:flex;justify-content:flex-end;gap:8px}</style>
