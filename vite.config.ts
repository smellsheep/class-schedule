import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: {
    // ICS 解析与学期周次用例按 UTC 编写。不固定时区的话，
    // 东八区等机器上会有 5 个用例因本地时区偏移而失败。
    env: { TZ: 'UTC' },
  },
})
