import { useEffect, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faRotateRight, faChevronDown } from '@fortawesome/free-solid-svg-icons'
import { api } from './model'
import { Empty } from './ui'
import './audit.css'

type EventRow = {
  id: number
  org?: string
  created: string
  action: string
  actor: string
  object: string
}
const stamp = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium' })
const limit = 100

// Each read is itself audited. Only entering the section or pressing an explicit
// action starts a request. Discard local rows when the session or company changes.
export function Audit({ org }: { org: string }) {
  const [rows, setRows] = useState<EventRow[]>([])
  const [busy, setBusy] = useState(true)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const current = useRef<AbortController | null>(null)
  async function load(before?: number) {
    if (current.current) return
    const request = new AbortController()
    current.current = request
    setBusy(true)
    setError('')
    try {
      const url =
        api + 'orgs/' + encodeURIComponent(org) + '/events' + (before == null ? '' : '?before=' + before)
      const result = await fetch(url, {
        cache: 'no-store',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(6000)]),
      })
      if (!result.ok) throw Error(String(result.status))
      const page: EventRow[] = await result.json()
      if (request.signal.aborted) return
      if (page.some((e) => e.org != null && e.org !== org)) throw Error('403')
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
    void load()
    return () => {
      current.current?.abort()
      current.current = null
    }
  }, [org])
  return (
    <>
      <div className="bar tools">
        <span aria-live="polite">{busy ? 'Загружаем события…' : 'Показано событий · ' + rows.length}</span>
        <button disabled={busy} onClick={() => load()}>
          <FontAwesomeIcon icon={faRotateRight} />
          Обновить
        </button>
      </div>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <section className="panel audit-panel" aria-busy={busy}>
        {rows.length > 0 ? (
          <table className="audit" aria-label="Журнал событий">
            <thead>
              <tr>
                {['№', 'Дата и время', 'Действие', 'Автор', 'Объект'].map((t) => (
                  <th scope="col" key={t}>
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((event) => (
                <tr key={event.id}>
                  <td>{event.id}</td>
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
          <Empty>{busy ? 'Загружаем журнал…' : error ? 'События недоступны' : 'Событий пока нет'}</Empty>
        )}
        {more && (
          <div className="actions">
            <button disabled={busy} onClick={() => load(rows.at(-1)?.id)}>
              <FontAwesomeIcon icon={faChevronDown} />
              Показать более ранние
            </button>
          </div>
        )}
      </section>
    </>
  )
}
