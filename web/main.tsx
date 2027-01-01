import { StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Boot, State } from '../shared/types.ts'
import { api, ApiError } from './api.ts'
import { Calendar } from './calendar.tsx'
import { Editor } from './editor.tsx'
import { Entry } from './entry.tsx'
import { Ideas } from './ideas.tsx'
import { mood, ShellContext, type Draft } from './lib.ts'
import { Accounts, Settings } from './setup.tsx'
import './styles.css'

const SCREENS = { calendario: 'Calendario', ideas: 'Ideas', cuentas: 'Cuentas', ajustes: 'Ajustes' } as const
type Screen = keyof typeof SCREENS
const fromHash = (): Screen => { const h = location.hash.slice(1); return h in SCREENS ? h as Screen : 'calendario' }

interface Notice { text: string; bad: boolean }

/** Mensaje con el que se vuelve de conectar una red. */
function returning(): Notice | null {
  const query = new URLSearchParams(location.search)
  const failed = query.get('falla')
  const count = query.get('conexion')
  if (!failed && !count) return null
  history.replaceState(null, '', `/${location.hash}`)
  if (failed) return { text: failed, bad: true }
  if (count === 'cancelada') return { text: 'No se conectó ninguna cuenta.', bad: true }
  return { text: count === '1' ? 'Cuenta conectada.' : `${count} cuentas conectadas.`, bad: false }
}

function App() {
  const [boot, setBoot] = useState<Boot | null>(null)
  const [state, setState] = useState<State | null>(null)
  const [screen, setScreen] = useState<Screen>(fromHash)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [notice, setNotice] = useState<Notice | null>(returning)
  const [broken, setBroken] = useState('')
  const hide = useRef(0)

  const say = useCallback((next: Notice) => {
    clearTimeout(hide.current)
    setNotice(next)
    if (!next.bad) hide.current = window.setTimeout(() => setNotice(null), 5000)
  }, [])

  const reload = useCallback(async () => {
    try {
      setState(await api<State>('GET', '/state'))
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { setState(null); setBoot((b) => b && { ...b, user: null }) } else throw error
    }
  }, [])

  const start = useCallback(async () => {
    try {
      const next = await api<Boot>('GET', '/boot')
      if (next.user) await reload()
      setBoot(next)
      setBroken('')
    } catch (error) {
      setBroken((error as Error).message)
    }
  }, [reload])

  useEffect(() => { void start() }, [start])
  useEffect(() => {
    const go = () => setScreen(fromHash())
    addEventListener('hashchange', go)
    return () => removeEventListener('hashchange', go)
  }, [])
  const inside = Boolean(boot?.user)
  useEffect(() => {
    if (!inside) return
    // Un fallo suelto al refrescar no molesta: se vuelve a intentar enseguida.
    const timer = setInterval(() => { if (!document.hidden) void reload().catch(() => {}) }, 15_000)
    return () => clearInterval(timer)
  }, [inside, reload])

  const act = useCallback(async (work: () => Promise<unknown>, done?: string) => {
    try {
      await work()
      await reload()
      if (done) say({ text: done, bad: false })
      return true
    } catch (error) {
      say({ text: (error as Error).message, bad: true })
      return false
    }
  }, [reload, say])

  if (broken) return <main className="lone"><p>{broken}</p><button className="main" onClick={() => void start()}>Reintentar</button></main>
  if (!boot) return <main className="lone" aria-busy="true"><p>Cargando…</p></main>
  if (!boot.user || !state) return <Entry boot={boot} onEnter={start} />

  const attention = state.posts.filter((p) => mood(p) === 'failed' || mood(p) === 'review').length
  return (
    <ShellContext value={{ boot, state, reload, act, edit: setDraft }}>
      <header className="bar">
        <a className="brand" href="#calendario">Cadencia</a>
        <nav aria-label="Secciones">
          {(Object.keys(SCREENS) as Screen[]).map((key) => (
            <a key={key} href={`#${key}`} aria-current={screen === key ? 'page' : undefined}>
              {SCREENS[key]}{key === 'calendario' && attention > 0 && <span className="count" title="Para revisar">{attention}</span>}
            </a>
          ))}
        </nav>
        <button className="main" onClick={() => setDraft({ post: null })}>Nuevo posteo</button>
      </header>
      {boot.demo && <p className="demo">Demo con una marca inventada. Podés probar todo: los envíos son simulados y el espacio se borra mañana.</p>}
      <main className="page">
        {screen === 'calendario' && <Calendar />}
        {screen === 'ideas' && <Ideas />}
        {screen === 'cuentas' && <Accounts />}
        {screen === 'ajustes' && <Settings onLeave={() => void act(async () => { await api('POST', '/logout'); await start() })} />}
      </main>
      {draft && <Editor key={`${draft.post?.id ?? 'nuevo'}`} draft={draft} onClose={() => setDraft(null)} />}
      <div className="notices" aria-live="polite">
        {notice && <div className={notice.bad ? 'notice bad' : 'notice'}><span>{notice.text}</span><button onClick={() => setNotice(null)} aria-label="Cerrar aviso">×</button></div>}
      </div>
    </ShellContext>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
