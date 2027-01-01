import { join } from 'node:path'
import type { Network } from '../shared/types.ts'
import type { Config } from './config.ts'
import type { Row, Store } from './db.ts'
import { PublishError, type Networks, type Step } from './networks/types.ts'
import { open, randomToken, seal } from './security.ts'

const LEASE_MS = 10 * 60_000
/** Pasado este atraso (por ejemplo, el servidor estuvo caído) no se publica solo. */
export const LATE_MS = 6 * 3600_000
const RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000]

interface Claim { targetId: number; accountId: number; lease: string }

/** Otro proceso tomó el envío: este tiene que soltarlo sin tocar nada. */
class LostLease extends Error {}

export class PublishEngine {
  private readonly s: Store
  private readonly config: Config
  private readonly networks: Networks
  private running: Promise<number> | null = null

  constructor(s: Store, config: Config, networks: Networks) {
    this.s = s
    this.config = config
    this.networks = networks
  }

  /** Publica todo lo vencido. Se puede llamar cuantas veces se quiera, desde cualquier proceso. */
  tick(): Promise<number> {
    this.running ??= this.drain().finally(() => { this.running = null })
    return this.running
  }

  private async drain(): Promise<number> {
    let handled = 0
    this.recover()
    for (let claim = this.claim(); claim; claim = this.claim()) {
      await this.publish(claim)
      handled++
    }
    return handled
  }

  /** Envíos que quedaron a medias por un corte, y los que se pasaron de hora. */
  private recover(): void {
    const { s } = this
    s.tx(() => {
      for (const t of s.all(
        `SELECT t.id, t.step, t.lease_until, a.network FROM targets t JOIN accounts a ON a.id = t.account_id
         WHERE t.status = 'publishing' AND t.lease_until < ?`, s.nowIso(),
      )) {
        const sent = Boolean((JSON.parse(t.step) as Step).sent)
        const ask = sent && !this.networks.publishers[t.network as Network].canVerify
        s.run(
          'UPDATE targets SET status = ?, error = ?, next_try_at = ?, lease_id = NULL, lease_until = NULL WHERE id = ?',
          ask ? 'review' : 'pending', ask ? 'El servidor se cortó mientras publicaba. Fijate si salió.' : null, t.lease_until, t.id,
        )
      }
      s.run(
        `UPDATE targets SET status = 'failed', error = 'La hora pasó y el servidor no estaba activo. Reprogramalo o publicalo ahora.'
         WHERE status = 'pending' AND json_extract(step, '$.sent') IS NULL
           AND (SELECT coalesce(next_try_at, scheduled_at) FROM posts WHERE id = post_id AND status = 'scheduled') < ?`, s.inMs(-LATE_MS),
      )
    })
  }

  private claim(): Claim | null {
    const { s } = this
    return s.tx(() => {
      const now = s.nowIso()
      const next = s.get(
        `SELECT t.id, t.account_id FROM targets t JOIN posts p ON p.id = t.post_id JOIN accounts a ON a.id = t.account_id
         WHERE t.status = 'pending' AND p.status = 'scheduled' AND p.scheduled_at <= ?
           AND (t.next_try_at IS NULL OR t.next_try_at <= ?) AND (a.lock_until IS NULL OR a.lock_until < ?)
         ORDER BY p.scheduled_at, t.id LIMIT 1`, now, now, now,
      )
      if (!next) return null
      const lease = randomToken(12)
      const until = s.inMs(LEASE_MS)
      s.run("UPDATE targets SET status = 'publishing', attempts = attempts + 1, lease_id = ?, lease_until = ? WHERE id = ?", lease, until, next.id)
      s.run('UPDATE accounts SET lock_id = ?, lock_until = ? WHERE id = ?', lease, until, next.account_id)
      return { targetId: next.id, accountId: next.account_id, lease }
    })
  }

  private async publish({ targetId, accountId, lease }: Claim): Promise<void> {
    const { s } = this
    const t = s.get(
      `SELECT t.*, p.body AS post_body, a.network, a.external_id AS account_external FROM targets t
       JOIN posts p ON p.id = t.post_id JOIN accounts a ON a.id = t.account_id WHERE t.id = ?`, targetId,
    )!
    const publisher = this.networks.publishers[t.network as Network]
    const step: Step = JSON.parse(t.step)

    const save = (patch: Step) => {
      Object.assign(step, patch)
      const until = s.inMs(LEASE_MS)
      s.tx(() => {
        const mine = s.change('UPDATE targets SET step = ?, lease_until = ? WHERE id = ? AND lease_id = ?', JSON.stringify(step), until, targetId, lease)
        if (mine === 0) throw new LostLease()
        s.run('UPDATE accounts SET lock_until = ? WHERE id = ? AND lock_id = ?', until, accountId, lease)
      })
    }
    const finish = (sql: string, ...params: (string | number | null)[]) => {
      s.tx(() => {
        s.run(`UPDATE targets SET ${sql}, lease_id = NULL, lease_until = NULL WHERE id = ? AND lease_id = ?`, ...params, targetId, lease)
        s.run('UPDATE accounts SET lock_id = NULL, lock_until = NULL WHERE id = ? AND lock_id = ?', accountId, lease)
      })
    }

    try {
      const token = await this.token(accountId)
      const outcome = await publisher.publish({
        externalId: t.account_external, token, text: (t.body ?? t.post_body).trim(), format: t.format,
        media: this.media(t.post_id), step, save, commit: () => save({ sent: true }),
      })
      if (outcome.done) {
        finish("status = 'published', external_id = ?, permalink = ?, published_at = ?, error = NULL, next_try_at = NULL",
          outcome.externalId, outcome.permalink, s.nowIso())
      } else {
        // Esperar a que la red procese un video no cuenta como intento.
        finish("status = 'pending', attempts = attempts - 1, next_try_at = ?, error = NULL", s.inMs(outcome.waitMs))
      }
    } catch (error) {
      if (error instanceof LostLease) return
      if (!(error instanceof PublishError)) console.error('Falla inesperada al publicar', targetId, error)
      this.fail(error, t, step, publisher.canVerify, finish, accountId)
    }
  }

  private fail(
    error: unknown, t: Row, step: Step, canVerify: boolean,
    finish: (sql: string, ...params: (string | number | null)[]) => void, accountId: number,
  ): void {
    const { s } = this
    // Una falla que no se esperaba, después de pedir la publicación, también es "no se sabe".
    const known = error instanceof PublishError ? error
      : new PublishError(step.sent ? 'unknown' : 'retry', 'Hubo un problema interno al publicar.')

    if (known.kind === 'unknown') {
      if (canVerify && !step.verifying) {
        finish("status = 'pending', next_try_at = ?, error = ?, step = ?", s.inMs(60_000), 'Confirmando si salió.', JSON.stringify({ ...step, sent: true, verifying: true }))
      } else {
        finish("status = 'review', error = ?", known.message)
      }
      return
    }
    // Una vez pedida la publicación, el envío solo se consulta: nunca se vuelve a mandar solo.
    if (known.kind === 'auth') s.run("UPDATE accounts SET status = 'reconnect' WHERE id = ? AND status = 'ok'", accountId)
    if (step.verifying) {
      if (known.kind === 'retry' && t.attempts < 6) finish("status = 'pending', next_try_at = ?", s.inMs(60_000))
      else finish("status = 'review', error = ?", 'No se pudo confirmar si el posteo salió.')
      return
    }
    const wait = RETRY_MS[t.attempts - 1]
    if (known.kind === 'retry' && wait !== undefined) {
      // La red dijo que no: el posteo no salió y se puede volver a mandar.
      finish("status = 'pending', next_try_at = ?, error = ?, step = ?", s.inMs(known.waitMs ?? wait), known.message, JSON.stringify({ ...step, sent: undefined }))
      return
    }
    finish("status = 'failed', error = ?, step = '{}'", known.message)
  }

  /** Acceso vigente. Se llama con la cuenta tomada, así nadie más lo renueva a la vez. */
  private async token(accountId: number): Promise<string> {
    const { s, config } = this
    const a = s.get('SELECT * FROM accounts WHERE id = ?', accountId)!
    if (a.status === 'disconnected') throw new PublishError('fatal', 'La cuenta está desconectada.')
    if (config.demo) return ''
    if (a.token_expires_at && a.token_expires_at < s.inMs(5 * 60_000)) {
      const refresh = this.networks.publishers[a.network as Network].refresh
      if (!refresh || !a.refresh_enc) throw new PublishError('auth', 'El acceso venció. Reconectá la cuenta.')
      const fresh = await refresh(open(a.refresh_enc, config.key))
      s.run('UPDATE accounts SET token_enc = ?, refresh_enc = ?, token_expires_at = ? WHERE id = ?',
        seal(fresh.token, config.key), fresh.refresh ? seal(fresh.refresh, config.key) : a.refresh_enc, fresh.expiresAt, accountId)
      return fresh.token
    }
    return open(a.token_enc, config.key)
  }

  private media(postId: number) {
    return this.s.all(
      'SELECT m.key, m.mime, m.bytes FROM post_media x JOIN media m ON m.id = x.media_id WHERE x.post_id = ? ORDER BY x.position', postId,
    ).map((m) => ({ url: `${this.config.baseUrl}/m/${m.key}`, path: join(this.config.mediaDir, m.key), mime: m.mime as string, bytes: m.bytes as number }))
  }
}
