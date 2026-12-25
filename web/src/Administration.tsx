import { useEffect, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faArrowUpRightFromSquare,
  faChevronDown,
  faChevronRight,
  faPlus,
} from '@fortawesome/free-solid-svg-icons'
import { read, type Data, type Org, type Unit, type Person, type Form, time } from './model'
import { Item, Panel, Badge, Empty, Avatar } from './ui'
import './administration.css'

type Props = { data: Data; confirm: (f: Form) => void }

export function Grafana() {
  return (
    <a className="button" href="/monitor/d/sever/overview" target="_blank" rel="noreferrer">
      Открыть Grafana <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
    </a>
  )
}
function size(bytes: number) {
  return Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(bytes / 1048576) + ' МБ'
}
export function Database({ data }: { data: Data }) {
  const db = data.admin?.database
  if (!db)
    return (
      <Panel>
        <Empty>Статистика базы недоступна</Empty>
      </Panel>
    )
  return (
    <>
      <Panel title="PostgreSQL">
        <div className="facts">
          <div>
            <small>Размер базы</small>
            <b>{size(db.bytes)}</b>
          </div>
          <div>
            <small>Подключения</small>
            <b>{db.connections}</b>
          </div>
          <div>
            <small>Таблицы</small>
            <b>{db.tables}</b>
          </div>
          <div>
            <small>Транзакции</small>
            <b>{db.transactions}</b>
          </div>
          <div>
            <small>Откаты</small>
            <b>{db.rollbacks}</b>
          </div>
        </div>
        <div className="actions">
          <Grafana />
        </div>
      </Panel>
      <Panel title="Резервные копии">
        {db.backups.length ? (
          db.backups.map((file) => (
            <Item
              key={file.id}
              title={'Копия № ' + file.id}
              text={time(file.created) + ' · ' + size(file.bytes)}
            >
              <Badge>{file.verified ? 'Проверена' : 'Ожидает проверки'}</Badge>
            </Item>
          ))
        ) : (
          <Empty>Нет сведений о резервных копиях</Empty>
        )}
      </Panel>
    </>
  )
}

export function Accounts({ data, confirm, role }: Props & { role?: string }) {
  const accounts = data.admin?.accounts ?? []
  const canReset2fa = role === 'sysadmin' || role === 'security'
  return (
    <Panel title="Сеансы портала">
      {accounts.length ? (
        accounts.map((a) => (
          <Item key={a.id} title={a.name} text={a.login + ' · Открытых сеансов — ' + a.sessions}>
            <Badge>{a.active ? 'В штате' : 'Вне штата'}</Badge>
            {canReset2fa && (
              <button
                onClick={() =>
                  confirm({
                    title: 'Сбросить 2FA?',
                    help:
                      a.name +
                      ' · ' +
                      a.login +
                      '. Перед сбросом убедитесь, что личность сотрудника проверена (лично или через отдел кадров). Действие фиксируется в журнале аудита.',
                    path: 'accounts/' + a.id + '/reset-2fa',
                    fields: [],
                    submit: 'Сбросить 2FA',
                    danger: true,
                  })
                }
              >
                Сбросить 2FA
              </button>
            )}
            {a.manageable && a.sessions > 0 && (
              <button
                className="danger"
                onClick={() =>
                  confirm({
                    title: 'Завершить сеансы?',
                    help:
                      a.name +
                      ' · ' +
                      a.login +
                      '. При следующем обращении потребуется снова войти в портал. Профили VPN останутся действующими.',
                    path: 'accounts/' + a.id + '/logout',
                    fields: [],
                    submit: 'Завершить сеансы',
                    danger: true,
                  })
                }
              >
                Завершить сеансы
              </button>
            )}
          </Item>
        ))
      ) : (
        <Empty>Нет учётных записей</Empty>
      )}
    </Panel>
  )
}

export function Team({ data }: { data: Data }) {
  const team = data.admin?.team ?? []
  return (
    <Panel title="Сотрудники подразделения">
      {team.length ? (
        team.map((e) => (
          <Item key={e.id} title={e.name} text={e.dept + ' · ' + e.job}>
            <span>{e.number}</span>
          </Item>
        ))
      ) : (
        <Empty>За вами пока нет закреплённых сотрудников</Empty>
      )}
    </Panel>
  )
}

function editUnit(unit?: Unit): Form {
  return {
    title: unit ? 'Изменить подразделение' : 'Новое подразделение',
    path: unit ? 'units/' + unit.id + '/edit' : 'units',
    submit: unit ? 'Сохранить изменения' : 'Создать подразделение',
    fields: [
      ['name', 'Название', 'text', unit?.name],
      ['parent', 'Вышестоящее подразделение', 'parent', unit?.parent ?? ''],
      ['manager', 'Руководитель', 'manager', unit?.manager ?? ''],
    ],
  }
}

function parentsFor(units: Unit[], id?: string) {
  if (!id) return units
  const invalid = new Set([id])
  let old = 0
  while (old !== invalid.size) {
    old = invalid.size
    for (const unit of units) if (unit.parent && invalid.has(unit.parent)) invalid.add(unit.id)
  }
  return units.filter((row) => !invalid.has(row.id))
}

export function UnitField({
  data,
  form,
  name,
  value,
}: {
  data: Data
  form?: Form
  name: string
  value?: string
}) {
  const units = (data.admin?.units ?? []).filter((u) => u.status !== 'disbanded')
  const current = form?.path.match(/^units\/([^/]+)\/edit$/)?.[1]
  const parent = name === 'parent',
    manager = name === 'manager'
  const options = manager ? (data.admin?.managers ?? []) : parent ? parentsFor(units, current) : units
  return (
    <select name={name} defaultValue={value ?? ''} required={!parent && !manager}>
      <option value="" disabled={!parent && !manager}>
        {manager ? 'Не назначен' : parent ? 'Без вышестоящего подразделения' : 'Выберите подразделение'}
      </option>
      {options.map((o) => (
        <option key={o.id} value={name === 'dept' ? o.name : o.id}>
          {o.name}
        </option>
      ))}
    </select>
  )
}

export function Transfer({ data, employee: e, confirm }: Props & { employee: Person }) {
  if (e.role !== 'employee' || !e.active || e.fired) return null
  const units = (data.admin?.units ?? []).filter((u) => u.status !== 'disbanded')
  if (!units.length) return null
  return (
    <button
      onClick={() =>
        confirm({
          title: 'Перевести сотрудника',
          help: [e.name, e.number, e.dept, e.job].join(' · '),
          fields: [
            ['unit', 'Новое подразделение', 'unit', units.find((u) => u.name === e.dept)?.id],
            ['job', 'Новая должность', 'text', e.job],
            ['reason', 'Основание перевода', 'textarea'],
          ],
          submit: 'Подтвердить перевод',
          path: 'employees/' + e.id + '/transfer',
        })
      }
    >
      Перевести
    </button>
  )
}

function UnitMembers({
  orgId,
  dept,
  open,
}: {
  orgId: string
  dept: string
  open?: (id: string) => void
}) {
  const [items, setItems] = useState<{ id: string; name: string; job: string; city?: string; number?: string }[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(false)
  const load = async (nextOffset: number) => {
    setLoading(true)
    try {
      const qs = new URLSearchParams({ dept, limit: '25', offset: String(nextOffset) })
      const res = await read<{ items: typeof items; total: number }>('orgs/' + orgId + '/people?' + qs)
      setItems((prev) => (nextOffset === 0 ? res.items : [...prev, ...res.items]))
      setTotal(res.total)
      setOffset(nextOffset + res.items.length)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void load(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, dept])
  if (!items.length && loading) return <small>Загрузка сотрудников…</small>
  if (!items.length) return <small>Нет действующих назначений</small>
  return (
    <>
      {items.map((e) => (
        <Item
          key={e.id}
          title={
            <span className="who">
              <Avatar name={e.name} />
              <span>
                {e.name}
                <small>{[e.job, e.city, e.number].filter(Boolean).join(' · ')}</small>
              </span>
            </span>
          }
        >
          {open && <button onClick={() => open(e.id)}>Карточка</button>}
        </Item>
      ))}
      {total !== null && items.length < total && (
        <button disabled={loading} onClick={() => void load(offset)}>
          {loading ? 'Загрузка…' : `Показать ещё (${items.length} из ${total})`}
        </button>
      )}
    </>
  )
}

export function Organization({
  org,
  data,
  confirm,
  open,
}: Props & { org: Org; open?: (id: string) => void }) {
  const [expanded, setExpanded] = useState<string[]>([])
  const units = (data.admin?.units ?? []).filter((u) => u.status !== 'disbanded')
  const hr = org.role === 'hr'
  const render = (u: Unit, parents: string[]): React.ReactNode => {
    if (parents.includes(u.id)) return null
    const people = data.isLargeOrg ? [] : data.people.filter((e) => e.dept === u.name)
    const count = u.employeeCount ?? people.length
    const manager =
      data.people.find((e) => e.id === u.manager) ?? data.admin?.managers?.find((e) => e.id === u.manager)
    const children = units.filter((child) => child.parent === u.id)
    const show = expanded.includes(u.id)
    return (
      <li key={u.id}>
        <div className="unit">
          <button
            className="unit-toggle"
            aria-expanded={show}
            onClick={() => setExpanded(show ? expanded.filter((id) => id !== u.id) : [...expanded, u.id])}
          >
            <FontAwesomeIcon icon={show ? faChevronDown : faChevronRight} />
            <span>
              <b>{u.name}</b>
              <small>
                {u.status === 'disbanded'
                  ? [
                      'Расформировано',
                      u.disband_order_no ? 'Приказ № ' + u.disband_order_no : null,
                      u.disband_date ? 'от ' + u.disband_date : null,
                      u.disband_order_doc ? u.disband_order_doc : null,
                      u.disband_note ? u.disband_note : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : manager
                    ? 'Руководитель · ' + manager.name
                    : 'Руководитель не назначен'}
              </small>
            </span>
          </button>
          {u.status === 'disbanded' && <Badge tone="neutral">Расформировано</Badge>}
          <small>Сотрудников · {count}</small>
          {hr && u.status !== 'disbanded' && (
            <div className="actions">
              <button onClick={() => confirm(editUnit(u))}>Изменить</button>
              <button
                className="danger"
                onClick={() =>
                  confirm({
                    title: 'Расформировать подразделение «' + u.name + '» по приказу',
                    help:
                      count > 0 || children.length > 0
                        ? 'Внимание: в подразделении есть сотрудники или дочерние подразделения. История подразделения сохранится в архиве структуры.'
                        : 'Подразделение будет переведено в статус «Расформировано» с сохранением истории.',
                    path: 'units/' + u.id + '/disband',
                    fields: [
                      ['orderNo', 'Номер приказа'],
                      ['disbandDate', 'Дата расформирования', 'date'],
                      ['orderDoc', 'Реквизиты / ссылка на приказ'],
                      ['note', 'Примечание (необязательно)', 'textarea'],
                    ],
                    submit: 'Расформировать',
                    danger: true,
                  })
                }
              >
                Расформировать по приказу
              </button>
            </div>
          )}
        </div>
        {show && (
          <div className="unit-directory">
            {data.isLargeOrg ? (
              <UnitMembers orgId={org.id} dept={u.name} open={open} />
            ) : people.length ? (
              people.map((e) => (
                <Item
                  key={e.id}
                  title={
                    <span className="who">
                      <Avatar name={e.name} />
                      <span>
                        {e.name}
                        <small>{e.job}</small>
                      </span>
                    </span>
                  }
                >
                  {open && <button onClick={() => open(e.id)}>Карточка</button>}
                </Item>
              ))
            ) : (
              <small>Нет действующих назначений</small>
            )}
          </div>
        )}
        {children.length > 0 && <ul>{children.map((child) => render(child, [...parents, u.id]))}</ul>}
      </li>
    )
  }
  return (
    <>
      <div className="bar tools">
        <span>
          {org.city} · Подразделений — {units.length}
        </span>
        {hr && (
          <button className="primary" onClick={() => confirm(editUnit())}>
            <FontAwesomeIcon icon={faPlus} />
            Добавить подразделение
          </button>
        )}
      </div>
      <Panel title={org.title}>
        {units.length ? (
          <ul className="structure">
            {units
              .filter((u) => !u.parent || !units.some((p) => p.id === u.parent))
              .map((u) => render(u, []))}
          </ul>
        ) : (
          <Empty>Подразделений пока нет</Empty>
        )}
      </Panel>
    </>
  )
}

type InviteItem = {
  id: string
  login: string
  employeeName?: string | null
  label: string
  createdBy: string
  createdAt: string
  expiresAt: string
  deviceProfile?: string | null
  status: 'active' | 'used' | 'revoked' | 'expired'
}

export function VpnInvites({ org, csrf }: { org: string; csrf: string }) {
  const [items, setItems] = useState<InviteItem[]>([])
  const [login, setLogin] = useState('')
  const [label, setLabel] = useState('Ноутбук Windows')
  const [ttlHours, setTtlHours] = useState('24')
  const [createdCode, setCreatedCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = async () => {
    try {
      const res = await read<{ items: InviteItem[] }>('orgs/' + org + '/vpn-invites')
      setItems(res.items)
    } catch {
      setItems([])
    }
  }

  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org])

  const issue = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setCreatedCode(null)
    setBusy(true)
    try {
      const res = await fetch('/api/v1/orgs/' + encodeURIComponent(org) + '/vpn-invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ login: login.trim(), label: label.trim(), ttlHours: Number(ttlHours) || 24 }),
        signal: AbortSignal.timeout(15000),
      })
      const body = (await res.json().catch(() => ({}))) as { code?: string; message?: string }
      if (!res.ok) {
        setError(body.message || 'Не удалось создать код активации')
      } else {
        setCreatedCode(body.code ?? null)
        setLogin('')
        await refresh()
      }
    } catch {
      setError('Ошибка сети при создании кода')
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (id: string) => {
    setError(null)
    try {
      const res = await fetch(
        '/api/v1/orgs/' + encodeURIComponent(org) + '/vpn-invites/' + encodeURIComponent(id) + '/revoke',
        {
          method: 'POST',
          headers: { 'X-CSRF-Token': csrf },
          signal: AbortSignal.timeout(15000),
        },
      )
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string }
        setError(body.message || 'Не удалось отозвать код активации')
      }
      await refresh()
    } catch {
      setError('Ошибка сети при отзыве кода')
    }
  }

  const statusText: Record<InviteItem['status'], string> = {
    active: 'Ожидает',
    used: 'Активирован',
    revoked: 'Отозван',
    expired: 'Истёк',
  }

  return (
    <Panel title="Выдача VPN-ключей (одноразовый код)">
      <form
        onSubmit={issue}
        style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '16px' }}
      >
        <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.45, color: 'var(--subtle)' }}>
          Приватный ключ создаётся прямо в приложении «Север VPN» на ПК сотрудника. На сервер попадает только открытый ключ.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
          <input
            type="text"
            placeholder="Логин сотрудника (например, pl_hr)"
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            required
          />
          <input
            type="text"
            placeholder="Устройство"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <select value={ttlHours} onChange={(e) => setTtlHours(e.target.value)}>
            <option value="24">24 ч</option>
            <option value="72">72 ч</option>
            <option value="168">7 дн.</option>
          </select>
          <button className="primary" type="submit" disabled={busy}>
            Выдать код
          </button>
        </div>
        {error && <Badge>{error}</Badge>}
        {createdCode && (
          <div className="panel" style={{ padding: '10px 12px', border: '1px solid var(--blue-line)' }}>
            <small>Одноразовый код (показывается один раз):</small>{' '}
            <strong style={{ fontFamily: 'monospace', userSelect: 'all' }}>{createdCode}</strong>
          </div>
        )}
      </form>
      {items.length ? (
        items.map((it) => (
          <Item
            key={it.id}
            title={(it.employeeName || it.login) + ' · ' + it.label}
            text={[
              it.login,
              'до ' + time(it.expiresAt),
              it.deviceProfile ? 'профиль ' + it.deviceProfile : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          >
            <Badge>{statusText[it.status]}</Badge>
            {it.status === 'active' && (
              <button className="danger" type="button" onClick={() => void revoke(it.id)}>
                Отозвать
              </button>
            )}
          </Item>
        ))
      ) : (
        <Empty>Активных кодов активации пока нет</Empty>
      )}
    </Panel>
  )
}
