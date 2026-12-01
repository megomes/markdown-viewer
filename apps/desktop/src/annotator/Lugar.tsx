/**
 * Onde a nota está salva, e a troca de lugar pela interface: escolher a pasta
 * numa lista (com filtro), mudar o nome, criar uma subpasta ou pedir a
 * sugestão do Claude. Nada de digitar caminho.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Folder, FolderPlus, Loader2, Sparkles } from 'lucide-react'
import { pastas as listarPastas, sugerirLugar } from './api'

interface Props {
  id: string
  nota: string
  /** O Claude está escolhendo o lugar da nota nova. */
  escolhendo: boolean
  onMover: (pasta: string, nome: string) => Promise<void>
}

function partes(nota: string) {
  const i = nota.lastIndexOf('/')
  return { pasta: i < 0 ? '' : nota.slice(0, i), nome: nota.slice(i + 1).replace(/\.md$/, '') }
}

export function Lugar({ id, nota, escolhendo, onMover }: Props) {
  const atual = partes(nota)
  const [aberto, setAberto] = useState(false)
  const [lista, setLista] = useState<string[]>([])
  const [pasta, setPasta] = useState(atual.pasta)
  const [nome, setNome] = useState(atual.nome)
  const [filtro, setFiltro] = useState('')
  const [nova, setNova] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<'sugerindo' | 'movendo' | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const caixa = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!aberto) return
    setPasta(atual.pasta)
    setNome(atual.nome)
    setFiltro('')
    setNova(null)
    setErro(null)
    void listarPastas().then(setLista)
    const fora = (e: MouseEvent) => {
      if (!caixa.current?.contains(e.target as Node)) setAberto(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAberto(false)
    document.addEventListener('mousedown', fora)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', fora)
      document.removeEventListener('keydown', esc)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto])

  const todas = useMemo(
    () => [...new Set([...lista, ...(pasta && !lista.includes(pasta) ? [pasta] : [])])].toSorted(),
    [lista, pasta],
  )
  const termo = filtro.trim().toLowerCase()
  const visiveis = termo ? todas.filter((p) => p.toLowerCase().includes(termo)) : todas

  async function sugerir() {
    setOcupado('sugerindo')
    setErro(null)
    try {
      const { sugestao } = await sugerirLugar(id, false)
      setPasta(sugestao.pasta)
      setNome(sugestao.nome)
      setFiltro('')
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setOcupado(null)
    }
  }

  async function mover() {
    setOcupado('movendo')
    setErro(null)
    try {
      await onMover(pasta, nome)
      setAberto(false)
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setOcupado(null)
    }
  }

  const mudou = pasta !== atual.pasta || nome.trim() !== atual.nome

  return (
    <div className="an-lugar" ref={caixa}>
      <button
        className="an-lugar-chip"
        onClick={() => setAberto((a) => !a)}
        title="Onde a nota está salva. Clique para mudar."
        disabled={escolhendo}
      >
        {escolhendo ? (
          <>
            <Loader2 size={13} className="an-gira" /> Claude escolhendo onde salvar…
          </>
        ) : (
          <>
            <Folder size={13} />
            {atual.pasta.split('/').map((p) => (
              <span key={p} className="an-lugar-parte">
                {p}
                <ChevronRight size={11} />
              </span>
            ))}
            <strong>{atual.nome}</strong>
          </>
        )}
      </button>

      {aberto && (
        <div className="an-lugar-painel" role="dialog" aria-label="Onde salvar a nota">
          <label className="an-campo">
            <span>Nome da nota</span>
            <input value={nome} onChange={(e) => setNome(e.target.value)} />
          </label>

          <div className="an-campo">
            <span>Pasta</span>
            <input
              placeholder="Filtrar pastas"
              value={filtro}
              onChange={(e) => setFiltro(e.target.value)}
              aria-label="Filtrar pastas"
            />
          </div>
          <ul className="an-pastas" role="listbox" aria-label="Pastas do vault">
            {visiveis.map((p) => {
              const nivel = termo ? 0 : p.split('/').length - 1
              return (
                <li key={p}>
                  <button
                    role="option"
                    aria-selected={p === pasta}
                    className={p === pasta ? 'is-escolhida' : ''}
                    style={{ paddingLeft: 10 + nivel * 14 }}
                    onClick={() => setPasta(p)}
                    title={p}
                  >
                    <Folder size={13} />
                    {termo ? p : p.split('/').pop()}
                  </button>
                </li>
              )
            })}
          </ul>

          {nova === null ? (
            <button className="an-lugar-acao" onClick={() => setNova('')}>
              <FolderPlus size={14} /> Nova pasta dentro de {pasta.split('/').pop() || 'raiz'}
            </button>
          ) : (
            <form
              className="an-nova-pasta"
              onSubmit={(e) => {
                e.preventDefault()
                const limpo = nova.replace(/[\\/:*?"<>|]/g, ' ').trim()
                if (!limpo) return
                setPasta(pasta ? `${pasta}/${limpo}` : limpo)
                setNova(null)
              }}
            >
              <input
                autoFocus
                value={nova}
                onChange={(e) => setNova(e.target.value)}
                placeholder="Nome da pasta nova"
                aria-label="Nome da pasta nova"
              />
              <button type="submit">Criar</button>
            </form>
          )}

          {erro && <p className="an-lugar-erro">Não deu certo: {erro}</p>}

          <div className="an-lugar-rodape">
            <button
              className="an-lugar-acao"
              onClick={() => void sugerir()}
              disabled={ocupado !== null}
            >
              {ocupado === 'sugerindo' ? (
                <Loader2 size={14} className="an-gira" />
              ) : (
                <Sparkles size={14} />
              )}
              Sugestão do Claude
            </button>
            <button
              className="an-primario"
              onClick={() => void mover()}
              disabled={!mudou || !nome.trim() || ocupado !== null}
            >
              {ocupado === 'movendo' ? <Loader2 size={14} className="an-gira" /> : null}
              Mover nota
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
