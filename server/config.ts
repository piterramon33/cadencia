import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface Config {
  baseUrl: string
  dataDir: string
  mediaDir: string
  key: Buffer
  demo: boolean
  setupCode: string
  contact: string
  meta: { id: string; secret: string; configId?: string } | null
  x: { id: string; secret: string } | null
  ai: { model: string } | null
  maxVideoBytes: number
}

type Env = Record<string, string | undefined>

export function loadConfig(env: Env): Config {
  const demo = env.DEMO === '1'
  const baseUrl = (env.BASE_URL ?? `http://localhost:${env.PORT ?? 3000}`).replace(/\/+$/, '')
  const live = baseUrl.startsWith('https://')
  // Sin la dirección real se saltearían las claves obligatorias de abajo.
  if (!env.BASE_URL && env.NODE_ENV === 'production') throw new Error('Falta BASE_URL: la dirección pública de la app, con https.')
  // Fuera de la carpeta publicada: un despliegue nuevo no toca los datos.
  const dataDir = env.DATA_DIR ?? (live || demo ? join(homedir(), demo ? '.cadencia-demo' : '.cadencia') : 'data')
  const mediaDir = join(dataDir, 'media')
  mkdirSync(mediaDir, { recursive: true })

  if (live && !demo) {
    if (!env.APP_KEY) throw new Error('Falta APP_KEY: la clave que cifra los accesos a tus redes. Generala con "npm run key".')
    if (!env.SETUP_CODE) throw new Error('Falta SETUP_CODE: el código que se pide al crear la primera cuenta.')
  }
  const pair = (id?: string, secret?: string) => (!demo && id && secret ? { id, secret } : null)
  const meta = pair(env.META_APP_ID, env.META_APP_SECRET)
  return {
    baseUrl, dataDir, mediaDir, demo,
    key: readKey(env.APP_KEY, dataDir),
    setupCode: env.SETUP_CODE ?? '',
    contact: env.CONTACT?.trim() ?? '',
    meta: meta && { ...meta, ...(env.META_CONFIG_ID ? { configId: env.META_CONFIG_ID } : {}) },
    x: pair(env.X_CLIENT_ID, env.X_CLIENT_SECRET),
    ai: !demo && env.ANTHROPIC_API_KEY ? { model: env.AI_MODEL ?? 'claude-opus-5-6' } : null,
    maxVideoBytes: Number(env.MAX_VIDEO_MB ?? 100) * 1_000_000,
  }
}

function readKey(value: string | undefined, dataDir: string): Buffer {
  if (value) {
    const key = Buffer.from(value, 'base64')
    if (key.length !== 32) throw new Error('APP_KEY no es válida. Generá una nueva con "npm run key".')
    return key
  }
  // En desarrollo se crea sola, para no pedir nada antes de arrancar.
  const file = join(dataDir, 'dev.key')
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600 })
  return Buffer.from(readFileSync(file, 'utf8'), 'base64')
}
