import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // `dev:network` opens the dev server to the LAN; plain `dev` stays on this Mac.
    host: process.env.SYLVA_NETWORK === '1' ? '0.0.0.0' : '127.0.0.1',
    port: 5173,
    strictPort: true,
    allowedHosts: ['sylva.local'],
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4611',
        changeOrigin: false,
      },
      '/ws': {
        target: 'ws://127.0.0.1:4611',
        ws: true,
        changeOrigin: false,
      },
    },
  },
})
