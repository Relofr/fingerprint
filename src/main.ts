import { createApp } from 'vue'
import App from './App.vue'
import { initAnalytics } from './analytics/analytics'
import '@fontsource-variable/google-sans'
import '@fontsource/pridi/700.css'
import './assets/main.css'

initAnalytics()
createApp(App).mount('#app')
