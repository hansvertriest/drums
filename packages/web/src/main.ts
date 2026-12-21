import { tokensCss } from '@drums/artifact-kit';
import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { useHubTabs } from './stores/hub-tabs';
import { useReviewShelf } from './stores/review-shelf';
import { useUi } from './stores/ui';
import { useWorkspaces } from './stores/workspaces';
import './styles/base.css';
import './styles/controls.css';

function boot(): void {
  const tokens = document.createElement('style');
  tokens.textContent = tokensCss;
  document.head.prepend(tokens);
  const app = createApp(App).use(createPinia());
  app.mount('#app');
  void useWorkspaces().boot().catch(useUi().report);
  useWorkspaces().follow();
  useHubTabs().start();
  useReviewShelf().start();
}

boot();
