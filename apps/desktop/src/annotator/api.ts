/** O lado da página que conversa com as rotas do anotador (services/annotator/src/api.ts). */

import type { FileSystem, LoadedFile } from '@markdown-viewer/core/fs'

export interface Segmento {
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
  origem?: 'youtube' | 'whisper'
  capa: string | null
  segmentos: Segmento[]
}

export interface Marcacao {
  id: string
  de: number
  ate: number
  cor: 'amarelo' | 'verde' | 'azul'
  criada: string
}

export interface Estado {
  nota: string
  lugar: 'provisorio' | 'decidido'
  sessao: string | null
  marcacoes: Marcacao[]
}

export interface Aberto {
  video: Video
  estado: Estado
  nota: { texto: string; mtime: number }
}

export type Evento =
  | { tipo: 'texto'; texto: string }
  | { tipo: 'ferramenta'; nome: string; resumo: string }
  | { tipo: 'nota-mudou' }
  | { tipo: 'fim'; custo?: number; erro?: string }

async function pedir<T>(caminho: string, init?: RequestInit): Promise<T> {
  const r = await fetch(caminho, init)
  const corpo = (await r.json().catch(() => ({}))) as T & { erro?: string }
  if (!r.ok) throw new Error(corpo.erro ?? `HTTP ${r.status}`)
  return corpo
}

export const abrir = (url: string) =>
  pedir<Aberto>(`/annotator/api/abrir?url=${encodeURIComponent(url)}`)

export const progresso = (url: string) =>
  pedir<{ etapa: string; fracao?: number } | null>(
    `/annotator/api/progresso?url=${encodeURIComponent(url)}`,
  )

/** Refaz o transcript com o Whisper (as marcações antigas são apagadas). */
export const refazerComWhisper = (id: string) =>
  pedir<Video>(`/annotator/api/whisper?id=${id}`, { method: 'POST' })

export const recentes = () =>
  pedir<{ id: string; nota: string; quando: number }[]>('/annotator/api/recentes')

export const lerNota = (id: string) =>
  pedir<{ texto: string; mtime: number }>(`/annotator/api/nota?id=${id}`)

export const salvarNota = (id: string, texto: string) =>
  pedir<{ texto: string; mtime: number }>(`/annotator/api/nota?id=${id}`, {
    method: 'PUT',
    body: texto,
  })

export const salvarMarcacoes = (id: string, marcacoes: Marcacao[]) =>
  pedir<{ ok: true }>(`/annotator/api/marcacoes?id=${id}`, {
    method: 'PUT',
    body: JSON.stringify(marcacoes),
  })

export const pastas = () => pedir<string[]>('/annotator/api/pastas')

export const moverNota = (id: string, pasta: string, nome: string) =>
  pedir<Estado>(`/annotator/api/mover?id=${id}`, {
    method: 'POST',
    body: JSON.stringify({ pasta, nome }),
  })

/** O Claude escolhe pasta e nome; com `aplicar`, já move a nota (se o lugar ainda for provisório). */
export const sugerirLugar = (id: string, aplicar: boolean) =>
  pedir<{ sugestao: { pasta: string; nome: string }; estado?: Estado }>(
    `/annotator/api/sugerir?id=${id}`,
    { method: 'POST', body: JSON.stringify({ aplicar }) },
  )

export const capturarFrame = (id: string, t: number) =>
  pedir<{ nome: string }>('/annotator/api/frame', {
    method: 'POST',
    body: JSON.stringify({ id, t }),
  })

export const pararClaude = (id: string) =>
  fetch(`/annotator/api/parar?id=${id}`, { method: 'POST' })

export async function* conversar(
  id: string,
  texto: string,
  contexto: { agora?: number; trechos?: { t: number; texto: string }[]; selecaoNota?: string },
): AsyncGenerator<Evento> {
  const r = await fetch('/annotator/api/chat', {
    method: 'POST',
    body: JSON.stringify({ id, texto, contexto }),
  })
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`)
  const leitor = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let resto = ''
  for (;;) {
    const { value, done } = await leitor.read()
    if (done) break
    resto += value
    const linhas = resto.split('\n')
    resto = linhas.pop() ?? ''
    for (const l of linhas) if (l.trim()) yield JSON.parse(l) as Evento
  }
}

/**
 * O vault visto pelo editor do app: só leitura, pelo servidor de
 * desenvolvimento. É o que deixa as imagens da nota aparecerem no editor.
 */
export function vaultPeloServidor(): FileSystem {
  const url = (path: string) =>
    `/annotator/arquivo/${path.split('/').map(encodeURIComponent).join('/')}`
  const nao = () => Promise.reject(new Error('O anotador só lê o vault por aqui.'))
  return new Proxy({} as FileSystem, {
    get(_, nome) {
      if (nome === 'readBinary')
        return async (_base: string, path: string) => {
          const r = await fetch(url(path))
          if (!r.ok) throw new Error(`${path}: ${r.status}`)
          return new Uint8Array(await r.arrayBuffer())
        }
      if (nome === 'read')
        return async (_base: string, path: string): Promise<LoadedFile> => {
          const r = await fetch(url(path))
          if (!r.ok) throw new Error(`${path}: ${r.status}`)
          return { text: await r.text() } as unknown as LoadedFile
        }
      return nao
    },
  })
}
