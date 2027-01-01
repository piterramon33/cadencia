import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Boot, Network } from '../shared/types.ts'
import { disconnect, finishConnect, isProvider, startConnect } from './accounts.ts'
import type { Assistant } from './ai.ts'
import type { Config } from './config.ts'
import { RuleError, type Store } from './db.ts'
import { enterDemo } from './demo.ts'
import { Input } from './input.ts'
import { receive, serve } from './media.ts'
import type { Networks } from './networks/types.ts'
import { deletePost, fillSlots, movePost, openSlots, readPost, resolveTarget, savePost } from './posts.ts'
import { privacyPage } from './privacy.ts'
import type { PublishEngine } from './publisher.ts'
import { hashPassword, login, open, openSession, sameText, SESSION_DAYS, sessionUser, sha256, throttle, type User } from './security.ts'
import { createWorkspace, getPillars, getState, getWorkspace, savePlan, saveSettings } from './workspace.ts'

type Env = { Variables: { user: User } }
const COOKIE = 'cadencia_session'

export interface Parts { store: Store; config: Config; networks: Networks; engine: PublishEngine; assistant: Assistant | null }

const input = async (c: Context) => new Input(await c.req.json().catch(() => null))
const idParam = (c: Context) => new Input({ id: Number(c.req.param('id')) }).id('id', 'el identificador')

export function createApp({ store: s, config, networks, engine, assistant }: Parts) {
  const app = new Hono<Env>()
  const secure = config.baseUrl.startsWith('https://')

  app.onError((error, c) => {
    if (error instanceof RuleError) return c.json({ error: error.message }, error.status)
    console.error(error)
    return c.json({ error: 'No se pudo completar la operación. No se guardó ningún cambio.' }, 500)
  })
  app.use(async (c, next) => {
    await next()
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin')
    if (!c.res.headers.has('content-security-policy')) {
      c.header('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    }
  })

  // Pública: Meta baja las fotos y los videos desde acá.
  app.get('/m/:key', (c) => serve(s, config, c.req.param('key'), c.req.header('range')))

  // Meta y X piden una dirección pública con esto para habilitar la app.
  app.get('/privacidad', (c) => c.html(privacyPage(config)))

  const api = new Hono<Env>()
  api.use(async (c, next) => { c.header('Cache-Control', 'no-store'); await next() })

  // Un formulario de otro sitio no puede mandar JSON ni archivos con estos tipos.
  api.use(async (c, next) => {
    const type = c.req.header('content-type')?.split(';')[0] ?? ''
    const upload = c.req.path.endsWith('/media')
    if (c.req.method !== 'GET' && (upload ? !/^(image\/jpeg|video\/mp4)$/.test(type) : type !== 'application/json')) {
      throw new RuleError('Los datos enviados no tienen el formato esperado.', 400)
    }
    await next()
  })
  const limit = bodyLimit({ maxSize: 400_000, onError: () => { throw new RuleError('Los datos enviados son demasiado grandes.', 413) } })
  api.use((c, next) => (c.req.path.endsWith('/media') ? next() : limit(c, next)))

  const enter = (c: Context, token: string) => setCookie(c, COOKIE, token, {
    // Lax y no Strict: al volver de Facebook o X el navegador tiene que mandar la sesión.
    httpOnly: true, sameSite: 'Lax', path: '/', maxAge: SESSION_DAYS * 86_400, secure,
  })

  /** Publica lo vencido. No recibe nada y no revela nada: la llama un cron para que el servidor no se duerma. */
  let lastTick = 0
  api.get('/tick', async (c) => {
    const now = Date.now()
    if (now - lastTick > 10_000) {
      lastTick = now
      void engine.tick().catch((error) => console.error('Falla al publicar', error))
    }
    return c.json({ ok: true })
  })

  api.get('/boot', (c) => {
    const user = sessionUser(s, getCookie(c, COOKIE))
    return c.json({
      user: user ? { name: user.name, email: user.email } : null,
      demo: config.demo,
      needsSetup: !config.demo && !s.get('SELECT 1 FROM users'),
      ai: assistant !== null, uploads: !config.demo,
      configured: { meta: Boolean(networks.connectors.meta), x: Boolean(networks.connectors.x) },
    } satisfies Boot)
  })

  api.post('/setup', async (c) => {
    const body = await input(c)
    if (config.demo || s.get('SELECT 1 FROM users')) throw new RuleError('La cuenta principal ya existe. Ingresá con ella.', 409)
    const clear = throttle(s, 'setup', 10)
    // Sin código, solo desde la propia computadora: si no, la primera visita se quedaría con la app.
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(c.req.url).hostname) && !c.req.header('x-forwarded-for')
    if (!config.setupCode && !local) throw new RuleError('Falta configurar SETUP_CODE en el servidor.', 403)
    if (config.setupCode && !sameText(body.text('code', 'el código de instalación', 200), config.setupCode)) {
      throw new RuleError('El código de instalación no coincide.', 403)
    }
    const name = body.text('name', 'tu nombre', 80)
    const email = body.text('email', 'el correo', 200).toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RuleError('Ese correo no parece válido.', 400)
    const hash = hashPassword(body.text('password', 'la contraseña', 200, 10))
    const id = s.tx(() => {
      if (s.get('SELECT 1 FROM users')) throw new RuleError('La cuenta principal ya existe. Ingresá con ella.', 409)
      const ws = createWorkspace(s, name)
      return s.run('INSERT INTO users (workspace_id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)', ws, name, email, hash, s.nowIso())
    })
    clear()
    enter(c, openSession(s, id))
    return c.json({ ok: true })
  })

  api.post('/login', async (c) => {
    const body = await input(c)
    enter(c, login(s, body.text('email', 'el correo', 200), body.text('password', 'la contraseña', 200)))
    return c.json({ ok: true })
  })

  if (config.demo) {
    api.post('/demo', (c) => {
      enter(c, openSession(s, enterDemo(s, config)))
      return c.json({ ok: true })
    })
  }

  // ---- Desde acá hace falta haber ingresado ----
  api.use(async (c, next) => {
    const user = sessionUser(s, getCookie(c, COOKIE))
    if (!user) {
      if (c.req.path.includes('/connect/')) return c.redirect('/')
      throw new RuleError('Tu sesión terminó. Ingresá de nuevo.', 401)
    }
    c.set('user', user)
    await next()
  })
  const ws = (c: Context<Env>) => c.get('user').workspaceId

  api.post('/logout', (c) => {
    s.run('DELETE FROM sessions WHERE token_hash = ?', sha256(getCookie(c, COOKIE) ?? ''))
    deleteCookie(c, COOKIE, { path: '/', secure })
    return c.json({ ok: true })
  })

  api.get('/state', (c) => c.json(getState(s, ws(c))))
  api.put('/settings', async (c) => { saveSettings(s, ws(c), await input(c)); return c.json({ ok: true }) })
  api.put('/plan', async (c) => { savePlan(s, ws(c), await input(c)); return c.json({ ok: true }) })

  api.post('/posts', async (c) => c.json({ id: savePost(s, ws(c), null, readPost(await input(c), s.nowIso())) }))
  api.put('/posts/:id', async (c) => c.json({ id: savePost(s, ws(c), idParam(c), readPost(await input(c), s.nowIso())) }))
  api.delete('/posts/:id', (c) => { deletePost(s, ws(c), idParam(c)); return c.json({ ok: true }) })
  api.post('/posts/:id/move', async (c) => {
    movePost(s, ws(c), idParam(c), (await input(c)).instant('scheduledAt', 'la fecha'))
    return c.json({ ok: true })
  })
  api.post('/targets/:id/resolve', async (c) => {
    resolveTarget(s, ws(c), idParam(c), (await input(c)).oneOf('action', 'la acción', ['retry', 'published'] as const))
    return c.json({ ok: true })
  })
  api.get('/slots/open', (c) => c.json(openSlots(s, ws(c)).slice(0, 60)))
  api.post('/slots/fill', (c) => c.json(fillSlots(s, ws(c))))

  /** Publica ya lo que venció, sin esperar la próxima vuelta del reloj. */
  api.post('/publish-due', async (c) => { await engine.tick(); return c.json({ ok: true }) })

  api.post('/media', async (c) => {
    if (config.demo) throw new RuleError('La demo no recibe archivos.', 403)
    const side = (key: string) => Math.min(Math.max(Math.trunc(Number(c.req.query(key))) || 0, 0), 20_000)
    return c.json(await receive(s, config, ws(c), c.req.header('content-type')!.split(';')[0]!, c.req.raw.body, { width: side('w'), height: side('h') }))
  })

  api.get('/connect/:provider', (c) => {
    const provider = c.req.param('provider')
    if (!isProvider(provider)) throw new RuleError('Esa red no existe.', 404)
    return c.redirect(startConnect(s, config, networks, c.get('user'), provider))
  })
  api.get('/connect/:provider/callback', async (c) => {
    const provider = c.req.param('provider')
    const { state, code } = c.req.query()
    if (!isProvider(provider) || !state || !code) return c.redirect('/?conexion=cancelada#cuentas')
    try {
      const count = await finishConnect(s, config, networks, c.get('user'), provider, state, code, (text) => open(text, config.key))
      return c.redirect(`/?conexion=${count}#cuentas`)
    } catch (error) {
      if (!(error instanceof RuleError)) throw error
      return c.redirect(`/?${new URLSearchParams({ falla: error.message })}#cuentas`)
    }
  })
  api.delete('/accounts/:id', (c) => { disconnect(s, ws(c), idParam(c)); return c.json({ ok: true }) })

  const helper = () => {
    if (!assistant) throw new RuleError('El asistente no está configurado.', 409)
    return assistant
  }
  api.post('/ai/ideas', async (c) => {
    const body = await input(c)
    const request = body.optionalText('request', 'el pedido', 1000)
    const id = ws(c)
    throttle(s, `ai:${id}`, 30)
    const pillars = getPillars(s, id)
    const recent = s.all('SELECT title, body FROM posts WHERE workspace_id = ? ORDER BY id DESC LIMIT 40', id).map((p) => p.title || p.body.slice(0, 100))
    const ideas = await helper().ideas(getWorkspace(s, id), pillars.map((p) => p.name), recent, 6, request)
    s.tx(() => {
      for (const idea of ideas) {
        s.run("INSERT INTO posts (workspace_id, title, body, pillar_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'idea', ?, ?)",
          id, idea.title, idea.body, pillars[idea.pillar]?.id ?? null, s.nowIso(), s.nowIso())
      }
    })
    return c.json({ count: ideas.length })
  })
  api.post('/ai/adapt', async (c) => {
    const body = await input(c)
    const network = body.oneOf<Network>('network', 'la red', ['instagram', 'facebook', 'x'])
    const text = body.text('text', 'el texto', 20_000)
    throttle(s, `ai:${ws(c)}`, 30)
    return c.json({ text: await helper().adapt(getWorkspace(s, ws(c)), network, text) })
  })

  api.notFound((c) => c.json({ error: 'Esa dirección no existe.' }, 404))
  app.route('/api', api)
  return app
}
