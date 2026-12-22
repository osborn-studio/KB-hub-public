// 通过同源 KnowHub 登录会话访问，避免建立第二套身份。
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
export default defineConfig({base:'/evolution/',plugins:[vue()]})
