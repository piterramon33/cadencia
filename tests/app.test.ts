import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createApp } from '../server/app.ts'
import { saveAccounts } from '../server/accounts.ts'
import { loadConfig } from '../server/config.ts'
import { Store } from '../server/db.ts'
import { sweepDemo } from '../server/demo.ts'
import { realNetworks, simulatedNetworks } from '../server/networks/index.ts'
import type { Networks } from '../server/networks/types.ts'
import { fillSlots, openSlots } from '../server/posts.ts'
import { PublishEngine } from '../server/publisher.ts'
import { hashPassword, open, seal } from '../server/security.ts'
import { createWorkspace } from '../server/workspace.ts'
import { check, xLength } from '../shared/rules.ts'
import { toLocal, toUtc } from '../shared/time.ts'
import type { State } from '../shared/types.ts'

function setup(env: Record<string, string> = {}, networks: Networks = simulatedNetworks()) {
  const config = loadConfig({ DATA_DIR: mkdtempSync(join(tmpdir(), 'cadencia-')), BASE_URL: 'http://localhost:3000', ...env })
  const clock = { at: Date.parse('2027-03-01T15:00:00Z') } // lunes 12:00 en Buenos Aires
  const store = new Store(':memory:', () => new Date(clock.at))
  const engine = new PublishEngine(store, config, networks)
  const app = createApp({ store, config, networks, engine, assistant: null })
  const browser = () => {
    let cookie = ''
    return async (method: string, path: string, body?: unknown, type = 'application/json') => {
      const res = await app.request(path, {
        method, headers: { cookie, ...(method === 'GET' ? {} : { 'content-type': type }) },
        ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body as never : JSON.stringify(body) }),
      })
      cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie
      return res
    }
  }
  return { config, clock, store, engine, app, browser }
}

const OWNER = { name: 'Ana', email: 'ana@example.com', password: 'una clave larga' }
const post = (extra: object = {}) => ({ title: 'A', body: 'Hola', pillarId: null, status: 'draft', scheduledAt: null, mediaIds: [], targets: [], ...extra })

test('la primera cuenta pide el código y después no se puede crear otra', async () => {
  const { browser } = setup({ SETUP_CODE: 'abc' })
  const web = browser()
  assert.equal((await web('POST', '/api/setup', { ...OWNER, code: 'no' })).status, 403)
  assert.equal((await web('POST', '/api/setup', { ...OWNER, code: 'abc' })).status, 200)
  assert.equal((await web('GET', '/api/state')).status, 200)
  assert.equal((await browser()('POST', '/api/setup', { ...OWNER, email: 'b@example.com', code: 'abc' })).status, 409)
  assert.equal((await browser()('GET', '/api/state')).status, 401)
  assert.equal((await browser()('POST', '/api/login', { email: 'ANA@example.com', password: OWNER.password })).status, 200)
})

test('un espacio no puede ver ni tocar lo de otro', async () => {
  const { browser, store, config } = setup()
  const ana = browser()
  await ana('POST', '/api/setup', OWNER)
  const other = createWorkspace(store, 'Otro')
  store.run('INSERT INTO users (workspace_id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)', other, 'Beto', 'beto@example.com', hashPassword('otra clave larga'), store.nowIso())
  saveAccounts(store, config, 1, [{ network: 'x', externalId: '1', name: 'Ana', handle: '@ana', token: 't', refresh: '', expiresAt: null }])
  const accountId = store.get('SELECT id FROM accounts')!.id
  const { id } = await (await ana('POST', '/api/posts', post())).json()
  const pillar = store.get('SELECT id FROM pillars WHERE workspace_id = 1')!.id

  const beto = browser()
  await beto('POST', '/api/login', { email: 'beto@example.com', password: 'otra clave larga' })
  assert.equal((await (await beto('GET', '/api/state')).json() as State).posts.length, 0)
  assert.equal((await beto('PUT', `/api/posts/${id}`, post())).status, 404)
  assert.equal((await ana('DELETE', `/api/posts/${id}`, {}, 'text/plain')).status, 400) // como lo mandaría un formulario ajeno
  assert.equal((await beto('DELETE', `/api/posts/${id}`, {})).status, 404)
  assert.equal((await beto('DELETE', `/api/accounts/${accountId}`, {})).status, 404)
  assert.equal((await beto('POST', '/api/posts', post({ targets: [{ accountId, format: 'feed', body: null }] }))).status, 404)
  assert.equal((await beto('POST', '/api/posts', post({ pillarId: pillar }))).status, 404)
  assert.equal((await beto('PUT', '/api/plan', { pillars: [{ id: pillar, name: 'x', color: '#000000' }], slots: [] })).status, 404)
})

test('la respuesta nunca incluye los accesos a las redes', async () => {
  const { browser, store, config } = setup()
  const web = browser()
  await web('POST', '/api/setup', OWNER)
  saveAccounts(store, config, 1, [{ network: 'x', externalId: '1', name: 'Ana', handle: '@ana', token: 'secreto', refresh: 'secreto2', expiresAt: null }])
  const text = await (await web('GET', '/api/state')).text()
  assert.ok(text.includes('@ana'))
  assert.ok(!/token|_enc|secreto/.test(text))
})

test('no programa en el pasado ni sin cumplir las reglas de la red', async () => {
  const { browser, store, config } = setup()
  const web = browser()
  await web('POST', '/api/setup', OWNER)
  saveAccounts(store, config, 1, [{ network: 'instagram', externalId: '1', name: 'Ana', handle: '@ana', token: 't', refresh: '', expiresAt: null }])
  const targets = [{ accountId: 1, format: 'feed', body: null }]
  const bare = await web('POST', '/api/posts', post({ status: 'scheduled', scheduledAt: '2027-03-02T15:00:00Z', targets }))
  assert.equal(bare.status, 400)
  assert.match((await bare.json()).error, /foto o un video/)
  assert.equal((await web('POST', '/api/posts', post({ status: 'scheduled', scheduledAt: '2027-02-02T15:00:00Z' }))).status, 400)
})

test('sube un archivo real, rechaza uno disfrazado y lo entrega sin sesión', async () => {
  const { browser, app } = setup()
  const web = browser()
  await web('POST', '/api/setup', OWNER)
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  const good = await web('POST', '/api/media?w=10&h=20', jpeg, 'image/jpeg')
  assert.equal(good.status, 200)
  const media = await good.json()
  assert.equal(media.width, 10)
  const out = await app.request(media.url)
  assert.deepEqual(new Uint8Array(await out.arrayBuffer()), jpeg)
  const part = await app.request(media.url, { headers: { range: 'bytes=2-4' } })
  assert.equal(part.status, 206)
  assert.equal((await part.arrayBuffer()).byteLength, 3)
  assert.equal((await web('POST', '/api/media', new TextEncoder().encode('<script>alert(1)</script>'), 'image/jpeg')).status, 400)
  assert.equal((await web('POST', '/api/media', jpeg, 'image/svg+xml')).status, 400)
  assert.equal((await app.request('/m/..%2Fdev.key')).status, 404)
})

test('la conexión con una red solo la termina quien la empezó, y una vez', async () => {
  let verifierSeen = ''
  const networks: Networks = {
    ...simulatedNetworks(),
    connectors: { x: {
      authorizeUrl: (state) => `https://x.example/?state=${state}`,
      exchange: async (_code, verifier) => { verifierSeen = verifier; return [{ network: 'x', externalId: '5', name: 'Ana', handle: '@ana', token: 't', refresh: 'r', expiresAt: null }] },
    } },
  }
  const { browser, store } = setup({}, networks)
  const web = browser()
  await web('POST', '/api/setup', OWNER)
  const state = new URL((await web('GET', '/api/connect/x')).headers.get('location')!).searchParams.get('state')
  assert.equal((await browser()('GET', `/api/connect/x/callback?state=${state}&code=1`)).headers.get('location'), '/')
  assert.match((await web('GET', '/api/connect/x/callback?state=falso&code=1')).headers.get('location')!, /falla=/)
  assert.match((await web('GET', `/api/connect/x/callback?state=${state}&code=1`)).headers.get('location')!, /conexion=1/)
  assert.ok(verifierSeen.length > 40)
  assert.match((await web('GET', `/api/connect/x/callback?state=${state}&code=1`)).headers.get('location')!, /falla=/)
  assert.equal(store.get('SELECT count(*) AS n FROM accounts')!.n, 1)
})

test('Facebook recibe los permisos, o la configuración si está cargada', () => {
  const DATA_DIR = mkdtempSync(join(tmpdir(), 'cadencia-'))
  const ask = (env = {}) => {
    const { connectors } = realNetworks(loadConfig({ DATA_DIR, META_APP_ID: '1', META_APP_SECRET: 's', ...env }))
    return new URL(connectors.meta!.authorizeUrl('e', '', 'http://localhost:3000/v')).searchParams
  }
  assert.ok(ask().get('scope')!.split(',').includes('business_management'))
  assert.equal(ask().has('config_id'), false)
  assert.equal(ask({ META_CONFIG_ID: '77' }).get('config_id'), '77')
  assert.equal(ask({ META_CONFIG_ID: '77' }).has('scope'), false)
})

test('la página de privacidad se ve sin ingresar y no deja pasar código en el contacto', async () => {
  const page = async (CONTACT: string) => {
    const res = await setup({ CONTACT }).app.request('/privacidad')
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type')!, /text\/html/)
    return res.text()
  }
  assert.match(await page('https://example.com'), /<a href="https:\/\/example\.com"/)
  assert.match(await page('hola@example.com'), /mailto:hola@example\.com/)
  assert.ok(!(await page('<script>alert(1)</script>')).includes('<script>'))
  assert.match(await page(''), /id="borrar"/)
})

test('completar huecos respeta el tema y deja afuera lo incompleto', async () => {
  const { browser, store, config, clock } = setup()
  const web = browser()
  await web('POST', '/api/setup', OWNER)
  saveAccounts(store, config, 1, [{ network: 'x', externalId: '1', name: 'Ana', handle: '@ana', token: 't', refresh: '', expiresAt: null }])
  const [work, teach] = store.all('SELECT id FROM pillars ORDER BY position').map((p) => p.id)
  const targets = [{ accountId: 1, format: 'feed', body: null }]
  await web('POST', '/api/posts', post({ title: 'uno', pillarId: work, targets }))
  await web('POST', '/api/posts', post({ title: 'dos', pillarId: teach, targets }))
  await web('POST', '/api/posts', post({ title: 'sin cuentas', pillarId: teach }))
  const result = fillSlots(store, 1)
  assert.equal(result.scheduled, 2)
  assert.deepEqual(result.skipped.map((x) => x.title), ['sin cuentas'])
  const at = (title: string) => toLocal(store.get('SELECT scheduled_at FROM posts WHERE title = ?', title)!.scheduled_at, 'America/Argentina/Buenos_Aires')
  assert.deepEqual(at('dos'), { day: '2027-03-01', time: '12:30' })
  assert.deepEqual(at('uno'), { day: '2027-03-03', time: '19:00' })
  assert.ok(openSlots(store, 1).every((slot) => slot.at > new Date(clock.at).toISOString()))
})

test('un posteo sin tema también encuentra hueco, sin quitarle el lugar a los que tienen', async () => {
  const { browser, store, config } = setup()
  const web = browser()
  await web('POST', '/api/setup', OWNER)
  saveAccounts(store, config, 1, [{ network: 'x', externalId: '1', name: 'Ana', handle: '@ana', token: 't', refresh: '', expiresAt: null }])
  await web('POST', '/api/posts', post({ targets: [{ accountId: 1, format: 'feed', body: null }] }))
  assert.deepEqual(await (await web('POST', '/api/slots/fill', {})).json(), { scheduled: 1, skipped: [] })
})

test('publicar ahora usa el reloj del servidor', async () => {
  const { browser, store, config, clock } = setup()
  const web = browser()
  await web('POST', '/api/setup', OWNER)
  saveAccounts(store, config, 1, [{ network: 'x', externalId: '1', name: 'Ana', handle: '@ana', token: 't', refresh: '', expiresAt: null }])
  const now = post({ status: 'scheduled', publishNow: true, scheduledAt: '2020-01-01T00:00:00Z', targets: [{ accountId: 1, format: 'feed', body: null }] })
  assert.equal((await web('POST', '/api/posts', now)).status, 200)
  assert.equal(store.get('SELECT scheduled_at FROM posts')!.scheduled_at, new Date(clock.at).toISOString())
})

test('los ajustes y la semana se guardan y se vuelven a leer', async () => {
  const { browser } = setup()
  const web = browser()
  await web('POST', '/api/setup', OWNER)
  const state = async () => (await (await web('GET', '/api/state')).json()) as State
  const [first, second] = (await state()).pillars
  const plan = {
    pillars: [{ ...first!, name: 'Obras' }, { id: null, name: 'Nuevo', color: '#3567b8' }],
    slots: [{ weekday: 1, time: '09:00', pillar: 1 }, { weekday: 6, time: '20:15', pillar: -1 }],
  }
  const { id } = await (await web('POST', '/api/posts', post({ pillarId: second!.id }))).json()
  assert.equal((await web('PUT', '/api/plan', plan)).status, 200)
  assert.equal((await web('PUT', '/api/settings', { name: 'Ana', timezone: 'Europe/Madrid', brief: 'Cercano' })).status, 200)
  const after = await state()
  assert.deepEqual(after.pillars.map((p) => p.name), ['Obras', 'Nuevo'])
  assert.equal(after.pillars[0]!.id, first!.id)
  assert.deepEqual(after.slots, [{ weekday: 1, time: '09:00', pillarId: after.pillars[1]!.id }, { weekday: 6, time: '20:15', pillarId: null }])
  assert.deepEqual([after.workspace.timezone, after.workspace.brief], ['Europe/Madrid', 'Cercano'])
  assert.equal(after.posts.find((p) => p.id === id)!.pillarId, null) // el tema se quitó; el posteo queda
  assert.equal((await web('PUT', '/api/settings', { name: 'Ana', timezone: 'Marte/Base', brief: '' })).status, 400)
})

test('sin código de instalación, nadie de afuera puede crear la cuenta principal', async () => {
  const { app } = setup()
  const send = (url: string, headers = {}) => app.request(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(OWNER) })
  assert.equal((await send('http://cadencia.example.com/api/setup')).status, 403)
  assert.equal((await send('/api/setup', { 'x-forwarded-for': '203.0.113.5' })).status, 403)
  assert.equal((await send('/api/setup')).status, 200)
})

test('la demo da un espacio propio a cada visita y no recibe archivos', async () => {
  const { browser } = setup({ DEMO: '1' })
  const a = browser()
  const b = browser()
  await a('POST', '/api/demo', {})
  await b('POST', '/api/demo', {})
  const [sa, sb] = await Promise.all([a, b].map(async (web) => (await (await web('GET', '/api/state')).json()) as State))
  assert.notEqual(sa!.workspace.id, sb!.workspace.id)
  assert.ok(sa!.posts.length > 5)
  assert.equal((await a('POST', '/api/media', new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg')).status, 403)
  assert.equal((await a('POST', '/api/setup', OWNER)).status, 409)
})

test('la demo borra los espacios viejos con sus archivos y no pasa del máximo', async () => {
  const { browser, store, config, clock } = setup({ DEMO: '1' })
  await browser()('POST', '/api/demo', {})
  assert.equal(readdirSync(config.mediaDir).length, 5)
  clock.at += 25 * 3600_000
  const late = browser()
  await late('POST', '/api/demo', {})
  await sweepDemo(store, config)
  assert.equal(store.get('SELECT count(*) AS n FROM workspaces')!.n, 1)
  assert.equal(readdirSync(config.mediaDir).length, 5)
  assert.equal((await late('GET', '/api/state')).status, 200)
  await browser()('POST', '/api/demo', {})
  await sweepDemo(store, config, 1)
  assert.equal(store.get('SELECT count(*) AS n FROM workspaces')!.n, 1)
})

test('los accesos cifrados no se pueden alterar', () => {
  const key = Buffer.alloc(32, 1)
  const sealed = seal('hola', key)
  assert.equal(open(sealed, key), 'hola')
  const raw = Buffer.from(sealed, 'base64')
  raw[raw.length - 1]! ^= 1
  assert.throws(() => open(raw.toString('base64'), key))
  assert.throws(() => open(sealed, Buffer.alloc(32, 2)))
})

test('publicada en internet, no arranca sin sus claves', () => {
  const DATA_DIR = mkdtempSync(join(tmpdir(), 'cadencia-'))
  assert.throws(() => loadConfig({ DATA_DIR, BASE_URL: 'https://a.com' }), /APP_KEY/)
  assert.throws(() => loadConfig({ DATA_DIR, BASE_URL: 'https://a.com', APP_KEY: Buffer.alloc(32).toString('base64') }), /SETUP_CODE/)
})

test('cuenta los caracteres como X', () => {
  assert.equal(xLength('hola ñandú'), 10)
  assert.equal(xLength('mirá https://pedromramon.com/una/direccion/larguisima'), 28)
  assert.equal(xLength('👨‍👩‍👧 ok'), 5)
  assert.equal(xLength('日本'), 4)
  assert.equal(check('x', 'feed', 'a'.repeat(281), []).errors.length, 1)
})

test('convierte horarios locales, también con cambio de hora', () => {
  assert.equal(toUtc('2027-03-01', '12:30', 'America/Argentina/Buenos_Aires'), '2027-03-01T15:30:00.000Z')
  assert.equal(toUtc('2027-07-01', '09:00', 'Europe/Madrid'), '2027-07-01T07:00:00.000Z')
  assert.equal(toUtc('2027-01-01', '09:00', 'Europe/Madrid'), '2027-01-01T08:00:00.000Z')
  assert.equal(toLocal(toUtc('2027-03-28', '02:30', 'Europe/Madrid'), 'Europe/Madrid').time, '03:30') // esa hora no existe
})
