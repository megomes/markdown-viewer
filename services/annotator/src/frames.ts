/**
 * Um frame do vídeo num instante, em JPEG, salvo no vault.
 *
 * O player do YouTube é um iframe de outra origem, então a página não consegue
 * ler os pixels dele. Quem captura é o computador: o yt-dlp dá o endereço do
 * stream (válido por horas, guardado aqui) e o ffmpeg busca só o quadro do
 * instante pedido, sem baixar o vídeo.
 */

import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { abs, dados, existe, nomeDoFrame } from './store'

const exec = promisify(execFile)
const streams = new Map<string, { url: string; ate: number }>()

async function stream(id: string): Promise<string> {
  const guardado = streams.get(id)
  if (guardado && guardado.ate > Date.now()) return guardado.url
  const { stdout } = await exec(
    'yt-dlp',
    [
      '-g',
      '-f',
      'best[height<=1080][vcodec!=none][acodec!=none]/bestvideo[height<=1080]',
      `https://www.youtube.com/watch?v=${id}`,
    ],
    { timeout: 60_000, windowsHide: true },
  )
  const url = stdout.split('\n')[0]?.trim()
  if (!url) throw new Error('O yt-dlp não devolveu o endereço do vídeo.')
  streams.set(id, { url, ate: Date.now() + 3 * 3600_000 })
  return url
}

export async function capturar(id: string, t: number): Promise<string> {
  const rel = `${dados(id)}/${nomeDoFrame(id, t)}`
  if (await existe(rel)) return rel
  const destino = abs(rel)
  await mkdir(join(destino, '..'), { recursive: true })
  const tentar = async () =>
    exec(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-ss',
        t.toFixed(2),
        '-i',
        await stream(id),
        '-frames:v',
        '1',
        '-q:v',
        '3',
        destino,
      ],
      { timeout: 60_000, windowsHide: true },
    )
  try {
    await tentar()
  } catch {
    // O endereço do stream pode ter expirado antes da hora: pede outro uma vez.
    streams.delete(id)
    await tentar()
  }
  return rel
}
