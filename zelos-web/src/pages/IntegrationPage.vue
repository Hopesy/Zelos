<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
const route = useRoute(),
  zelos = useZelos(),
  agreed = ref(false),
  dialog = ref(false),
  terms = ref(false);
const config: Record<
  string,
  {
    name: string;
    asset: string;
    description: string;
    headline: string;
    intro: string;
    permissions: string[][];
  }
> = {
  docs: {
    name: "腾讯文档",
    asset: "tencent-docs-Bpr",
    description: "让协作更高效，创作更轻松",
    headline: "连接腾讯文档作为 AI 资料库",
    intro:
      "授权后，Zelos 将能读取你的文档内容，为你提供总结提炼、智能问答，以及自动化文档协作与管理。",
    permissions: [
      ["Search", "读取文档与内容", "读取您的各类文件、文件夹及具体内容"],
      ["Pencil", "编辑与管理文件", "代表您进行查看、编辑、创建及管理操作"],
    ],
  },
  ima: {
    name: "ima",
    asset: "ima-DB",
    description: "知识沉淀 · 长期记忆 · 智能调用，你的 AI 知识管家",
    headline: "连接 ima",
    intro:
      "授权后，Zelos 将能访问你的 ima 知识库，为你提供浏览文件、搜索内容，以及引用知识库文件作为上下文。",
    permissions: [
      [
        "Search",
        "浏览你的 ima 知识库",
        "查看你在 ima 中创建的知识库目录和文件结构",
      ],
      [
        "Search",
        "搜索并引用文件内容",
        "在对话中检索并引用 ima 知识库里的文件作为上下文",
      ],
    ],
  },
  lexiang: {
    name: "乐享知识库",
    asset: "lexiang-",
    description: "",
    headline: "连接乐享作为 AI 知识库",
    intro:
      "授权后，Zelos 将能读取你的乐享知识库内容，为你提供总结提炼、智能问答，以及跨知识库的智能检索。",
    permissions: [
      ["Search", "读取知识库与内容", "读取您的团队、知识库、文档及具体内容"],
      ["Pencil", "编辑与管理内容", "代表您进行查看、编辑、创建及管理操作"],
    ],
  },
  mail: {
    name: "智能体邮箱",
    asset: "qq-email-",
    description: "安全高效地使用 Zelos 收发邮件 · 由 Agent Mail 提供服务",
    headline: "开通 Zelos 智能体邮箱",
    intro:
      "智能体邮箱是为你的 Zelos 创建的邮箱。你可以在 Zelos 对话中接收或发送邮件。",
    permissions: [],
  },
};
const service = computed(
  () => config[String(route.params.service)] || config.docs!,
);
watch(
  () => route.params.service,
  () => {
    agreed.value = false;
    dialog.value = false;
  },
);
function connect() {
  dialog.value = false;
  zelos.notify(service.value.name + "第三方互联暂缓开发");
}
</script>
<template>
  <section :class="['integration-page', 'integration-' + route.params.service]">
    <header
      v-if="route.params.service !== 'lexiang'"
      class="integration-heading"
    >
      <h1>{{ service.name }}</h1>
      <p>{{ service.description }}</p>
    </header>
    <div v-if="route.params.service === 'mail'" class="mail-gate">
      <div class="mail-intro">
        <span class="mail-logo"><Icon name="Mail" :size="23" /></span>
        <div>
          <h3>{{ service.headline }}</h3>
          <p>{{ service.intro }}</p>
        </div>
      </div>
      <div class="mail-consent">
        <label
          ><input v-model="agreed" type="checkbox" />我已阅读并同意<button
            @click="terms = true"
          >
            《Agent Mail 服务协议》</button
          >和<button @click="terms = true">《隐私保护指引》</button></label
        ><Button :disabled="!agreed" @click="dialog = true">确认开通</Button>
      </div>
    </div>
    <div v-else class="integration-gate">
      <div class="integration-logos">
        <span class="integration-logo-box"
          ><img :src="asset('zelos-logo')" alt="Zelos" /></span
        ><span class="integration-chevron">›››</span
        ><span class="integration-logo-box service-logo-box"
          ><img :src="asset(service.asset)" :alt="service.name"
        /></span>
      </div>
      <h2>{{ service.headline }}</h2>
      <p>{{ service.intro }}</p>
      <div class="permissions-card">
        <h4>
          {{
            route.params.service === "ima"
              ? "授权后，Zelos 将能够："
              : "即将获取以下权限"
          }}
        </h4>
        <div v-for="permission in service.permissions">
          <Icon :name="permission[0]!" :size="18" /><span
            ><b>{{ permission[1] }}</b
            ><small>{{ permission[2] }}</small></span
          >
        </div>
      </div>
      <Button class="connect-button" @click="dialog = true">{{
        zelos.connected.includes(service.name) ? "管理连接" : "立即前往授权"
      }}</Button
      ><small class="connection-safety"
        ><Icon name="ShieldCheck" :size="12" />{{
          route.params.service === "ima"
            ? "授权仅用于在 Zelos 中访问你的 ima 知识库，可随时在设置中断开。"
            : "Zelos 仅在您执行 AI 任务时调用数据，严格保护隐私"
        }}</small
      >
    </div>
  </section>
  <Modal v-model:open="dialog" :title="'连接' + service.name"
    ><div class="connection-demo">
      <img :src="asset(service.asset)" :alt="service.name" />
      <p>{{ service.name }}第三方互联暂缓开发</p>
      <small
        >需要配置服务方的应用凭据和回调接口。当前可以上传导出的文本资料参与任务。</small
      >
    </div>
    <div class="modal-actions">
      <Button variant="outline" @click="dialog = false">取消</Button
      ><Button @click="connect">知道了</Button>
    </div></Modal
  ><Modal v-model:open="terms" title="服务协议"
    ><p>邮箱第三方互联暂缓开发。正式开放时将提供对应的服务协议与隐私说明。</p>
    <div class="modal-actions">
      <Button @click="terms = false">关闭</Button>
    </div></Modal
  >
</template>
