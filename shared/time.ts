// Los instantes se guardan en UTC. Los horarios semanales son hora de pared en la zona del espacio.

const formatters = new Map<string, Intl.DateTimeFormat>()

function parts(date: Date, zone: string): Record<string, string> {
  let format = formatters.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
    formatters.set(zone, format)
  }
  return Object.fromEntries(format.formatToParts(date).map((p) => [p.type, p.value]))
}

export function isZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** Instante UTC -> día y hora locales. */
export function toLocal(iso: string, zone: string): { day: string; time: string } {
  const p = parts(new Date(iso), zone)
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }
}

function offsetMs(at: number, zone: string): number {
  const p = parts(new Date(at), zone)
  const wall = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!)
  return wall - Math.floor(at / 1000) * 1000
}

/** Día y hora locales -> instante UTC. Una hora que no existe por cambio de horario pasa a la siguiente válida. */
export function toUtc(day: string, time: string, zone: string): string {
  const wall = Date.parse(`${day}T${time}:00Z`)
  const first = wall - offsetMs(wall, zone)
  const second = wall - offsetMs(first, zone)
  const matches = (at: number) => { const l = toLocal(new Date(at).toISOString(), zone); return l.day === day && l.time === time }
  return new Date(matches(first) ? first : matches(second) ? second : Math.max(first, second)).toISOString()
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** 0 = lunes ... 6 = domingo. */
export function weekday(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7
}

export const monday = (day: string) => addDays(day, -weekday(day))
