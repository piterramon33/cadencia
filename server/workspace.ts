import { isZone } from '../shared/time.ts'
import type { Account, Media, Pillar, Post, Slot, State, Target, Workspace } from '../shared/types.ts'
import { RuleError, type Row, type Store } from './db.ts'
import type { Input } from './input.ts'

const DEFAULT_PILLARS = [
  { name: 'Mostrar trabajo', color: '#d9402b' },
  { name: 'Enseñar algo', color: '#e39a0b' },
  { name: 'Detrás de escena', color: '#1f7a6c' },
]
// Lunes, miércoles y viernes: un ritmo que una persona sola puede sostener.
const DEFAULT_SLOTS = [{ weekday: 0, time: '12:30', pillar: 1 }, { weekday: 2, time: '19:00', pillar: 0 }, { weekday: 4, time: '12:30', pillar: 2 }]

export function createWorkspace(s: Store, name: string, demo = false): number {
  return s.tx(() => {
    const id = s.run('INSERT INTO workspaces (name, demo, created_at) VALUES (?, ?, ?)', name, demo ? 1 : 0, s.nowIso())
    const pillars = DEFAULT_PILLARS.map((p, i) => s.run('INSERT INTO pillars (workspace_id, name, color, position) VALUES (?, ?, ?, ?)', id, p.name, p.color, i))
    for (const slot of DEFAULT_SLOTS) {
      s.run('INSERT INTO slots (workspace_id, weekday, time, pillar_id) VALUES (?, ?, ?, ?)', id, slot.weekday, slot.time, pillars[slot.pillar]!)
    }
    return id
  })
}

export const getWorkspace = (s: Store, ws: number): Workspace => s.get<Workspace>('SELECT id, name, timezone, brief FROM workspaces WHERE id = ?', ws)!
export const getPillars = (s: Store, ws: number) => s.all<Pillar>('SELECT id, name, color FROM pillars WHERE workspace_id = ? ORDER BY position, id', ws)
export const getSlots = (s: Store, ws: number) => s.all<Slot>('SELECT weekday, time, pillar_id AS pillarId FROM slots WHERE workspace_id = ? ORDER BY weekday, time', ws)

const toMedia = (m: Row): Media => ({ id: m.id, url: `/m/${m.key}`, mime: m.mime, bytes: m.bytes, width: m.width, height: m.height })

/** Todo lo que la pantalla necesita. Los posteos publicados hace más de 60 días no se envían. */
export function getState(s: Store, ws: number): State {
  const rows = s.all(
    "SELECT * FROM posts WHERE workspace_id = ? AND (status <> 'scheduled' OR scheduled_at > ?) ORDER BY scheduled_at, id DESC", ws, s.inMs(-60 * 86_400_000),
  )
  const media = Map.groupBy(
    s.all('SELECT x.post_id, m.* FROM post_media x JOIN media m ON m.id = x.media_id WHERE m.workspace_id = ? ORDER BY x.position', ws), (m) => m.post_id,
  )
  const targets = Map.groupBy(
    s.all('SELECT t.* FROM targets t JOIN posts p ON p.id = t.post_id WHERE p.workspace_id = ? ORDER BY t.id', ws), (t) => t.post_id,
  )
  const posts = rows.map((p): Post => ({
    id: p.id, title: p.title, body: p.body, pillarId: p.pillar_id, status: p.status, scheduledAt: p.scheduled_at,
    media: (media.get(p.id) ?? []).map(toMedia),
    targets: (targets.get(p.id) ?? []).map((t): Target => ({
      id: t.id, accountId: t.account_id, format: t.format, body: t.body, status: t.status,
      permalink: t.permalink, error: t.error, publishedAt: t.published_at, nextTryAt: t.next_try_at,
    })),
  }))
  return {
    workspace: getWorkspace(s, ws), pillars: getPillars(s, ws), slots: getSlots(s, ws),
    accounts: s.all<Account>('SELECT id, network, name, handle, status FROM accounts WHERE workspace_id = ? ORDER BY network, name', ws).map((a) => ({ ...a })),
    posts,
  }
}

export function saveSettings(s: Store, ws: number, body: Input): void {
  const timezone = body.text('timezone', 'la zona horaria', 60)
  if (!isZone(timezone)) throw new RuleError('Esa zona horaria no existe.', 400)
  s.run('UPDATE workspaces SET name = ?, timezone = ?, brief = ? WHERE id = ?', body.text('name', 'el nombre', 80), timezone, body.optionalText('brief', 'la descripción', 3000), ws)
}

/** Reemplaza los temas y los horarios de la semana. Cada horario señala su tema por posición en la lista. */
export function savePlan(s: Store, ws: number, body: Input): void {
  const pillars = body.items('pillars', 'los temas', 8).map((p) => {
    const color = p.text('color', 'el color', 7)
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new RuleError('Ese color no es válido.', 400)
    return { id: p.optionalId('id', 'el tema'), name: p.text('name', 'el nombre del tema', 40), color }
  })
  const slots = body.items('slots', 'los horarios', 50).map((slot) => {
    const time = slot.text('time', 'la hora', 5)
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new RuleError('Hay una hora que no es válida.', 400)
    return { weekday: slot.int('weekday', 'el día', 0, 6), time, pillar: slot.int('pillar', 'el tema del horario', -1, pillars.length - 1) }
  })
  if (new Set(slots.map((x) => `${x.weekday} ${x.time}`)).size < slots.length) throw new RuleError('Hay dos horarios iguales el mismo día.', 400)

  s.tx(() => {
    const known = new Set(getPillars(s, ws).map((p) => p.id))
    const ids = pillars.map((p, i) => {
      if (p.id === null) return s.run('INSERT INTO pillars (workspace_id, name, color, position) VALUES (?, ?, ?, ?)', ws, p.name, p.color, i)
      if (!known.delete(p.id)) throw new RuleError('Ese tema ya no existe. Recargá la página.', 404)
      s.run('UPDATE pillars SET name = ?, color = ?, position = ? WHERE id = ?', p.name, p.color, i, p.id)
      return p.id
    })
    for (const id of known) s.run('DELETE FROM pillars WHERE id = ?', id)
    s.run('DELETE FROM slots WHERE workspace_id = ?', ws)
    for (const x of slots) s.run('INSERT INTO slots (workspace_id, weekday, time, pillar_id) VALUES (?, ?, ?, ?)', ws, x.weekday, x.time, ids[x.pillar] ?? null)
  })
}
