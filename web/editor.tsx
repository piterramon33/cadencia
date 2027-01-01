import { useEffect, useRef, useState } from 'react'
import { check, LIMITS, textLength } from '../shared/rules.ts'
import { toLocal, toUtc } from '../shared/time.ts'
import { NETWORKS, type Format, type Media, type PostStatus } from '../shared/types.ts'
import { api, upload } from './api.ts'
import { mood, MOODS, useShell, when, type Draft } from './lib.ts'

interface Choice { format: Format; body: string | null }
const FORMATS: Record<Format, string> = { feed: 'Publicación', reel: 'Reel', story: 'Historia' }

export function Editor({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { state, act, boot } = useShell()
  const zone = state.workspace.timezone
  const { post } = draft
  const dialog = useRef<HTMLDialogElement>(null)
  const startAt = post?.scheduledAt ?? draft.at ?? null
  const local = startAt ? toLocal(startAt, zone) : null

  const [title, setTitle] = useState(post?.title ?? '')
  const [body, setBody] = useState(post?.body ?? '')
  const [pillarId, setPillarId] = useState<number | null>(post ? post.pillarId : draft.pillarId ?? null)
  const [media, setMedia] = useState<Media[]>(post?.media ?? [])
  const [day, setDay] = useState(local?.day ?? '')
  const [time, setTime] = useState(local?.time ?? '')
  const [choices, setChoices] = useState<Map<number, Choice>>(() => new Map(
    post && (post.targets.length > 0 || post.status !== 'idea')
      ? post.targets.map((t) => [t.accountId, { format: t.format, body: t.body }])
      : state.accounts.filter((a) => a.status === 'ok').map((a) => [a.id, { format: 'feed', body: null }]),
  ))
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState('')
  const [dirty, setDirty] = useState(false)

  useEffect(() => { dialog.current?.showModal() }, [])
  const touch = <T,>(set: (value: T) => void) => (value: T) => { set(value); setDirty(true) }
  const close = () => { if (!dirty || confirm('Hay cambios sin guardar. ¿Cerrar igual?')) onClose() }

  const status = post ? mood(post) : null
  const published = new Set(post?.targets.filter((t) => t.status === 'published').map((t) => t.accountId))
  const locked = status === 'publishing' || status === 'review' || status === 'published'
  const accounts = state.accounts.filter((a) => a.status !== 'disconnected' || choices.has(a.id))
  const checks = accounts.filter((a) => choices.has(a.id) && !published.has(a.id)).map((account) => {
    const choice = choices.get(account.id)!
    return { account, ...check(account.network, choice.format, choice.body ?? body, media) }
  })
  const errors = checks.flatMap((c) => c.errors.map((text) => ({ text, who: NETWORKS[c.account.network].name })))
  const warnings = checks.flatMap((c) => c.warnings.map((text) => ({ text, who: NETWORKS[c.account.network].name })))
  const at = day && time ? toUtc(day, time, zone) : null
  const library = [...new Map(state.posts.flatMap((p) => p.media).map((m) => [m.id, m])).values()].filter((m) => !media.some((x) => x.id === m.id)).slice(0, 12)

  const choose = (id: number, next: Choice | null) => {
    setDirty(true)
    setChoices((old) => { const copy = new Map(old); if (next) copy.set(id, next); else copy.delete(id); return copy })
  }

  async function save(next: PostStatus, scheduledAt: string | null, done: string, now = false) {
    setBusy('save')
    setProblem('')
    try {
      const input = { title, body, pillarId, status: next, scheduledAt, publishNow: now, mediaIds: media.map((m) => m.id), targets: [...choices].map(([accountId, c]) => ({ accountId, ...c })) }
      await api(post ? 'PUT' : 'POST', post ? `/posts/${post.id}` : '/posts', input)
      if (now) await api('POST', '/publish-due')
      await act(async () => {}, done)
      onClose()
    } catch (error) {
      setProblem((error as Error).message)
      setBusy('')
    }
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length) return
    setBusy('upload')
    setProblem('')
    try {
      for (const file of files) {
        const item = await upload(file)
        setMedia((old) => [...old, item])
        setDirty(true)
      }
    } catch (error) {
      setProblem((error as Error).message)
    }
    setBusy('')
  }

  async function nextHole() {
    const open = await api<{ at: string; pillarId: number | null }[]>('GET', '/slots/open').catch(() => [])
    const hole = open.find((s) => s.pillarId === pillarId) ?? open.find((s) => s.pillarId === null) ?? (pillarId === null ? open[0] : undefined)
    if (!hole) { setProblem('No quedan huecos para ese tema. Sumá horarios en Ajustes o elegí la fecha a mano.'); return }
    const l = toLocal(hole.at, zone)
    setDay(l.day)
    setTime(l.time)
    setDirty(true)
  }

  async function adapt(id: number) {
    const account = accounts.find((a) => a.id === id)!
    setBusy(`adapt-${id}`)
    setProblem('')
    try {
      const { text } = await api<{ text: string }>('POST', '/ai/adapt', { network: account.network, text: body })
      choose(id, { ...choices.get(id)!, body: text })
    } catch (error) {
      setProblem((error as Error).message)
    }
    setBusy('')
  }

  const move = (index: number, by: number) => {
    setDirty(true)
    setMedia((old) => { const copy = [...old]; const [item] = copy.splice(index, 1); copy.splice(index + by, 0, item!); return copy })
  }

  return (
    <dialog ref={dialog} className="editor" aria-labelledby="editor-title" onCancel={(e) => { e.preventDefault(); close() }}>
      <header>
        <h1 id="editor-title">{post ? MOODS[status!] : 'Nuevo posteo'}</h1>
        <button onClick={close} aria-label="Cerrar">×</button>
      </header>

      <fieldset className="fields" disabled={locked}>
        <div className="two">
          <label>Idea o título interno<input value={title} onChange={(e) => touch(setTitle)(e.target.value)} maxLength={200} /></label>
          <label>Tema
            <select value={pillarId ?? ''} onChange={(e) => touch(setPillarId)(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Sin tema</option>
              {state.pillars.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        </div>
        <label>Texto<textarea rows={7} value={body} onChange={(e) => touch(setBody)(e.target.value)} /></label>

        <div className="files" role="group" aria-label="Fotos y video">
          {media.map((m, i) => (
            <figure key={m.id}>
              {m.mime.startsWith('video/') ? <video src={`${m.url}#t=0.1`} preload="metadata" muted /> : <img src={m.url} alt={`Archivo ${i + 1}`} />}
              <figcaption>
                <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Mover archivo ${i + 1} antes`}>←</button>
                <button type="button" onClick={() => touch(setMedia)(media.filter((x) => x.id !== m.id))} aria-label={`Quitar archivo ${i + 1}`}>×</button>
                <button type="button" disabled={i === media.length - 1} onClick={() => move(i, 1)} aria-label={`Mover archivo ${i + 1} después`}>→</button>
              </figcaption>
            </figure>
          ))}
          {boot.uploads && (
            <label className="add">{busy === 'upload' ? 'Subiendo…' : 'Agregar fotos o video'}
              <input type="file" accept="image/*,video/mp4" multiple disabled={busy !== ''} onChange={(e) => { void addFiles(e.target.files).then(() => { e.target.value = '' }) }} />
            </label>
          )}
        </div>
        {library.length > 0 && !locked && (
          <details className="library" open={!boot.uploads && media.length === 0}>
            <summary>Usar una imagen ya cargada</summary>
            <div>{library.map((m, i) => (
              <button type="button" key={m.id} onClick={() => touch(setMedia)([...media, m])} aria-label={`Agregar archivo guardado ${i + 1}`}>
                {m.mime.startsWith('video/') ? <video src={`${m.url}#t=0.1`} preload="metadata" muted /> : <img src={m.url} alt="" loading="lazy" />}
              </button>
            ))}</div>
          </details>
        )}

        <div className="accounts" role="group" aria-label="Dónde se publica">
          <h2>Dónde se publica</h2>
          {accounts.length === 0 && <p className="rest">Todavía no hay cuentas. <a href="#cuentas" onClick={onClose}>Conectá la primera</a>; mientras tanto podés guardar ideas.</p>}
          {accounts.map((a) => {
            const choice = choices.get(a.id)
            const sent = post?.targets.find((t) => t.accountId === a.id)
            const text = choice?.body ?? body
            const size = textLength(a.network, text)
            return (
              <div key={a.id} className={choice ? 'account on' : 'account'}>
                <div className="line">
                  <label className="tick"><input type="checkbox" checked={Boolean(choice)} disabled={published.has(a.id)} onChange={(e) => choose(a.id, e.target.checked ? { format: 'feed', body: null } : null)} />
                    <b>{NETWORKS[a.network].name}</b> {a.handle}</label>
                  {choice && a.network === 'instagram' && (
                    <select aria-label="Formato en Instagram" value={choice.format} disabled={published.has(a.id)} onChange={(e) => choose(a.id, { ...choice, format: e.target.value as Format })}>
                      {Object.entries(FORMATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  )}
                  {choice && <span className={size > LIMITS[a.network] ? 'size over' : 'size'}>{size} / {LIMITS[a.network]}</span>}
                </div>
                {sent?.status === 'published' && <p className="sent">Salió{sent.publishedAt ? ` ${when(sent.publishedAt, zone)}` : ''}. {sent.permalink && <a href={sent.permalink} target="_blank" rel="noreferrer">Ver publicación</a>}</p>}
                {sent?.error && sent.status !== 'published' && <p className="problem">{sent.error}</p>}
                {choice && !published.has(a.id) && (choice.body === null ? (
                  <div className="group">
                    <button type="button" className="link" onClick={() => choose(a.id, { ...choice, body })}>Escribir otro texto para esta cuenta</button>
                    {boot.ai && body.trim() && <button type="button" className="link" disabled={busy !== ''} onClick={() => void adapt(a.id)}>{busy === `adapt-${a.id}` ? 'Adaptando…' : 'Adaptar con Claude'}</button>}
                  </div>
                ) : (
                  <>
                    <textarea rows={4} aria-label={`Texto para ${NETWORKS[a.network].name} ${a.handle}`} value={choice.body} onChange={(e) => choose(a.id, { ...choice, body: e.target.value })} />
                    <button type="button" className="link" onClick={() => choose(a.id, { ...choice, body: null })}>Volver al texto general</button>
                  </>
                ))}
              </div>
            )
          })}
        </div>

        <div className="two date">
          <label>Día<input type="date" value={day} onChange={(e) => touch(setDay)(e.target.value)} /></label>
          <label>Hora<input type="time" value={time} onChange={(e) => touch(setTime)(e.target.value)} /></label>
          <button type="button" onClick={() => void nextHole()}>Próximo hueco libre</button>
        </div>
      </fieldset>

      <footer>
        {status === 'review' && <p className="problem">Antes de cambiarlo, indicá en el calendario si este posteo salió.</p>}
        {!locked && (dirty || post) && choices.size > 0 && (errors.length > 0 || warnings.length > 0) && (
          <ul className="checks">
            {errors.map((e, i) => <li key={`e${i}`} className="bad"><b>{e.who}:</b> {e.text}</li>)}
            {warnings.map((e, i) => <li key={`w${i}`}><b>{e.who}:</b> {e.text}</li>)}
          </ul>
        )}
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div className="group">
          {post && status !== 'publishing' && (
            <button className="danger" disabled={busy !== ''} onClick={() => {
              if (confirm(status === 'published' ? '¿Borrar este posteo de Cadencia? En las redes sigue publicado.' : '¿Borrar este posteo?')) void act(() => api('DELETE', `/posts/${post.id}`), 'Posteo borrado.').then((ok) => ok && onClose())
            }}>Borrar</button>
          )}
          <span className="grow" />
          {!locked && (
            <>
              {published.size === 0 && <button disabled={busy !== ''} onClick={() => void save('idea', null, 'Idea guardada.')}>Guardar idea</button>}
              {published.size === 0 && <button disabled={busy !== ''} onClick={() => void save('draft', null, 'Guardado en Listos para programar.')}>Guardar como listo</button>}
              <button disabled={busy !== '' || errors.length > 0 || choices.size === 0} onClick={() => { if (confirm(`¿Publicar ahora en ${checks.length === 1 ? 'una cuenta' : `${checks.length} cuentas`}?`)) void save('scheduled', null, 'Enviado. Mirá el resultado en el calendario.', true) }}>Publicar ahora</button>
              <button className="main" disabled={busy !== '' || errors.length > 0 || choices.size === 0 || !at} onClick={() => void save('scheduled', at, `Programado para ${when(at!, zone)}.`)}>Programar</button>
            </>
          )}
        </div>
      </footer>
    </dialog>
  )
}
