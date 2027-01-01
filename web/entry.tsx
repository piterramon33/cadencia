import { useState, type FormEvent } from 'react'
import type { Boot } from '../shared/types.ts'
import { api } from './api.ts'

const STEPS = ['#d9402b', '', '#e39a0b', '', '#1f7a6c', '', '', '#d9402b', '', '#1f7a6c', '#e39a0b', '', '', '#d9402b']

export function Entry({ boot, onEnter }: { boot: Boot; onEnter: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function go(path: string, body: unknown = {}) {
    setBusy(true)
    setError('')
    try {
      await api('POST', path, body)
      await onEnter()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const submit = (path: string) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void go(path, Object.fromEntries(new FormData(event.currentTarget)))
  }

  return (
    <main className="entry">
      <section className="poster">
        <p className="brand">Cadencia</p>
        <h1>Publicar seguido es cuestión de ritmo.</h1>
        <p>Juntá tus ideas, repartilas en la semana y dejá que salgan solas en Instagram, Facebook y X.</p>
        <div className="steps" aria-hidden="true">{STEPS.map((color, i) => <i key={i} style={color ? { background: color } : undefined} />)}</div>
      </section>
      <section className="door">
        {boot.demo ? (
          <>
            <h2>Probala con una marca inventada</h2>
            <p>Entrás a un espacio propio con posteos de ejemplo. No hace falta registrarse y nada se publica de verdad.</p>
            <button className="main big" disabled={busy} onClick={() => void go('/demo')}>{busy ? 'Preparando…' : 'Entrar a la demo'}</button>
          </>
        ) : boot.needsSetup ? (
          <form onSubmit={submit('/setup')}>
            <h2>Creá la cuenta principal</h2>
            <label>Tu nombre o marca<input name="name" required maxLength={80} autoComplete="name" /></label>
            <label>Correo<input name="email" type="email" required autoComplete="username" /></label>
            <label>Contraseña<input name="password" type="password" required minLength={10} autoComplete="new-password" /><small>Al menos 10 caracteres.</small></label>
            <label>Código de instalación<input name="code" autoComplete="off" /><small>Es el que se cargó en el servidor. En tu computadora, dejalo vacío.</small></label>
            <button className="main big" disabled={busy}>Crear cuenta</button>
          </form>
        ) : (
          <form onSubmit={submit('/login')}>
            <h2>Ingresá</h2>
            <label>Correo<input name="email" type="email" required autoComplete="username" /></label>
            <label>Contraseña<input name="password" type="password" required autoComplete="current-password" /></label>
            <button className="main big" disabled={busy}>Ingresar</button>
          </form>
        )}
        {error && <p className="problem" role="alert">{error}</p>}
        <p><small><a href="/privacidad">Privacidad</a></small></p>
      </section>
    </main>
  )
}
