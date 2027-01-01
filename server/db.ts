import { readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 502

/** Error de una regla: el mensaje está pensado para mostrarse a la persona. */
export class RuleError extends Error {
  readonly status: ErrorStatus
  constructor(message: string, status: ErrorStatus = 409) {
    super(message)
    this.status = status
  }
}

// SQLite devuelve filas sin tipo; cada consulta sabe qué columnas pide.
export type Row = Record<string, any>

/** Base de datos más reloj. El reloj se reemplaza en las pruebas. */
export class Store {
  readonly db: DatabaseSync
  now: () => Date
  private depth = 0

  constructor(path: string, now: () => Date = () => new Date()) {
    this.db = new DatabaseSync(path)
    this.now = now
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
    this.tx(() => {
      if (!this.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workspaces'")) {
        this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
      }
    })
  }

  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...params) as T[]
  }

  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.db.prepare(sql).get(...params) as T | undefined
  }

  /** Ejecuta una escritura y devuelve el id insertado. */
  run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.db.prepare(sql).run(...params).lastInsertRowid)
  }

  /** Igual que run, pero devuelve cuántas filas cambiaron. */
  change(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.db.prepare(sql).run(...params).changes)
  }

  /** Todo o nada. IMMEDIATE toma el bloqueo de escritura antes de leer: dos procesos no reservan el mismo envío. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn()
    this.db.exec('BEGIN IMMEDIATE')
    this.depth++
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    } finally {
      this.depth--
    }
  }

  nowIso(): string {
    return this.now().toISOString()
  }

  inMs(ms: number): string {
    return new Date(this.now().getTime() + ms).toISOString()
  }
}
