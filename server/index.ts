import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Assistant } from './ai.ts'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { Store } from './db.ts'
import { sweepDemo } from './demo.ts'
import { sweep } from './media.ts'
import { realNetworks, simulatedNetworks } from './networks/index.ts'
import { PublishEngine } from './publisher.ts'

// Las rutas son relativas al proyecto, sin importar desde dónde lo arranque el hosting.
process.chdir(fileURLToPath(new URL('..', import.meta.url)))
if (existsSync('.env')) process.loadEnvFile('.env')

const config = loadConfig(process.env)
const store = new Store(join(config.dataDir, 'cadencia.db'))
const networks = config.demo ? simulatedNetworks() : realNetworks(config)
const engine = new PublishEngine(store, config, networks)
const app = createApp({ store, config, networks, engine, assistant: config.ai ? new Assistant(config.ai.model) : null })
if (existsSync('dist')) app.use('*', serveStatic({ root: './dist' }))

const tick = () => void engine.tick().catch((error) => console.error('Falla al publicar', error))
setInterval(tick, 20_000)
tick()
const clean = () => {
  void (config.demo ? sweepDemo : sweep)(store, config).catch((error) => console.error('Falla en la limpieza', error))
}
setInterval(clean, 3600_000)
clean()

const port = Number(process.env.PORT ?? 3000)
serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? '127.0.0.1' }, () => {
  console.log(`Cadencia lista en ${config.baseUrl}${config.demo ? ' (demo: los envíos son simulados)' : ''}`)
})
