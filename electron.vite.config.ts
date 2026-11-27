import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { bundledLicensesPlugin } from './scripts/bundledLicenses'

/** The core server's port in development; keep in sync with DEFAULT_SETTINGS.lan.port. */
const CORE_PORT = 4787

const alias = {
  '@core': resolve(__dirname, 'src/core'),
  '@shared': resolve(__dirname, 'src/shared')
}

export default defineConfig({
  main: {
    resolve: { alias },
    // the OCR worker thread's entry is built next to the main entry (out/main/ocrWorker.js)
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts'), ocrWorker: resolve(__dirname, 'src/main/reader/ocrWorker.ts') }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/client'),
    resolve: { alias },
    // the license list of every packaged npm package is emitted into the renderer output (About > third-party notices)
    plugins: [react(), bundledLicensesPlugin(__dirname)],
    // the dev page talks to the core server through this proxy; the server allows the Vite origin
    server: { proxy: { '/ws': { target: `http://127.0.0.1:${CORE_PORT}`, ws: true, changeOrigin: true }, '/notices': { target: `http://127.0.0.1:${CORE_PORT}`, changeOrigin: true }, '/holo': { target: `http://127.0.0.1:${CORE_PORT}`, changeOrigin: true } } },
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/client/index.html') } } }
  }
})
