import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { saveAccounts } from '../server/accounts.ts'
import { loadConfig, type Config } from '../server/config.ts'
import { Store } from '../server/db.ts'
import { facebook, instagram } from '../server/networks/meta.ts'
import { PublishError, type Fetch, type Networks, type Publisher } from '../server/networks/types.ts'
import { x } from '../server/networks/x.ts'
import { resolveTarget, savePost } from '../server/posts.ts'
import { PublishEngine } from '../server/publisher.ts'
import { createWorkspace } from '../server/workspace.ts'
import type { Network } from '../shared/types.ts'

const START = Date.parse('2027-03-01T15:00:00Z')

interface Bench { s: Store; config: Config; clock: { at: number }; ws: number; accounts: Record<Network, number>; file: string }

function bench(expiresAt: string | null = null): Bench {
  const dir = mkdtempSync(join(tmpdir(), 'cadencia-'))
  const config = loadConfig({ DATA_DIR: dir, BASE_URL: 'http://localhost:3000' })
  const clock = { at: START }
  const file = join(dir, 'test.db')
  const s = new Store(file, () => new Date(clock.at))
  const ws = createWorkspace(s, 'Prueba')
  saveAccounts(s, config, ws, (['instagram', 'facebook', 'x'] as const).map((network) => ({
    network, externalId: `ext-${network}`, name: network, handle: network, token: `token-${network}`, refresh: network === 'x' ? 'refresh-1' : '',
    expiresAt: network === 'x' ? expiresAt : null,
  })))
  const accounts = Object.fromEntries(s.all('SELECT id, network FROM accounts').map((a) => [a.network, a.id])) as Record<Network, number>
  return { s, config, clock, ws, accounts, file }
}

function addMedia(b: Bench, mime = 'image/jpeg', bytes = 10): number {
  const key = `f${b.s.get('SELECT count(*) AS n FROM media')!.n}.bin`
  writeFileSync(join(b.config.mediaDir, key), Buffer.alloc(bytes, 7))
  return b.s.run('INSERT INTO media (workspace_id, key, mime, bytes, width, height, created_at) VALUES (?, ?, ?, ?, 1080, 1080, ?)', b.ws, key, mime, bytes, b.s.nowIso())
}

function schedule(b: Bench, networks: Network[], mediaIds: number[] = [], inMs = 60_000): number {
  return savePost(b.s, b.ws, null, {
    title: '', body: 'Hola', pillarId: null, status: 'scheduled', scheduledAt: new Date(b.clock.at + inMs).toISOString(), mediaIds,
    targets: networks.map((n) => ({ accountId: b.accounts[n], format: 'feed' as const, body: null })),
  })
}

const target = (b: Bench, postId: number) => b.s.get('SELECT * FROM targets WHERE post_id = ?', postId)!

function fake(publish: Publisher['publish'], canVerify = false): Networks {
  const publisher = { canVerify, publish }
  return { publishers: { instagram: publisher, facebook: publisher, x: publisher }, connectors: {} }
}

type Reply = { status?: number; body?: unknown } | 'lost'
/** Una red falsa que responde por ruta y anota cada pedido. */
function wire(reply: (method: string, url: string, body: string) => Reply): { fetch: Fetch; calls: string[]; bodies: string[] } {
  const calls: string[] = []
  const bodies: string[] = []
  const doFetch = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    const body = init.body instanceof FormData ? '[form]' : String(init.body ?? '')
    calls.push(`${method} ${new URL(url).pathname}`)
    bodies.push(body)
    const r = reply(method, url, body)
    if (r === 'lost') throw new TypeError('fetch failed')
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status ?? 200 })
  }) as Fetch
  return { fetch: doFetch, calls, bodies }
}

test('no publica antes de hora y publica una sola vez después', async () => {
  const b = bench()
  let sent = 0
  const engine = new PublishEngine(b.s, b.config, fake(async (job) => { job.commit(); sent++; return { done: true, externalId: '1', permalink: null } }))
  const post = schedule(b, ['x'])
  await engine.tick()
  assert.equal(sent, 0)
  b.clock.at += 61_000
  await engine.tick()
  await engine.tick()
  assert.equal(sent, 1)
  assert.equal(target(b, post).status, 'published')
})

test('dos procesos sobre la misma base no duplican', async () => {
  const b = bench()
  const other = new Store(b.file, () => new Date(b.clock.at))
  const sent: string[] = []
  const slow = fake(async (job) => { job.commit(); await new Promise((r) => setTimeout(r, 15)); sent.push(job.text); return { done: true, externalId: '1', permalink: null } })
  for (let i = 0; i < 6; i++) schedule(b, ['x', 'facebook'], [], 60_000 + i)
  b.clock.at += 120_000
  const a = new PublishEngine(b.s, b.config, slow)
  const c = new PublishEngine(other, b.config, slow)
  for (let i = 0; i < 4; i++) await Promise.all([a.tick(), c.tick()])
  assert.equal(sent.length, 12)
  assert.equal(b.s.get("SELECT count(*) AS n FROM targets WHERE status = 'published'")!.n, 12)
})

test('un corte al publicar en X queda para revisar y no se repite', async () => {
  const b = bench()
  const net = wire(() => 'lost')
  const engine = new PublishEngine(b.s, b.config, { publishers: { ...fake(async () => assert.fail()).publishers, x: x(null, net.fetch, () => b.clock.at) }, connectors: {} })
  const post = schedule(b, ['x'])
  b.clock.at += 61_000
  await engine.tick()
  assert.equal(target(b, post).status, 'review')
  b.clock.at += 3600_000
  await engine.tick()
  assert.deepEqual(net.calls, ['POST /2/tweets'])
  // La persona confirma que no salió: recién ahí se vuelve a mandar.
  resolveTarget(b.s, b.ws, target(b, post).id, 'retry')
  await engine.tick()
  assert.equal(net.calls.length, 2)
})

test('un rechazo por límite se reintenta porque el posteo no salió', async () => {
  const b = bench()
  let n = 0
  const net = wire(() => (n++ === 0 ? { status: 429, body: {} } : { body: { data: { id: '99' } } }))
  const engine = new PublishEngine(b.s, b.config, { publishers: { ...fake(async () => assert.fail()).publishers, x: x(null, net.fetch, () => b.clock.at) }, connectors: {} })
  const post = schedule(b, ['x'])
  b.clock.at += 61_000
  await engine.tick()
  assert.equal(target(b, post).status, 'pending')
  b.clock.at += 20 * 60_000
  await engine.tick()
  assert.equal(target(b, post).permalink, 'https://x.com/i/status/99')
})

test('si el proceso muere al publicar, otro no lo repite', async () => {
  const b = bench()
  const engine = new PublishEngine(b.s, b.config, fake(async () => assert.fail('no tenía que publicar')))
  const post = schedule(b, ['x'])
  b.clock.at += 61_000
  b.s.run(`UPDATE targets SET status = 'publishing', step = '{"sent":true}', lease_id = 'muerto', lease_until = ?`, b.s.inMs(600_000))
  await engine.tick()
  assert.equal(target(b, post).status, 'publishing')
  b.clock.at += 601_000
  await engine.tick()
  assert.equal(target(b, post).status, 'review')
})

test('quien perdió la reserva no llega a publicar', async () => {
  const b = bench()
  let sent = 0
  const engine = new PublishEngine(b.s, b.config, fake(async (job) => {
    b.s.run("UPDATE targets SET lease_id = 'otro'")
    job.commit()
    sent++
    return { done: true, externalId: '1', permalink: null }
  }))
  schedule(b, ['x'])
  b.clock.at += 61_000
  await engine.tick()
  assert.equal(sent, 0)
})

test('lo que se pasó seis horas no sale solo', async () => {
  const b = bench()
  const engine = new PublishEngine(b.s, b.config, fake(async () => assert.fail('no tenía que publicar')))
  const post = schedule(b, ['x'])
  b.clock.at += 7 * 3600_000
  await engine.tick()
  assert.equal(target(b, post).status, 'failed')
})

test('un reintento que quedó viejo por una caída tampoco sale solo', async () => {
  const b = bench()
  let tries = 0
  const engine = new PublishEngine(b.s, b.config, fake(async () => { tries++; throw new PublishError('retry', 'sin respuesta') }))
  const post = schedule(b, ['x'])
  b.clock.at += 61_000
  await engine.tick()
  b.clock.at += 9 * 3600_000
  await engine.tick()
  assert.equal(tries, 1)
  assert.equal(target(b, post).status, 'failed')
  // Si la persona lo pide, sale en el momento aunque la hora original haya pasado.
  resolveTarget(b.s, b.ws, target(b, post).id, 'retry')
  await engine.tick()
  assert.equal(tries, 2)
})

test('una falla interna de Meta al publicar queda para revisar', async () => {
  const b = bench()
  const net = wire(() => ({ status: 400, body: { error: { code: 1, message: 'An unknown error occurred' } } }))
  const engine = new PublishEngine(b.s, b.config, { publishers: { ...fake(async () => assert.fail()).publishers, facebook: facebook(net.fetch) }, connectors: {} })
  const post = schedule(b, ['facebook'])
  b.clock.at += 61_000
  await engine.tick()
  assert.equal(target(b, post).status, 'review')
  assert.equal(net.calls.length, 1)
})

test('una falla inesperada antes de publicar se reintenta y después se rinde', async () => {
  const b = bench()
  let tries = 0
  const engine = new PublishEngine(b.s, b.config, fake(async () => { tries++; throw new PublishError('retry', 'sin respuesta') }))
  const post = schedule(b, ['x'])
  b.clock.at += 61_000
  for (let i = 0; i < 12; i++) { await engine.tick(); b.clock.at += 3601_000 }
  assert.equal(tries, 5)
  assert.equal(target(b, post).status, 'failed')
})

test('Instagram: carrusel completo, esperando que procese', async () => {
  const b = bench()
  let checks = 0
  let made = 0
  const net = wire((method, url) => {
    if (url.includes('content_publishing_limit')) return { body: { data: [{ quota_usage: 3, config: { quota_total: 50 } }] } }
    if (url.endsWith('/media_publish')) return { body: { id: 'post-1' } }
    if (method === 'POST') return { body: { id: `c${++made}` } }
    if (url.includes('status_code')) return { body: { status_code: ++checks === 1 ? 'IN_PROGRESS' : 'FINISHED' } }
    return { body: { permalink: 'https://www.instagram.com/p/abc/' } }
  })
  const engine = new PublishEngine(b.s, b.config, { publishers: { ...fake(async () => assert.fail()).publishers, instagram: instagram(net.fetch, () => b.clock.at) }, connectors: {} })
  const post = schedule(b, ['instagram'], [addMedia(b), addMedia(b)])
  b.clock.at += 61_000
  await engine.tick()
  assert.equal(target(b, post).status, 'pending')
  b.clock.at += 61_000
  await engine.tick()
  assert.equal(target(b, post).status, 'published')
  assert.equal(target(b, post).permalink, 'https://www.instagram.com/p/abc/')
  assert.equal(made, 3) // dos piezas y el carrusel, sin repetir ninguna
  const carousel = new URLSearchParams(net.bodies.find((x) => x.includes('CAROUSEL')))
  assert.equal(carousel.get('children'), 'c1,c2')
})

for (const [state, expected] of [['PUBLISHED', 'published'], ['FINISHED', 'review']] as const) {
  test(`Instagram: tras un corte pregunta si salió (${state} -> ${expected})`, async () => {
    const b = bench()
    let cut = false
    const net = wire((method, url) => {
      if (url.includes('content_publishing_limit')) return { body: { data: [] } }
      if (url.endsWith('/media_publish')) { cut = true; return 'lost' }
      if (method === 'POST') return { body: { id: 'c1' } }
      return { body: { status_code: cut ? state : 'FINISHED' } }
    })
    const engine = new PublishEngine(b.s, b.config, { publishers: { ...fake(async () => assert.fail()).publishers, instagram: instagram(net.fetch, () => b.clock.at) }, connectors: {} })
    const post = schedule(b, ['instagram'], [addMedia(b)])
    b.clock.at += 61_000
    await engine.tick()
    b.clock.at += 61_000
    await engine.tick()
    assert.equal(target(b, post).status, expected)
    assert.equal(net.calls.filter((c) => c.endsWith('/media_publish')).length, 1)
  })
}

test('Facebook: varias fotos salen en un solo posteo', async () => {
  const b = bench()
  let n = 0
  const net = wire((_m, url) => ({ body: { id: url.endsWith('/feed') ? 'page_1' : `foto${++n}` } }))
  const engine = new PublishEngine(b.s, b.config, { publishers: { ...fake(async () => assert.fail()).publishers, facebook: facebook(net.fetch) }, connectors: {} })
  const post = schedule(b, ['facebook'], [addMedia(b), addMedia(b)])
  b.clock.at += 61_000
  await engine.tick()
  assert.equal(target(b, post).status, 'published')
  const feed = new URLSearchParams(net.bodies.at(-1))
  assert.equal(feed.get('attached_media[1]'), '{"media_fbid":"foto2"}')
})

test('un acceso vencido marca la cuenta para reconectar', async () => {
  const b = bench()
  const net = wire(() => ({ status: 400, body: { error: { code: 190, message: 'expired' } } }))
  const engine = new PublishEngine(b.s, b.config, { publishers: { ...fake(async () => assert.fail()).publishers, facebook: facebook(net.fetch) }, connectors: {} })
  const post = schedule(b, ['facebook'])
  b.clock.at += 61_000
  await engine.tick()
  assert.equal(target(b, post).status, 'failed')
  assert.equal(b.s.get('SELECT status FROM accounts WHERE id = ?', b.accounts.facebook)!.status, 'reconnect')
})

test('X: renueva el acceso una sola vez, sube la foto por partes y publica', async () => {
  const b = bench(new Date(START).toISOString())
  const seen: string[] = []
  const net = wire((_method, url, body) => {
    if (url.endsWith('/oauth2/token')) { seen.push(new URLSearchParams(body).get('refresh_token')!); return { body: { access_token: 'nuevo', refresh_token: 'refresh-2', expires_in: 7200 } } }
    if (url.endsWith('/tweets')) return { body: { data: { id: '7' } } }
    return { body: { data: { id: 'm1' } } }
  })
  const engine = new PublishEngine(b.s, b.config, { publishers: { ...fake(async () => assert.fail()).publishers, x: x({ id: 'a', secret: 'b' }, net.fetch, () => b.clock.at) }, connectors: {} })
  const post = schedule(b, ['x'], [addMedia(b, 'image/jpeg', 4_500_000)])
  schedule(b, ['x'], [], 61_000)
  b.clock.at += 62_000
  await engine.tick()
  assert.equal(target(b, post).status, 'published')
  assert.deepEqual(seen, ['refresh-1'])
  assert.equal(net.calls.filter((c) => c.endsWith('/append')).length, 2)
  assert.equal(JSON.parse(net.bodies.find((x) => x.includes('media_ids'))!).media.media_ids[0], 'm1')
  // En la base nunca queda un acceso legible.
  assert.ok(!JSON.stringify(b.s.all('SELECT * FROM accounts')).includes('refresh-2'))
})
