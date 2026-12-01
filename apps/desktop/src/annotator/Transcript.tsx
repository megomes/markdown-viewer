/**
 * O transcript em parágrafos, acompanhando o player. Clicar num trecho pula
 * para ele; selecionar texto abre as ações (marcar, citar, perguntar, frame).
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Highlighter, MessageSquare, Quote, X } from 'lucide-react'
import type { Marcacao, Segmento } from './api'
import { hhmmss } from './tempo'

export interface Selecao {
  de: number
  ate: number
}

interface Props {
  segmentos: Segmento[]
  agora: number
  marcacoes: Marcacao[]
  onIr: (t: number) => void
  onMarcar: (s: Selecao) => void
  onDesmarcar: (ids: string[]) => void
  onCitar: (s: Selecao) => void
  onPerguntar: (s: Selecao) => void
  onFrame: (t: number) => void
}

/** Parágrafos de ~30 s que fecham em fim de frase, como no transcript.md. */
function paragrafos(segs: Segmento[]): number[][] {
  const out: number[][] = []
  let atual: number[] = []
  let inicio = 0
  segs.forEach((s, i) => {
    if (!atual.length) inicio = s.t
    atual.push(i)
    if ((s.t - inicio >= 30 && /[.!?]$/.test(s.texto)) || s.t - inicio >= 45) {
      out.push(atual)
      atual = []
    }
  })
  if (atual.length) out.push(atual)
  return out
}

function indiceDe(no: Node | null): number | null {
  const el = no instanceof Element ? no : no?.parentElement
  const alvo = el?.closest<HTMLElement>('[data-i]')
  return alvo ? Number(alvo.dataset.i) : null
}

export function Transcript(p: Props) {
  const blocos = useMemo(() => paragrafos(p.segmentos), [p.segmentos])
  const [busca, setBusca] = useState('')
  const [seguir, setSeguir] = useState(true)
  const [barra, setBarra] = useState<(Selecao & { x: number; y: number }) | null>(null)
  const lista = useRef<HTMLDivElement>(null)
  const rolouEm = useRef(0)

  const atual = useMemo(() => {
    let i = 0
    for (let k = 0; k < p.segmentos.length; k++) {
      if (p.segmentos[k]!.t <= p.agora + 0.15) i = k
      else break
    }
    return i
  }, [p.agora, p.segmentos])

  const marcados = useMemo(() => {
    const m = new Map<number, Marcacao>()
    for (const mc of p.marcacoes) for (let i = mc.de; i <= mc.ate; i++) m.set(i, mc)
    return m
  }, [p.marcacoes])

  useEffect(() => {
    if (!seguir || busca || Date.now() - rolouEm.current < 5000) return
    const el = lista.current?.querySelector<HTMLElement>(`[data-i="${atual}"]`)
    const caixa = lista.current
    if (!el || !caixa) return
    const r = el.getBoundingClientRect()
    const c = caixa.getBoundingClientRect()
    if (r.top < c.top + 60 || r.bottom > c.bottom - 60) {
      caixa.scrollTo({ top: caixa.scrollTop + r.top - c.top - c.height * 0.3, behavior: 'smooth' })
    }
  }, [atual, seguir, busca])

  const termo = busca.trim().toLowerCase()
  const visiveis = termo
    ? blocos.filter((b) => b.some((i) => p.segmentos[i]!.texto.toLowerCase().includes(termo)))
    : blocos

  function aoSoltar() {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) return setBarra(null)
    const a = indiceDe(sel.anchorNode)
    const b = indiceDe(sel.focusNode)
    if (a === null || b === null) return setBarra(null)
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    const caixa = lista.current!.getBoundingClientRect()
    setBarra({
      de: Math.min(a, b),
      ate: Math.max(a, b),
      x: Math.min(Math.max(rect.left + rect.width / 2 - caixa.left, 150), caixa.width - 150),
      y: rect.top - caixa.top + lista.current!.scrollTop - 44,
    })
  }

  const fechar = () => {
    setBarra(null)
    window.getSelection()?.removeAllRanges()
  }
  const marcadosNaBarra = barra
    ? [
        ...new Set(
          Array.from(
            { length: barra.ate - barra.de + 1 },
            (_, k) => marcados.get(barra.de + k)?.id,
          ).filter(Boolean),
        ),
      ]
    : []

  return (
    <div className="an-transcript">
      <div className="an-transcript-topo">
        <input
          className="an-busca"
          placeholder="Buscar no transcript"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <label className="an-seguir" title="Rolar junto com o vídeo">
          <input type="checkbox" checked={seguir} onChange={(e) => setSeguir(e.target.checked)} />
          Seguir
        </label>
      </div>
      <div
        className="an-transcript-lista"
        ref={lista}
        onMouseUp={aoSoltar}
        onWheel={() => (rolouEm.current = Date.now())}
      >
        {visiveis.map((b) => (
          <p key={b[0]} className="an-paragrafo">
            <button className="an-tempo" onClick={() => p.onIr(p.segmentos[b[0]!]!.t)}>
              {hhmmss(p.segmentos[b[0]!]!.t)}
            </button>
            <span>
              {b.map((i) => {
                const s = p.segmentos[i]!
                const m = marcados.get(i)
                const achou = termo && s.texto.toLowerCase().includes(termo)
                return (
                  <span
                    key={i}
                    data-i={i}
                    className={[
                      'an-seg',
                      i === atual ? 'is-agora' : '',
                      m ? `is-marcado cor-${m.cor}` : '',
                      achou ? 'is-achado' : '',
                    ].join(' ')}
                    onClick={(e) => {
                      // Um clique pula; arrastar ou clicar duas vezes é selecionar.
                      if (e.detail === 1 && window.getSelection()?.isCollapsed !== false)
                        p.onIr(s.t)
                    }}
                  >
                    {s.texto}{' '}
                  </span>
                )
              })}
            </span>
          </p>
        ))}
        {barra && (
          <div
            className="an-acoes"
            style={{ left: barra.x, top: Math.max(barra.y, 4) }}
            onMouseUp={(e) => e.stopPropagation()}
          >
            <button onClick={() => (p.onMarcar(barra), fechar())} title="Marcar (Ctrl+Shift+M)">
              <Highlighter size={15} /> Marcar
            </button>
            {marcadosNaBarra.length > 0 && (
              <button onClick={() => (p.onDesmarcar(marcadosNaBarra as string[]), fechar())}>
                <X size={15} /> Desmarcar
              </button>
            )}
            <button onClick={() => (p.onCitar(barra), fechar())} title="Citar na nota">
              <Quote size={15} /> Citar
            </button>
            <button onClick={() => (p.onPerguntar(barra), fechar())} title="Mandar para o Claude">
              <MessageSquare size={15} /> Claude
            </button>
            <button
              onClick={() => (p.onFrame(p.segmentos[barra.de]!.t), fechar())}
              title="Capturar o frame deste trecho"
            >
              <Camera size={15} />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
