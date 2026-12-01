/**
 * Onde cada coisa de um vídeo mora no vault.
 *
 *   Vídeos/<Título>.md                 a nota (o que importa, lida em qualquer aparelho)
 *   Vídeos/anexos/<id>/transcript.json  o transcript com tempos (cache da Apify)
 *   Vídeos/anexos/<id>/transcript.md    o mesmo em texto, para o Claude ler
 *   Vídeos/anexos/<id>/estado.json      marcações e a sessão do Claude
 *   Vídeos/anexos/<id>/<mm-ss>.jpg      os frames capturados
 *
 * Tudo dentro do vault, então viaja pelo sync junto com a nota.
 */

import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'

export const VAULT =
  process.env.ANNOTATOR_VAULT ?? join(homedir(), 'Documents', 'markdown-vault', 'Personal Notes')
export const PASTA = process.env.ANNOTATOR_FOLDER ?? 'Vídeos'

export interface Segmento {
  /** Início, em segundos. */
  t: number
  d: number
  texto: string
}

export interface Video {
  id: string
  url: string
  titulo: string
  canal: string
  duracao: number
  idioma: string
  gerado: boolean
  capa: string | null
  segmentos: Segmento[]
}

export interface Marcacao {
  id: string
  /** Índices do primeiro e do último segmento marcados. */
  de: number
  ate: number
  cor: 'amarelo' | 'verde' | 'azul'
  criada: string
}

export interface Estado {
  /** Caminho da nota relativo ao vault, com barras normais. */
  nota: string
  sessao: string | null
  marcacoes: Marcacao[]
}

/** Caminho relativo ao vault (sempre com `/`) para absoluto. */
export function abs(rel: string): string {
  const limpo = posix.normalize(rel).replace(/^(\.\.\/)+/, '')
  return join(VAULT, ...limpo.split('/'))
}

export const anexos = (id: string) => `${PASTA}/anexos/${id}`

export function relDoFrame(id: string, t: number): string {
  return `${anexos(id)}/${hhmmss(t).replace(/:/g, '-')}.jpg`
}

export function hhmmss(t: number): string {
  const s = Math.floor(t)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`
}

export async function lerJson<T>(rel: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(abs(rel), 'utf8')) as T
  } catch {
    return null
  }
}

export async function gravar(rel: string, dados: string | Buffer): Promise<void> {
  const caminho = abs(rel)
  await mkdir(join(caminho, '..'), { recursive: true })
  await writeFile(caminho, dados)
}

export async function lerEstado(id: string): Promise<Estado | null> {
  return lerJson<Estado>(`${anexos(id)}/estado.json`)
}

export async function salvarEstado(id: string, estado: Estado): Promise<void> {
  await gravar(`${anexos(id)}/estado.json`, JSON.stringify(estado, null, 2))
}

/** Nome de arquivo seguro em Windows, Mac e Android, a partir do título. */
export function nomeDeArquivo(titulo: string): string {
  const limpo = titulo
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
  return limpo || 'Vídeo'
}

export function notaNova(v: Video, hoje: string): string {
  const capa = v.capa ? `![capa](anexos/${v.id}/capa.jpg)\n\n` : ''
  return `---
tags:
  - video
tipo: video
fonte: ${v.url}
canal: ${JSON.stringify(v.canal)}
duracao: ${hhmmss(v.duracao)}
assistido: ${hoje}
---
${capa}## Resumo

## Notas

`
}

export async function lerNota(rel: string): Promise<{ texto: string; mtime: number }> {
  const caminho = abs(rel)
  const [texto, info] = await Promise.all([readFile(caminho, 'utf8'), stat(caminho)])
  return { texto, mtime: info.mtimeMs }
}

export async function existe(rel: string): Promise<boolean> {
  return existsSync(abs(rel))
}

/** Os vídeos que já têm estado, do mais recente para o mais antigo. */
export async function recentes(): Promise<{ id: string; nota: string; quando: number }[]> {
  const base = abs(`${PASTA}/anexos`)
  if (!existsSync(base)) return []
  const ids = await readdir(base)
  const itens = await Promise.all(
    ids.map(async (id) => {
      const estado = await lerEstado(id)
      if (!estado || !(await existe(estado.nota))) return null
      const info = await stat(abs(estado.nota))
      return { id, nota: estado.nota, quando: info.mtimeMs }
    }),
  )
  return itens.filter((i) => i !== null).sort((a, b) => b.quando - a.quando)
}
