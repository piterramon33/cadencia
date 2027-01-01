import { createHash } from 'node:crypto'
import type { Config } from './config.ts'
import { RuleError, type Store } from './db.ts'
import { PublishError, type Connected, type Networks } from './networks/types.ts'
import { randomToken, seal, sha256, type User } from './security.ts'

export type Provider = 'meta' | 'x'
export const isProvider = (value: string): value is Provider => value === 'meta' || value === 'x'
const callback = (config: Config, provider: Provider) => `${config.baseUrl}/api/connect/${provider}/callback`

export function startConnect(s: Store, config: Config, networks: Networks, user: User, provider: Provider): string {
  const connector = networks.connectors[provider]
  if (!connector) throw new RuleError('Esa red todavía no está configurada en el servidor.', 409)
  const state = randomToken()
  const verifier = randomToken(48)
  s.run('DELETE FROM oauth_states WHERE expires_at < ?', s.nowIso())
  s.run('INSERT INTO oauth_states (state_hash, user_id, network, verifier, expires_at) VALUES (?, ?, ?, ?, ?)',
    sha256(state), user.id, provider, seal(verifier, config.key), s.inMs(10 * 60_000))
  return connector.authorizeUrl(state, createHash('sha256').update(verifier).digest('base64url'), callback(config, provider))
}

export async function finishConnect(
  s: Store, config: Config, networks: Networks, user: User, provider: Provider, state: string, code: string, unseal: (text: string) => string,
): Promise<number> {
  // Se usa una sola vez y solo por quien empezó la conexión.
  const row = s.tx(() => {
    const found = s.get('SELECT * FROM oauth_states WHERE state_hash = ? AND user_id = ? AND network = ? AND expires_at > ?', sha256(state), user.id, provider, s.nowIso())
    if (found) s.run('DELETE FROM oauth_states WHERE state_hash = ?', found.state_hash)
    return found
  })
  const connector = networks.connectors[provider]
  if (!row || !connector) throw new RuleError('La conexión venció. Empezá de nuevo.', 400)
  let accounts: Connected[]
  try {
    accounts = await connector.exchange(code, unseal(row.verifier), callback(config, provider))
  } catch (error) {
    if (error instanceof PublishError) throw new RuleError(`No se pudo conectar. ${error.message}`, 502)
    throw error
  }
  if (accounts.length === 0) throw new RuleError('No encontramos páginas. Al conectar, elegí al menos una página de Facebook que administres.', 409)
  saveAccounts(s, config, user.workspaceId, accounts)
  return accounts.length
}

export function saveAccounts(s: Store, config: Config, ws: number, accounts: Connected[]): void {
  s.tx(() => {
    for (const a of accounts) {
      s.run(
        `INSERT INTO accounts (workspace_id, network, external_id, name, handle, token_enc, refresh_enc, token_expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (workspace_id, network, external_id) DO UPDATE SET name = excluded.name, handle = excluded.handle, token_enc = excluded.token_enc,
           refresh_enc = excluded.refresh_enc, token_expires_at = excluded.token_expires_at, status = 'ok'`,
        ws, a.network, a.externalId, a.name, a.handle, seal(a.token, config.key), a.refresh ? seal(a.refresh, config.key) : '', a.expiresAt, s.nowIso(),
      )
    }
  })
}

/** Borra los accesos guardados. El historial de lo publicado queda. */
export function disconnect(s: Store, ws: number, id: number): void {
  const changed = s.change("UPDATE accounts SET status = 'disconnected', token_enc = '', refresh_enc = '', token_expires_at = NULL WHERE id = ? AND workspace_id = ?", id, ws)
  if (changed === 0) throw new RuleError('Esa cuenta ya no existe.', 404)
}
