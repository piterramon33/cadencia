import type { Format, Network } from './types.ts'

// Límites de cada red. El editor avisa con estas reglas y el servidor las vuelve a exigir.

export interface MediaFacts { mime: string; bytes: number; width: number; height: number }
export interface Check { errors: string[]; warnings: string[] }

const URL_PATTERN = /https?:\/\/[^\s]+/gi
const segments = new Intl.Segmenter('es', { granularity: 'grapheme' })

/** Largo como lo cuenta X: un enlace vale 23, un emoji 2 y las letras latinas 1. */
export function xLength(text: string): number {
  const links = text.match(URL_PATTERN)?.length ?? 0
  let total = links * 23
  for (const { segment } of segments.segment(text.replace(URL_PATTERN, ''))) {
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment)) { total += 2; continue }
    for (const char of segment) {
      const code = char.codePointAt(0)!
      const light = code <= 4351 || (code >= 8192 && code <= 8205) || (code >= 8208 && code <= 8223) || (code >= 8242 && code <= 8247)
      total += light ? 1 : 2
    }
  }
  return total
}

export const hasLink = (text: string) => text.search(URL_PATTERN) >= 0
export const isVideo = (m: { mime: string }) => m.mime.startsWith('video/')

export const LIMITS: Record<Network, number> = { instagram: 2200, facebook: 63_206, x: 280 }
export const textLength = (network: Network, text: string) => (network === 'x' ? xLength(text) : [...text].length)

export function check(network: Network, format: Format, text: string, media: MediaFacts[]): Check {
  const errors: string[] = []
  const warnings: string[] = []
  const videos = media.filter(isVideo).length
  const photos = media.length - videos
  const body = text.trim()
  const story = network === 'instagram' && format === 'story'

  const over = textLength(network, body) - LIMITS[network]
  if (over > 0 && !story) errors.push(`El texto se pasa por ${over} ${over === 1 ? 'carácter' : 'caracteres'}.`)

  if (network === 'instagram') {
    if (media.length === 0) errors.push('Instagram necesita al menos una foto o un video.')
    if (format === 'reel' && (videos !== 1 || photos > 0)) errors.push('Un reel lleva un solo video.')
    if (story && media.length > 1) errors.push('Una historia lleva una sola foto o video.')
    if (story && body) warnings.push('Las historias salen sin el texto.')
    if (format === 'feed' && media.length > 20) errors.push('El carrusel admite hasta 20 piezas.')
    if (format === 'feed' && media.length === 1 && videos === 1) warnings.push('Un video solo sale como reel.')
    if ((body.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0) > 30) errors.push('Instagram admite hasta 30 hashtags.')
    if (format === 'feed' && media.some((m) => !isVideo(m) && m.height > 0 && (m.width / m.height < 0.79 || m.width / m.height > 1.92))) {
      warnings.push('Hay una foto muy alta o muy ancha. Instagram puede rechazarla: usá entre 4:5 y 1,91:1.')
    }
  } else {
    if (format !== 'feed') errors.push('Los reels e historias son solo para Instagram.')
    if (!body && media.length === 0) errors.push('Falta el texto o una imagen.')
    if (videos > 0 && media.length > 1) errors.push('Un video va solo, sin otras piezas.')
  }
  if (network === 'facebook') {
    if (photos > 10) errors.push('Facebook admite hasta 10 fotos por posteo.')
    if (media.some((m) => !isVideo(m) && m.bytes > 4_000_000)) errors.push('Facebook admite fotos de hasta 4 MB.')
  }
  if (network === 'x') {
    if (photos > 4) errors.push('X admite hasta 4 fotos.')
    if (media.some((m) => !isVideo(m) && m.bytes > 5_000_000)) errors.push('X admite fotos de hasta 5 MB.')
    if (hasLink(body)) warnings.push('X cobra más caro un posteo con enlace: US$ 0,20 en lugar de US$ 0,015.')
  }
  return { errors, warnings }
}
