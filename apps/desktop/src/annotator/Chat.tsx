/**
 * A conversa com o Claude sobre o vídeo. Ele lê o transcript e edita a nota;
 * os trechos marcados ou selecionados vão junto como contexto.
 */

import { Fragment, useEffect, useRef, useState } from 'react'
import { ArrowUp, FileText, Square, X } from 'lucide-react'
import { conversar, pararClaude } from './api'
import { hhmmss, tempoDoLink } from './tempo'

export interface Trecho {
  t: number
  texto: string
}

interface Mensagem {
  papel: 'eu' | 'claude'
  texto: string
  ferramentas: string[]
  erro?: string
  custo?: number
}

interface Props {
  id: string
  trechos: Trecho[]
  onLimparTrechos: () => void
  marcacoes: Trecho[]
  contexto: () => { agora: number; selecaoNota: string }
  antes: () => Promise<void>
  onNotaMudou: () => Promise<void>
  onRodando: (sim: boolean) => void
  onIr: (t: number) => void
  focar: number
}

const ATALHOS: { rotulo: string; texto: string; marcacoes?: boolean }[] = [
  {
    rotulo: 'Resumir o vídeo',
    texto:
      'Leia o transcript inteiro e escreva a seção "## Resumo" da nota: a tese central em 2 ou 3 frases e depois os pontos principais em bullets, cada um com o tempo como link.',
  },
  {
    rotulo: 'Tópicos com tempos',
    texto:
      'Monte na nota uma seção "## Capítulos" com os tópicos do vídeo em ordem, um por linha, cada um começando pelo tempo como link.',
  },
  {
    rotulo: 'Resumir minhas marcações',
    texto:
      'Transforme os trechos que eu marquei em notas na seção "## Notas", em ordem do vídeo: cada uma com a ideia em uma frase minha (não cópia), o tempo como link e, se valer, a citação curta.',
    marcacoes: true,
  },
  {
    rotulo: 'Revisar minha nota',
    texto:
      'Revise a nota contra o transcript: aponte no chat o que está errado ou faltando de importante. Não edite a nota ainda.',
  },
]

/** Texto do Claude com os links de tempo clicáveis. */
function Texto({ texto, id, onIr }: { texto: string; id: string; onIr: (t: number) => void }) {
  const partes = texto.split(/(\[[^\]]+\]\([^)]+\))/g)
  return (
    <>
      {partes.map((p, i) => {
        const m = p.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
        if (!m) return <Fragment key={i}>{p}</Fragment>
        const t = tempoDoLink(m[2]!, id)
        return t === null ? (
          <a key={i} href={m[2]} target="_blank" rel="noreferrer">
            {m[1]}
          </a>
        ) : (
          <button key={i} className="an-link-tempo" onClick={() => onIr(t)}>
            {m[1]}
          </button>
        )
      })}
    </>
  )
}

export function Chat(p: Props) {
  const [msgs, setMsgs] = useState<Mensagem[]>([])
  const [rascunho, setRascunho] = useState('')
  const [rodando, setRodando] = useState(false)
  const fim = useRef<HTMLDivElement>(null)
  const campo = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    // Em navegadores novos o scrollIntoView devolve uma Promise: não pode ser o retorno do efeito.
    void fim.current?.scrollIntoView({ block: 'end' })
  }, [msgs])
  useEffect(() => {
    if (p.focar) campo.current?.focus()
  }, [p.focar])

  async function enviar(texto: string, comMarcacoes = false) {
    if (!texto.trim() || rodando) return
    await p.antes()
    const ctx = p.contexto()
    const trechos = comMarcacoes ? [...p.marcacoes, ...p.trechos] : p.trechos
    const anexo = trechos.length ? `\n\n(${trechos.length} trecho(s) do transcript junto)` : ''
    setMsgs((m) => [
      ...m,
      { papel: 'eu', texto: texto + anexo, ferramentas: [] },
      { papel: 'claude', texto: '', ferramentas: [] },
    ])
    setRascunho('')
    p.onLimparTrechos()
    setRodando(true)
    p.onRodando(true)
    const mudar = (f: (m: Mensagem) => Mensagem) =>
      setMsgs((todas) => [...todas.slice(0, -1), f(todas[todas.length - 1]!)])
    try {
      for await (const ev of conversar(p.id, texto, {
        agora: ctx.agora,
        selecaoNota: ctx.selecaoNota || undefined,
        trechos,
      })) {
        if (ev.tipo === 'texto') mudar((m) => ({ ...m, texto: m.texto + ev.texto }))
        if (ev.tipo === 'ferramenta')
          mudar((m) => ({
            ...m,
            ferramentas: [...m.ferramentas, `${ev.nome} ${ev.resumo}`],
            texto: m.texto ? m.texto + '\n\n' : m.texto,
          }))
        if (ev.tipo === 'nota-mudou') await p.onNotaMudou()
        if (ev.tipo === 'fim') mudar((m) => ({ ...m, erro: ev.erro, custo: ev.custo }))
      }
    } catch (e) {
      mudar((m) => ({ ...m, erro: (e as Error).message }))
    } finally {
      await p.onNotaMudou()
      setRodando(false)
      p.onRodando(false)
    }
  }

  return (
    <aside className="an-chat">
      <div className="an-chat-lista">
        {msgs.length === 0 && (
          <div className="an-chat-vazio">
            <p>O Claude lê o transcript e escreve direto na nota.</p>
            <p>Selecione um trecho do transcript ou da nota para mandar junto.</p>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`an-msg is-${m.papel}`}>
            {m.ferramentas.length > 0 && (
              <div className="an-ferramentas">
                {m.ferramentas.map((f, k) => (
                  <span key={k}>
                    <FileText size={12} /> {f}
                  </span>
                ))}
              </div>
            )}
            <div className="an-msg-texto">
              {m.papel === 'claude' ? <Texto texto={m.texto} id={p.id} onIr={p.onIr} /> : m.texto}
              {m.papel === 'claude' && rodando && i === msgs.length - 1 && (
                <span className="an-cursor" />
              )}
            </div>
            {m.erro && <div className="an-msg-erro">Não terminou: {m.erro}</div>}
            {m.custo !== undefined && <div className="an-msg-custo">US$ {m.custo.toFixed(3)}</div>}
          </div>
        ))}
        <div ref={fim} />
      </div>

      <div className="an-atalhos">
        {ATALHOS.map((a) => (
          <button
            key={a.rotulo}
            disabled={rodando || (a.marcacoes && p.marcacoes.length === 0)}
            onClick={() => void enviar(a.texto, a.marcacoes)}
          >
            {a.rotulo}
          </button>
        ))}
      </div>

      {p.trechos.length > 0 && (
        <div className="an-anexos">
          {p.trechos.map((t, i) => (
            <span key={i} className="an-anexo" title={t.texto}>
              {hhmmss(t.t)} {t.texto.slice(0, 40)}
              {t.texto.length > 40 ? '…' : ''}
            </span>
          ))}
          <button className="an-anexo-limpar" onClick={p.onLimparTrechos} title="Tirar os trechos">
            <X size={13} />
          </button>
        </div>
      )}

      <form
        className="an-chat-campo"
        onSubmit={(e) => {
          e.preventDefault()
          void enviar(rascunho)
        }}
      >
        <textarea
          ref={campo}
          rows={3}
          value={rascunho}
          placeholder="Peça um resumo, uma explicação, uma mudança na nota…"
          onChange={(e) => setRascunho(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void enviar(rascunho)
            }
          }}
        />
        {rodando ? (
          <button
            type="button"
            className="an-enviar"
            onClick={() => void pararClaude(p.id)}
            title="Parar"
          >
            <Square size={14} />
          </button>
        ) : (
          <button
            type="submit"
            className="an-enviar"
            disabled={!rascunho.trim()}
            title="Enviar (Enter)"
          >
            <ArrowUp size={16} />
          </button>
        )}
      </form>
    </aside>
  )
}
