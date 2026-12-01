/**
 * O anotador de vídeos: player e transcript, a nota, o Claude.
 *
 * Atalhos (em qualquer lugar da tela):
 *   Ctrl+Shift+S  captura o frame atual na nota
 *   Ctrl+Shift+Y  insere o tempo atual como link
 *   Ctrl+Shift+M  marca o trecho selecionado no transcript
 *   Ctrl+Shift+K  play/pause
 *   Ctrl+Shift+J / L  volta / avança 5 s
 *   Ctrl+Shift+C  foca o campo do Claude
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Clock, Loader2, Pause, RotateCcw, RotateCw } from 'lucide-react'
import { handleRemoteLinks } from '~/editor/links'
import {
  abrir,
  capturarFrame,
  lerNota,
  recentes,
  salvarMarcacoes,
  type Aberto,
  type Marcacao,
} from './api'
import { Chat, type Trecho } from './Chat'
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
  const controle = useRef<Controle | null>(null)
  const nota = useRef<NotaHandle>(null)

  const id = aberto?.video.id ?? ''
  const pastaDaNota = aberto
    ? aberto.estado.nota.slice(0, aberto.estado.nota.lastIndexOf('/') + 1)
    : ''

  const avisar = useCallback((texto: string) => {
    setAviso(texto)
    window.setTimeout(() => setAviso((a) => (a === texto ? null : a)), 3500)
  }, [])

  async function carregar(url: string) {
    if (!url.trim()) return
    setCarregando(true)
    setErro(null)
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
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    void recentes()
      .then(setLista)
      .catch(() => {})
    const v = new URLSearchParams(location.search).get('v')
    if (v) void carregar(v)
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
      const { caminho } = await capturarFrame(id, t)
      const rel = caminho.startsWith(pastaDaNota) ? caminho.slice(pastaDaNota.length) : caminho
      nota.current?.inserir(
        `![${hhmmss(t)}](${encodeURI(rel)})\n${linkDoTempo(aberto.video.url, t)}`,
      )
      avisar(`Frame de ${hhmmss(t)} na nota.`)
    } catch (e) {
      avisar(`Não consegui capturar: ${(e as Error).message}`)
    }
  }

  function inserirTempo() {
    if (!aberto) return
    nota.current?.inserir(`${linkDoTempo(aberto.video.url, tempoAgora())} `)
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
        m: () => {
          const sel = window.getSelection()
          const el = (n: Node | null) =>
            (n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>('[data-i]')
          const a = el(sel?.anchorNode ?? null)
          const b = el(sel?.focusNode ?? null)
          if (a && b) {
            const [x, y] = [Number(a.dataset.i), Number(b.dataset.i)]
            marcar({ de: Math.min(x, y), ate: Math.max(x, y) })
            sel?.removeAllRanges()
          }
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
    <div className="an-app">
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
                {aberto.video.gerado ? ' · legenda automática' : ''}
              </span>
            </>
          )}
        </div>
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
              <Loader2 size={16} className="an-gira" /> Buscando o transcript na Apify (uns 20 s na
              primeira vez)…
            </p>
          ) : (
            <p>Cole o link de um vídeo para começar. A nota vai para a pasta Vídeos do vault.</p>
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
            <div className="an-controles">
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
              <span className="an-espaco" />
              <button onClick={inserirTempo} title="Inserir o tempo na nota (Ctrl+Shift+Y)">
                <Clock size={15} /> Tempo
              </button>
              <button onClick={() => void frame()} title="Capturar o frame na nota (Ctrl+Shift+S)">
                <Camera size={15} /> Frame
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
