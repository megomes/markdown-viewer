/**
 * O anotador de vídeos: player e transcript, a nota, o Claude.
 *
 * Atalhos (em qualquer lugar da tela):
 *   Ctrl+Shift+S  captura o frame atual na nota
 *   Ctrl+Shift+Y  insere o tempo atual como link
 *   Ctrl+Shift+M  marca o trecho selecionado no transcript, ou os últimos 20 s
 *   Ctrl+Shift+N  comentário rápido preso ao tempo atual, sem pausar
 *   Ctrl+Shift+P  liga e desliga o modo PiP (só o vídeo, por cima das janelas)
 *   Ctrl+Shift+K  play/pause
 *   Ctrl+Shift+J / L  volta / avança 5 s
 *   Ctrl+Shift+C  foca o campo do Claude
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Camera,
  Clock,
  Highlighter,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Pause,
  PictureInPicture2,
  RotateCcw,
  RotateCw,
} from 'lucide-react'
import { handleRemoteLinks } from '~/editor/links'
import { isDesktop } from '~/platform'
import {
  abrir,
  capturarFrame,
  lerNota,
  moverNota,
  recentes,
  progresso,
  refazerComWhisper,
  salvarMarcacoes,
  sugerirLugar,
  type Aberto,
  type Marcacao,
} from './api'
import { Chat, type Trecho } from './Chat'
import { Lugar } from './Lugar'
import { alternarPip } from './pip'
import { NoteEditor, type NotaHandle } from './NoteEditor'
import { Player, type Controle } from './Player'
import { hhmmss, linkDoTempo, tempoDoLink } from './tempo'
import { Transcript, type Selecao } from './Transcript'

type Salvamento = 'salvo' | 'pendente' | 'salvando' | 'erro'

const ROTULO: Record<Salvamento, string> = {
  salvo: 'Salvo',
  pendente: 'Editando',
  salvando: 'Salvando',
  erro: 'Não salvou',
}

export function Annotator() {
  const [entrada, setEntrada] = useState('')
  const [aberto, setAberto] = useState<Aberto | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [lista, setLista] = useState<{ id: string; nota: string }[]>([])
  const [agora, setAgora] = useState(0)
  const [marcacoes, setMarcacoes] = useState<Marcacao[]>([])
  const [trechos, setTrechos] = useState<Trecho[]>([])
  const [salvamento, setSalvamento] = useState<Salvamento>('salvo')
  const [aviso, setAviso] = useState<string | null>(null)
  const [focarChat, setFocarChat] = useState(0)
  const [claudeRodando, setClaudeRodando] = useState(false)
  const [escolhendo, setEscolhendo] = useState(false)
  const [comentario, setComentario] = useState<{ t: number; texto: string } | null>(null)
  const [pip, setPip] = useState(false)
  const [etapa, setEtapa] = useState<string | null>(null)
  const controle = useRef<Controle | null>(null)
  const nota = useRef<NotaHandle>(null)

  const id = aberto?.video.id ?? ''

  const avisar = useCallback((texto: string) => {
    setAviso(texto)
    window.setTimeout(() => setAviso((a) => (a === texto ? null : a)), 3500)
  }, [])

  async function carregar(url: string) {
    if (!url.trim()) return
    setCarregando(true)
    setErro(null)
    const vigia = acompanhar(url)
    try {
      await nota.current?.salvar()
      const a = await abrir(url)
      setAberto(a)
      setMarcacoes(a.estado.marcacoes)
      setTrechos([])
      setAgora(0)
      setEntrada('')
      const u = new URL(location.href)
      u.searchParams.set('v', a.video.id)
      history.replaceState(null, '', u)
      document.title = `${a.video.titulo} · Anotador`
      void recentes().then(setLista)
      if (a.estado.lugar === 'provisorio') void escolherLugar(a)
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      vigia()
      setCarregando(false)
    }
  }

  /** Mostra o que o servidor está fazendo (Apify, download, Whisper) enquanto a tarefa roda. */
  function acompanhar(url: string) {
    const relogio = window.setInterval(() => {
      void progresso(url)
        .then((p) =>
          setEtapa(
            p
              ? `${p.etapa}${p.fracao !== undefined ? ` (${Math.round(p.fracao * 100)}%)` : ''}…`
              : null,
          ),
        )
        .catch(() => {})
    }, 1000)
    return () => {
      window.clearInterval(relogio)
      setEtapa(null)
    }
  }

  async function whisper() {
    if (!aberto) return
    const vigia = acompanhar(aberto.video.id)
    try {
      const video = await refazerComWhisper(aberto.video.id)
      setAberto((a) => (a ? { ...a, video } : a))
      setMarcacoes([])
      avisar('Transcript refeito com o Whisper')
    } catch (e) {
      avisar(`O Whisper não conseguiu: ${(e as Error).message}`)
    } finally {
      vigia()
    }
  }

  /** A primeira coisa depois do transcript: o Claude entende o assunto e põe a nota no lugar. */
  async function escolherLugar(a: Aberto) {
    setEscolhendo(true)
    try {
      const { sugestao, estado } = await sugerirLugar(a.video.id, true)
      if (estado) await trocarNota(a.video.id, estado)
      avisar(`Nota salva em ${sugestao.pasta}`)
    } catch (e) {
      avisar(`O Claude não conseguiu escolher o lugar: ${(e as Error).message}`)
    } finally {
      setEscolhendo(false)
    }
  }

  /** A nota mudou de lugar: grava o pendente e reabre o editor no caminho novo. */
  async function trocarNota(vid: string, estado: Aberto['estado']) {
    await nota.current?.salvar()
    const n = await lerNota(vid)
    setAberto((atual) => (atual && atual.video.id === vid ? { ...atual, estado, nota: n } : atual))
    void recentes().then(setLista)
  }

  useEffect(() => {
    void recentes()
      .then(setLista)
      .catch(() => {})
    const v = new URLSearchParams(location.search).get('v')
    if (v) void carregar(v)
    // O app pede outro vídeo para esta mesma janela.
    let parar: (() => void) | undefined
    if (isDesktop()) {
      void import('@tauri-apps/api/event').then(({ listen }) =>
        listen<string>('annotator:open', (e) => void carregar(e.payload)).then((u) => (parar = u)),
      )
    }
    return () => parar?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Link de tempo deste vídeo, clicado na nota, pula o player em vez de abrir o navegador.
  useEffect(() => {
    if (!id) return
    handleRemoteLinks((link) => {
      const t = tempoDoLink(link, id)
      if (t === null) return false
      controle.current?.ir(t)
      return true
    })
    return () => handleRemoteLinks(null)
  }, [id])

  const tempoAgora = () => controle.current?.agora() ?? agora

  function trechoDe(s: Selecao): Trecho {
    const segs = aberto!.video.segmentos.slice(s.de, s.ate + 1)
    return { t: segs[0]!.t, texto: segs.map((x) => x.texto).join(' ') }
  }

  function gravarMarcacoes(novas: Marcacao[]) {
    setMarcacoes(novas)
    void salvarMarcacoes(id, novas).catch(() => avisar('Não consegui salvar as marcações.'))
  }

  function marcar(s: Selecao) {
    const sobra = marcacoes.filter((m) => m.ate < s.de || m.de > s.ate)
    gravarMarcacoes(
      [
        ...sobra,
        {
          id: crypto.randomUUID(),
          de: s.de,
          ate: s.ate,
          cor: 'amarelo' as const,
          criada: new Date().toISOString(),
        },
      ].sort((a, b) => a.de - b.de),
    )
  }

  async function frame(t = tempoAgora()) {
    if (!aberto) return
    controle.current?.pausar()
    avisar(`Capturando o frame de ${hhmmss(t)}…`)
    try {
      const { nome } = await capturarFrame(id, t)
      nota.current?.inserir(`![[${nome}]]\n${linkDoTempo(aberto.video.url, t)}`)
      avisar(`Frame de ${hhmmss(t)} na nota.`)
    } catch (e) {
      avisar(`Não consegui capturar: ${(e as Error).message}`)
    }
  }

  function inserirTempo() {
    if (!aberto) return
    nota.current?.inserir(`${linkDoTempo(aberto.video.url, tempoAgora())} `)
  }

  /** Marca o que acabou de passar, sem precisar selecionar: os últimos 20 s. */
  function marcarAgora() {
    if (!aberto) return
    const t = tempoAgora()
    const idx = aberto.video.segmentos
      .map((s, i) => (s.t >= t - 20 && s.t <= t + 0.5 ? i : -1))
      .filter((i) => i >= 0)
    if (!idx.length) return
    marcar({ de: idx[0]!, ate: idx[idx.length - 1]! })
    avisar(`Marcado de ${hhmmss(Math.max(0, t - 20))} a ${hhmmss(t)}`)
  }

  function abrirComentario() {
    if (!aberto) return
    setComentario({ t: tempoAgora(), texto: '' })
  }

  function salvarComentario() {
    if (!aberto || !comentario?.texto.trim()) return setComentario(null)
    nota.current?.inserirNasNotas(
      comentario.t,
      `- ${linkDoTempo(aberto.video.url, comentario.t)} ${comentario.texto.trim()}`,
    )
    avisar(`Nota de ${hhmmss(comentario.t)} salva`)
    setComentario(null)
  }

  async function pipLigaDesliga() {
    const sim = !pip
    setPip(sim)
    await alternarPip(sim).catch((e) => avisar(`PiP: ${(e as Error).message}`))
  }

  function citar(s: Selecao) {
    const tr = trechoDe(s)
    nota.current?.inserir(`> ${tr.texto}\n> ${linkDoTempo(aberto!.video.url, tr.t)}`)
  }

  useEffect(() => {
    function tecla(e: KeyboardEvent) {
      if (!aberto || !(e.ctrlKey || e.metaKey) || !e.shiftKey) return
      const k = e.key.toLowerCase()
      const acoes: Record<string, () => void> = {
        s: () => void frame(),
        y: inserirTempo,
        k: () => controle.current?.alternar(),
        j: () => controle.current?.pular(-5),
        l: () => controle.current?.pular(5),
        c: () => setFocarChat((n) => n + 1),
        n: abrirComentario,
        p: () => void pipLigaDesliga(),
        m: () => {
          const sel = window.getSelection()
          const el = (n: Node | null) =>
            (n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>('[data-i]')
          const a = el(sel?.anchorNode ?? null)
          const b = el(sel?.focusNode ?? null)
          if (a && b && !sel?.isCollapsed) {
            const [x, y] = [Number(a.dataset.i), Number(b.dataset.i)]
            marcar({ de: Math.min(x, y), ate: Math.max(x, y) })
            sel?.removeAllRanges()
          } else marcarAgora()
        },
      }
      const acao = acoes[k]
      if (acao) {
        e.preventDefault()
        e.stopPropagation()
        acao()
      }
    }
    window.addEventListener('keydown', tecla, true)
    return () => window.removeEventListener('keydown', tecla, true)
  })

  const recarregarNota = useCallback(async () => {
    if (!id) return
    const n = await lerNota(id)
    nota.current?.recarregar(n.texto)
  }, [id])

  const trechosMarcados = aberto ? marcacoes.map((m) => trechoDe({ de: m.de, ate: m.ate })) : []

  return (
    <div className={`an-app${pip ? ' is-pip' : ''}`}>
      <header className="an-topo">
        <form
          className="an-abrir"
          onSubmit={(e) => {
            e.preventDefault()
            void carregar(entrada)
          }}
        >
          <input
            value={entrada}
            onChange={(e) => setEntrada(e.target.value)}
            placeholder="Cole o link de um vídeo do YouTube"
            autoFocus={!aberto}
          />
          <button type="submit" disabled={carregando || !entrada.trim()}>
            {carregando ? <Loader2 size={15} className="an-gira" /> : 'Abrir'}
          </button>
        </form>
        {lista.length > 0 && (
          <select
            className="an-recentes"
            value=""
            onChange={(e) => e.target.value && void carregar(e.target.value)}
          >
            <option value="">Recentes</option>
            {lista.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nota.split('/').pop()?.replace(/\.md$/, '')}
              </option>
            ))}
          </select>
        )}
        <div className="an-topo-meio">
          {aberto && (
            <>
              <strong>{aberto.video.titulo}</strong>
              <span>
                {aberto.video.canal} · {hhmmss(aberto.video.duracao)}
                {aberto.video.origem === 'whisper'
                  ? ' · transcrito pelo Whisper'
                  : aberto.video.gerado
                    ? ' · legenda automática'
                    : ''}
                {aberto.video.origem !== 'whisper' && (
                  <>
                    {' · '}
                    <button
                      className="an-link"
                      onClick={() => void whisper()}
                      disabled={etapa !== null}
                      title="Transcrever o áudio de novo com o Whisper (apaga as marcações)"
                    >
                      {etapa ?? 'Refazer com Whisper'}
                    </button>
                  </>
                )}
              </span>
            </>
          )}
        </div>
        {aberto && (
          <Lugar
            id={id}
            nota={aberto.estado.nota}
            escolhendo={escolhendo}
            onMover={async (pasta, nome) => {
              await nota.current?.salvar()
              await trocarNota(id, await moverNota(id, pasta, nome))
            }}
          />
        )}
        {aberto && (
          <span className={`an-salvo is-${salvamento}`} title={aberto.estado.nota}>
            {claudeRodando ? 'Claude escrevendo' : ROTULO[salvamento]}
          </span>
        )}
      </header>

      {erro && <div className="an-erro">{erro}</div>}

      {!aberto ? (
        <div className="an-vazio">
          {carregando ? (
            <p>
              <Loader2 size={16} className="an-gira" /> {etapa ?? 'Abrindo o vídeo…'}
            </p>
          ) : (
            <p>
              Cole o link de um vídeo para começar. O Claude escolhe onde salvar a nota; dá para
              mudar depois.
            </p>
          )}
        </div>
      ) : (
        <main className="an-corpo">
          <section className="an-esquerda">
            <Player
              id={id}
              inicio={0}
              onTempo={setAgora}
              onControle={(c) => (controle.current = c)}
            />
            {comentario && (
              <form
                className="an-comentario"
                onSubmit={(e) => {
                  e.preventDefault()
                  salvarComentario()
                }}
              >
                <span className="an-agora">{hhmmss(comentario.t)}</span>
                <input
                  autoFocus
                  value={comentario.texto}
                  onChange={(e) => setComentario({ ...comentario, texto: e.target.value })}
                  onKeyDown={(e) => e.key === 'Escape' && setComentario(null)}
                  placeholder="Sua nota sobre este momento (Enter salva, Esc cancela)"
                  aria-label="Nota sobre este momento"
                />
              </form>
            )}
            <div className="an-controles" data-tauri-drag-region={pip ? true : undefined}>
              <button onClick={() => controle.current?.pular(-5)} title="Voltar 5 s (Ctrl+Shift+J)">
                <RotateCcw size={15} />
              </button>
              <button
                onClick={() => controle.current?.alternar()}
                title="Play/pause (Ctrl+Shift+K)"
              >
                <Pause size={15} />
              </button>
              <button onClick={() => controle.current?.pular(5)} title="Avançar 5 s (Ctrl+Shift+L)">
                <RotateCw size={15} />
              </button>
              <span className="an-agora">{hhmmss(agora)}</span>
              <span className="an-espaco" data-tauri-drag-region={pip ? true : undefined} />
              <button onClick={marcarAgora} title="Marcar os últimos 20 s (Ctrl+Shift+M)">
                <Highlighter size={15} /> <span className="an-rotulo">Marcar</span>
              </button>
              <button
                onClick={abrirComentario}
                title="Nota neste momento, sem pausar (Ctrl+Shift+N)"
              >
                <MessageSquarePlus size={15} /> <span className="an-rotulo">Comentar</span>
              </button>
              <button
                className="an-so-cheio"
                onClick={inserirTempo}
                title="Inserir o tempo na nota (Ctrl+Shift+Y)"
              >
                <Clock size={15} /> <span className="an-rotulo">Tempo</span>
              </button>
              <button
                className="an-so-cheio"
                onClick={() => void frame()}
                title="Capturar o frame na nota (Ctrl+Shift+S)"
              >
                <Camera size={15} /> <span className="an-rotulo">Frame</span>
              </button>
              <button
                onClick={() => void pipLigaDesliga()}
                title={
                  pip
                    ? 'Voltar para a tela inteira (Ctrl+Shift+P)'
                    : 'Só o vídeo, por cima das janelas (Ctrl+Shift+P)'
                }
                aria-label={pip ? 'Sair do PiP' : 'Modo PiP'}
              >
                {pip ? <Maximize2 size={15} /> : <PictureInPicture2 size={15} />}
              </button>
            </div>
            <Transcript
              segmentos={aberto.video.segmentos}
              agora={agora}
              marcacoes={marcacoes}
              onIr={(t) => controle.current?.ir(t)}
              onMarcar={marcar}
              onDesmarcar={(ids) => gravarMarcacoes(marcacoes.filter((m) => !ids.includes(m.id)))}
              onCitar={citar}
              onPerguntar={(s) => {
                setTrechos((t) => [...t, trechoDe(s)])
                setFocarChat((n) => n + 1)
              }}
              onFrame={(t) => void frame(t)}
            />
          </section>

          <section className="an-meio">
            <NoteEditor
              ref={nota}
              id={id}
              caminho={aberto.estado.nota}
              texto={aberto.nota.texto}
              onEstado={setSalvamento}
            />
          </section>

          <Chat
            id={id}
            trechos={trechos}
            onLimparTrechos={() => setTrechos([])}
            marcacoes={trechosMarcados}
            contexto={() => ({ agora: tempoAgora(), selecaoNota: nota.current?.selecao() ?? '' })}
            antes={async () => {
              await nota.current?.salvar()
              nota.current?.bloquear(true)
            }}
            onNotaMudou={recarregarNota}
            onRodando={(sim) => {
              setClaudeRodando(sim)
              if (!sim) nota.current?.bloquear(false)
            }}
            onIr={(t) => controle.current?.ir(t)}
            focar={focarChat}
          />
        </main>
      )}

      {aviso && <div className="an-aviso">{aviso}</div>}
    </div>
  )
}
