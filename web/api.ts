import type { Media } from '../shared/types.ts'

export class ApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function read(response: Response): Promise<any> {
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(data?.error ?? 'El servidor no respondió bien. Probá de nuevo.', response.status)
  return data
}

export async function api<T = any>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body: unknown = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, method === 'GET' ? {} : {
      method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
  } catch {
    throw new ApiError('No hay conexión con el servidor.', 0)
  }
  return read(response)
}

const MAX_SIDE = 2048

/** Instagram solo acepta JPEG: cada foto se convierte acá, antes de subir. */
async function toJpeg(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new ApiError(`El navegador no puede abrir ${file.name}. Probá con una foto JPG o PNG.`, 400)
  })
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.width * scale)
  canvas.height = Math.round(image.height * scale)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff' // JPEG no tiene transparencia.
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  image.close()
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9))
  if (!blob) throw new ApiError('No se pudo preparar la foto.', 400)
  return { blob, width: canvas.width, height: canvas.height }
}

function videoSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((done) => {
    const video = document.createElement('video')
    const url = URL.createObjectURL(file)
    const end = (width: number, height: number) => { URL.revokeObjectURL(url); done({ width, height }) }
    video.preload = 'metadata'
    video.onloadedmetadata = () => end(video.videoWidth, video.videoHeight)
    video.onerror = () => end(0, 0)
    video.src = url
  })
}

export async function upload(file: File): Promise<Media> {
  const video = file.type.startsWith('video/')
  if (video && file.type !== 'video/mp4') throw new ApiError('Por ahora solo se pueden subir videos MP4.', 400)
  const item = video ? { blob: file as Blob, ...(await videoSize(file)) } : await toJpeg(file)
  const response = await fetch(`/api/media?w=${item.width}&h=${item.height}`, {
    method: 'POST', headers: { 'content-type': video ? 'video/mp4' : 'image/jpeg' }, body: item.blob,
  }).catch(() => { throw new ApiError('Se cortó la subida. Probá de nuevo.', 0) })
  return read(response)
}
