import { useState, type CSSProperties, type DragEvent } from 'react'
import { addDays, monday, toLocal, toUtc } from '../shared/time.ts'
import { NETWORKS, type Post } from '../shared/types.ts'
import { api } from './api.ts'
import { accountOf, dayNumber, DAYS, heading, holes, mood, MOODS, pillarOf, useShell, weekTitle, when, type Hole } from './lib.ts'

const tint = (color: string | undefined) => ({ '--tint': color ?? '#8b9098' }) as CSSProperties

export function Calendar() {
  const { state, edit, act } = useShell()
  const zone = state.workspace.timezone
  const today = toLocal(new Date().toISOString(), zone).day
  const [start, setStart] = useState(() => monday(today))
  const [over, setOver] = useState('')

  const days = DAYS.map((name, i) => ({ name, day: addDays(start, i) }))
  const placed = state.posts.filter((p) => p.status === 'scheduled' && p.scheduledAt)
    .map((post) => ({ post, ...toLocal(post.scheduledAt!, zone) }))
  const free = holes(state, start)
  const trouble = state.posts.filter((p) => mood(p) === 'review' || mood(p) === 'failed')

  const drop = (key: string, at: (post: Post) => string) => ({
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('text/cadencia')) { e.preventDefault(); e.stopPropagation(); setOver(key) } },
    onDragLeave: () => setOver(''),
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setOver('')
      const post = state.posts.find((p) => p.id === Number(e.dataTransfer.getData('text/cadencia')))
      if (post && at(post) !== post.scheduledAt) void act(() => api('POST', `/posts/${post.id}/move`, { scheduledAt: at(post) }), 'Posteo movido.')
    },
  })

  return (
    <>
      <div className="head">
        <h1>{weekTitle(start)}</h1>
        <div className="group">
          <button onClick={() => setStart(addDays(start, -7))} aria-label="Semana anterior">←</button>
          <button onClick={() => setStart(monday(today))} disabled={start === monday(today)}>Esta semana</button>
          <button onClick={() => setStart(addDays(start, 7))} aria-label="Semana siguiente">→</button>
        </div>
      </div>

      {trouble.length > 0 && <Trouble posts={trouble} />}
      <Rhythm start={start} today={today} />

      <ol className="week">
        {days.map(({ name, day }) => {
          const items = [
            ...placed.filter((p) => p.day === day).map((p) => ({ time: p.time, post: p.post, hole: null as Hole | null })),
            ...free.filter((h) => h.day === day).map((h) => ({ time: h.time, post: null, hole: h as Hole | null })),
          ].sort((a, b) => a.time.localeCompare(b.time))
          return (
            <li key={day} className={`day${day === today ? ' today' : ''}${day < today ? ' past' : ''}${over === day ? ' over' : ''}`}
              {...drop(day, (post) => toUtc(day, toLocal(post.scheduledAt!, zone).time, zone))}>
              <h2><span>{name}</span> <b>{dayNumber(day)}</b></h2>
              {items.map(({ time, post, hole }) => post ? <Card key={post.id} post={post} time={time} /> : (
                <button key={hole!.at} className={`hole${over === hole!.at ? ' over' : ''}`} style={tint(pillarOf(state, hole!.pillarId)?.color)}
                  onClick={() => edit({ post: null, at: hole!.at, pillarId: hole!.pillarId })} {...drop(hole!.at, () => hole!.at)}>
                  <time>{time}</time><span>{pillarOf(state, hole!.pillarId)?.name ?? 'Libre'}</span>
                </button>
              ))}
              {items.length === 0 && <p className="rest">Sin publicaciones</p>}
            </li>
          )
        })}
      </ol>
    </>
  )
}

/** La semana como un secuenciador: cada paso es un horario, lleno si ya tiene posteo. */
function Rhythm({ start, today }: { start: string; today: string }) {
  const { state } = useShell()
  const zone = state.workspace.timezone
  const end = addDays(start, 7)
  const posts = state.posts.filter((p) => p.scheduledAt).map((post) => ({ post, ...toLocal(post.scheduledAt!, zone) })).filter((p) => p.day >= start && p.day < end)
  const free = holes(state, start)
  const steps = [
    ...posts.map((p) => ({ key: `${p.day}T${p.time}-${p.post.id}`, day: p.day, color: pillarOf(state, p.post.pillarId)?.color, full: true })),
    ...free.map((h) => ({ key: `${h.day}T${h.time}`, day: h.day, color: pillarOf(state, h.pillarId)?.color, full: false })),
  ].sort((a, b) => a.key.localeCompare(b.key))
  const shares = state.pillars.map((p) => ({ ...p, count: posts.filter((x) => x.post.pillarId === p.id).length }))
  if (steps.length === 0) return null
  return (
    <section className="rhythm" aria-label="Ritmo de la semana">
      <div className="steps" aria-hidden="true">
        {DAYS.map((name, i) => {
          const day = addDays(start, i)
          return (
            <span key={name} className={day === today ? 'beat now' : 'beat'}>
              <small>{name.slice(0, 2)}</small>
              {steps.filter((x) => x.day === day).map((x) => <i key={x.key} className={x.full ? '' : 'empty'} style={tint(x.color)} />)}
            </span>
          )
        })}
      </div>
      <p>
        <strong>{posts.length} {posts.length === 1 ? 'posteo' : 'posteos'}{free.length > 0 ? `, ${free.length} ${free.length === 1 ? 'hueco' : 'huecos'}` : ''}.</strong>{' '}
        {shares.map((p) => <span key={p.id} className="share" style={tint(p.color)}>{p.name} {p.count}</span>)}
      </p>
    </section>
  )
}

function Card({ post, time }: { post: Post; time: string }) {
  const { state, edit } = useShell()
  const now = mood(post)
  const networks = [...new Set(post.targets.map((t) => accountOf(state, t.accountId)?.network))].filter((n) => n !== undefined)
  const cover = post.media[0]
  return (
    <button className={`card ${now}`} style={tint(pillarOf(state, post.pillarId)?.color)} onClick={() => edit({ post })}
      draggable={now === 'scheduled'} onDragStart={(e) => { e.dataTransfer.setData('text/cadencia', String(post.id)); e.dataTransfer.effectAllowed = 'move' }}>
      <span className="line"><time>{time}</time>{networks.map((n) => <abbr key={n} title={NETWORKS[n].name}>{NETWORKS[n].short}</abbr>)}</span>
      {cover && (cover.mime.startsWith('video/') ? <video src={`${cover.url}#t=0.1`} preload="metadata" muted /> : <img src={cover.url} alt="" loading="lazy" draggable={false} />)}
      <span className="title">{heading(post)}</span>
      {now !== 'scheduled' && <span className="mood">{MOODS[now]}</span>}
    </button>
  )
}

function Trouble({ posts }: { posts: Post[] }) {
  const { state, act } = useShell()
  const zone = state.workspace.timezone
  const resolve = (id: number, action: 'retry' | 'published', done: string) =>
    act(async () => { await api('POST', `/targets/${id}/resolve`, { action }); if (action === 'retry') await api('POST', '/publish-due') }, done)
  return (
    <section className="trouble" aria-label="Necesitan tu atención">
      {posts.flatMap((post) => post.targets.filter((t) => t.status === 'review' || t.status === 'failed').map((t) => {
        const account = accountOf(state, t.accountId)
        return (
          <article key={t.id}>
            <div>
              <h2>{heading(post)}</h2>
              <p>{account ? `${NETWORKS[account.network].name}, ${account.handle}` : ''} · {when(post.scheduledAt!, zone)}</p>
              <p>{t.error}{t.status === 'review' && ' Mirá la cuenta y decinos si salió: no lo repetimos para no duplicarlo.'}</p>
            </div>
            <div className="group">
              {t.status === 'review' ? (
                <>
                  <button onClick={() => void resolve(t.id, 'published', 'Marcado como publicado.')}>Sí, salió</button>
                  <button onClick={() => void resolve(t.id, 'retry', 'Se mandó de nuevo.')}>No salió, publicar</button>
                </>
              ) : account?.status === 'reconnect' ? <a className="button" href="#cuentas">Reconectar cuenta</a>
                : <button onClick={() => void resolve(t.id, 'retry', 'Se mandó de nuevo.')}>Publicar ahora</button>}
            </div>
          </article>
        )
      }))}
    </section>
  )
}
