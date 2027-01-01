import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addDays, monday, toLocal, toUtc } from '../shared/time.ts'
import type { Network } from '../shared/types.ts'
import type { Config } from './config.ts'
import type { Store } from './db.ts'
import { randomToken } from './security.ts'
import { createWorkspace, getPillars, getWorkspace } from './workspace.ts'

// Cada visita recibe su propio espacio con una marca inventada, y se borra al día siguiente.
const MAX_SPACES = 200

interface Sample { title: string; body: string; pillar: number; art?: [string, string, string] }

const SAMPLES: Record<string, Sample> = {
  horno: { title: 'Primera horneada del día', pillar: 2, art: ['#1f7a6c', '#f3c14b', '6:10'], body: 'A las 6:10 sale la primera tanda. Si pasás antes de las 8, el pan todavía está tibio.' },
  masa: { title: 'Por qué la masa descansa 18 horas', pillar: 1, art: ['#e39a0b', '#23262b', '18 h'], body: 'La masa madre trabaja despacio. En 18 horas de frío gana sabor y se vuelve más fácil de digerir.\n\nSi la apurás, el pan sale lindo pero no sabe a nada.' },
  vidriera: { title: 'Vidriera de otoño', pillar: 0, art: ['#d9402b', '#f4efe4', 'otoño'], body: 'Cambiamos la vidriera. Membrillo, nuez y pan de campo hasta fin de mes.' },
  harina: { title: 'Tres harinas y para qué usamos cada una', pillar: 1, art: ['#23262b', '#e39a0b', '3'], body: '000 para el pan de todos los días. Integral para el de campo. Centeno para que dure la semana entera.' },
  encargo: { title: 'Mesa dulce para 40 personas', pillar: 0, art: ['#f3c14b', '#d9402b', '40'], body: 'Un encargo que nos llevó dos días. Alfajores, tarta de peras y budines chicos para llevar.' },
  equipo: { title: 'Quién arma los pedidos', pillar: 2, body: 'Los sábados salen unos sesenta pedidos antes de las diez. Así los organizamos.' },
  receta: { title: 'Budín de pan con lo que sobró', pillar: 1, body: 'El pan de ayer no se tira: leche, huevos, azúcar y paciencia.' },
}

function art(config: Config, s: Store, ws: number, [ground, figure, label]: [string, string, string]): number {
  const key = `${randomToken(24)}.svg`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080" width="1080" height="1080"><rect width="1080" height="1080" fill="${ground}"/><circle cx="700" cy="700" r="470" fill="${figure}"/><text x="80" y="250" font-family="Arial, sans-serif" font-weight="700" font-size="200" fill="${figure}">${label}</text></svg>`
  writeFileSync(join(config.mediaDir, key), svg)
  return s.run('INSERT INTO media (workspace_id, key, mime, bytes, width, height, created_at) VALUES (?, ?, ?, ?, 1080, 1080, ?)', ws, key, 'image/svg+xml', svg.length, s.nowIso())
}

export function enterDemo(s: Store, config: Config): number {
  void sweepDemo(s, config).catch((error) => console.error('Falla al limpiar la demo', error))
  return s.tx(() => seed(s, config))
}

function seed(s: Store, config: Config): number {
  const ws = createWorkspace(s, 'Panadería Don Segundo', true)
  s.run('UPDATE workspaces SET brief = ? WHERE id = ?', 'Panadería de barrio con masa madre. Le hablamos a vecinos que compran todos los días. Tono cercano y sin vueltas.', ws)
  const user = s.run('INSERT INTO users (workspace_id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)', ws, 'Visita', `${randomToken(12)}@demo.invalid`, '00:00', s.nowIso())
  const account = (network: Network, name: string, handle: string) =>
    s.run('INSERT INTO accounts (workspace_id, network, external_id, name, handle, created_at) VALUES (?, ?, ?, ?, ?, ?)', ws, network, `demo-${network}`, name, handle, s.nowIso())
  const ig = account('instagram', 'Don Segundo', '@donsegundo.pan')
  const fb = account('facebook', 'Panadería Don Segundo', 'Panadería Don Segundo')
  const x = account('x', 'Don Segundo', '@donsegundopan')

  const { timezone } = getWorkspace(s, ws)
  const pillars = getPillars(s, ws)
  s.run('DELETE FROM slots WHERE workspace_id = ?', ws)
  for (const [weekday, time, pillar] of [[0, '12:30', 1], [1, '08:00', 2], [2, '19:00', 0], [3, '12:30', 1], [4, '08:00', 2], [5, '10:00', 0]] as const) {
    s.run('INSERT INTO slots (workspace_id, weekday, time, pillar_id) VALUES (?, ?, ?, ?)', ws, weekday, time, pillars[pillar]!.id)
  }

  const add = (sample: Sample, status: 'idea' | 'draft' | 'scheduled', at: string | null, accounts: number[]) => {
    const id = s.run('INSERT INTO posts (workspace_id, title, body, pillar_id, status, scheduled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ws, sample.title, sample.body, pillars[sample.pillar]!.id, status, at, s.nowIso(), s.nowIso())
    if (sample.art) s.run('INSERT INTO post_media (post_id, media_id, position) VALUES (?, ?, 0)', id, art(config, s, ws, sample.art))
    const past = at !== null && at < s.nowIso()
    for (const a of accounts) {
      s.run('INSERT INTO targets (post_id, account_id, status, published_at) VALUES (?, ?, ?, ?)', id, a, past ? 'published' : 'pending', past ? at : null)
    }
    return id
  }
  const start = monday(toLocal(s.nowIso(), timezone).day)
  const at = (offset: number, time: string) => toUtc(addDays(start, offset), time, timezone)
  add(SAMPLES.masa!, 'scheduled', at(0, '12:30'), [ig, fb])
  add(SAMPLES.horno!, 'scheduled', at(1, '08:00'), [ig, fb, x])
  add(SAMPLES.vidriera!, 'scheduled', at(2, '19:00'), [ig, fb])
  add(SAMPLES.harina!, 'scheduled', at(7, '12:30'), [ig, x])
  add(SAMPLES.encargo!, 'draft', null, [ig, fb])
  add(SAMPLES.equipo!, 'idea', null, [])
  add(SAMPLES.receta!, 'idea', null, [])

  // Un caso para resolver: así se ve qué hace la app cuando no sabe si algo salió.
  const doubt = add({ title: 'Horario del feriado', body: 'El lunes abrimos de 8 a 13. El martes, horario normal.', pillar: 2 }, 'scheduled', s.inMs(-3 * 3600_000), [x])
  s.run("UPDATE targets SET status = 'review', published_at = NULL, error = 'Se cortó la conexión justo al publicar.' WHERE post_id = ?", doubt)
  return user
}

/** Borra los espacios de demo de más de un día y, si hay demasiados, también los más viejos. */
export async function sweepDemo(s: Store, config: Config, keep = MAX_SPACES): Promise<void> {
  const keys = s.tx(() => {
    const files: string[] = []
    const old = s.all(
      'SELECT id FROM workspaces WHERE demo = 1 AND (created_at < ? OR id NOT IN (SELECT id FROM workspaces ORDER BY id DESC LIMIT ?))', s.inMs(-86_400_000), keep,
    )
    for (const { id } of old) {
      files.push(...s.all('SELECT key FROM media WHERE workspace_id = ?', id).map((m) => m.key))
      // Primero los posteos: sus envíos y archivos no dejan borrar lo demás.
      s.run('DELETE FROM posts WHERE workspace_id = ?', id)
      s.run('DELETE FROM workspaces WHERE id = ?', id)
    }
    return files
  })
  for (const key of keys) rmSync(join(config.mediaDir, key), { force: true })
}
