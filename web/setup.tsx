import { useState } from 'react'
import { NETWORKS, type Account } from '../shared/types.ts'
import { api } from './api.ts'
import { DAYS, useShell } from './lib.ts'

const STATUS: Record<Account['status'], string> = { ok: 'Conectada', reconnect: 'Hay que reconectarla', disconnected: 'Desconectada' }

export function Accounts() {
  const { state, boot, act } = useShell()
  const options = [
    { key: 'meta', name: 'Facebook e Instagram', ready: boot.configured.meta, text: 'Conecta tus páginas de Facebook y las cuentas profesionales de Instagram vinculadas a ellas. Un perfil personal no permite publicar desde otra app.' },
    { key: 'x', name: 'X', ready: boot.configured.x, text: 'Conecta la cuenta con la que tengas abierta la sesión en X. Cada posteo consume crédito de tu cuenta de desarrollador.' },
  ]
  return (
    <>
      <div className="head"><h1>Cuentas</h1></div>
      <ul className="rows">
        {state.accounts.map((a) => (
          <li key={a.id} className={a.status}>
            <abbr title={NETWORKS[a.network].name}>{NETWORKS[a.network].short}</abbr>
            <div><strong>{a.name}</strong><span>{a.handle}</span></div>
            <span className="state">{STATUS[a.status]}</span>
            {a.status !== 'disconnected' && !boot.demo && (
              <button onClick={() => { if (confirm(`¿Desconectar ${a.name}? Lo programado en esta cuenta no va a salir.`)) void act(() => api('DELETE', `/accounts/${a.id}`), 'Cuenta desconectada.') }}>Desconectar</button>
            )}
          </li>
        ))}
      </ul>
      {state.accounts.length === 0 && <p className="rest">Todavía no conectaste ninguna cuenta.</p>}
      {boot.demo ? <p className="rest">En la demo las cuentas son inventadas y no se pueden conectar otras.</p> : (
        <section className="connect">
          {options.map((o) => (
            <article key={o.key}>
              <h2>{o.name}</h2>
              <p>{o.text}</p>
              {o.ready ? <a className="button main" href={`/api/connect/${o.key}`}>Conectar {o.name}</a>
                : <p className="problem">Falta cargar las claves de esta red en el servidor. Los pasos están en docs/redes.md.</p>}
            </article>
          ))}
        </section>
      )}
    </>
  )
}

export function Settings({ onLeave }: { onLeave: () => void }) {
  const { state, boot, act } = useShell()
  const [form, setForm] = useState(state.workspace)
  return (
    <>
      <div className="head"><h1>Ajustes</h1>{!boot.demo && <button onClick={onLeave}>Cerrar sesión</button>}</div>
      <form className="settings" onSubmit={(e) => { e.preventDefault(); void act(() => api('PUT', '/settings', form), 'Ajustes guardados.') }}>
        <h2>Tu marca</h2>
        <div className="two">
          <label>Nombre<input value={form.name} required maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Zona horaria
            <select value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
              {[...new Set([form.timezone, ...Intl.supportedValuesOf('timeZone')])].map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}
            </select>
          </label>
        </div>
        <label>A quién le hablás y cómo<textarea rows={4} maxLength={3000} value={form.brief} onChange={(e) => setForm({ ...form, brief: e.target.value })} placeholder="Qué hacés, para quién, y qué tono usás" /></label>
        <button className="main">Guardar</button>
      </form>
      <Plan />
    </>
  )
}

const COLORS = ['#d9402b', '#e39a0b', '#1f7a6c', '#3567b8', '#8a4a9e', '#6b7a2a', '#b85c8a', '#4a5560']

function Plan() {
  const { state, act } = useShell()
  const [pillars, setPillars] = useState<{ id: number | null; name: string; color: string }[]>(state.pillars)
  const [slots, setSlots] = useState(() => state.slots.map((s) => ({ weekday: s.weekday, time: s.time, pillar: state.pillars.findIndex((p) => p.id === s.pillarId) })))
  const [day, setDay] = useState(0)
  const [time, setTime] = useState('12:30')
  const [pillar, setPillar] = useState(0)
  const taken = slots.some((s) => s.weekday === day && s.time === time)

  return (
    <form className="settings" onSubmit={(e) => {
      e.preventDefault()
      void act(async () => {
        await api('PUT', '/plan', { pillars, slots })
        // Los temas nuevos reciben su identificador en el servidor.
        const fresh = await api('GET', '/state')
        setPillars(fresh.pillars)
      }, 'Semana guardada.')
    }}>
      <h2>Tus temas</h2>
      <p>De qué hablás. Repartirlos evita repetir siempre lo mismo.</p>
      {pillars.map((p, i) => (
        <div key={i} className="topic">
          <input type="color" aria-label={`Color de ${p.name || 'tema nuevo'}`} value={p.color} onChange={(e) => setPillars(pillars.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} />
          <input aria-label="Nombre del tema" value={p.name} required maxLength={40} onChange={(e) => setPillars(pillars.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <button type="button" onClick={() => {
            setPillars(pillars.filter((_, j) => j !== i))
            setSlots(slots.map((s) => ({ ...s, pillar: s.pillar === i ? -1 : s.pillar > i ? s.pillar - 1 : s.pillar })))
            setPillar(0)
          }} aria-label={`Quitar ${p.name || 'tema nuevo'}`}>×</button>
        </div>
      ))}
      {pillars.length < 8 && <button type="button" onClick={() => setPillars([...pillars, { id: null, name: '', color: COLORS[pillars.length]! }])}>Agregar tema</button>}

      <h2>Tu semana</h2>
      <p>Los horarios fijos en los que querés publicar. Cada uno aparece como un hueco en el calendario.</p>
      <ol className="plan">
        {DAYS.map((name, d) => (
          <li key={name}>
            <h3>{name}</h3>
            {slots.map((s, i) => ({ ...s, i })).filter((s) => s.weekday === d).sort((a, b) => a.time.localeCompare(b.time)).map((s) => (
              <span key={s.i} className="chip" style={{ borderColor: pillars[s.pillar]?.color ?? '#8b9098' }}>
                {s.time} {pillars[s.pillar]?.name ?? 'Libre'}
                <button type="button" onClick={() => setSlots(slots.filter((_, j) => j !== s.i))} aria-label={`Quitar ${name} ${s.time}`}>×</button>
              </span>
            ))}
          </li>
        ))}
      </ol>
      <div className="quick">
        <label>Día<select value={day} onChange={(e) => setDay(Number(e.target.value))}>{DAYS.map((n, i) => <option key={n} value={i}>{n}</option>)}</select></label>
        <label>Hora<input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
        <label>Tema<select value={pillar} onChange={(e) => setPillar(Number(e.target.value))}>{pillars.map((p, i) => <option key={i} value={i}>{p.name || 'Tema nuevo'}</option>)}<option value={-1}>Libre</option></select></label>
        <button type="button" disabled={!time || taken} onClick={() => setSlots([...slots, { weekday: day, time, pillar: Math.min(pillar, pillars.length - 1) }])}>{taken ? 'Ya está' : 'Agregar horario'}</button>
      </div>
      <button className="main">Guardar temas y semana</button>
    </form>
  )
}
