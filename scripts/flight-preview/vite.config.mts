// `npm run preview:flight`: serves scripts/flight-preview/index.html, the FLIGHT tab drawn from fixtures (no core
// server, no Electron), for visual checks against the prototype. Dev server only; the production build
// (electron.vite.config.ts) never sees this folder.
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const repo = resolve(import.meta.dirname, '../..')

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  resolve: {
    alias: [
      { find: '@core', replacement: resolve(repo, 'src/core') },
      { find: '@shared', replacement: resolve(repo, 'src/shared') },
      // the tab's components read `useBca()` from the fixtures instead of a live connection
      { find: /^(\.\.\/)+BcaProvider$/, replacement: resolve(import.meta.dirname, 'fixtures.ts') }
    ]
  },
  server: { port: 5181, strictPort: true, open: false }
})
