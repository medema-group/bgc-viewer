import { createApp } from 'vue'
import App from './App.vue'
import { initApi } from './services/api'

// The app's components use the API as they are set up, so it is settled first
initApi().finally(() => createApp(App).mount('#app'))
