/**
 * As rotas do anotador, montadas no servidor de desenvolvimento do desktop
 * (ver vite-plugin.ts). Tudo sob /annotator/.
 *
 *   GET  /annotator/api/abrir?url=      vídeo, transcript, estado e a nota (cria se faltar)
 *   GET  /annotator/api/recentes
 *   GET  /annotator/api/nota?id=        texto e mtime
 *   PUT  /annotator/api/nota?id=        grava o texto (corpo cru)
 *   PUT  /annotator/api/marcacoes?id=   grava as marcações (JSON)
 *   POST /annotator/api/frame           {id, t} -> caminho do JPEG
 *   POST /annotator/api/chat            {id, texto, contexto} -> NDJSON de eventos
 *   POST /annotator/api/parar?id=
 *   GET  /annotator/arquivo/<rel>       qualquer arquivo do vault (imagens da nota)
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { createReadStream, existsSync } from 'node:fs'
import { extname } from 'node:path'
import { conversar, parar, type Contexto } from './agent'
import { capturar } from './frames'
import {
  abs,
  existe,
  gravar,
  lerEstado,
  lerNota,
  nomeDeArquivo,
  notaNova,
  PASTA,
  recentes,
  salvarEstado,
  VAULT,
  type Marcacao,
} from './store'
import { carregarVideo, idDoVideo } from './youtube'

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

function json(res: ServerResponse, status: number, dados: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(dados))
}

async function abrir(entrada: string) {
  const id = idDoVideo(entrada)
  if (!id) throw new Error('Não reconheci esse endereço do YouTube.')
  const video = await carregarVideo(id)
  let estado = await lerEstado(id)
  if (!estado || !(await existe(estado.nota))) {
    let nota = `${PASTA}/${nomeDeArquivo(video.titulo)}.md`
    if ((await existe(nota)) && !estado) nota = `${PASTA}/${nomeDeArquivo(video.titulo)} (${id}).md`
    if (!(await existe(nota)))
      await gravar(nota, notaNova(video, new Date().toISOString().slice(0, 10)))
    estado = { nota, sessao: estado?.sessao ?? null, marcacoes: estado?.marcacoes ?? [] }
    await salvarEstado(id, estado)
  }
  const nota = await lerNota(estado.nota)
  return { video, estado, nota, vault: VAULT }
}

export async function tratar(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://local')
  if (!url.pathname.startsWith('/annotator/')) return false
  const id = url.searchParams.get('id') ?? ''
  const rota = `${req.method} ${url.pathname.replace(/\/$/, '')}`

  try {
    if (url.pathname.startsWith('/annotator/arquivo/')) {
      const rel = decodeURIComponent(url.pathname.slice('/annotator/arquivo/'.length))
      const caminho = abs(rel)
      if (!existsSync(caminho)) return (json(res, 404, { erro: 'não existe' }), true)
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
      case 'GET /annotator/api/recentes':
        json(res, 200, await recentes())
        return true
      case 'GET /annotator/api/nota': {
        const estado = await lerEstado(id)
        if (!estado) return (json(res, 404, { erro: 'vídeo desconhecido' }), true)
        json(res, 200, await lerNota(estado.nota))
        return true
      }
      case 'PUT /annotator/api/nota': {
        const estado = await lerEstado(id)
        if (!estado) return (json(res, 404, { erro: 'vídeo desconhecido' }), true)
        await gravar(estado.nota, await corpo(req))
        json(res, 200, await lerNota(estado.nota))
        return true
      }
      case 'PUT /annotator/api/marcacoes': {
        const estado = await lerEstado(id)
        if (!estado) return (json(res, 404, { erro: 'vídeo desconhecido' }), true)
        estado.marcacoes = JSON.parse(await corpo(req)) as Marcacao[]
        await salvarEstado(id, estado)
        json(res, 200, { ok: true })
        return true
      }
      case 'POST /annotator/api/frame': {
        const { id: vid, t } = JSON.parse(await corpo(req)) as { id: string; t: number }
        json(res, 200, { caminho: await capturar(vid, t) })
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
