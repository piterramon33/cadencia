import { open } from 'node:fs/promises'
import { isVideo } from '../../shared/rules.ts'
import { call, type CallOptions, type Failure } from './http.ts'
import { PublishError, type Connector, type Fetch, type Outcome, type Publisher, type PublishMedia, type Tokens } from './types.ts'

const API = 'https://api.x.com/2'
const SCOPES = 'tweet.read tweet.write users.read media offline.access'
const CHUNK = 4 * 1024 * 1024

function explain({ status, data, headers }: Failure): PublishError | null {
  const detail = String(data?.detail ?? data?.errors?.[0]?.message ?? data?.title ?? '').slice(0, 300)
  if (status === 401) return new PublishError('auth', 'X cerró el acceso. Reconectá la cuenta.')
  if (status === 402) return new PublishError('fatal', 'La cuenta de desarrollador de X no tiene saldo. Cargá créditos y reintentá.')
  if (status === 429) {
    const reset = Number(headers.get('x-rate-limit-reset')) * 1000 - Date.now()
    return new PublishError('retry', 'X pide esperar antes de publicar más.', Math.min(Math.max(reset || 0, 60_000), 24 * 3600_000))
  }
  if (status === 403) return new PublishError('fatal', `X no permite este posteo. ${detail}`.trim())
  if (status >= 400 && status < 500) return new PublishError('fatal', detail || `X rechazó el posteo (${status}).`)
  return null
}

export function x(app: { id: string; secret: string } | null, doFetch: Fetch = fetch, now: () => number = Date.now): Publisher {
  const send = (method: string, path: string, token: string, body?: unknown, options?: CallOptions) => {
    const form = body instanceof FormData
    return call(doFetch, `${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body && !form ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: form ? body : JSON.stringify(body) } : {}),
    }, explain, options)
  }

  async function upload(media: PublishMedia, token: string, keepAlive: () => void): Promise<string> {
    const started = await send('POST', '/media/upload/initialize', token, {
      media_type: media.mime, total_bytes: media.bytes, media_category: isVideo(media) ? 'tweet_video' : 'tweet_image',
    })
    const id = started?.data?.id
    if (!id) throw new PublishError('retry', 'X no aceptó el archivo.')
    const file = await open(media.path)
    try {
      for (let index = 0; index * CHUNK < media.bytes; index++) {
        const buffer = Buffer.alloc(Math.min(CHUNK, media.bytes - index * CHUNK))
        await file.read(buffer, 0, buffer.length, index * CHUNK)
        const form = new FormData()
        form.set('segment_index', String(index))
        form.set('media', new Blob([buffer]))
        await send('POST', `/media/upload/${id}/append`, token, form, { timeoutMs: 120_000 })
        keepAlive()
      }
    } finally {
      await file.close()
    }
    await send('POST', `/media/upload/${id}/finalize`, token)
    return id
  }

  return {
    canVerify: false,
    async publish(job): Promise<Outcome> {
      if (job.step.sent) throw new PublishError('unknown', 'No se pudo confirmar si el posteo salió en X.')
      // Lo subido vence a las 24 horas; pasado ese plazo se sube de nuevo.
      const fresh = now() - Number(job.step.uploadedAt ?? 0) < 20 * 3600_000
      const ids = fresh ? [...((job.step.media as string[] | undefined) ?? [])] : []
      for (const item of job.media.slice(ids.length)) {
        ids.push(await upload(item, job.token, () => job.save({})))
        job.save({ media: ids, uploadedAt: ids.length === 1 ? now() : job.step.uploadedAt })
      }
      for (const [i, id] of ids.entries()) {
        if (!isVideo(job.media[i]!)) continue
        const info = (await send('GET', `/media/upload?${new URLSearchParams({ command: 'STATUS', media_id: id })}`, job.token))?.data?.processing_info
        if (info?.state === 'failed') throw new PublishError('fatal', 'X no pudo procesar el video.')
        if (info && info.state !== 'succeeded') return { done: false, waitMs: Math.max(Number(info.check_after_secs) || 0, 15) * 1000 }
      }
      job.commit()
      const made = await send('POST', '/tweets', job.token, {
        ...(job.text ? { text: job.text } : {}), ...(ids.length > 0 ? { media: { media_ids: ids } } : {}),
      }, { final: true })
      const id = made?.data?.id
      if (!id) throw new PublishError('unknown', 'X no confirmó si el posteo salió.')
      return { done: true, externalId: id, permalink: `https://x.com/i/status/${id}` }
    },
    ...(app ? { refresh: (refreshToken: string) => tokens(app, { grant_type: 'refresh_token', refresh_token: refreshToken }, doFetch, now) } : {}),
  }
}

async function tokens(app: { id: string; secret: string }, params: Record<string, string>, doFetch: Fetch, now: () => number): Promise<Tokens> {
  const data = await call(doFetch, `${API}/oauth2/token`, {
    method: 'POST',
    headers: { authorization: `Basic ${Buffer.from(`${app.id}:${app.secret}`).toString('base64')}` },
    body: new URLSearchParams(params),
  }, ({ status }) => (status === 400 || status === 401 ? new PublishError('auth', 'X cerró el acceso. Reconectá la cuenta.') : null))
  if (!data?.access_token) throw new PublishError('retry', 'X no devolvió el acceso.')
  return {
    token: data.access_token, refresh: data.refresh_token ?? '',
    expiresAt: new Date(now() + (Number(data.expires_in) || 7200) * 1000).toISOString(),
  }
}

export function xConnector(app: { id: string; secret: string }, doFetch: Fetch = fetch): Connector {
  return {
    authorizeUrl: (state, challenge, redirectUri) =>
      `https://x.com/i/oauth2/authorize?${new URLSearchParams({
        response_type: 'code', client_id: app.id, redirect_uri: redirectUri, scope: SCOPES,
        state, code_challenge: challenge, code_challenge_method: 'S256',
      })}`,
    async exchange(code, verifier, redirectUri) {
      const access = await tokens(app, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri }, doFetch, Date.now)
      const me = await call(doFetch, `${API}/users/me`, { headers: { authorization: `Bearer ${access.token}` } }, explain)
      if (!me?.data?.id) throw new PublishError('retry', 'X no devolvió los datos de la cuenta.')
      return [{ network: 'x', externalId: me.data.id, name: me.data.name, handle: `@${me.data.username}`, ...access }]
    },
  }
}
