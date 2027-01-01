import type { Format, Network } from '../../shared/types.ts'

/**
 * retry: no salió, se puede repetir.   fatal: la red lo rechazó.
 * auth: hay que reconectar la cuenta.  unknown: pudo haber salido, no repetir.
 */
export type FailureKind = 'retry' | 'fatal' | 'auth' | 'unknown'

export class PublishError extends Error {
  readonly kind: FailureKind
  readonly waitMs: number | undefined
  constructor(kind: FailureKind, message: string, waitMs?: number) {
    super(message)
    this.kind = kind
    this.waitMs = waitMs
  }
}

export interface PublishMedia { url: string; path: string; mime: string; bytes: number }
export type Step = Record<string, unknown>

export interface Job {
  externalId: string
  token: string
  text: string
  format: Format
  media: PublishMedia[]
  /** Lo guardado en intentos anteriores. */
  step: Step
  /** Guarda un avance para no repetirlo si se corta. */
  save(patch: Step): void
  /** Se llama justo antes del pedido que publica. Desde acá, un corte es "no se sabe". */
  commit(): void
}

export type Outcome =
  | { done: true; externalId: string | null; permalink: string | null }
  | { done: false; waitMs: number }

export interface Tokens { token: string; refresh: string; expiresAt: string | null }
export interface Connected extends Tokens { network: Network; externalId: string; name: string; handle: string }

export interface Publisher {
  /** La red permite preguntar después si algo salió. */
  canVerify: boolean
  publish(job: Job): Promise<Outcome>
  refresh?(refreshToken: string): Promise<Tokens>
}

export interface Connector {
  authorizeUrl(state: string, challenge: string, redirectUri: string): string
  exchange(code: string, verifier: string, redirectUri: string): Promise<Connected[]>
}

export interface Networks {
  publishers: Record<Network, Publisher>
  connectors: Partial<Record<'meta' | 'x', Connector>>
}

export type Fetch = typeof fetch
