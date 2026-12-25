import { DismissalDetails } from '../dismissal/Dismissal'
import { Badge, Empty, Item, Panel } from '../../components/ui'
import { type Data, type Dismissal, type Form, type Org, type Person, after, date, status, time } from '../../api/model'
import { type Tab, rejection } from '../../app/chrome'

export type TasksViewProps = {
  items: Data['tasks']
  data: Data
  role: string
  director: boolean
  isHr: boolean
  security: boolean
  name: (id?: string | null) => string
  go: (key: Tab, id?: string) => void
  confirm: (f: Form) => void
}

export function tasks({
  items,
  data: d,
  role,
  director,
  isHr,
  security,
  name,
  go,
  confirm,
}: TasksViewProps) {
  return items.map((t) => {
    const p = t.kind === 'revoke' ? d.powers.find((a) => a.id === t.object) : null
    const s = t.kind === 'receive' ? d.seals.find((a) => a.id === t.object) : null
    const label =
      t.kind === 'revoke'
        ? 'Отозвать МЧД'
        : t.kind === 'receive'
          ? 'Принять печать'
          : t.kind === 'notify_counterparty'
            ? 'Уведомить контрагентов (ст. 189 ГК)'
            : t.kind === 'revoke_automation'
              ? 'Отключить RPA / API-ключи'
              : 'Принять технику'
    const owner =
      p
        ? 'Директор'
        : s
          ? 'Отдел кадров'
          : t.kind === 'notify_counterparty'
            ? 'Юристы'
            : t.kind === 'revoke_automation'
              ? 'ИТ / ИБ'
              : 'Поддержка'
    return (
      <Item
        key={t.id}
        title={label + ' · ' + t.object}
        text={name(t.person) + ' · ' + owner + (t.closed ? ' · ' + time(t.closed) : '')}
      >
        <Badge>
          {t.closed ? 'Закрыта' : p?.status === 'revoking' ? 'Отзыв не подтверждён' : 'Ожидает'}
        </Badge>
        {!t.closed && director && p && <button onClick={() => go('powers', p.id)}>К документу</button>}
        {!t.closed && isHr && s && <button onClick={() => go('seals', s.id)}>К печати</button>}
        {!t.closed &&
          t.kind === 'revoke_automation' &&
          (security || role === 'sysadmin' || role === 'it') && (
            <button
              onClick={() =>
                confirm({
                  title: 'Подтвердить отключение RPA и API-ключей',
                  help: 'Проверьте, что роботы, интеграции ЭДО и API-токены от имени сотрудника остановлены.',
                  path: 'tasks/' + t.id + '/complete-rpa',
                  fields: [['note', 'Комментарий проверки', 'textarea']],
                  submit: 'Отключено',
                })
              }
            >
              Подтвердить отключение
            </button>
          )}
      </Item>
    )
  })
}

export type DecisionViewProps = {
  r: Data['requests'][number]
  role: string
  person: string
  security: boolean
  busy: boolean
  name: (id?: string | null) => string
  confirm: (f: Form) => void
  send: (path: string, body?: object, version?: number, targetOrg?: string) => Promise<boolean>
}

export function decisions({ r, role, person, security, busy, name, confirm, send }: DecisionViewProps) {
  const expired = r.until_date < after(0) && !['closed', 'rejected'].includes(r.status)
  const path = 'requests/' + r.id + '/decisions'
  return (
    <Item
      key={r.id}
      title={
        name(r.person) + ' · ' + (r.resource === 'contract' ? 'Договоры поставки' : 'Складской журнал')
      }
      text={r.reason + ' · по ' + date(r.until_date) + (r.comment ? ' · ' + r.comment : '')}
    >
      <Badge>{expired ? 'Срок истёк' : status[r.status]}</Badge>
      {!expired && role === r.status && person !== r.person && (
        <>
          <button
            onClick={() =>
              confirm({
                title: 'Отклонить заявку',
                submit: 'Отклонить',
                path,
                fields: [rejection],
                body: { approve: false },
              })
            }
          >
            Отклонить
          </button>
          <button className="primary" disabled={busy} onClick={() => send(path, { approve: true })}>
            {role === 'manager' ? 'Согласовать' : 'Выдать доступ'}
          </button>
        </>
      )}
      {!expired && r.status === 'granted' && (security || r.person === person) && (
        <button
          className="danger"
          onClick={() =>
            confirm({
              title: 'Закрыть доступ?',
              path: 'grants/' + r.id + '/close',
              fields: [],
              submit: 'Закрыть доступ',
              danger: true,
            })
          }
        >
          Закрыть доступ
        </button>
      )}
    </Item>
  )
}

export type ShipmentViewProps = {
  data: Data
  role: string
  director: boolean
  busy: boolean
  send: (path: string, body?: object, version?: number, targetOrg?: string) => Promise<boolean>
  confirm: (f: Form) => void
}

export function shipment({ data: d, role, director, busy, send, confirm }: ShipmentViewProps) {
  const { stage, stock, received, act } = d.shipment
  const names = [
    'Ожидает подписания договора',
    'К отгрузке',
    'В пути',
    'Расхождение',
    'К сверке',
    'На подтверждении',
    'Закрыта',
  ]
  return (
    <Panel title="ПОСТ-001 · Комплектующие">
      <Item title="Склад Н-2 → Кемерово" text={'Заказано 32 палеты · На складе ' + stock}>
        <Badge>{names[stage]}</Badge>
      </Item>
      {received != null && <Item title={'Принято палет · ' + received} text={act} />}
      <div className="actions">
        {stage === 1 && role === 'warehouse' && (
          <button className="primary" disabled={busy} onClick={() => send('shipment/ship')}>
            Отгрузить 32 палеты
          </button>
        )}
        {stage === 2 && role === 'receiver' && (
          <button
            className="primary"
            onClick={() =>
              confirm({
                title: 'Принять поставку',
                path: 'shipment/accept',
                fields: [
                  ['quantity', 'Количество палет', 'number', '32'],
                  ['act', 'Номер акта'],
                ],
                submit: 'Подтвердить приёмку',
              })
            }
          >
            Принять поставку
          </button>
        )}
        {stage === 3 && role === 'warehouse' && (
          <button
            onClick={() =>
              confirm({
                title: 'Согласовать расхождение',
                path: 'shipment/adjust',
                fields: [['act', 'Акт корректировки']],
                submit: 'Согласовать',
              })
            }
          >
            Оформить корректировку
          </button>
        )}
        {stage === 4 && role === 'accountant' && (
          <button disabled={busy} onClick={() => send('shipment/check')}>
            Подтвердить сверку
          </button>
        )}
        {stage === 5 && director && d.canFinishShipment && (
          <button disabled={busy} onClick={() => send('shipment/finish')}>
            Закрыть поставку
          </button>
        )}
      </div>
    </Panel>
  )
}

export type OfficeViewProps = {
  self: Person
  data: Data
  role: string
  tomsk: boolean
  stage: number
  signingIssue: string
  validGrant: (e: Person, resource: string) => boolean
  signing: (e: Person) => { canSign: boolean; ready: boolean; missing: string }
  resource: (id: string) => Promise<void>
  requestAccess: (resource?: string) => void
}

export function office({
  self,
  data: d,
  role,
  tomsk,
  stage,
  signingIssue,
  validGrant,
  signing,
  resource,
  requestAccess,
}: OfficeViewProps) {
  const journal = role === 'warehouse' || validGrant(self, 'journal')
  const { canSign, ready, missing } = signing(self)
  return (
    <>
      <Panel title="Документооборот «Север»">
        {tomsk && (
          <Item
            title="Договор поставки № 18"
            text={
              stage > 0
                ? 'Подписан'
                : ready
                  ? 'Можно подписать'
                  : signingIssue ||
                    (missing ? 'Для подписания требуется ' + missing : 'Дождитесь проверки полномочий')
            }
          >
            {canSign ? (
              <button onClick={() => resource('contract')}>Открыть договор</button>
            ) : (
              <button onClick={() => requestAccess('contract')}>Запросить право подписи</button>
            )}
          </Item>
        )}
        {self.canApprove && (
          <Item
            title="Заявка на закупку № 81"
            text={d.approvalDone ? 'Согласована' : 'Требуется согласование'}
          >
            <button onClick={() => resource('approval')}>Открыть заявку</button>
          </Item>
        )}
        <Item title="Складской журнал" text="Приёмка № 81 · Только чтение">
          {journal ? (
            <button onClick={() => resource('journal')}>Открыть запись</button>
          ) : (
            <button onClick={() => requestAccess('journal')}>Запросить доступ</button>
          )}
        </Item>
      </Panel>
    </>
  )
}

export type DismissalViewProps = {
  c: Dismissal
  defaultExpanded?: boolean
  data: Data
  org: Org
  csrf: string
  role: string
  director: boolean
  isHr: boolean
  security: boolean
  nav: Tab[]
  busy: boolean
  name: (id?: string | null) => string
  confirm: (f: Form) => void
  send: (path: string, body?: object, version?: number, targetOrg?: string) => Promise<boolean>
  setAnchor: (rect: DOMRect | undefined) => void
  go: (key: Tab, id?: string) => void
}

export function dismissal({
  c,
  defaultExpanded = false,
  data: d,
  org,
  csrf,
  role,
  director,
  isHr,
  security,
  nav,
  busy,
  name,
  confirm,
  send,
  setAnchor,
  go,
}: DismissalViewProps) {
  const employee = d.employees.find((e) => e.id === c.person)
  return employee ? (
    <DismissalDetails
      key={c.id}
      record={c}
      employee={employee}
      org={c.orgId ?? org.id}
      csrf={csrf}
      company={org.id === 'all' ? c.orgTitle || c.orgCode || org.title : org.title}
      role={role}
      confirm={confirm}
      send={send}
      busy={busy}
      tasks={(items) => tasks({ items, data: d, role, director, isHr, security, name, go, confirm })}
      data={d}
      defaultExpanded={defaultExpanded}
      onOpenEmployee={
        nav.includes('employees')
          ? (id) => {
              setAnchor(undefined)
              go('employees', id)
            }
          : undefined
      }
    />
  ) : (
    <Empty key={c.id}>Сотрудник недоступен</Empty>
  )
}
