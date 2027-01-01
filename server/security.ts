import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { RuleError, type Store } from './db.ts'

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url')

/** Cifra un acceso a una red. Un cambio en el texto guardado hace fallar la lectura. */
export function seal(text: string, key: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
}

export function open(sealed: string, key: Buffer): string {
  const raw = Buffer.from(sealed, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 })
  decipher.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
}

export function sameText(a: string, b: string): boolean {
  return timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)))
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':')
  return timingSafeEqual(scryptSync(password, Buffer.from(salt!, 'hex'), 32), Buffer.from(hash!, 'hex'))
}

export interface User { id: number; workspaceId: number; name: string; email: string }

export const SESSION_DAYS = 30
// Con un correo inexistente se compara igual, para no revelar qué cuentas hay.
const DUMMY_HASH = hashPassword(randomToken(8))
const attempts = new Map<string, { count: number; until: number }>()

/** Frena los intentos repetidos. Devuelve una función que limpia la cuenta al acertar. */
export function throttle(s: Store, key: string, max = 8): () => void {
  const now = s.now().getTime()
  const seen = attempts.get(key)
  const live = seen && seen.until > now ? seen : undefined
  if (live && live.count >= max) throw new RuleError('Demasiados intentos. Esperá unos minutos y probá de nuevo.', 403)
  if (attempts.size > 2000) for (const [k, v] of attempts) if (v.until <= now) attempts.delete(k)
  attempts.set(key, { count: (live?.count ?? 0) + 1, until: live?.until ?? now + 10 * 60_000 })
  return () => attempts.delete(key)
}

export function openSession(s: Store, userId: number): string {
  const token = randomToken()
  s.run('DELETE FROM sessions WHERE expires_at < ?', s.nowIso())
  s.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', sha256(token), userId, s.inMs(SESSION_DAYS * 86_400_000))
  return token
}

export function login(s: Store, email: string, password: string): string {
  const key = email.toLowerCase()
  const clear = throttle(s, `login:${key}`)
  const row = s.get('SELECT id, password_hash FROM users WHERE email = ?', key)
  if (!verifyPassword(password, row?.password_hash ?? DUMMY_HASH) || !row) {
    throw new RuleError('El correo o la contraseña no coinciden.', 401)
  }
  clear()
  return openSession(s, row.id)
}

export function sessionUser(s: Store, token: string | undefined): User | undefined {
  if (!token) return undefined
  return s.get<User>(
    `SELECT u.id, u.workspace_id AS workspaceId, u.name, u.email FROM sessions x JOIN users u ON u.id = x.user_id
     WHERE x.token_hash = ? AND x.expires_at > ?`, sha256(token), s.nowIso(),
  )
}
