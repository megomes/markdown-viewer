import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { annotator } from '../../services/annotator/src/vite-plugin'

// The version the app shows is the one the release is cut from, so it is read
// from the Tauri config rather than kept a second time here. The release
// workflow refuses a tag that disagrees with that same field.
const { version } = JSON.parse(
  readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
) as { version: string }

export default defineConfig({
  // The video annotator (annotate.html) is a dev-only prototype: its routes live
  // in this dev server and nothing of it goes into the build.
  plugins: [react(), annotator()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  resolve: {
    alias: { '~': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: { port: 5273, strictPort: true },
})
