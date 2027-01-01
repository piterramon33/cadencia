import { PublishError, type Fetch } from './types.ts'

export interface CallOptions {
  /** true en el pedido que publica: si se corta, no se sabe si salió. */
  final?: boolean
  timeoutMs?: number
}

export interface Failure { status: number; data: any; headers: Headers }

/** Hace un pedido y traduce cada falla a algo que el motor sabe manejar. */
export async function call(
  doFetch: Fetch, url: string, init: RequestInit, explain: (f: Failure) => PublishError | 'lost' | null, options: CallOptions = {},
): Promise<any> {
  const lost = options.final ? 'unknown' : 'retry'
  let response: Response
  let raw: string
  try {
    response = await doFetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(options.timeoutMs ?? 60_000) })
    raw = await response.text()
  } catch {
    throw new PublishError(lost, options.final ? 'Se cortó la conexión justo al publicar.' : 'No hubo respuesta de la red social.')
  }
  let data: any = null
  try { data = raw ? JSON.parse(raw) : null } catch { /* respuesta sin JSON: se maneja abajo */ }
  if (response.ok) {
    if (raw && data === null) throw new PublishError(lost, 'La red social respondió algo que no se entiende.')
    return data
  }
  const known = explain({ status: response.status, data, headers: response.headers })
  if (known && known !== 'lost') throw known
  if (response.status === 429) throw new PublishError('retry', 'Se alcanzó el límite de publicaciones de la red. Se reintenta más tarde.', 15 * 60_000)
  if (known === 'lost' || response.status >= 500) throw new PublishError(lost, `La red social tuvo un problema (${response.status}).`)
  throw new PublishError('fatal', `La red social rechazó el posteo (${response.status}).`)
}
