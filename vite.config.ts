import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // 开发期把 /api 转发给本地服务端，SSE 不压缩
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
    },
  },
})
