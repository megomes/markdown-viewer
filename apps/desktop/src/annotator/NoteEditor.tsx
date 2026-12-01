/**
 * A nota, no mesmo editor do app (CodeMirror com o dialeto, imagens, tabelas).
 * Salva sozinha; recarrega quando o Claude muda o arquivo.
 */

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Annotation, EditorSelection, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { editorExtensions, readOnlyCompartment, readOnlyExtension } from '~/editor/setup'
import { salvarNota } from './api'

/** Marca a troca de texto vinda do disco, que não deve disparar um salvamento. */
const recarga = Annotation.define<boolean>()

export interface NotaHandle {
  /** Insere um bloco na posição do cursor, em linha própria. */
  inserir(texto: string): void
  /** Grava agora o que estiver pendente. */
  salvar(): Promise<void>
  /** Troca o texto pelo que está no disco, mantendo o cursor perto. */
  recarregar(texto: string): void
  bloquear(sim: boolean): void
  selecao(): string
  /**
   * Acrescenta uma linha na seção "## Notas", na ordem do vídeo: antes da
   * primeira nota com tempo maior. Não mexe no cursor de quem está digitando.
   */
  inserirNasNotas(t: number, linha: string): void
}

interface Props {
  id: string
  caminho: string
  texto: string
  onEstado: (s: 'salvo' | 'pendente' | 'salvando' | 'erro') => void
}

export const NoteEditor = forwardRef<NotaHandle, Props>(function NoteEditor(
  { id, caminho, texto, onEstado },
  ref,
) {
  const caixa = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const ultimoSalvo = useRef(texto)
  const timer = useRef(0)
  const salvando = useRef<Promise<void> | null>(null)

  async function salvar() {
    window.clearTimeout(timer.current)
    const v = view.current
    if (!v) return
    const atual = v.state.doc.toString()
    if (atual === ultimoSalvo.current) return
    onEstado('salvando')
    const tarefa = salvarNota(id, atual)
      .then(() => {
        ultimoSalvo.current = atual
        onEstado(v.state.doc.toString() === atual ? 'salvo' : 'pendente')
      })
      .catch(() => onEstado('erro'))
    salvando.current = tarefa
    await tarefa
  }

  useEffect(() => {
    const nome = caminho.split('/').pop() ?? caminho
    const v = new EditorView({
      parent: caixa.current!,
      state: EditorState.create({
        doc: texto,
        extensions: [
          editorExtensions({
            title: nome,
            baseId: 'vault',
            path: caminho,
            plainText: false,
            readOnly: false,
            onSave: () => void salvar(),
          }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged || u.transactions.some((t) => t.annotation(recarga))) return
            onEstado('pendente')
            window.clearTimeout(timer.current)
            timer.current = window.setTimeout(() => void salvar(), 700)
          }),
        ],
      }),
    })
    view.current = v
    ultimoSalvo.current = texto
    return () => {
      void salvar()
      v.destroy()
      view.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, caminho])

  useImperativeHandle(ref, () => ({
    inserir(bloco) {
      const v = view.current
      if (!v) return
      const pos = v.state.selection.main.head
      const linha = v.state.doc.lineAt(pos)
      // No meio de uma linha com texto, o bloco vai para a linha de baixo.
      const emLinhaVazia = linha.text.trim() === ''
      const onde = emLinhaVazia ? linha.from : linha.to
      const antes = emLinhaVazia ? '' : '\n'
      const depois = v.state.doc.sliceString(onde, onde + 1) === '\n' ? '\n' : '\n\n'
      const insert = antes + bloco.trimEnd() + depois
      v.dispatch({
        changes: { from: onde, to: emLinhaVazia ? linha.to : onde, insert },
        selection: EditorSelection.cursor(onde + insert.length),
        scrollIntoView: true,
      })
      v.focus()
    },
    async salvar() {
      await salvar()
      await salvando.current
    },
    recarregar(novo) {
      const v = view.current
      if (!v || novo === v.state.doc.toString()) return
      const cursor = Math.min(v.state.selection.main.head, novo.length)
      v.dispatch({
        changes: { from: 0, to: v.state.doc.length, insert: novo },
        selection: EditorSelection.cursor(cursor),
        annotations: recarga.of(true),
      })
      ultimoSalvo.current = novo
      onEstado('salvo')
    },
    bloquear(sim) {
      view.current?.dispatch({ effects: readOnlyCompartment.reconfigure(readOnlyExtension(sim)) })
    },
    inserirNasNotas(t, linha) {
      const v = view.current
      if (!v) return
      const doc = v.state.doc
      let secao = -1
      let fim = doc.lines + 1
      for (let n = 1; n <= doc.lines; n++) {
        const texto = doc.line(n).text
        if (secao < 0 && /^##\s+Notas\s*$/i.test(texto)) secao = n
        else if (secao > 0 && /^#{1,2}\s/.test(texto)) {
          fim = n
          break
        }
      }
      if (secao < 0) {
        const fimComQuebra = doc.toString().endsWith('\n') ? '' : '\n'
        const insert = `${fimComQuebra}\n## Notas\n\n${linha}\n`
        v.dispatch({ changes: { from: doc.length, insert } })
        return
      }
      // A primeira nota com tempo depois deste; sem ela, logo depois da última linha com texto.
      let antesDe = -1
      let ultima = secao
      for (let n = secao + 1; n < fim; n++) {
        const texto = doc.line(n).text
        if (texto.trim()) ultima = n
        const m = texto.match(/^\s*[-*]\s+\[(\d+(?::\d+){1,2})\]\(/)
        if (!m) continue
        const seg = m[1]!.split(':').reduce((acc, x) => acc * 60 + Number(x), 0)
        if (seg > t) {
          antesDe = n
          break
        }
      }
      if (antesDe > 0) {
        v.dispatch({ changes: { from: doc.line(antesDe).from, insert: `${linha}\n` } })
      } else {
        const depois = doc.line(ultima)
        const sep = ultima === secao ? '\n\n' : '\n'
        v.dispatch({ changes: { from: depois.to, insert: `${sep}${linha}` } })
      }
    },
    selecao() {
      const v = view.current
      if (!v) return ''
      const { from, to } = v.state.selection.main
      return v.state.sliceDoc(from, to)
    },
  }))

  return <div className="an-editor" ref={caixa} />
})
