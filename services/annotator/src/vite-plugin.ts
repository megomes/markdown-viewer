/**
 * Monta o anotador no servidor de desenvolvimento do desktop: `npm run dev`
 * já serve a página (annotate.html) e as rotas, sem processo à parte.
 *
 * As rotas são carregadas pelo próprio Vite (ssrLoadModule) a cada pedido, então
 * mudar o código do anotador não pede reiniciar o servidor.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const API = fileURLToPath(new URL('./api.ts', import.meta.url))

function carregarEnv(): void {
  try {
    const texto = readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
    for (const linha of texto.split(/\r?\n/)) {
      const m = linha.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/)
      if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
    }
  } catch {
    // Sem .env.local: o transcript avisa que falta o token quando for pedido.
  }
}

export function annotator(): Plugin {
  return {
    name: 'markdown-viewer-annotator',
    apply: 'serve',
    configureServer(server) {
      carregarEnv()
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/annotator/')) return next()
        server
          .ssrLoadModule(API)
          .then((mod) => (mod as typeof import('./api')).tratar(req, res))
          .then((tratou) => {
            if (!tratou) next()
          })
          .catch(next)
      })
    },
  }
}
