import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
const allow = ['./', '../../node_modules', '../../packages/contracts'].map((path) =>
  fileURLToPath(new URL(path, import.meta.url)),
)
export default defineConfig({
  plugins: [react()],
  server: {
    fs: { allow },
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:4310', changeOrigin: false } },
  },
})
