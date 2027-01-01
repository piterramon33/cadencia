import { isVideo } from '../../shared/rules.ts'
import { call, type CallOptions, type Failure } from './http.ts'
import { PublishError, type Connected, type Connector, type Fetch, type Job, type Outcome, type Publisher } from './types.ts'

// Una sola conexión con Facebook cubre las páginas y sus cuentas profesionales de Instagram.
const VERSION = 'v27.0'
const GRAPH = `https://graph.facebook.com/${VERSION}`
// business_management: sin él, Meta puede no listar las páginas que están en un portafolio comercial.
const SCOPES = ['business_management', 'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'instagram_basic', 'instagram_content_publish']
const CHECK_AGAIN_MS = 60_000

const RATE_CODES = new Set([4, 9, 17, 32, 613])

function explain({ data }: Failure): PublishError | 'lost' | null {
  const error = data?.error
  if (!error) return null
  const detail = String(error.error_user_msg ?? error.message ?? '').slice(0, 300)
  if (error.code === 190) return new PublishError('auth', 'Facebook cerró el acceso. Reconectá la cuenta.')
  if (RATE_CODES.has(error.code)) return new PublishError('retry', 'Meta pide esperar antes de publicar más.', 60 * 60_000)
  if (error.code === 10 || (error.code >= 200 && error.code < 300)) {
    return new PublishError('fatal', `Falta un permiso en la cuenta de Meta. ${detail}`)
  }
  // Falla interna de Meta: el posteo pudo haber salido igual.
  if (error.is_transient || error.code === 1 || error.code === 2) return 'lost'
  return new PublishError('fatal', detail || 'Meta rechazó el posteo.')
}

function client(doFetch: Fetch) {
  const request = (method: 'GET' | 'POST', path: string, token: string, params: Record<string, string>, options?: CallOptions) => {
    const body = new URLSearchParams(params)
    const url = method === 'GET' && body.size > 0 ? `${GRAPH}${path}?${body}` : `${GRAPH}${path}`
    return call(doFetch, url, {
      method, headers: { authorization: `Bearer ${token}` }, ...(method === 'POST' ? { body } : {}),
    }, explain, options)
  }
  return {
    get: (path: string, token: string, params: Record<string, string> = {}) => request('GET', path, token, params),
    post: (path: string, token: string, params: Record<string, string>, options?: CallOptions) => request('POST', path, token, params, options),
  }
}

function need(value: unknown, what: string, kind: 'retry' | 'unknown' = 'retry'): string {
  if (typeof value !== 'string' || !value) throw new PublishError(kind, `Meta no devolvió ${what}.`)
  return value
}

export function instagram(doFetch: Fetch = fetch, now: () => number = Date.now): Publisher {
  const api = client(doFetch)

  const status = async (container: string, token: string): Promise<string> =>
    String((await api.get(`/${container}`, token, { fields: 'status_code' }))?.status_code ?? '')

  async function link(mediaId: string, token: string): Promise<string | null> {
    // El posteo ya salió: que falle el enlace no puede cambiar el resultado.
    try { return (await api.get(`/${mediaId}`, token, { fields: 'permalink' }))?.permalink ?? null } catch { return null }
  }

  /** false mientras se está procesando. */
  async function ready(container: string, job: Job): Promise<boolean> {
    const state = await status(container, job.token)
    if (state === 'FINISHED') return true
    if (state === 'ERROR') throw new PublishError('fatal', 'Instagram no pudo procesar la foto o el video. Revisá el formato y el tamaño.')
    if (state === 'EXPIRED') throw new PublishError('fatal', 'Pasó demasiado tiempo desde que se subió. Reintentá para subirlo de nuevo.')
    const since = Number(job.step.startedAt ?? now())
    if (now() - since > 30 * 60_000) throw new PublishError('fatal', 'Instagram tardó más de 30 minutos en procesar el video.')
    return false
  }

  return {
    canVerify: true,
    async publish(job): Promise<Outcome> {
      const { step, token, externalId, media } = job
      let container = step.container as string | undefined

      if (step.sent) {
        // Se cortó mientras publicaba. El contenedor dice si llegó a salir.
        if (container && (await status(container, token)) === 'PUBLISHED') return { done: true, externalId: null, permalink: null }
        throw new PublishError('unknown', 'No se pudo confirmar si el posteo salió en Instagram.')
      }

      if (!step.startedAt) {
        const limit = (await api.get(`/${externalId}/content_publishing_limit`, token, { fields: 'config,quota_usage' }))?.data?.[0]
        const total = limit?.config?.quota_total
        if (typeof total === 'number' && limit.quota_usage >= total) {
          throw new PublishError('retry', `Instagram admite ${total} publicaciones por día y ya se usaron. Se reintenta en una hora.`, 60 * 60_000)
        }
        job.save({ startedAt: now() })
      }

      const source = (m: Job['media'][number]): Record<string, string> => (isVideo(m) ? { video_url: m.url } : { image_url: m.url })
      if (!container && media.length === 1) {
        const [only] = media
        const type: Record<string, string> = job.format === 'story' ? { media_type: 'STORIES' } : isVideo(only!) ? { media_type: 'REELS' } : {}
        const caption: Record<string, string> = job.format === 'story' ? {} : { caption: job.text }
        const made = await api.post(`/${externalId}/media`, token, { ...source(only!), ...type, ...caption })
        container = need(made?.id, 'el identificador del contenido')
        job.save({ container })
      }
      if (!container) {
        const children = [...((job.step.children as string[] | undefined) ?? [])]
        for (const item of media.slice(children.length)) {
          const type: Record<string, string> = isVideo(item) ? { media_type: 'VIDEO' } : {}
          const made = await api.post(`/${externalId}/media`, token, { ...source(item), ...type, is_carousel_item: 'true' })
          children.push(need(made?.id, 'el identificador de una pieza'))
          job.save({ children })
        }
        for (const child of children) if (!(await ready(child, job))) return { done: false, waitMs: CHECK_AGAIN_MS }
        const made = await api.post(`/${externalId}/media`, token, { media_type: 'CAROUSEL', children: children.join(','), caption: job.text })
        container = need(made?.id, 'el identificador del carrusel')
        job.save({ container })
      }

      if (!(await ready(container, job))) return { done: false, waitMs: CHECK_AGAIN_MS }
      job.commit()
      const published = await api.post(`/${externalId}/media_publish`, token, { creation_id: container }, { final: true })
      const id = need(published?.id, 'el identificador del posteo', 'unknown')
      return { done: true, externalId: id, permalink: await link(id, token) }
    },
  }
}

export function facebook(doFetch: Fetch = fetch): Publisher {
  const api = client(doFetch)
  const page = (id: string) => `https://www.facebook.com/${id}`

  return {
    canVerify: false,
    async publish(job): Promise<Outcome> {
      const { token, externalId, media, text } = job
      if (job.step.sent) throw new PublishError('unknown', 'No se pudo confirmar si el posteo salió en Facebook.')
      const [first] = media

      if (first && isVideo(first)) {
        job.commit()
        const made = await api.post(`/${externalId}/videos`, token, { file_url: first.url, description: text }, { final: true, timeoutMs: 180_000 })
        const id = need(made?.id, 'el identificador del video', 'unknown')
        return { done: true, externalId: id, permalink: page(id) }
      }
      if (first && media.length === 1) {
        job.commit()
        const made = await api.post(`/${externalId}/photos`, token, { url: first.url, caption: text }, { final: true })
        const id = need(made?.post_id ?? made?.id, 'el identificador de la foto', 'unknown')
        return { done: true, externalId: id, permalink: page(id) }
      }

      const photos = [...((job.step.photos as string[] | undefined) ?? [])]
      for (const item of media.slice(photos.length)) {
        const made = await api.post(`/${externalId}/photos`, token, { url: item.url, published: 'false' })
        photos.push(need(made?.id, 'el identificador de una foto'))
        job.save({ photos })
      }
      const attached = Object.fromEntries(photos.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })]))
      job.commit()
      const made = await api.post(`/${externalId}/feed`, token, { message: text, ...attached }, { final: true })
      const id = need(made?.id, 'el identificador del posteo', 'unknown')
      return { done: true, externalId: id, permalink: page(id) }
    },
  }
}

export function metaConnector(app: { id: string; secret: string; configId?: string }, doFetch: Fetch = fetch): Connector {
  const api = client(doFetch)
  const token = async (params: Record<string, string>): Promise<string> => {
    const query = new URLSearchParams({ client_id: app.id, client_secret: app.secret, ...params })
    const data = await call(doFetch, `${GRAPH}/oauth/access_token?${query}`, { method: 'GET' }, explain)
    return need(data?.access_token, 'el acceso')
  }
  return {
    authorizeUrl: (state, _challenge, redirectUri) =>
      `https://www.facebook.com/${VERSION}/dialog/oauth?${new URLSearchParams({
        client_id: app.id, redirect_uri: redirectUri, state, response_type: 'code',
        // Con una configuración de inicio de sesión, los permisos salen de ella.
        ...(app.configId ? { config_id: app.configId } : { scope: SCOPES.join(',') }),
      })}`,

    async exchange(code, _verifier, redirectUri) {
      const short = await token({ code, redirect_uri: redirectUri })
      // Los accesos de página que salen de un acceso largo no tienen vencimiento fijo.
      const long = await token({ grant_type: 'fb_exchange_token', fb_exchange_token: short })
      const accounts: Connected[] = []
      let after: string | undefined
      do {
        const pageOfPages = await api.get('/me/accounts', long, {
          fields: 'id,name,access_token,instagram_business_account{id,username,name}', limit: '50', ...(after ? { after } : {}),
        })
        for (const p of pageOfPages?.data ?? []) {
          if (!p.access_token) continue
          const access = { token: p.access_token as string, refresh: '', expiresAt: null }
          accounts.push({ network: 'facebook', externalId: p.id, name: p.name, handle: p.name, ...access })
          const ig = p.instagram_business_account
          if (ig?.id) accounts.push({ network: 'instagram', externalId: ig.id, name: ig.name || ig.username, handle: `@${ig.username}`, ...access })
        }
        after = pageOfPages?.paging?.next ? pageOfPages.paging.cursors?.after : undefined
      } while (after)
      return accounts
    },
  }
}
