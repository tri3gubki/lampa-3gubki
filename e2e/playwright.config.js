// Конфиг e2e поверх герметичного стенда: фронт palinka-web на :8096
// (см. ../test-stand/docker-compose.yml). Один воркер — Лампа однопользовательская,
// а стенд держит общее состояние (загрузки/настройки бэка).
const { defineConfig } = require('@playwright/test')

module.exports = defineConfig({
  testDir: './tests',
  timeout: 120000,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.STAND_URL || 'http://localhost:8096',
    viewport: { width: 1280, height: 720 },
    trace: 'retain-on-failure'
  }
})
