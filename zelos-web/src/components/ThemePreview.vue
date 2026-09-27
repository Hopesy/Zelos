<script setup lang="ts">
import { brand } from "@/config/brand";
defineProps<{ dark?: boolean }>();
</script>
<template>
  <div
    class="zelos-theme-preview"
    :class="{ 'is-dark': dark }"
    role="img"
    :aria-label="dark ? 'Zelos 深色主题预览' : 'Zelos 浅色主题预览'"
  >
    <div class="preview-window-bar"><i /><i /><i /></div>
    <aside>
      <b><img :src="brand.logo" alt="" />Zelos</b
      ><span class="selected">＋ 新建任务</span><span>助理</span
      ><span>项目</span><span>专家 · 技能 · 连接器</span><span>定时任务</span
      ><span>资料库</span><small>你的 AI 工作伙伴</small>
    </aside>
    <div class="preview-workspace">
      <strong>Zelos, 我帮你</strong>
      <div class="preview-scenes">
        <span>日常办公</span><b>代码开发</b><span>设计创意</span>
      </div>
      <div class="preview-composer">
        <span>今天帮你做些什么？</span><img :src="brand.mascot" alt="" />
        <div>＋<small>选择模型&nbsp; ↑</small></div>
      </div>
      <p>选择工作空间</p>
    </div>
  </div>
</template>
<style scoped>
.zelos-theme-preview {
  position: absolute;
  left: 72px;
  top: 46px;
  width: calc(100% - 144px);
  height: 265px;
  border: 1px solid #0000000d;
  border-radius: 12px;
  background: #fff;
  color: #1a1a1a;
  overflow: hidden;
  box-shadow: 0 12px 24px #00000012;
  display: flex;
  text-align: left;
  font-size: 7px;
}
.preview-window-bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 18px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 9px;
  background: #f1f1f1;
}
.preview-window-bar i {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #c8d2ce;
}
.zelos-theme-preview aside {
  width: 100px;
  background: #f2f2f2;
  flex-shrink: 0;
  padding: 25px 7px 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.zelos-theme-preview aside > b {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  margin-bottom: 7px;
}
.zelos-theme-preview aside img {
  width: 15px;
  height: 15px;
}
.zelos-theme-preview aside > span {
  padding: 2px 4px;
}
.zelos-theme-preview aside .selected {
  background: #e6e6e6;
  border-radius: 4px;
}
.zelos-theme-preview aside > small {
  margin-top: auto;
  font-size: 6px;
  color: #888;
}
.preview-workspace {
  flex: 1;
  min-width: 0;
  padding: 50px 12px 0;
  text-align: center;
}
.preview-workspace > strong {
  font-size: 15px;
  line-height: 24px;
}
.preview-scenes {
  display: flex;
  justify-content: center;
  gap: 4px;
  white-space: nowrap;
  font-size: 6px;
  margin: 8px auto 27px;
}
.preview-scenes > * {
  padding: 3px 5px;
  border-radius: 20px;
  background: #eee;
  color: #777;
}
.preview-scenes > b {
  background: #222;
  color: #fff;
}
.preview-composer {
  position: relative;
  height: 75px;
  border: 1px solid #e5e5e5;
  box-shadow: 0 8px 0 #f6f6f6;
  border-radius: 12px;
  text-align: left;
  padding: 10px;
  color: #888;
}
.preview-composer > img {
  position: absolute;
  right: 3px;
  top: -32px;
  width: 34px;
  height: 34px;
}
.preview-composer > div {
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: 8px;
  display: flex;
  justify-content: space-between;
  color: #777;
}
.preview-composer small {
  font-size: 6px;
}
.preview-workspace > p {
  text-align: left;
  color: #999;
  margin-top: 15px;
  font-size: 6px;
}
.is-dark {
  background: #151515;
  color: #f5f5f5;
}
.is-dark .preview-window-bar,
.is-dark aside {
  background: #202020;
}
.is-dark aside .selected {
  background: #353535;
}
.is-dark .preview-composer {
  background: #242424;
  border-color: #353535;
  box-shadow: 0 8px 0 #202020;
}
.is-dark .preview-scenes > * {
  background: #333;
  color: #aaa;
}
.is-dark .preview-scenes > b {
  background: #ddd;
  color: #222;
}
@media (max-width: 540px) {
  .zelos-theme-preview {
    left: 12px;
    top: 20px;
    width: calc(100% - 24px);
    height: 180px;
  }
  .zelos-theme-preview aside {
    width: 62px;
    font-size: 5px;
    gap: 5px;
    padding-left: 4px;
    padding-right: 4px;
  }
  .preview-workspace {
    padding: 35px 7px 0;
  }
  .preview-workspace > strong {
    font-size: 10px;
  }
  .preview-scenes {
    margin: 5px auto 18px;
    font-size: 4px;
    gap: 1px;
  }
  .preview-composer {
    height: 47px;
    padding: 5px;
    font-size: 4px;
  }
  .preview-composer > img {
    height: 26px;
    width: 26px;
    top: -24px;
  }
  .preview-workspace > p {
    font-size: 4px;
  }
}
</style>
