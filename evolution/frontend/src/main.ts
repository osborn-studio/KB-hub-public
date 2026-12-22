// 技术底座 Vue 入口，单页挂载于 KnowHub 导航，沿用会话。
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import './styles.css'
createApp(App).use(createPinia()).mount('#app')
