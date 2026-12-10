import { defineConfig } from '@playwright/test'

// 纯状态机单元测试：不起浏览器、不起 dev server，直接跑 TS 领域逻辑。
export default defineConfig({
  testDir: './tests/unit',
  timeout: 15000,
  reporter: [['list']],
  workers: 1,
})
