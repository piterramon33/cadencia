import { createReadStream, createWriteStream } from 'node:fs'
import { open, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Media } from '../shared/types.ts'
import type { Config } from './config.ts'
import { RuleError, type Store } from './db.ts'
import { randomToken } from './security.ts'

const MAX_IMAGE = 8_000_000
const MAX_FILES = 2000
const TYPES: Record<string, { ext: string; matches: (head: Buffer) => boolean }> = {
  'image/jpeg': { ext: 'jpg', matches: (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff },
  'video/mp4': { ext: 'mp4', matches: (h) => h.subarray(4, 8).toString('latin1') === 'ftyp' },
}

/** Recibe un archivo sin cargarlo entero en memoria. El nombre es imposible de adivinar: las redes lo bajan sin clave. */
export async function receive(
  s: Store, config: Config, ws: number, mime: string, body: ReadableStream<Uint8Array> | null, size: { width: number; height: number },
): Promise<Media> {
  const type = TYPES[mime]
  if (!type) throw new RuleError('Subí una foto o un video MP4.', 400)
  if (!body) throw new RuleError('El archivo llegó vacío.', 400)
  if (s.get<{ n: number }>('SELECT count(*) AS n FROM media WHERE workspace_id = ?', ws)!.n >= MAX_FILES) {
    throw new RuleError('Llegaste al máximo de archivos guardados.', 409)
  }
  const max = mime.startsWith('video/') ? config.maxVideoBytes : MAX_IMAGE
  const key = `${randomToken(24)}.${type.ext}`
  const path = join(config.mediaDir, key)
  const partial = `${path}.part`
  let bytes = 0
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length
      if (bytes > max) done(new RuleError(`El archivo supera los ${Math.round(max / 1_000_000)} MB.`, 413))
      else done(null, chunk)
    },
  })
  try {
    await pipeline(Readable.fromWeb(body as never), meter, createWriteStream(partial, { flags: 'wx' }))
    const file = await open(partial)
    const head = Buffer.alloc(12)
    await file.read(head, 0, 12, 0).finally(() => file.close())
    if (!type.matches(head)) throw new RuleError('El archivo no es del tipo que dice ser.', 400)
    await rename(partial, path)
  } catch (error) {
    await rm(partial, { force: true })
    throw error
  }
  const id = s.run('INSERT INTO media (workspace_id, key, mime, bytes, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ws, key, mime, bytes, size.width, size.height, s.nowIso())
  return { id, url: `/m/${key}`, mime, bytes, ...size }
}

export async function serve(s: Store, config: Config, key: string, range: string | undefined): Promise<Response> {
  const media = s.get('SELECT mime FROM media WHERE key = ?', key)
  if (!media) return new Response('No encontrado', { status: 404 })
  const path = join(config.mediaDir, key)
  const size = await stat(path).then((x) => x.size, () => -1)
  if (size < 0) return new Response('No encontrado', { status: 404 })
  const headers: Record<string, string> = {
    'content-type': media.mime, 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  }
  const asked = range?.match(/^bytes=(\d+)-(\d*)$/)
  let start = 0
  let end = size - 1
  if (asked) {
    start = Number(asked[1])
    end = asked[2] ? Math.min(Number(asked[2]), end) : end
    if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    headers['content-range'] = `bytes ${start}-${end}/${size}`
  }
  headers['content-length'] = String(end - start + 1)
  return new Response(Readable.toWeb(createReadStream(path, { start, end })) as never, { status: asked ? 206 : 200, headers })
}

/** Borra lo que se subió y no quedó en ningún posteo después de dos días. */
export async function sweep(s: Store, config: Config): Promise<void> {
  const stale = s.tx(() => {
    const rows = s.all('SELECT id, key FROM media WHERE created_at < ? AND id NOT IN (SELECT media_id FROM post_media)', s.inMs(-2 * 86_400_000))
    for (const row of rows) s.run('DELETE FROM media WHERE id = ?', row.id)
    return rows
  })
  for (const { key } of stale) await rm(join(config.mediaDir, key), { force: true })
}
