/**
 * O modo PiP: a janela do anotador encolhe para só o vídeo e a barra de
 * marcar e comentar, fica por cima de todas as janelas e vai para o canto da
 * tela. A nota e o Claude continuam vivos por trás (só escondidos), então o
 * que se marca ou comenta no PiP vai para a nota na hora.
 *
 * No navegador (sem Tauri) só o layout muda; a janela não sobe por cima.
 */

import { isDesktop } from '~/platform'

const LARGURA = 480
const ALTURA = Math.round((LARGURA * 9) / 16) + 44
const MARGEM = 24

let antes: { w: number; h: number; x: number; y: number } | null = null

export async function alternarPip(ligar: boolean): Promise<void> {
  if (!isDesktop()) return
  const { currentMonitor, getCurrentWindow, LogicalSize, PhysicalPosition, PhysicalSize } =
    await import('@tauri-apps/api/window')
  const janela = getCurrentWindow()
  if (ligar) {
    const [tamanho, posicao] = await Promise.all([janela.outerSize(), janela.outerPosition()])
    antes = { w: tamanho.width, h: tamanho.height, x: posicao.x, y: posicao.y }
    await janela.setDecorations(false)
    await janela.setAlwaysOnTop(true)
    await janela.setSize(new LogicalSize(LARGURA, ALTURA))
    const monitor = await currentMonitor()
    if (monitor) {
      const escala = monitor.scaleFactor
      const area = monitor.workArea
      await janela.setPosition(
        new PhysicalPosition(
          area.position.x + area.size.width - Math.round((LARGURA + MARGEM) * escala),
          area.position.y + area.size.height - Math.round((ALTURA + MARGEM) * escala),
        ),
      )
    }
    return
  }
  await janela.setAlwaysOnTop(false)
  await janela.setDecorations(true)
  if (antes) {
    await janela.setSize(new PhysicalSize(antes.w, antes.h))
    await janela.setPosition(new PhysicalPosition(antes.x, antes.y))
  }
  await janela.setFocus()
}
