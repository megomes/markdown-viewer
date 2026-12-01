/**
 * O transcript e os metadados de um vídeo do YouTube, pela Apify.
 *
 * Actor: johnvc/YoutubeTranscripts, o mesmo do yt-subscriptions (ver a nota
 * `wiki/Runbook - Apify (actors de scraping)`). Um vídeo custa frações de
 * centavo; o teto por execução fica em `maxTotalChargeUsd`. O resultado vai
 * para o vault e não é pedido de novo.
 */

import { anexos, gravar, hhmmss, lerJson, type Segmento, type Video } from './store'

const API = 'https://api.apify.com/v2'
const ACTOR = 'zPumutvB61fpEsglh'
const IDIOMAS = ['pt', 'pt-BR', 'pt-PT', 'en', 'en-US', 'en-GB', 'es', 'fr', 'de', 'it']

export function idDoVideo(entrada: string): string | null {
  const texto = entrada.trim()
  if (/^[\w-]{11}$/.test(texto)) return texto
  try {
    const url = new URL(texto)
    if (url.hostname === 'youtu.be') return url.pathname.slice(1, 12) || null
    const v = url.searchParams.get('v')
    if (v) return v
    const m = url.pathname.match(/\/(?:shorts|embed|live|v)\/([\w-]{11})/)
    return m?.[1] ?? null
  } catch {
    return null
  }
}

interface ItemApify {
  video_id?: string
  success?: boolean
  error?: string
  title?: string
  channel_name?: string
  video_duration_seconds?: number
  total_seconds?: number
  language?: string
  is_generated?: boolean
  thumbnail_url?: string
  timestamped?: { text: string; start: number; duration: number }[]
}

export async function carregarVideo(id: string): Promise<Video> {
  const cache = await lerJson<Video>(`${anexos(id)}/transcript.json`)
  if (cache) return cache

  const token = process.env.APIFY_TOKEN
  if (!token) throw new Error('Falta APIFY_TOKEN em services/annotator/.env.local')
  const url = new URL(`${API}/acts/${ACTOR}/run-sync-get-dataset-items`)
  url.searchParams.set('timeout', '240')
  url.searchParams.set('maxTotalChargeUsd', '0.05')
  const resposta = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      youtube_url: [`https://www.youtube.com/watch?v=${id}`],
      languages: IDIOMAS,
      transcript_type: 'any',
      include_metadata: true,
    }),
  })
  if (!resposta.ok)
    throw new Error(`Apify ${resposta.status}: ${(await resposta.text()).slice(0, 300)}`)
  const itens = (await resposta.json()) as ItemApify[]
  const item = itens.find((i) => i.video_id === id && i.timestamped?.length) ?? itens[0]
  if (!item || item.success === false || !item.timestamped?.length) {
    throw new Error(item?.error ?? 'O vídeo não tem legenda que a Apify consiga ler.')
  }

  const segmentos: Segmento[] = item.timestamped.map((s) => ({
    t: s.start,
    d: s.duration,
    texto: s.text.replace(/\s+/g, ' ').trim(),
  }))
  const video: Video = {
    id,
    url: `https://www.youtube.com/watch?v=${id}`,
    titulo: item.title ?? id,
    canal: item.channel_name ?? '',
    duracao: item.video_duration_seconds ?? item.total_seconds ?? 0,
    idioma: item.language ?? '',
    gerado: item.is_generated ?? true,
    capa: item.thumbnail_url ?? null,
    segmentos,
  }

  await gravar(`${anexos(id)}/transcript.json`, JSON.stringify(video))
  await gravar(`${anexos(id)}/transcript.md`, transcriptEmTexto(video))
  if (video.capa) {
    const capa = await baixarCapa(id, video.capa)
    if (capa) await gravar(`${anexos(id)}/capa.jpg`, capa)
    else video.capa = null
  }
  return video
}

async function baixarCapa(id: string, sugerida: string): Promise<Buffer | null> {
  for (const url of [`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, sugerida]) {
    const r = await fetch(url).catch(() => null)
    if (r?.ok) return Buffer.from(await r.arrayBuffer())
  }
  return null
}

/**
 * O transcript em parágrafos de ~30 s, cada um com o tempo de início. É o que
 * o Claude lê: compacto, e com tempos que ele pode citar como link.
 */
export function transcriptEmTexto(v: Video): string {
  const linhas = [`# Transcript: ${v.titulo}`, '', `Fonte: ${v.url}`, `Idioma: ${v.idioma}`, '']
  let bloco: string[] = []
  let inicio = 0
  const fechar = () => {
    if (bloco.length) linhas.push(`[${hhmmss(inicio)}] ${bloco.join(' ')}`, '')
    bloco = []
  }
  for (const s of v.segmentos) {
    if (!bloco.length) inicio = s.t
    bloco.push(s.texto)
    if (s.t - inicio >= 30 && /[.!?]$/.test(s.texto)) fechar()
    else if (s.t - inicio >= 45) fechar()
  }
  fechar()
  return linhas.join('\n')
}
