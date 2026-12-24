import { useState, useEffect, useRef } from 'react'
import { FontAwesomeIcon as I } from '@fortawesome/react-fontawesome'
import {
  faEnvelope,
  faFolderOpen,
  faCalendarDays,
  faComments,
  faDownload,
  faEnvelopeOpen,
} from '@fortawesome/free-solid-svg-icons'
import { api, read, time, type Data, type Org, type User } from './model'
import { Panel, Item, Badge, Empty, Modal } from './ui'
import './workspace.css'

type Props = {
  org: Org
  user: User
  data: Data
  prefix: string
  send: (path: string, body?: object, version?: number) => Promise<boolean>
  busy: boolean
}
type Mail = {
  id: string
  sender: string
  recipient: string
  created: string
  opened: string | null
  subject: string
  colleague: string
}
export type WorkspaceData = {
  dept: string
  mail: Mail[]
  files: {
    id: string
    filename: string
    created: string
    owner: string
    owner_name: string
    bytes: number
    readers: string[]
  }[]
  used: number
  meetings: {
    id: string
    title: string
    location: string
    host: string
    guest: string
    starts: string
    ends: string
    status: 'invited' | 'accepted' | 'declined' | 'cancelled'
    colleague: string
  }[]
  chat: { id: string; body: string; created: string; sender: string; dept: string | null; name: string }[]
}
type Contacts = Data['people']
function Recipient({
  people,
  label,
  initial,
  large,
  orgId,
  exclude,
}: {
  people: Contacts
  label: string
  initial?: string
  large?: boolean
  orgId?: string
  exclude?: string[]
}) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Contacts>(people)
  const [picked, setPicked] = useState(initial || '')
  useEffect(() => {
    if (!large || !orgId) return
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({ limit: '25', ...(query.trim() ? { q: query.trim() } : {}) })
      read<{ items: Contacts }>('orgs/' + orgId + '/people?' + qs)
        .then((res) => setFound(res.items.filter((p) => !exclude?.includes(p.id))))
        .catch(() => {})
    }, 180)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [large, orgId, query])
  if (large && orgId) {
    return (
      <label>
        {label}
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Найти коллегу по ФИО или табельному номеру"
        />
        <select name="person" required value={picked} onChange={(e) => setPicked(e.target.value)}>
          <option value="" disabled>
            {found.length ? 'Выберите коллегу' : 'Нет совпадений'}
          </option>
          {found.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.job}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <label>
      {label}
      <select name="person" required defaultValue={initial || ''}>
        <option value="" disabled>
          Выберите коллегу
        </option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} · {p.job}
          </option>
        ))}
      </select>
    </label>
  )
}

function Inbox({ org, data, prefix, busy, send }: Props) {
  const [sent, setSent] = useState(false)
  const [draft, setDraft] = useState<{ person?: string; subject?: string }>()
  const [selected, setSelected] = useState<{ mail: Mail; body: string }>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const contacts = data.people.filter((p) => p.id !== org.person)
  const letters = data.workspace.mail.filter((m) => (m.sender === org.person) === sent)
  async function open(mail: Mail) {
    setLoading(true)
    setError(false)
    const path = 'workspace/mail/' + mail.id
    try {
      const { body } = await read<{ body: string }>(prefix + path)
      setSelected({ mail, body })
      if (!mail.opened && mail.recipient === org.person) await send(path + '/read')
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }
  if (draft)
    return (
      <Panel title="Новое письмо">
        <form
          className="work-form stack"
          onSubmit={async (e) => {
            e.preventDefault()
            const fields = Object.fromEntries(new FormData(e.currentTarget))
            if (await send('workspace/mail', fields)) {
              setDraft(undefined)
              setSent(true)
            }
          }}
        >
          <Recipient
            people={contacts}
            label="Кому"
            initial={draft.person}
            large={data.isLargeOrg}
            orgId={org.id}
            exclude={[org.person]}
          />
          <label>
            Тема
            <input name="subject" required maxLength={120} defaultValue={draft.subject} />
          </label>
          <label>
            Текст письма
            <textarea name="body" required maxLength={5000} rows={7} />
          </label>
          <div className="actions">
            <button className="primary" disabled={busy}>
              Отправить
            </button>
            <button type="button" disabled={busy} onClick={() => setDraft(undefined)}>
              Отмена
            </button>
          </div>
        </form>
      </Panel>
    )
  return (
    <Panel>
      <div className="bar work-head">
        <div className="actions">
          <button aria-pressed={!sent} onClick={() => setSent(false)}>
            Входящие
          </button>
          <button aria-pressed={sent} onClick={() => setSent(true)}>
            Отправленные
          </button>
        </div>
        <button className="primary" disabled={loading || busy} onClick={() => setDraft({})}>
          Написать письмо
        </button>
      </div>
      {error && <p role="alert">Не удалось открыть письмо. Попробуйте ещё раз.</p>}
      {letters.length === 0 && (
        <Empty>{sent ? 'Вы ещё не отправляли писем' : 'Входящих писем пока нет'}</Empty>
      )}
      {letters.map((m) => (
        <button className="work-letter" key={m.id} disabled={loading || busy} onClick={() => open(m)}>
          <I icon={m.opened ? faEnvelopeOpen : faEnvelope} />
          <span>
            <strong>{m.subject}</strong>
            <small>
              {sent ? 'Кому' : 'От кого'} · {m.colleague}
            </small>
          </span>
          <span>
            <small>{time(m.created)}</small>
            {!m.opened && !sent ? (
              <Badge>Новое</Badge>
            ) : (
              sent && <small>{m.opened ? 'Прочитано' : 'Доставлено'}</small>
            )}
          </span>
        </button>
      ))}
      {letters.length === 100 && <small>Показаны последние 100 писем</small>}
      {selected && (
        <Modal title={selected.mail.subject} close={() => setSelected(undefined)}>
          <small>
            {selected.mail.colleague} · {time(selected.mail.created)}
          </small>
          <p className="work-body">{selected.body}</p>
          {selected.mail.recipient === org.person && contacts.some((p) => p.id === selected.mail.sender) && (
            <button
              disabled={busy}
              onClick={() => {
                setDraft({
                  person: selected.mail.sender,
                  subject: ('Re: ' + selected.mail.subject).slice(0, 120),
                })
                setSelected(undefined)
              }}
            >
              Ответить
            </button>
          )}
        </Modal>
      )}
    </Panel>
  )
}

function encodeFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
function Files({ data, org, busy, send, prefix }: Props) {
  const { files, used } = data.workspace
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  return (
    <>
      <Panel title="Загрузить файл">
        <form
          className="bar work-form"
          onSubmit={async (e) => {
            e.preventDefault()
            const form = e.currentTarget
            const file = new FormData(form).get('file')
            if (!(file instanceof File) || !file.size || file.size > 524288) {
              setError('Выберите файл от 1 байта до 512 КБ')
              return
            }
            setError('')
            setLoading(true)
            try {
              const content = await encodeFile(file)
              if (await send('workspace/files', { filename: file.name, content })) form.reset()
            } catch {
              setError('Не удалось прочитать файл')
            } finally {
              setLoading(false)
            }
          }}
        >
          <input
            aria-label="Файл"
            type="file"
            name="file"
            accept=".txt,.pdf,.png,.jpg,.jpeg"
            required
            disabled={busy || loading}
          />
          <button className="primary" disabled={loading || busy}>
            Загрузить
          </button>
        </form>
        <small>
          TXT, PDF, PNG и JPEG до 512 КБ · Занято{' '}
          {(used / 1048576).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} из 8 МБ
        </small>
        {error && <p role="alert">{error}</p>}
      </Panel>
      <Panel title="Доступные файлы">
        {!files.length && <Empty>Нет файлов</Empty>}
        {files.map((file) => {
          const path = 'workspace/files/' + file.id
          const mine = file.owner === org.person
          const available = data.people.filter((p) => p.id !== org.person && !file.readers.includes(p.id))
          return (
            <div key={file.id} className="block">
              <Item
                title={file.filename}
                text={
                  (mine ? 'Ваш файл' : file.owner_name) +
                  ' · ' +
                  Math.ceil(file.bytes / 1024) +
                  ' КБ · ' +
                  time(file.created)
                }
              >
                <a className="button" download={file.filename} href={api + prefix + path}>
                  <I icon={faDownload} />
                  Скачать
                </a>
                {mine && (
                  <button
                    className="danger"
                    disabled={busy}
                    onClick={() => {
                      if (confirm('Удалить «' + file.filename + '» для всех?')) void send(path + '/remove')
                    }}
                  >
                    Удалить
                  </button>
                )}
              </Item>
              {mine && (
                <details className="work-share">
                  <summary>Доступ на чтение · {file.readers.length}</summary>
                  {file.readers.map((id) => (
                    <Item key={id} title={data.people.find((p) => p.id === id)?.name ?? 'Бывший сотрудник'}>
                      <button disabled={busy} onClick={() => send(path + '/unshare', { person: id })}>
                        Отозвать доступ
                      </button>
                    </Item>
                  ))}
                  {available.length > 0 && (
                    <form
                      className="actions"
                      onSubmit={async (e) => {
                        e.preventDefault()
                        const form = e.currentTarget
                        if (await send(path + '/share', Object.fromEntries(new FormData(form)))) form.reset()
                      }}
                    >
                      <Recipient
                        label="Кому открыть файл"
                        people={available}
                        large={data.isLargeOrg}
                        orgId={org.id}
                        exclude={[org.person, ...file.readers]}
                      />
                      <button disabled={busy}>Открыть доступ</button>
                    </form>
                  )}
                </details>
              )}
            </div>
          )
        })}
      </Panel>
    </>
  )
}

const responses = {
  invited: 'Ожидает ответа',
  accepted: 'Участие подтверждено',
  declined: 'Отклонена',
  cancelled: 'Отменена',
}
function Calendar({ org, data, send, busy }: Props) {
  const [create, setCreate] = useState(false)
  const [past, setPast] = useState(false)
  const list = data.workspace.meetings.filter((m) => Date.parse(m.ends) <= Date.now() === past)
  if (create)
    return (
      <Panel title="Новая встреча">
        <form
          className="work-form stack"
          onSubmit={async (e) => {
            e.preventDefault()
            const values = Object.fromEntries(new FormData(e.currentTarget))
            const starts = new Date(String(values.starts)).toISOString()
            if (await send('workspace/meetings', { ...values, starts, minutes: Number(values.minutes) })) {
              setCreate(false)
              setPast(false)
            }
          }}
        >
          <label>
            Тема встречи
            <input name="title" required maxLength={120} />
          </label>
          <Recipient
            label="Кого пригласить"
            people={data.people.filter((p) => p.id !== org.person)}
            large={data.isLargeOrg}
            orgId={org.id}
            exclude={[org.person]}
          />
          <label>
            Место встречи
            <input name="location" required maxLength={120} />
          </label>
          <div className="actions">
            <label>
              Начало по местному времени
              <input
                type="datetime-local"
                name="starts"
                min="2020-01-01T00:00"
                max="2099-12-31T23:59"
                required
              />
            </label>
            <label>
              Длительность, мин
              <input name="minutes" type="number" defaultValue={30} min={5} max={720} required />
            </label>
          </div>
          <div className="actions">
            <button className="primary" disabled={busy}>
              Пригласить
            </button>
            <button type="button" disabled={busy} onClick={() => setCreate(false)}>
              Отмена
            </button>
          </div>
        </form>
      </Panel>
    )
  return (
    <Panel>
      <div className="work-head bar">
        <div className="actions">
          <button aria-pressed={!past} onClick={() => setPast(false)}>
            Предстоящие
          </button>
          <button aria-pressed={past} onClick={() => setPast(true)}>
            Прошедшие
          </button>
        </div>
        <button className="primary" onClick={() => setCreate(true)}>
          Назначить встречу
        </button>
      </div>
      {!list.length && <Empty>Нет встреч</Empty>}
      {list.map((m) => {
        const path = 'workspace/meetings/' + m.id
        return (
          <Item
            key={m.id}
            title={m.title}
            text={
              <>
                {time(m.starts)} — {time(m.ends)}
                <br />
                {m.colleague} · {m.location}
              </>
            }
          >
            <Badge>{responses[m.status]}</Badge>
            {!past &&
              m.status !== 'cancelled' &&
              (m.host === org.person ? (
                <button
                  className="danger"
                  disabled={busy}
                  onClick={() => {
                    if (confirm('Отменить встречу «' + m.title + '»?')) void send(path + '/cancel')
                  }}
                >
                  Отменить встречу
                </button>
              ) : (
                <>
                  {m.status !== 'accepted' && (
                    <button disabled={busy} onClick={() => send(path + '/reply', { accept: true })}>
                      Принять
                    </button>
                  )}
                  {m.status !== 'declined' && (
                    <button disabled={busy} onClick={() => send(path + '/reply', { accept: false })}>
                      Отклонить
                    </button>
                  )}
                </>
              ))}
          </Item>
        )
      })}
    </Panel>
  )
}
function Chat({ data, org, busy, send }: Props) {
  const [company, setCompany] = useState(false)
  const { chat, dept } = data.workspace
  const channel = company ? 'company' : 'department'
  const messages = chat.filter((m) => (m.dept === null) === company)
  const list = useRef<HTMLDivElement>(null)
  const last = messages.at(-1)?.id
  const nearEnd = useRef(true)
  useEffect(() => {
    const node = list.current
    if (node && nearEnd.current) node.scrollTop = node.scrollHeight
  }, [last, company])
  return (
    <Panel>
      <div className="work-head bar">
        <div className="actions">
          <button
            aria-pressed={!company}
            onClick={() => {
              nearEnd.current = true
              setCompany(false)
            }}
          >
            Отдел
          </button>
          <button
            aria-pressed={company}
            onClick={() => {
              nearEnd.current = true
              setCompany(true)
            }}
          >
            Компания
          </button>
        </div>
        <strong>{company ? org.title : dept}</strong>
      </div>
      <div
        className="work-log"
        ref={list}
        role="log"
        tabIndex={0}
        aria-label="Сообщения"
        onScroll={(e) => {
          const n = e.currentTarget
          nearEnd.current = n.scrollHeight - n.clientHeight - n.scrollTop < 60
        }}
      >
        {!messages.length && <Empty>Сообщений пока нет</Empty>}
        {messages.map((m) => (
          <article key={m.id} className={m.sender === org.person ? 'work-mine' : ''}>
            <small>
              {m.name} · {time(m.created)}
            </small>
            <p className="work-body">{m.body}</p>
          </article>
        ))}
      </div>
      <form
        key={channel}
        className="work-compose"
        onSubmit={async (e) => {
          e.preventDefault()
          const form = e.currentTarget
          nearEnd.current = true
          if (await send('workspace/chat', { channel, body: new FormData(form).get('body') })) form.reset()
        }}
      >
        <textarea
          name="body"
          rows={2}
          maxLength={1000}
          disabled={busy}
          required
          aria-label="Сообщение"
          placeholder={company ? 'Сообщение всей компании' : 'Сообщение отделу'}
        />
        <button className="primary" disabled={busy}>
          Отправить
        </button>
      </form>
    </Panel>
  )
}
const tabs = [
  ['Почта', faEnvelope, Inbox],
  ['Файлы', faFolderOpen, Files],
  ['Календарь', faCalendarDays, Calendar],
  ['Чат', faComments, Chat],
] as const
export function Workspace(props: Props) {
  const [tab, setTab] = useState(0)
  const Section = tabs[tab][2]
  const unread = props.data.workspace.mail.filter((m) => m.recipient === props.org.person && !m.opened).length
  return (
    <div className="work">
      <nav className="work-nav" aria-label="Разделы рабочего пространства">
        {tabs.map(([title, icon], i) => (
          <button key={title} aria-pressed={tab === i} onClick={() => setTab(i)}>
            <I icon={icon} />
            {title}
            {i === 0 && unread > 0 && <b>{unread}</b>}
          </button>
        ))}
      </nav>
      <Section {...props} />
    </div>
  )
}
