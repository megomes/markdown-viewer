export function hhmmss(t: number): string {
  const s = Math.floor(t)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`
}

/** O link de um instante do vídeo, que abre no ponto certo em qualquer aparelho. */
export function linkDoTempo(url: string, t: number): string {
  return `[${hhmmss(t)}](${url}&t=${Math.floor(t)}s)`
}

/** O instante de um link do YouTube deste vídeo, ou null. */
export function tempoDoLink(link: string, id: string): number | null {
  try {
    const u = new URL(link)
    const v = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v')
    if (v !== id) return null
    const t = u.searchParams.get('t') ?? '0'
    const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/)
    if (!m) return null
    return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
  } catch {
    return null
  }
}
