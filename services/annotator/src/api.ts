/**
 * As rotas do anotador, montadas no servidor de desenvolvimento do desktop
 * (ver vite-plugin.ts). Tudo sob /annotator/.
 *
 *   GET  /annotator/api/abrir?url=       vídeo, transcript, estado e a nota (cria se faltar)
 *   GET  /annotator/api/recentes
 *   GET  /annotator/api/pastas           as pastas do vault, para escolher o lugar
 *   GET  /annotator/api/nota?id=         texto e mtime
 *   PUT  /annotator/api/nota?id=         grava o texto (corpo cru)
 *   POST /annotator/api/mover?id=        {pasta, nome} -> move a nota
 *   POST /annotator/api/sugerir?id=      o Claude escolhe pasta e nome {aplicar?}
 *   GET  /annotator/api/progresso?url=   o que está sendo feito para abrir o vídeo
 *   POST /annotator/api/whisper?id=      refaz o transcript com o Whisper
 *   PUT  /annotator/api/marcacoes?id=    grava as marcações (JSON)
 *   POST /annotator/api/frame            {id, t} -> nome do JPEG
 *   POST /annotator/api/chat             {id, texto, contexto} -> NDJSON de eventos
 *   POST /annotator/api/parar?id=
 *   GET  /annotator/arquivo/<rel>        um arquivo do vault (imagens da nota)
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { createReadStream, existsSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { conversar, parar, sugerirLugar, type Contexto } from './agent'
import { capturar } from './frames'
import {
  abs,
  CAIXA,
  caminhoLivre,
  dados,
  emFila,
  gravar,
  lerEstado,
  lerNota,
  moverNota,
  notaNova,
  pastas,
  recentes,
  salvarEstado,
  VAULT,
  type Estado,
  type Marcacao,
} from './store'
import { carregarVideo, idDoVideo, progresso } from './youtube'

const TIPOS: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

async function corpo(req: IncomingMessage): Promise<string> {
  const partes: Buffer[] = []
  for await (const p of req) partes.push(p as Buffer)
  return Buffer.concat(partes).toString('utf8')
}

function json(res: ServerResponse, status: number, conteudo: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(conteudo))
}

async function abrir(entrada: string) {
  const id = idDoVideo(entrada)
  if (!id) throw new Error('Não reconheci esse endereço do YouTube.')
  const video = await carregarVideo(id)
  const estado = await emFila(id, async () => {
    const antes = await lerEstado(id)
    if (antes?.nota) return antes
    // Nota nova (ou apagada): nasce na caixa de entrada, e a tela pede ao
    // Claude o lugar dela logo em seguida (/sugerir).
    const nota = await caminhoLivre(CAIXA, video.titulo)
    await gravar(nota, notaNova(video, new Date().toISOString().slice(0, 10)))
    const novo: Estado = {
      nota,
      lugar: 'provisorio',
      sessao: antes?.sessao ?? null,
      marcacoes: antes?.marcacoes ?? [],
    }
    await salvarEstado(id, novo)
    return novo
  })
  return { video, estado, nota: await lerNota(estado.nota), vault: VAULT }
}

async function mover(id: string, pasta: string, nome: string): Promise<Estado> {
  return emFila(id, async () => {
    const estado = await lerEstado(id)
    if (!estado?.nota) throw new Error('Não achei a nota deste vídeo.')
    const destino = await caminhoLivre(pasta, nome, estado.nota)
    await moverNota(estado.nota, destino)
    estado.nota = destino
    estado.lugar = 'decidido'
    await salvarEstado(id, estado)
    return estado
  })
}

/**
 * Um arquivo pedido pelo caminho; se não existir ali, uma imagem embutida pelo
 * nome (`![[<id> 02-05.jpg]]`) é procurada na pasta do vídeo dela.
 */
function arquivoDoVault(rel: string): string | null {
  const direto = abs(rel)
  if (existsSync(direto)) return direto
  const nome = basename(rel)
  const id = nome.match(/^([\w-]{11}) /)?.[1]
  if (!id) return null
  const naPasta = abs(`${dados(id)}/${nome}`)
  return existsSync(naPasta) ? naPasta : null
}

export async function tratar(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://local')
  if (!url.pathname.startsWith('/annotator/')) return false
  const id = url.searchParams.get('id') ?? ''
  const rota = `${req.method} ${url.pathname.replace(/\/$/, '')}`
  const estadoOu404 = async () => {
    const estado = await lerEstado(id)
    if (!estado?.nota) json(res, 404, { erro: 'Não achei a nota deste vídeo.' })
    return estado?.nota ? estado : null
  }

  try {
    if (url.pathname.startsWith('/annotator/arquivo/')) {
      const caminho = arquivoDoVault(
        decodeURIComponent(url.pathname.slice('/annotator/arquivo/'.length)),
      )
      if (!caminho) return (json(res, 404, { erro: 'não existe' }), true)
      res.setHeader(
        'Content-Type',
        TIPOS[extname(caminho).toLowerCase()] ?? 'application/octet-stream',
      )
      res.setHeader('Cache-Control', 'no-cache')
      createReadStream(caminho).pipe(res)
      return true
    }

    switch (rota) {
      case 'GET /annotator/api/abrir':
        json(res, 200, await abrir(url.searchParams.get('url') ?? ''))
        return true
      case 'GET /annotator/api/progresso': {
        const vid = idDoVideo(url.searchParams.get('url') ?? '') ?? ''
        json(res, 200, progresso.get(vid) ?? null)
        return true
      }
      case 'POST /annotator/api/whisper': {
        const video = await carregarVideo(id, true)
        // Os segmentos mudaram: as marcações apontavam para os antigos.
        await emFila(id, async () => {
          const estado = await lerEstado(id)
          if (!estado) return
          estado.marcacoes = []
          await salvarEstado(id, estado)
        })
        json(res, 200, video)
        return true
      }
      case 'GET /annotator/api/recentes':
        json(res, 200, await recentes())
        return true
      case 'GET /annotator/api/pastas':
        json(res, 200, await pastas())
        return true
      case 'GET /annotator/api/nota': {
        const estado = await estadoOu404()
        if (estado) json(res, 200, { ...(await lerNota(estado.nota)), caminho: estado.nota })
        return true
      }
      case 'PUT /annotator/api/nota': {
        const texto = await corpo(req)
        const r = await emFila(id, async () => {
          const estado = await lerEstado(id)
          if (!estado?.nota) return null
          await gravar(estado.nota, texto)
          return { ...(await lerNota(estado.nota)), caminho: estado.nota }
        })
        if (r) json(res, 200, r)
        else json(res, 404, { erro: 'Não achei a nota deste vídeo.' })
        return true
      }
      case 'POST /annotator/api/mover': {
        const { pasta, nome } = JSON.parse(await corpo(req)) as { pasta: string; nome: string }
        json(res, 200, await mover(id, pasta, nome))
        return true
      }
      case 'POST /annotator/api/sugerir': {
        const { aplicar } = JSON.parse((await corpo(req)) || '{}') as { aplicar?: boolean }
        const sugestao = await sugerirLugar(await carregarVideo(id), await pastas())
        if (!aplicar) {
          json(res, 200, { sugestao })
          return true
        }
        // Só move se ninguém decidiu o lugar enquanto o Claude pensava.
        const estado = await lerEstado(id)
        if (estado?.lugar === 'decidido') json(res, 200, { sugestao, estado })
        else json(res, 200, { sugestao, estado: await mover(id, sugestao.pasta, sugestao.nome) })
        return true
      }
      case 'PUT /annotator/api/marcacoes': {
        const marcacoes = JSON.parse(await corpo(req)) as Marcacao[]
        await emFila(id, async () => {
          const estado = await lerEstado(id)
          if (!estado) return
          estado.marcacoes = marcacoes
          await salvarEstado(id, estado)
        })
        json(res, 200, { ok: true })
        return true
      }
      case 'POST /annotator/api/frame': {
        const { id: vid, t } = JSON.parse(await corpo(req)) as { id: string; t: number }
        json(res, 200, { nome: basename(await capturar(vid, t)) })
        return true
      }
      case 'POST /annotator/api/parar':
        parar(id)
        json(res, 200, { ok: true })
        return true
      case 'POST /annotator/api/chat': {
        const pedido = JSON.parse(await corpo(req)) as {
          id: string
          texto: string
          contexto: Contexto
        }
        const video = await carregarVideo(pedido.id)
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
        res.setHeader('Cache-Control', 'no-cache')
        try {
          for await (const ev of conversar(video, pedido.texto, pedido.contexto ?? {})) {
            res.write(JSON.stringify(ev) + '\n')
          }
        } catch (e) {
          res.write(JSON.stringify({ tipo: 'fim', erro: (e as Error).message }) + '\n')
        }
        res.end()
        return true
      }
    }
    json(res, 404, { erro: `rota desconhecida: ${rota}` })
  } catch (e) {
    if (!res.headersSent) json(res, 500, { erro: (e as Error).message })
    else res.end()
  }
  return true
}
