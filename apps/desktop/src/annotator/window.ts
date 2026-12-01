/**
 * Abre o anotador de vídeos numa janela própria, ao lado do app.
 *
 * A janela carrega a página do servidor de desenvolvimento (localhost:5273),
 * que é quem tem as rotas do anotador. Então ela funciona com o `npm run dev`
 * rodando, tanto no `tauri dev` quanto no app instalado. Uma janela só: abrir
 * outro vídeo troca o que ela mostra.
 */

import { isDesktop } from '~/platform'

export const ANNOTATOR_ORIGIN = 'http://localhost:5273'
const LABEL = 'annotator'

/** O id do vídeo do YouTube no `fonte:` do frontmatter da nota, ou null. */
export function videoOfNote(text: string): string | null {
  const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!front) return null
  const line = front[1]!.match(/^fonte:\s*["']?(\S+?)["']?\s*$/m)
  if (!line) return null
  try {
    const url = new URL(line[1]!)
    if (url.hostname === 'youtu.be') return url.pathname.slice(1, 12) || null
    if (!/(^|\.)youtube\.com$/.test(url.hostname)) return null
    return (
      url.searchParams.get('v') ??
      url.pathname.match(/\/(?:shorts|live|embed)\/([\w-]{11})/)?.[1] ??
      null
    )
  } catch {
    return null
  }
}

export async function openAnnotator(videoId?: string): Promise<void> {
  const url = `${ANNOTATOR_ORIGIN}/annotate.html${videoId ? `?v=${videoId}` : ''}`
  if (!isDesktop()) {
    window.open(url, LABEL)
    return
  }
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow')
  const existing = await WebviewWindow.getByLabel(LABEL)
  if (existing) {
    if (videoId) await existing.emit('annotator:open', videoId)
    await existing.unminimize().catch(() => {})
    await existing.setFocus()
    return
  }
  const win = new WebviewWindow(LABEL, {
    url,
    title: 'Anotador de vídeos',
    width: 1440,
    height: 900,
    minWidth: 360,
    minHeight: 220,
    center: true,
  })
  win.once('tauri://error', (event) => console.error('Anotador não abriu', event))
}
