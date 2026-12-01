/**
 * O transcript e os metadados de um vídeo do YouTube: pela Apify (a legenda
 * do YouTube) e, quando o vídeo não tem legenda, pelo Whisper no computador.
 *
 * Actor: johnvc/YoutubeTranscripts, o mesmo do yt-subscriptions (ver a nota
 * `wiki/Runbook - Apify (actors de scraping)`). Um vídeo custa frações de
 * centavo; o teto por execução fica em `maxTotalChargeUsd`. O resultado vai
 * para o vault e não é pedido de novo.
 */

import { spawn, execFile } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { dados, gravar, hhmmss, lerJson, nomeDaCapa, type Segmento, type Video } from './store'

const exec = promisify(execFile)
const WHISPER = fileURLToPath(new URL('../whisper.py', import.meta.url))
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
  description?: string
  timestamped?: { text: string; start: number; duration: number }[]
}

/** O que está em andamento, para a tela mostrar (o Whisper leva minutos). */
export const progresso = new Map<string, { etapa: string; fracao?: number }>()
const emAndamento = new Map<string, Promise<Video>>()

/**
 * O vídeo com transcript: do cache no vault; senão a legenda do YouTube pela
 * Apify; sem legenda, o Whisper no computador. Dois pedidos do mesmo vídeo ao
 * mesmo tempo compartilham o trabalho.
 */
export function carregarVideo(id: string, forcarWhisper = false): Promise<Video> {
  const chave = `${id}${forcarWhisper ? ':w' : ''}`
  const atual = emAndamento.get(chave)
  if (atual) return atual
  const tarefa = (async () => {
    const cache = forcarWhisper ? null : await lerJson<Video>(`${dados(id)}/transcript.json`)
    if (cache) return cache
    let video: Video | null = null
    if (!forcarWhisper) {
      progresso.set(id, { etapa: 'Buscando a legenda do YouTube na Apify' })
      video = await pelaApify(id)
    }
    if (!video) {
      const base = await lerJson<Video>(`${dados(id)}/transcript.json`)
      video = await transcrever(id, base)
    }
    if (video.capa) {
      const capa = await baixarCapa(id, video.capa)
      if (capa) await gravar(`${dados(id)}/${nomeDaCapa(id)}`, capa)
      else video.capa = null
    }
    await gravar(`${dados(id)}/transcript.json`, JSON.stringify(video))
    await gravar(`${dados(id)}/transcript.md`, transcriptEmTexto(video))
    return video
  })().finally(() => {
    emAndamento.delete(chave)
    progresso.delete(id)
  })
  emAndamento.set(chave, tarefa)
  return tarefa
}

/** A legenda do YouTube pela Apify, ou null se o vídeo não tem nenhuma. */
async function pelaApify(id: string): Promise<Video | null> {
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
  if (!item || item.success === false || !item.timestamped?.length) return null
  return {
    id,
    url: `https://www.youtube.com/watch?v=${id}`,
    titulo: item.title ?? id,
    descricao: item.description?.slice(0, 2000),
    origem: 'youtube',
    canal: item.channel_name ?? '',
    duracao: item.video_duration_seconds ?? item.total_seconds ?? 0,
    idioma: item.language ?? '',
    gerado: item.is_generated ?? true,
    capa: item.thumbnail_url ?? null,
    segmentos: item.timestamped.map((s) => ({
      t: s.start,
      d: s.duration,
      texto: s.text.replace(/\s+/g, ' ').trim(),
    })),
  }
}

interface InfoYtDlp {
  title?: string
  channel?: string
  uploader?: string
  duration?: number
  description?: string
  thumbnail?: string
  language?: string
}

/** Sem legenda: baixa só o áudio (yt-dlp) e transcreve com o Whisper (whisper.py). */
async function transcrever(id: string, base: Video | null): Promise<Video> {
  const url = `https://www.youtube.com/watch?v=${id}`
  progresso.set(id, { etapa: 'Baixando o áudio para o Whisper' })
  const pasta = await mkdtemp(join(tmpdir(), 'annotator-'))
  try {
    const { stdout } = await exec(
      'yt-dlp',
      ['-f', 'bestaudio', '-o', join(pasta, 'audio.%(ext)s'), '--print-json', '--no-simulate', url],
      { timeout: 10 * 60_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
    )
    const info = JSON.parse(stdout.trim().split('\n').pop() ?? '{}') as InfoYtDlp
    const audio = (await readdir(pasta)).find((f) => f.startsWith('audio.'))
    if (!audio) throw new Error('O yt-dlp não baixou o áudio.')

    progresso.set(id, { etapa: 'Transcrevendo com o Whisper', fracao: 0 })
    const saida = await new Promise<string>((ok, falha) => {
      const python =
        process.env.ANNOTATOR_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
      const filho = spawn(
        python,
        ['-E', WHISPER, join(pasta, audio), base?.idioma.slice(0, 2) ?? ''],
        {
          windowsHide: true,
          env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        },
      )
      let out = ''
      let err = ''
      filho.stdout.setEncoding('utf8').on('data', (d: string) => (out += d))
      filho.stderr.setEncoding('utf8').on('data', (d: string) => {
        err += d
        const m = [...d.matchAll(/progresso ([\d.]+)/g)].pop()
        if (m) progresso.set(id, { etapa: 'Transcrevendo com o Whisper', fracao: Number(m[1]) })
      })
      filho.on('error', falha)
      filho.on('close', (codigo) =>
        codigo === 0
          ? ok(out)
          : falha(new Error(`Whisper falhou: ${err.trim().split('\n').pop()}`)),
      )
    })
    const r = JSON.parse(saida) as { idioma: string; segmentos: Segmento[] }
    return {
      id,
      url,
      titulo: base?.titulo ?? info.title ?? id,
      descricao: base?.descricao ?? info.description?.slice(0, 2000),
      origem: 'whisper',
      canal: base?.canal ?? info.channel ?? info.uploader ?? '',
      duracao: base?.duracao ?? info.duration ?? 0,
      idioma: r.idioma,
      gerado: true,
      capa: base?.capa ?? info.thumbnail ?? null,
      segmentos: r.segmentos,
    }
  } finally {
    await rm(pasta, { recursive: true, force: true })
  }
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
