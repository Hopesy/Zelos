import { createApp } from 'vue';
import DesktopExitDialog from '@/components/DesktopExitDialog.vue';
import './style.css';
import './theme.css';
import './visual-system.css';

const theme = matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () => {
  document.documentElement.classList.toggle('dark', theme.matches);
  document.documentElement.dataset.theme = theme.matches ? 'dark' : 'light';
};
applyTheme();
theme.addEventListener('change', applyTheme);
const query = new URLSearchParams(location.search);
document.documentElement.dataset.exitSurface = query.get('surface') === 'workspace' ? 'workspace' : 'tray';
createApp(DesktopExitDialog, {
  active: Number(query.get('active')), scheduled: Number(query.get('scheduled')),
  local: query.get('local') === 'true', background: query.get('background') === 'true', unknown: query.get('unknown') === 'true',
  onChoose: window.zelosExit?.choose,
}).mount('#app');
