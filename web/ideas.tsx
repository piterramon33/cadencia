import { useState, type CSSProperties, type FormEvent } from 'react'
import type { Post } from '../shared/types.ts'
import { api } from './api.ts'
import { heading, pillarOf, useShell } from './lib.ts'

export function Ideas() {
  const { state, act, boot } = useShell()
  const [text, setText] = useState('')
  const [pillar, setPillar] = useState('')
  const [result, setResult] = useState<{ scheduled: number; skipped: { title: string; reason: string }[] } | null>(null)
  const ideas = state.posts.filter((p) => p.status === 'idea')
  const ready = state.posts.filter((p) => p.status === 'draft')

  async function add(event: FormEvent) {
    event.preventDefault()
    const title = text.trim()
    if (!title) return
    const saved = await act(() => api('POST', '/posts', {
      title, body: '', pillarId: pillar ? Number(pillar) : null, status: 'idea', scheduledAt: null, mediaIds: [], targets: [],
    }))
    if (saved) setText('')
  }

  return (
    <>
      <div className="head"><h1>Ideas</h1></div>
      <form className="quick" onSubmit={(e) => void add(e)}>
        <label className="grow">Anotá una idea<input value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder="Lo que se te ocurra, en una línea" /></label>
        <label>Tema
          <select value={pillar} onChange={(e) => setPillar(e.target.value)}>
            <option value="">Sin tema</option>
            {state.pillars.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <button disabled={!text.trim()}>Guardar idea</button>
      </form>
      {boot.ai && <Suggest />}

      <div className="boards">
        <section>
          <h2>Por desarrollar <small>{ideas.length}</small></h2>
          {ideas.length === 0 && <p className="rest">No hay ideas guardadas. Anotá la primera acá arriba.</p>}
          {ideas.map((p) => <Row key={p.id} post={p} />)}
        </section>
        <section>
          <h2>Listos para programar <small>{ready.length}</small></h2>
          {ready.length > 0 ? (
            <div className="fill">
              <p>Cada posteo va al próximo hueco libre de su tema.</p>
              <button className="main" onClick={() => void act(async () => setResult(await api('POST', '/slots/fill')))}>Repartir en la semana</button>
            </div>
          ) : <p className="rest">Cuando un posteo tenga texto y cuentas, guardalo como listo y aparece acá.</p>}
          {result && (
            <div className="result" role="status">
              <p>{result.scheduled === 0 ? 'No se programó ninguno.' : result.scheduled === 1 ? 'Se programó 1 posteo.' : `Se programaron ${result.scheduled} posteos.`} {result.scheduled > 0 && <a href="#calendario">Ver el calendario</a>}</p>
              {result.skipped.map((s, i) => <p key={i}><strong>{s.title}:</strong> {s.reason}</p>)}
            </div>
          )}
          {ready.map((p) => <Row key={p.id} post={p} />)}
        </section>
      </div>
    </>
  )
}

function Row({ post }: { post: Post }) {
  const { state, edit } = useShell()
  const pillar = pillarOf(state, post.pillarId)
  return (
    <button className="idea" style={{ '--tint': pillar?.color ?? '#8b9098' } as CSSProperties} onClick={() => edit({ post })}>
      <strong>{heading(post)}</strong>
      {post.title && post.body && <span>{post.body.slice(0, 140)}</span>}
      <small>{pillar?.name ?? 'Sin tema'}</small>
    </button>
  )
}

function Suggest() {
  const { act, state } = useShell()
  const [request, setRequest] = useState('')
  const [busy, setBusy] = useState(false)
  async function ask(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    await act(() => api('POST', '/ai/ideas', { request }), 'Hay ideas nuevas en la lista.')
    setBusy(false)
  }
  return (
    <form className="quick" onSubmit={(e) => void ask(e)}>
      <label className="grow">Pedile ideas a Claude<input value={request} onChange={(e) => setRequest(e.target.value)} maxLength={1000} placeholder="Opcional: una fecha, un lanzamiento, una pregunta que te hacen seguido" /></label>
      <button disabled={busy}>{busy ? 'Pensando…' : 'Proponer 6 ideas'}</button>
      {!state.workspace.brief && <p className="hint">Para que acierte más, contale a quién le hablás en <a href="#ajustes">Ajustes</a>.</p>}
    </form>
  )
}
