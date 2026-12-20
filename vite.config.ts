import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// `vite build --mode desktop`: bản cho app máy tính Electron (desktop/app), mở qua
// app://kho/ nên base là '/', và không cần service worker của PWA.
export default defineConfig(({ command, isPreview, mode }) => ({
  base: mode === 'desktop' ? '/' : command === 'build' || isPreview ? '/wms/' : '/',
  build: mode === 'desktop' ? { outDir: 'desktop/app', emptyOutDir: true } : undefined,
  plugins: [
    react(),
    tailwindcss(),
    mode !== 'desktop' && VitePWA({
      registerType: 'autoUpdate',
      workbox: { globPatterns: ['**/*.{js,css,html,svg,wasm}'] },
      manifest: {
        name: 'Warehouse Assistant',
        short_name: 'Kho',
        description: 'Công cụ kho chạy trong trình duyệt, không cần mạng.',
        lang: 'vi',
        theme_color: '#0f766e',
        background_color: '#f8fafc',
        display: 'standalone',
        start_url: '/wms/',
        scope: '/wms/',
        icons: [{ src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
    }),
  ],
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
}))
