import { createContext, useContext } from 'react'
import { addDays, toLocal, toUtc } from '../shared/time.ts'
import type { Account, Boot, Pillar, Post, State } from '../shared/types.ts'

export const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

export const dayNumber = (day: string) => Number(day.slice(8))
export const monthName = (day: string) => MONTHS[Number(day.slice(5, 7)) - 1]!

export function weekTitle(start: string): string {
  const end = addDays(start, 6)
  return start.slice(0, 7) === end.slice(0, 7)
    ? `${dayNumber(start)} al ${dayNumber(end)} de ${monthName(end)}`
    : `${dayNumber(start)} de ${monthName(start)} al ${dayNumber(end)} de ${monthName(end)}`
}

export function when(iso: string, zone: string): string {
  const { day, time } = toLocal(iso, zone)
  const today = toLocal(new Date().toISOString(), zone).day
  if (day === today) return `hoy a las ${time}`
  if (day === addDays(today, 1)) return `mañana a las ${time}`
  return `${dayNumber(day)} de ${monthName(day)} a las ${time}`
}

export type Mood = 'idea' | 'draft' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'review'
export const MOODS: Record<Mood, string> = {
  idea: 'Idea', draft: 'Listo para programar', scheduled: 'Programado', publishing: 'Publicando', published: 'Publicado', failed: 'No salió', review: 'Para revisar',
}

/** El estado de un posteo es el del envío que más atención necesita. */
export function mood(post: Post): Mood {
  if (post.status !== 'scheduled') return post.status
  const has = (status: string) => post.targets.some((t) => t.status === status)
  if (has('review')) return 'review'
  if (has('failed')) return 'failed'
  if (has('publishing')) return 'publishing'
  return has('pending') ? 'scheduled' : 'published'
}

export const heading = (post: Post) => post.title || post.body.split('\n')[0]!.slice(0, 80) || 'Sin texto'

export interface Hole { at: string; day: string; time: string; pillarId: number | null }

/** Horarios de la semana que siguen libres. */
export function holes(state: State, start: string): Hole[] {
  const taken = new Set(state.posts.filter((p) => p.status === 'scheduled').map((p) => p.scheduledAt))
  const now = new Date().toISOString()
  return state.slots.map((slot) => {
    const day = addDays(start, slot.weekday)
    return { day, time: slot.time, pillarId: slot.pillarId, at: toUtc(day, slot.time, state.workspace.timezone) }
  }).filter((hole) => hole.at > now && !taken.has(hole.at))
}

export interface Draft { post: Post | null; at?: string; pillarId?: number | null }

export interface Shell {
  boot: Boot
  state: State
  reload: () => Promise<void>
  /** Ejecuta una acción, actualiza la pantalla y muestra el resultado o el error. */
  act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>
  edit: (draft: Draft) => void
}
export const ShellContext = createContext<Shell | null>(null)
export const useShell = () => useContext(ShellContext)!

export const pillarOf = (state: State, id: number | null): Pillar | undefined => state.pillars.find((p) => p.id === id)
export const accountOf = (state: State, id: number): Account | undefined => state.accounts.find((a) => a.id === id)
