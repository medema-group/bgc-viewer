import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'path'
import packageJson from './package.json'

// The port of a backend run from this repository: BGCV_PORT, from the environment or from
// the .env file that the backend reads (backend/.env, or else the one in the root)
const backendPort = (mode) =>
  ['../backend', '..']
    .map(dir => loadEnv(mode, path.resolve(__dirname, dir), 'BGCV_PORT').BGCV_PORT)
    .find(Boolean) || '5005'

export default defineConfig(({ mode }) => ({
  base: process.env.PUBLIC_PATH || '/',
  plugins: [vue()],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version)
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  build: {
    outDir: 'build',
    emptyOutDir: true,
    rollupOptions: {
      input: 'index.html'
    }
  },
  server: {
    proxy: {
      '/api': `http://localhost:${backendPort(mode)}`
    }
  }
}))
