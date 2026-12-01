/**
 * Onde cada coisa de um vídeo mora no vault.
 *
 * A nota fica onde o assunto dela pede (o Claude escolhe a pasta; dá para mudar
 * pela tela) e pode ser movida pelo app à vontade. O resto fica junto, fora do
 * caminho, em `Files/Vídeos/<id>/`:
 *
 *   transcript.json     o transcript com tempos (cache da Apify ou do Whisper)
 *   transcript.md       o mesmo em parágrafos, para o Claude ler
 *   estado.json         onde está a nota, marcações e a sessão do Claude
 *   <id> capa.jpg       a capa
 *   <id> mm-ss.jpg      os frames capturados
 *
 * A nota embute as imagens por nome (`![[<id> 02-05.jpg]]`), que o app e o
 * Obsidian acham onde quer que a nota esteja. O id no nome deixa o nome único.
 */

import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'

export const VAULT =
  process.env.ANNOTATOR_VAULT ?? join(homedir(), 'Documents', 'markdown-vault', 'Personal Notes')
/** Onde a nota nasce enquanto o Claude decide o lugar dela. */
export const CAIXA = 'Vídeos'
export const DADOS = 'Files/Vídeos'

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
  descricao?: string
  canal: string
  duracao: number
  idioma: string
  gerado: boolean
  /** De onde veio o texto: a legenda do YouTube (pela Apify) ou o Whisper. */
  origem?: 'youtube' | 'whisper'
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
  /** Se o lugar da nota já foi decidido (pelo Claude ou à mão). */
  lugar: 'provisorio' | 'decidido'
  sessao: string | null
  marcacoes: Marcacao[]
}

/** Caminho relativo ao vault (sempre com `/`) para absoluto. */
export function abs(rel: string): string {
  const limpo = posix.normalize(rel).replace(/^(\.\.\/)+/, '')
  return join(VAULT, ...limpo.split('/'))
}

export const dados = (id: string) => `${DADOS}/${id}`

export const nomeDoFrame = (id: string, t: number) => `${id} ${hhmmss(t).replace(/:/g, '-')}.jpg`
export const nomeDaCapa = (id: string) => `${id} capa.jpg`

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

export async function gravar(rel: string, conteudo: string | Buffer): Promise<void> {
  const caminho = abs(rel)
  await mkdir(join(caminho, '..'), { recursive: true })
  await writeFile(caminho, conteudo)
}

export async function existe(rel: string): Promise<boolean> {
  return existsSync(abs(rel))
}

export async function salvarEstado(id: string, estado: Estado): Promise<void> {
  await gravar(`${dados(id)}/estado.json`, JSON.stringify(estado, null, 2))
}

/**
 * O estado do vídeo, com o caminho da nota conferido: se ela foi movida ou
 * renomeada pelo app, é achada de novo pelo `fonte:` e o estado é corrigido.
 */
export async function lerEstado(id: string): Promise<Estado | null> {
  const estado = await lerJson<Estado>(`${dados(id)}/estado.json`)
  if (!estado) return null
  estado.lugar ??= 'decidido'
  if (!(await existe(estado.nota))) {
    const achada = await acharNota(id)
    if (!achada) return { ...estado, nota: '' }
    estado.nota = achada
    await salvarEstado(id, estado)
  }
  return estado
}

const IGNORAR = new Set(['.git', '.obsidian', '.trash', 'node_modules', '.markdown-viewer'])

async function* arquivos(rel: string): AsyncGenerator<string> {
  const itens = await readdir(abs(rel), { withFileTypes: true }).catch(() => [])
  for (const item of itens) {
    if (item.name.startsWith('.') || IGNORAR.has(item.name)) continue
    const caminho = rel ? `${rel}/${item.name}` : item.name
    if (item.isDirectory()) {
      if (caminho !== 'Files') yield* arquivos(caminho)
    } else if (item.name.endsWith('.md')) yield caminho
  }
}

/** A nota de um vídeo pelo `fonte:` do frontmatter, em qualquer lugar do vault. */
export async function acharNota(id: string): Promise<string | null> {
  for await (const caminho of arquivos('')) {
    const texto = await readFile(abs(caminho), 'utf8').catch(() => '')
    const front = texto.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? ''
    if (new RegExp(`^fonte:.*${id}`, 'm').test(front)) return caminho
  }
  return null
}

/** As pastas do vault, para a escolha de lugar. Sem as ocultas e sem `Files`. */
export async function pastas(): Promise<string[]> {
  const out: string[] = []
  async function andar(rel: string) {
    const itens = await readdir(abs(rel), { withFileTypes: true }).catch(() => [])
    for (const item of itens) {
      if (!item.isDirectory() || item.name.startsWith('.') || IGNORAR.has(item.name)) continue
      const caminho = rel ? `${rel}/${item.name}` : item.name
      if (caminho === 'Files' || caminho === '_meta' || caminho === 'Templates') continue
      out.push(caminho)
      await andar(caminho)
    }
  }
  await andar('')
  return out.toSorted((a, b) => a.localeCompare(b, 'pt-BR'))
}

/** Nome de arquivo seguro em Windows, Mac e Android. */
export function nomeDeArquivo(titulo: string): string {
  const limpo = titulo
    .replace(/\.md$/i, '')
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
  return limpo || 'Vídeo'
}

/** Um caminho livre na pasta: acrescenta (2), (3)... se o nome já existe. */
export async function caminhoLivre(pasta: string, nome: string, atual?: string): Promise<string> {
  const base = `${pasta ? `${pasta}/` : ''}${nomeDeArquivo(nome)}`
  let caminho = `${base}.md`
  for (let n = 2; caminho !== atual && (await existe(caminho)); n++) caminho = `${base} (${n}).md`
  return caminho
}

/** Move a nota (e só a nota: o resto fica em Files/Vídeos). */
export async function moverNota(de: string, para: string): Promise<void> {
  if (de === para) return
  await mkdir(join(abs(para), '..'), { recursive: true })
  await rename(abs(de), abs(para))
}

export function notaNova(v: Video, hoje: string): string {
  const capa = v.capa ? `![[${nomeDaCapa(v.id)}]]\n\n` : ''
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

/** Os vídeos que já têm estado, do mais recente para o mais antigo. */
export async function recentes(): Promise<{ id: string; nota: string; quando: number }[]> {
  const base = abs(DADOS)
  if (!existsSync(base)) return []
  const ids = await readdir(base)
  const itens = await Promise.all(
    ids.map(async (id) => {
      const estado = await lerEstado(id)
      if (!estado?.nota) return null
      const info = await stat(abs(estado.nota))
      return { id, nota: estado.nota, quando: info.mtimeMs }
    }),
  )
  return itens.filter((i) => i !== null).toSorted((a, b) => b.quando - a.quando)
}

/** Uma fila por vídeo, para que gravar e mover a nota nunca se cruzem. */
const filas = new Map<string, Promise<unknown>>()
export function emFila<T>(id: string, tarefa: () => Promise<T>): Promise<T> {
  const antes = filas.get(id) ?? Promise.resolve()
  const agora = antes.catch(() => {}).then(tarefa)
  filas.set(id, agora)
  return agora
}
