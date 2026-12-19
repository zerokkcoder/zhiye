export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  ssr: true,
  pages: false,
  devtools: { enabled: false },
  telemetry: false,
  app: {
    head: {
      htmlAttrs: { lang: 'zh-CN' },
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/static/favicon.svg' }]
    }
  },
  css: ['~/assets/site.css'],
  nitro: { preset: 'node-listener' }
})
