import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Frontend built into backend/public so the Node server can serve it.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: '../backend/public',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/react-router')) {
            return 'vendor-react'
          }
          if (id.includes('/framer-motion/') || id.includes('/motion-')) {
            return 'vendor-motion'
          }
          if (id.includes('/i18next') || id.includes('/react-i18next')) {
            return 'vendor-i18n'
          }
          if (id.includes('/iconoir-react/')) {
            return 'vendor-icons'
          }
          return undefined
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:7373',
        changeOrigin: true,
      },
    },
  },
})
