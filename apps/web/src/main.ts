import "./lib/browser-uuid";
import { createApp, watch } from "vue";
import { createPinia } from "pinia";
import { router } from "./router";
import { useZelos } from "./stores/zelos";
import { useArtifacts } from "./stores/artifacts";
import "./style.css";
import "./theme.css";
import "./account.css";
import "./features.css";
import App from "./App.vue";
import Icon from "./components/Icon.vue";
import BrandMark from "./components/BrandMark.vue";
import Modal from "./components/Modal.vue";
import EmptyState from "./components/EmptyState.vue";
import SearchBox from "./components/SearchBox.vue";
import AppSelect from "./components/AppSelect.vue";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Textarea } from "./components/ui/textarea";
import { Switch } from "./components/ui/switch";
const app = createApp(App);
app.use(createPinia()).use(router);
for (const [name, component] of Object.entries({
  Icon,
  BrandMark,
  Modal,
  EmptyState,
  SearchBox,
  AppSelect,
  Button,
  Input,
  Textarea,
  Switch,
}))
  app.component(name, component);
const zelos = useZelos();
watch(() => zelos.user?.id, id => useArtifacts().reset(id), { flush: "sync" });
zelos.restore();
zelos.$subscribe(() => zelos.persist(), { detached: true });
let settingsTimer: ReturnType<typeof setTimeout>;
watch(
  () =>
    JSON.stringify({
      ...zelos.settings,
      model: undefined,
      favorites: zelos.favorites,
    }),
  () => {
    clearTimeout(settingsTimer);
    if (zelos.ready && zelos.authenticated)
      settingsTimer = setTimeout(() => void zelos.saveSettings(), 700);
  },
);
app.config.errorHandler = (error) => {
  console.error(error);
  zelos.fail(error);
};
app.mount("#app");
void zelos.bootstrap();

import "./extensions.css";
import "./visual-system.css";
import "./markdown.css";
import "./composer.css";
import "./artifacts.css";
import "./menus.css";
