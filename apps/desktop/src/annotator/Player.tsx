/** O player do YouTube pela IFrame API, que dá o tempo atual e deixa pular. */

import { useEffect, useRef } from 'react'

interface YTPlayer {
  getCurrentTime(): number
  seekTo(t: number, allowSeekAhead: boolean): void
  playVideo(): void
  pauseVideo(): void
  getPlayerState(): number
  getPlaybackRate(): number
  setPlaybackRate(r: number): void
  destroy(): void
}

interface YTGlobal {
  Player: new (el: HTMLElement, opts: Record<string, unknown>) => YTPlayer
}

declare global {
  interface Window {
    YT?: YTGlobal
    onYouTubeIframeAPIReady?: () => void
  }
}

let carregando: Promise<YTGlobal> | null = null

function api(): Promise<YTGlobal> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  carregando ??= new Promise((ok) => {
    window.onYouTubeIframeAPIReady = () => ok(window.YT!)
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    document.head.appendChild(s)
  })
  return carregando
}

export interface Controle {
  agora(): number
  ir(t: number): void
  alternar(): void
  pular(dt: number): void
  pausar(): void
  velocidade(r?: number): number
}

export function Player({
  id,
  inicio,
  onTempo,
  onControle,
}: {
  id: string
  inicio: number
  onTempo: (t: number) => void
  onControle: (c: Controle | null) => void
}) {
  const caixa = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let player: YTPlayer | null = null
    let pronto = false
    let relogio = 0
    let vivo = true
    const alvo = document.createElement('div')
    caixa.current!.appendChild(alvo)

    void api().then((YT) => {
      if (!vivo) return
      player = new YT.Player(alvo, {
        videoId: id,
        playerVars: { start: Math.floor(inicio), rel: 0, modestbranding: 1, playsinline: 1 },
        events: {
          onReady: () => {
            pronto = true
            // Antes do primeiro play o player ignora o seek no getCurrentTime
            // (fica em 0): até lá, vale o último instante pedido.
            let pedido = inicio
            const tempo = () => {
              const estado = player!.getPlayerState()
              return estado === -1 || estado === 5 ? pedido : player!.getCurrentTime()
            }
            onControle({
              agora: () => (pronto ? tempo() : 0),
              ir: (t) => {
                pedido = Math.max(0, t)
                player!.seekTo(pedido, true)
                onTempo(pedido)
              },
              alternar: () =>
                player!.getPlayerState() === 1 ? player!.pauseVideo() : player!.playVideo(),
              pausar: () => player!.pauseVideo(),
              pular: (dt) => {
                pedido = Math.max(0, tempo() + dt)
                player!.seekTo(pedido, true)
                onTempo(pedido)
              },
              velocidade: (r) => {
                if (r) player!.setPlaybackRate(r)
                return player!.getPlaybackRate()
              },
            })
            relogio = window.setInterval(() => onTempo(tempo()), 250)
          },
        },
      })
    })

    return () => {
      vivo = false
      window.clearInterval(relogio)
      onControle(null)
      player?.destroy()
      alvo.remove()
    }
    // O player é recriado só quando o vídeo muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  return <div className="an-player" ref={caixa} />
}
