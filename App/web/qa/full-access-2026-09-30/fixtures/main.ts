import { createApp } from 'vue';
import Fixture from './Fixture.vue';
import Icon from '../../../src/components/Icon.vue';
import '../../../src/style.css';
import '../../../src/theme.css';
import '../../../src/visual-system.css';
import '../../../src/menus.css';
import '../../../src/composer.css';
createApp(Fixture).component('Icon', Icon).mount('#app');
