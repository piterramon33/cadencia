import { RuleError } from './db.ts'

/** Lee un cuerpo JSON sin confiar en nada de lo que trae. */
export class Input {
  private readonly data: Record<string, unknown>

  constructor(data: unknown) {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new RuleError('Los datos enviados no tienen el formato esperado.', 400)
    this.data = data as Record<string, unknown>
  }

  text(key: string, label: string, max: number, min = 1): string {
    const value = this.data[key]
    if (typeof value !== 'string') throw new RuleError(`Falta ${label}.`, 400)
    const clean = value.trim()
    if (clean.length < min) throw new RuleError(min > 1 ? `Para ${label} hacen falta al menos ${min} caracteres.` : `Falta ${label}.`, 400)
    if (clean.length > max) throw new RuleError(`Es demasiado largo: ${label}.`, 400)
    return clean
  }

  optionalText(key: string, label: string, max: number): string {
    return this.data[key] === undefined || this.data[key] === null ? '' : this.text(key, label, max, 0)
  }

  /** Texto que puede ser null, por ejemplo una variante que no se usa. */
  nullableText(key: string, label: string, max: number): string | null {
    return this.data[key] === null || this.data[key] === undefined ? null : this.text(key, label, max, 0)
  }

  oneOf<T extends string>(key: string, label: string, options: readonly T[]): T {
    const value = this.data[key]
    if (!options.includes(value as T)) throw new RuleError(`No es válido: ${label}.`, 400)
    return value as T
  }

  int(key: string, label: string, min: number, max: number): number {
    const value = this.data[key]
    if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) throw new RuleError(`No es válido: ${label}.`, 400)
    return value as number
  }

  id(key: string, label: string): number {
    return this.int(key, label, 1, Number.MAX_SAFE_INTEGER)
  }

  optionalId(key: string, label: string): number | null {
    return this.data[key] === null || this.data[key] === undefined ? null : this.id(key, label)
  }

  instant(key: string, label: string): string | null {
    const value = this.data[key]
    if (value === null || value === undefined) return null
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value) || Number.isNaN(Date.parse(value))) throw new RuleError(`No es válido: ${label}.`, 400)
    return new Date(value).toISOString()
  }

  flag(key: string): boolean {
    return this.data[key] === true
  }

  list(key: string, label: string, max: number): unknown[] {
    const value = this.data[key]
    if (!Array.isArray(value) || value.length > max) throw new RuleError(`No es válido: ${label}.`, 400)
    return value
  }

  items(key: string, label: string, max: number): Input[] {
    return this.list(key, label, max).map((item) => new Input(item))
  }
}
