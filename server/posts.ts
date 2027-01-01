import { check } from '../shared/rules.ts'
import { addDays, toLocal, toUtc, weekday } from '../shared/time.ts'
import { NETWORKS, type Format, type Network, type PostInput } from '../shared/types.ts'
import { RuleError, type Row, type Store } from './db.ts'
import { Input } from './input.ts'
import { getSlots, getWorkspace } from './workspace.ts'

const HORIZON_DAYS = 56

/** `now` llega desde el servidor: el reloj del navegador puede estar mal. */
export function readPost(body: Input, now: string): PostInput {
  return {
    title: body.optionalText('title', 'el título', 200),
    body: body.optionalText('body', 'el texto', 65_000),
    pillarId: body.optionalId('pillarId', 'el tema'),
    status: body.oneOf('status', 'el estado', ['idea', 'draft', 'scheduled'] as const),
    scheduledAt: body.flag('publishNow') ? now : body.instant('scheduledAt', 'la fecha'),
    mediaIds: body.list('mediaIds', 'los archivos', 20).map((id) => new Input({ id }).id('id', 'el archivo')),
    targets: body.items('targets', 'las cuentas', 40).map((t) => ({
      accountId: t.id('accountId', 'la cuenta'),
      format: t.oneOf<Format>('format', 'el formato', ['feed', 'reel', 'story']),
      body: t.nullableText('body', 'el texto de la cuenta', 65_000),
    })),
  }
}

function find(s: Store, ws: number, id: number): Row {
  const post = s.get('SELECT * FROM posts WHERE id = ? AND workspace_id = ?', id, ws)
  if (!post) throw new RuleError('Ese posteo ya no existe.', 404)
  return post
}

const targetsOf = (s: Store, postId: number) => s.all('SELECT * FROM targets WHERE post_id = ?', postId)

function requireIdle(targets: Row[]): void {
  if (targets.some((t) => t.status === 'publishing' || (t.status === 'pending' && t.step !== '{}'))) {
    throw new RuleError('Este posteo se está publicando. Esperá a que termine para cambiarlo.')
  }
}

export function savePost(s: Store, ws: number, id: number | null, input: PostInput): number {
  return s.tx(() => {
    const before = id === null ? [] : (find(s, ws, id), targetsOf(s, id))
    requireIdle(before)
    const published = before.filter((t) => t.status === 'published')
    const unresolved = before.some((t) => t.status === 'review')
    if (unresolved) throw new RuleError('Primero indicá si este posteo salió o no.')

    if (input.pillarId !== null && !s.get('SELECT 1 FROM pillars WHERE id = ? AND workspace_id = ?', input.pillarId, ws)) {
      throw new RuleError('Ese tema ya no existe.', 404)
    }
    const media = [...new Set(input.mediaIds)].map((mediaId) => {
      const m = s.get('SELECT * FROM media WHERE id = ? AND workspace_id = ?', mediaId, ws)
      if (!m) throw new RuleError('Uno de los archivos ya no existe. Subilo de nuevo.', 404)
      return m
    })
    const wanted = input.targets.filter((t) => !published.some((p) => p.account_id === t.accountId && p.format === t.format))
    const problems: string[] = []
    for (const t of wanted) {
      const account = s.get('SELECT * FROM accounts WHERE id = ? AND workspace_id = ?', t.accountId, ws)
      if (!account) throw new RuleError('Una de las cuentas ya no existe.', 404)
      if (input.status !== 'scheduled') continue
      if (account.status === 'disconnected') problems.push(`${account.name}: la cuenta está desconectada.`)
      const network = account.network as Network
      const { errors } = check(network, t.format, t.body ?? input.body, media as never)
      problems.push(...errors.map((e) => `${NETWORKS[network].name}: ${e}`))
    }
    if (problems.length > 0) throw new RuleError(problems.join(' '), 400)

    let scheduledAt = input.scheduledAt
    if (published.length > 0) {
      if (input.status !== 'scheduled') throw new RuleError('Este posteo ya salió en una cuenta: no puede volver a borrador.')
    }
    if (input.status === 'scheduled') {
      if (input.targets.length + published.length === 0) throw new RuleError('Elegí al menos una cuenta.', 400)
      if (!scheduledAt) throw new RuleError('Elegí el día y la hora.', 400)
      // Un minuto de margen: "publicar ahora" llega con la hora del navegador.
      if (wanted.length > 0 && scheduledAt < s.inMs(-60_000)) throw new RuleError('Esa hora ya pasó. Elegí una más adelante o publicalo ahora.', 400)
    } else {
      scheduledAt = null
    }

    const now = s.nowIso()
    let postId = id
    if (postId === null) {
      postId = s.run('INSERT INTO posts (workspace_id, title, body, pillar_id, status, scheduled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ws, input.title, input.body, input.pillarId, input.status, scheduledAt, now, now)
    } else {
      s.run('UPDATE posts SET title = ?, body = ?, pillar_id = ?, status = ?, scheduled_at = ?, updated_at = ? WHERE id = ?',
        input.title, input.body, input.pillarId, input.status, scheduledAt, now, postId)
      s.run('DELETE FROM post_media WHERE post_id = ?', postId)
      s.run("DELETE FROM targets WHERE post_id = ? AND status <> 'published'", postId)
    }
    for (const [i, m] of media.entries()) s.run('INSERT INTO post_media (post_id, media_id, position) VALUES (?, ?, ?)', postId, m.id, i)
    const seen = new Set<string>()
    for (const t of wanted) {
      const key = `${t.accountId} ${t.format}`
      if (seen.has(key)) continue
      seen.add(key)
      s.run('INSERT INTO targets (post_id, account_id, format, body) VALUES (?, ?, ?, ?)', postId, t.accountId, t.format, t.body)
    }
    return postId
  })
}

export function movePost(s: Store, ws: number, id: number, scheduledAt: string | null): void {
  s.tx(() => {
    const post = find(s, ws, id)
    const targets = targetsOf(s, id)
    if (post.status !== 'scheduled') throw new RuleError('Ese posteo no está programado.')
    if (!scheduledAt) throw new RuleError('Falta la fecha.', 400)
    if (targets.some((t) => t.status !== 'pending' || t.step !== '{}')) throw new RuleError('Este posteo ya empezó a publicarse y no se puede mover.')
    if (scheduledAt < s.nowIso()) throw new RuleError('Esa hora ya pasó. Elegí una más adelante.', 400)
    s.run('UPDATE posts SET scheduled_at = ?, updated_at = ? WHERE id = ?', scheduledAt, s.nowIso(), id)
    s.run('UPDATE targets SET next_try_at = NULL, error = NULL, attempts = 0 WHERE post_id = ?', id)
  })
}

export function deletePost(s: Store, ws: number, id: number): void {
  s.tx(() => {
    find(s, ws, id)
    requireIdle(targetsOf(s, id))
    s.run('DELETE FROM posts WHERE id = ?', id)
  })
}

export function resolveTarget(s: Store, ws: number, id: number, action: 'retry' | 'published'): void {
  s.tx(() => {
    const t = s.get(
      `SELECT t.id, t.status, a.status AS account_status FROM targets t JOIN posts p ON p.id = t.post_id JOIN accounts a ON a.id = t.account_id
       WHERE t.id = ? AND p.workspace_id = ?`, id, ws,
    )
    if (!t) throw new RuleError('Ese envío ya no existe.', 404)
    if (action === 'published') {
      if (t.status !== 'review') throw new RuleError('Ese envío no está para revisar.')
      s.run("UPDATE targets SET status = 'published', published_at = ?, error = NULL WHERE id = ?", s.nowIso(), id)
      return
    }
    if (t.status !== 'failed' && t.status !== 'review') throw new RuleError('Ese envío no necesita reintento.')
    if (t.account_status !== 'ok') throw new RuleError('Primero reconectá la cuenta.')
    s.run("UPDATE targets SET status = 'pending', step = '{}', attempts = 0, error = NULL, next_try_at = ? WHERE id = ?", s.nowIso(), id)
  })
}

export interface OpenSlot { at: string; pillarId: number | null }

/** Horarios semanales que todavía no tienen posteo, en orden. */
export function openSlots(s: Store, ws: number, days = HORIZON_DAYS): OpenSlot[] {
  const { timezone } = getWorkspace(s, ws)
  const slots = getSlots(s, ws)
  const taken = new Set(s.all("SELECT scheduled_at FROM posts WHERE workspace_id = ? AND status = 'scheduled'", ws).map((p) => p.scheduled_at))
  const soon = s.inMs(5 * 60_000)
  const today = toLocal(s.nowIso(), timezone).day
  const open: OpenSlot[] = []
  for (let i = 0; i < days; i++) {
    const day = addDays(today, i)
    for (const slot of slots) {
      if (slot.weekday !== weekday(day)) continue
      const at = toUtc(day, slot.time, timezone)
      if (at > soon && !taken.has(at)) open.push({ at, pillarId: slot.pillarId })
    }
  }
  return open
}

/**
 * Reparte los borradores listos en los próximos huecos. Cada uno va al primer hueco de su tema;
 * los que no tienen tema usan los huecos libres de tema y, si no quedan, no se programan.
 */
export function fillSlots(s: Store, ws: number): { scheduled: number; skipped: { title: string; reason: string }[] } {
  return s.tx(() => {
    const open = openSlots(s, ws)
    const skipped: { title: string; reason: string }[] = []
    let scheduled = 0
    for (const post of s.all("SELECT * FROM posts WHERE workspace_id = ? AND status = 'draft' ORDER BY id", ws)) {
      const title = post.title || post.body.slice(0, 40) || 'Sin título'
      const media = s.all('SELECT m.* FROM post_media x JOIN media m ON m.id = x.media_id WHERE x.post_id = ? ORDER BY x.position', post.id)
      const targets = s.all('SELECT t.*, a.network, a.status AS account_status FROM targets t JOIN accounts a ON a.id = t.account_id WHERE t.post_id = ?', post.id)
      const problem = targets.length === 0 ? 'No tiene cuentas elegidas.'
        : targets.some((t) => t.account_status !== 'ok') ? 'Hay que reconectar una de sus cuentas.'
          : targets.flatMap((t) => check(t.network, t.format, t.body ?? post.body, media as never).errors)[0]
      const pick = (fits: (slot: OpenSlot) => boolean) => open.findIndex(fits)
      let at = pick((slot) => slot.pillarId === post.pillar_id)
      if (at < 0) at = pick((slot) => slot.pillarId === null)
      if (at < 0 && post.pillar_id === null) at = open.length > 0 ? 0 : -1
      if (problem || at < 0) {
        skipped.push({ title, reason: problem ?? 'No quedan huecos para su tema.' })
        continue
      }
      const [slot] = open.splice(at, 1)
      s.run("UPDATE posts SET status = 'scheduled', scheduled_at = ?, updated_at = ? WHERE id = ?", slot!.at, s.nowIso(), post.id)
      scheduled++
    }
    return { scheduled, skipped }
  })
}
