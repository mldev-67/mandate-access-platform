import { Fragment } from 'react'
import { FnsStatus } from '../../components/Fns'
import { Badge, Item } from '../../components/ui'
import { type Data, type Form, type Mandate, type Power, roles, date, status, expiry, state, after } from '../../api/model'
import { type Tab, revisionNote } from '../../app/chrome'

export type PowerDetailsProps = {
  p: Power | Mandate
  request?: Mandate
  data: Data
  orgTitle: string
  name: (id?: string | null) => string
}

export function powerDetails({ p, request, data: d, orgTitle, name }: PowerDetailsProps) {
  const fullHolder = d.employees.find((e) => e.id === p.person)
  const holder = fullHolder ?? d.people.find((e) => e.id === p.person)
  const isDocument = 'version' in p
  const hasSubmitter = !!(
    request &&
    (request.submittedRole || request.submittedBy || request.submittedByName)
  )
  const submitterRoleLabel = request?.submittedRole
    ? (roles[request.submittedRole] ?? request.submittedRole)
    : ''
  const submitterName = request?.submittedByName || request?.submittedBy || ''
  const isSelfSubmit = !!(
    request &&
    request.submittedByName &&
    request.submittedByName === name(request.person)
  )
  return (
    <>
      <Item
        title={name(p.person)}
        text={[holder?.job, holder?.dept, fullHolder?.number ? 'Таб. № ' + fullHolder.number : null]
          .filter(Boolean)
          .join(' · ')}
      >
        {request?.submittedRole && (
          <Badge tone="neutral">{`Подал: ${submitterRoleLabel}`}</Badge>
        )}
        <Badge>{isDocument ? state(p) : (status[p.status] ?? 'На проверке')}</Badge>
      </Item>
      <div className="facts">
        <div>
          <small>Компания</small>
          <b>{orgTitle}</b>
        </div>
        {fullHolder?.number && (
          <div>
            <small>Табельный номер</small>
            <b>{fullHolder.number}</b>
          </div>
        )}
        <div>
          <small>Срок личной ЭП</small>
          <b>{fullHolder?.cert ? `${date(fullHolder.cert)} · ${expiry(fullHolder.cert)}` : 'Не указан'}</b>
        </div>
        <div>
          <small>Действует по</small>
          <b>{date(p.until_date)}</b>
        </div>
        {isDocument ? (
          <div>
            <small>Номер доверенности</small>
            <b>{p.id}</b>
          </div>
        ) : (
          <div>
            <small>Дата заявки</small>
            <b>{date(p.created)}</b>
          </div>
        )}
        {hasSubmitter && (
          <div>
            <small>Подал заявку</small>
            <b>
              {[submitterRoleLabel, submitterName].filter(Boolean).join(' · ')}
              {isSelfSubmit ? ' (сам сотрудник)' : ''}
            </b>
          </div>
        )}
        {isDocument && p.receipt && (
          <div>
            <small>Квитанция ФНС</small>
            <b>{p.receipt}</b>
          </div>
        )}
      </div>
      <div>
        <small>Полномочия</small>
        <p>
          <b>{p.scope}</b>
        </p>
      </div>
      {request && (
        <div>
          <small>Основание</small>
          <p>{request.reason}</p>
        </div>
      )}
      {request?.exclusions && (
        <div>
          <small>Ограничения</small>
          <p>{request.exclusions}</p>
        </div>
      )}
      {request?.counsel_dept && (
        <div>
          <small>Правовой отдел</small>
          <p>{request.counsel_dept}</p>
        </div>
      )}
    </>
  )
}

export type PowerStepperProps = {
  powerStatus: string
}

export function powerStepper({ powerStatus }: PowerStepperProps) {
  const index = (
    {
      manager: 0,
      legal: 1,
      draft: 2,
      registering: 3,
      active: 4,
      revoking: 3,
      revoked: 4,
    } as Record<string, number>
  )[powerStatus]
  if (index == null) return null
  return (
    <ol className="steps" aria-label="Статус прохождения доверенности">
      {['Руководитель', 'Юрист', 'Директор', 'ФНС'].map((step, i) => (
        <Fragment key={step}>
          {i > 0 && (
            <li className={'step-arrow' + (index >= i ? ' done' : '')} aria-hidden="true">
              →
            </li>
          )}
          <li
            className={'step-pill ' + (index > i ? 'done' : i === index ? 'current' : 'waiting')}
            aria-current={index === i ? 'step' : undefined}
          >
            <span className="step-dot" aria-hidden="true">
              {index > i ? '✓' : i + 1}
            </span>
            {step}
          </li>
        </Fragment>
      ))}
    </ol>
  )
}

export type PowerActionsProps = {
  p: Power
  blocked: boolean
  data: Data
  orgTitle: string
  person: string
  nav: Tab[]
  director: boolean
  busy: boolean
  signingIssue: string
  name: (id?: string | null) => string
  newMandate: (m?: Mandate, requestedScope?: string) => void
  confirm: (f: Form) => void
  send: (path: string, body?: object, version?: number, targetOrg?: string) => Promise<boolean>
}

export function powerActions({
  p,
  blocked,
  data: d,
  orgTitle,
  person,
  nav,
  director,
  busy,
  signingIssue,
  name,
  newMandate,
  confirm,
  send,
}: PowerActionsProps) {
  const needsNew =
    p.person === person &&
    p.status === 'revoked' &&
    nav.includes('me') &&
    !d.powers.some(
      (x) =>
        x.person === person &&
        x.scope === p.scope &&
        x.id !== p.id &&
        !['revoked', 'cancelled'].includes(x.status) &&
        x.until_date >= after(0),
    ) &&
    !d.mandates.some(
      (x) => x.person === person && x.scope === p.scope && ['manager', 'legal', 'returned'].includes(x.stage),
    )
  const path = 'powers/' + p.id + '/'
  return (
    <div className="actions">
      {needsNew && (
        <button className="primary" onClick={() => newMandate(undefined, p.scope)}>
          Подать новую заявку
        </button>
      )}
      {director && p.status === 'draft' && !blocked && (
        <>
          <button
            onClick={() =>
              confirm({
                title: 'Вернуть доверенность на доработку',
                help: name(p.person) + ' · ' + orgTitle + ' · ' + p.scope,
                path: path + 'reject',
                fields: [revisionNote],
                submit: 'Вернуть сотруднику',
                version: p.version,
              })
            }
          >
            Вернуть на доработку
          </button>
          <button
            disabled={busy || !!signingIssue}
            className="primary"
            onClick={() => send(path + 'sign', {}, p.version)}
          >
            Подписать
          </button>
        </>
      )}
      {director && p.status === 'active' && (
        <button
          className="danger"
          onClick={() =>
            confirm({
              title: 'Отозвать ' + p.id + '?',
              submit: 'Подтвердить отзыв',
              path: path + 'revoke',
              fields: [],
              version: p.version,
              danger: true,
              help: 'Подпись по этой доверенности заблокируется сразу. Для завершения отзыва нужно подтверждение ФНС.',
            })
          }
        >
          Отозвать
        </button>
      )}
    </div>
  )
}

export type PowerFullProps = Omit<PowerActionsProps, 'blocked'>

export function powerFull(props: PowerFullProps) {
  const { p, data: d, orgTitle, person, director, signingIssue, name } = props
  const blocked = d.employees.find((e) => e.id === p.person)?.active === false
  const request = d.mandates.find((m) => m.power === p.id)
  return (
    <div key={p.id} className="block">
      {powerDetails({ p, request, data: d, orgTitle, name })}
      {blocked && <Badge>Заблокировано</Badge>}
      {powerStepper({ powerStatus: p.status })}
      {p.status === 'revoked' && p.person === person && (
        <p>
          Доверенность отозвана. Чтобы снова получить эти полномочия, подайте новую заявку. Юрист проверит
          её заново и передаст новый документ директору на подпись.
        </p>
      )}
      {p.status === 'cancelled' && p.receipt && (
        <p>
          <b>Что исправить</b> · {p.receipt}
        </p>
      )}
      <FnsStatus power={p} />
      {director && p.status === 'draft' && signingIssue && (
        <p className="alert" role="status">
          {signingIssue}
        </p>
      )}
      {powerActions({ ...props, blocked })}
    </div>
  )
}

export type PowerRowProps = {
  p: Power
  data: Data
  orgId: string
  director: boolean
  busy: boolean
  signingIssue: string
  name: (id?: string | null) => string
  setPowerModalId: (id: string) => void
  confirm: (f: Form) => void
  send: (path: string, body?: object, version?: number, targetOrg?: string) => Promise<boolean>
}

export function power({
  p,
  data: d,
  orgId,
  director,
  busy,
  signingIssue,
  name,
  setPowerModalId,
  confirm,
  send,
}: PowerRowProps) {
  const blocked = d.employees.find((e) => e.id === p.person)?.active === false
  const path = 'powers/' + p.id + '/'
  return (
    <div key={p.id} className="power-row">
      <button type="button" className="power-row-main" onClick={() => setPowerModalId(p.id)}>
        <div className="power-row-title">
          <strong>{p.id}</strong>
          {orgId === 'all' && p.orgCode && <Badge tone="">{p.orgCode}</Badge>}
          <span className="power-row-name">{name(p.person)}</span>
        </div>
        <small className="power-row-scope">{p.scope}</small>
      </button>
      <div className="power-compact-actions">
        <Badge>{blocked ? 'Заблокировано' : state(p)}</Badge>
        <button type="button" onClick={() => setPowerModalId(p.id)}>
          Подробнее
        </button>
        {director && p.status === 'draft' && !blocked && (
          <button
            type="button"
            className="primary"
            disabled={busy || !!signingIssue}
            onClick={() => void send(path + 'sign', {}, p.version)}
          >
            Подписать
          </button>
        )}
        {director && p.status === 'active' && (
          <button
            type="button"
            className="danger"
            onClick={() =>
              confirm({
                title: 'Отозвать ' + p.id + '?',
                submit: 'Подтвердить отзыв',
                path: path + 'revoke',
                fields: [],
                version: p.version,
                danger: true,
                help: 'Подпись по этой доверенности заблокируется сразу. Для завершения отзыва нужно подтверждение ФНС.',
              })
            }
          >
            Отозвать
          </button>
        )}
      </div>
    </div>
  )
}
