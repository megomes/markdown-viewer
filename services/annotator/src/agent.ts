/**
 * O Claude ao lado da nota, pelo Claude Agent SDK, com o login do Claude Code
 * deste computador.
 *
 * Ele roda com o vault como pasta de trabalho, então lê o CLAUDE.md do vault
 * (regras de escrita do Matheus) e edita a nota direto no arquivo, com as
 * ferramentas do Claude Code. Uma sessão por vídeo, retomada a cada mensagem.
 */

import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { anexos, hhmmss, lerEstado, salvarEstado, VAULT, type Video } from './store'

export interface Contexto {
  /** Onde o player está, em segundos. */
  agora?: number
  /** Trechos do transcript que o Matheus selecionou ou marcou. */
  trechos?: { t: number; texto: string }[]
  /** Texto selecionado na nota, se houver. */
  selecaoNota?: string
}

export type Evento =
  | { tipo: 'texto'; texto: string }
  | { tipo: 'ferramenta'; nome: string; resumo: string }
  | { tipo: 'nota-mudou' }
  | { tipo: 'fim'; custo?: number; erro?: string }

const conversas = new Map<string, AbortController>()

function instrucoes(v: Video, nota: string): string {
  return `
Você está no anotador de vídeos do markdown-viewer, ao lado do Matheus, que assiste a um vídeo do YouTube e escreve uma nota sobre ele.

- Vídeo: "${v.titulo}" (${v.canal}), ${hhmmss(v.duracao)}, ${v.url}
- A nota: \`${nota}\` (relativa à pasta de trabalho, que é o vault)
- O transcript com tempos: \`${anexos(v.id)}/transcript.md\` (gerado automaticamente pelo YouTube quando "auto-generated"; pode ter erros de transcrição, corrija nomes óbvios).
- Os frames capturados ficam em \`${anexos(v.id)}/\` como \`mm-ss.jpg\`. Você pode lê-los (são imagens) quando ele pedir algo sobre o que aparece na tela.

Como trabalhar:
- Quando ele pedir para escrever, resumir ou mudar a nota, edite o arquivo da nota direto (Edit/Write). Nunca apague o que ele escreveu sem ele pedir; acrescente ou reorganize.
- Quando ele só perguntar, responda no chat, curto, sem mexer na nota.
- Toda afirmação tirada do vídeo leva o tempo como link: [mm:ss](${v.url}&t=<segundos>s). Ex.: [02:05](${v.url}&t=125s).
- Imagens na nota usam caminho relativo à nota: ![mm:ss](anexos/${v.id}/mm-ss.jpg).
- Escreva em pt-BR, direto e denso. Nunca use travessão nem meia-risca.
- A seção "## Resumo" é o resumo do vídeo inteiro; "## Notas" são as notas dele, em ordem do vídeo.
`.trim()
}

function mensagem(texto: string, ctx: Contexto): string {
  const partes: string[] = []
  if (ctx.agora !== undefined) partes.push(`(O player está em ${hhmmss(ctx.agora)}.)`)
  if (ctx.trechos?.length) {
    partes.push(
      'Trechos do transcript que eu marquei:\n' +
        ctx.trechos.map((t) => `> [${hhmmss(t.t)}] ${t.texto}`).join('\n'),
    )
  }
  if (ctx.selecaoNota)
    partes.push(`Trecho selecionado na nota:\n> ${ctx.selecaoNota.replace(/\n/g, '\n> ')}`)
  partes.push(texto)
  return partes.join('\n\n')
}

function resumoDaFerramenta(nome: string, entrada: Record<string, unknown>): string {
  const caminho = (entrada.file_path ?? entrada.path ?? entrada.pattern ?? '') as string
  const curto = caminho.replace(VAULT, '').replace(/^[\\/]/, '')
  return curto || nome
}

export async function* conversar(v: Video, texto: string, ctx: Contexto): AsyncGenerator<Evento> {
  const estado = await lerEstado(v.id)
  if (!estado) throw new Error('Vídeo sem estado: abra o vídeo antes de conversar.')
  conversas.get(v.id)?.abort()
  const abort = new AbortController()
  conversas.set(v.id, abort)

  const q = query({
    prompt: mensagem(texto, ctx),
    options: {
      cwd: VAULT,
      abortController: abort,
      resume: estado.sessao ?? undefined,
      settingSources: ['project'],
      systemPrompt: { type: 'preset', preset: 'claude_code', append: instrucoes(v, estado.nota) },
      permissionMode: 'acceptEdits',
      allowedTools: ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'WebSearch', 'WebFetch'],
      disallowedTools: ['Bash'],
      includePartialMessages: true,
      model: process.env.ANNOTATOR_MODEL ?? 'claude-opus-5-5',
    },
  })

  let editou = false
  try {
    for await (const m of q as AsyncIterable<SDKMessage>) {
      if (
        m.type === 'system' &&
        'session_id' in m &&
        m.session_id &&
        m.session_id !== estado.sessao
      ) {
        estado.sessao = m.session_id
        await salvarEstado(v.id, estado)
      }
      if (m.type === 'stream_event' && m.parent_tool_use_id === null) {
        const e = m.event
        if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
          yield { tipo: 'texto', texto: e.delta.text }
        }
      }
      if (m.type === 'assistant' && m.parent_tool_use_id === null) {
        for (const bloco of m.message.content) {
          if (bloco.type === 'tool_use') {
            const entrada = (bloco.input ?? {}) as Record<string, unknown>
            yield {
              tipo: 'ferramenta',
              nome: bloco.name,
              resumo: resumoDaFerramenta(bloco.name, entrada),
            }
            if (['Edit', 'Write', 'MultiEdit'].includes(bloco.name)) editou = true
          }
        }
      }
      if (m.type === 'user' && editou) {
        // O resultado da edição chegou: a nota no disco já mudou.
        yield { tipo: 'nota-mudou' }
        editou = false
      }
      if (m.type === 'result') {
        yield {
          tipo: 'fim',
          custo: m.total_cost_usd,
          erro: m.subtype === 'success' ? undefined : m.subtype,
        }
      }
    }
  } finally {
    if (conversas.get(v.id) === abort) conversas.delete(v.id)
  }
}

export function parar(id: string): void {
  conversas.get(id)?.abort()
}
