import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// L1/L2 用 node 环境；组件测试（*.test.tsx）在文件头用
// `// @vitest-environment jsdom` 单独切换到 jsdom。
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    include: [
      'server/**/*.test.ts',
      'src/shared/**/*.test.ts',
      'src/**/*.test.tsx',
    ],
    coverage: {
      provider: 'v8',
      include: ['server/**/*.ts', 'src/**/*.ts', 'src/**/*.tsx'],
      exclude: ['**/*.test.ts', '**/*.test.tsx', 'src/main.tsx'],
      // Windows 下清理 coverage 目录可能被安全删除钩子拦截，关闭自动清理
      clean: false,
    },
  },
})
