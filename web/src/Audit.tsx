import { useEffect, useMemo, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faRotateRight, faChevronDown, faFilter, faXmark } from '@fortawesome/free-solid-svg-icons'
import { api } from './model'
import { Empty, SearchBar } from './ui'
import './audit.css'

type EventRow = {
  id: number
  org?: string
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  created: string
  action: string
  actor: string
  object: string
}
type Filters = {
  q: string
  category: string
  actor: string
  from: string
  to: string
}
const emptyFilters: Filters = { q: '', category: '', actor: '', from: '', to: '' }
const categories = [
  ['', 'Все категории'],
  ['security', 'Отказы и нарушения ИБ'],
  ['mandates', 'МЧД и заявки'],
  ['dismissal', 'Увольнения и приказы'],
  ['seals', 'Печати и штампы'],
  ['vpn', 'VPN и сеансы'],
] as const

const stamp = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium' })
const limit = 100

// Each read is itself audited. Only entering the section or pressing an explicit
// action starts a request. Discard local rows when the session or company changes.
export function Audit({ org }: { org: string }) {
  const [rows, setRows] = useState<EventRow[]>([])
  const [busy, setBusy] = useState(true)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<Filters>(emptyFilters)
  const [applied, setApplied] = useState<Filters>(emptyFilters)
  const current = useRef<AbortController | null>(null)

  async function load(before?: number, activeFilters: Filters = applied) {
    if (current.current) {
      if (before != null) return
      current.current.abort()
      current.current = null
    }
    const request = new AbortController()
    current.current = request
    setBusy(true)
    setError('')
    try {
      const qs = new URLSearchParams()
      if (before != null) qs.set('before', String(before))
      if (activeFilters.q.trim()) qs.set('q', activeFilters.q.trim())
      if (activeFilters.category) qs.set('category', activeFilters.category)
      if (activeFilters.actor.trim()) qs.set('actor', activeFilters.actor.trim())
      if (activeFilters.from) qs.set('from', activeFilters.from)
      if (activeFilters.to) qs.set('to', activeFilters.to)
      const query = qs.toString()
      const url = api + 'orgs/' + encodeURIComponent(org) + '/events' + (query ? '?' + query : '')
      const result = await fetch(url, {
        cache: 'no-store',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(6000)]),
      })
      if (!result.ok) throw Error(String(result.status))
      const page: EventRow[] = await result.json()
      if (request.signal.aborted) return
      if (org !== 'all' && page.some((e) => e.org != null && e.org !== org)) throw Error('403')
      setRows((prev) => (before == null ? page : [...prev, ...page]))
      setMore(page.length === limit)
    } catch (e) {
      if (request.signal.aborted) return
      if (e instanceof Error && ['401', '403', '404'].includes(e.message)) {
        setRows([])
        setMore(false)
        setError('Доступ к журналу закрыт. Проверьте учётную запись и выбранную компанию.')
      } else setError('Журнал недоступен. Проверьте подключение и повторите запрос.')
    } finally {
      if (!request.signal.aborted) {
        current.current = null
        setBusy(false)
      }
    }
  }

  useEffect(() => {
    setDraft(emptyFilters)
    setApplied(emptyFilters)
    void load(undefined, emptyFilters)
    return () => {
      current.current?.abort()
      current.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org])

  const actors = useMemo(
    () => Array.from(new Set(rows.map((r) => r.actor).filter(Boolean))).sort(),
    [rows],
  )

  const hasFilters = Boolean(
    draft.q.trim() || draft.category || draft.actor.trim() || draft.from || draft.to ||
    applied.q.trim() || applied.category || applied.actor.trim() || applied.from || applied.to,
  )

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault()
    if ((draft.from && !/^20\d{2}-\d{2}-\d{2}$/.test(draft.from)) || (draft.to && !/^20\d{2}-\d{2}-\d{2}$/.test(draft.to))) {
      setError('Укажите корректную дату (4 цифры в году, например 2026).')
      return
    }
    const next = { ...draft }
    setApplied(next)
    void load(undefined, next)
  }

  const reset = () => {
    setDraft(emptyFilters)
    setApplied(emptyFilters)
    void load(undefined, emptyFilters)
  }

  const visibleRows = useMemo(() => {
    const q = draft.q.trim().toLowerCase()
    const actor = draft.actor.trim().toLowerCase()
    return rows.filter((ev) => {
      if (q && ![String(ev.id), ev.action, ev.actor, ev.object].some((s) => (s || '').toLowerCase().includes(q))) {
        return false
      }
      if (actor && !(ev.actor || '').toLowerCase().includes(actor)) return false
      if (draft.category) {
        const a = (ev.action || '').toLowerCase()
        if (draft.category === 'security' && !/отказ|попытк|утрат/.test(a)) return false
        if (draft.category === 'mandates' && !/мчд|доверен/.test(a)) return false
        if (draft.category === 'dismissal' && !/увольн|приказ|исправлен/.test(a)) return false
        if (draft.category === 'seals' && !/печат|^выдача$|^возврат$|^утрата$/.test(a)) return false
        if (draft.category === 'vpn' && !/vpn|сеанс|ключ/.test(a)) return false
      }
      return true
    })
  }, [rows, draft])

  return (
    <>
      <div className="bar tools">
        <span aria-live="polite">
          {busy ? 'Загружаем события…' : `Показано событий · ${visibleRows.length}`}
        </span>
        <button disabled={busy} onClick={() => void load(undefined, applied)}>
          <FontAwesomeIcon icon={faRotateRight} />
          Обновить
        </button>
      </div>

      <form className="audit-filters" onSubmit={submit} aria-label="Фильтр журнала событий">
        <SearchBar
          value={draft.q}
          onChange={(q) => setDraft((prev) => ({ ...prev, q }))}
          placeholder="Поиск по действию, автору, объекту или № записи…"
          ariaLabel="Поиск по журналу событий"
        />
        <div className="audit-filters-grid">
          <label>
            Категория
            <select
              value={draft.category}
              onChange={(e) => {
                const next = { ...draft, category: e.target.value }
                setDraft(next)
                setApplied(next)
                void load(undefined, next)
              }}
            >
              {categories.map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Автор (логин)
            <input
              type="text"
              list="audit-actors-list"
              placeholder="Любой автор"
              value={draft.actor}
              onChange={(e) => setDraft((prev) => ({ ...prev, actor: e.target.value }))}
            />
            <datalist id="audit-actors-list">
              {actors.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </label>
          <label>
            С даты
            <input
              type="date"
              min="2020-01-01"
              max="2099-12-31"
              value={draft.from}
              onChange={(e) => setDraft((prev) => ({ ...prev, from: e.target.value }))}
            />
          </label>
          <label>
            По дату
            <input
              type="date"
              min="2020-01-01"
              max="2099-12-31"
              value={draft.to}
              onChange={(e) => setDraft((prev) => ({ ...prev, to: e.target.value }))}
            />
          </label>
          <div className="audit-filters-actions">
            {hasFilters && (
              <button type="button" disabled={busy} onClick={reset}>
                <FontAwesomeIcon icon={faXmark} />
                Сбросить
              </button>
            )}
            <button type="submit" className="primary" disabled={busy}>
              <FontAwesomeIcon icon={faFilter} />
              Применить
            </button>
          </div>
        </div>
      </form>

      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <section className="panel audit-panel" aria-busy={busy}>
        {visibleRows.length > 0 ? (
          <table className="audit" aria-label="Журнал событий">
            <thead>
              <tr>
                {['№', ...(org === 'all' ? ['Компания'] : []), 'Дата и время', 'Действие', 'Автор', 'Объект'].map((t) => (
                  <th scope="col" key={t}>
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((event) => (
                <tr key={event.id}>
                  <td>{event.id}</td>
                  {org === 'all' && (
                    <td data-field="Компания">
                      <span className="badge">{event.orgCode || event.orgTitle || '—'}</span>
                    </td>
                  )}
                  <td>
                    <time dateTime={event.created}>{stamp.format(new Date(event.created))}</time>
                  </td>
                  <td>
                    <strong>{event.action}</strong>
                  </td>
                  <td data-field="Автор">{event.actor || '—'}</td>
                  <td data-field="Объект">{event.object || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>
            {busy
              ? 'Загружаем журнал…'
              : error
                ? 'События недоступны'
                : hasFilters
                  ? 'По выбранным фильтрам событий не найдено'
                  : 'Событий пока нет'}
          </Empty>
        )}
        {more && (
          <div className="actions">
            <button disabled={busy} onClick={() => void load(rows.at(-1)?.id, applied)}>
              <FontAwesomeIcon icon={faChevronDown} />
              Показать более ранние
            </button>
          </div>
        )}
      </section>
    </>
  )
}
