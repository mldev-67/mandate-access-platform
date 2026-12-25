import { Fragment, type ReactNode } from 'react'
import { Transfer } from '../security/Administration'
import { Avatar, Badge, Empty, Item, Panel } from '../../components/ui'
import {
  type Data,
  type Form,
  type Person,
  type Power,
  type Seal,
  date,
  expiry,
  employeeStatusLabel,
  requisitesLabel,
  after,
} from '../../api/model'
import type { Tab } from '../../app/chrome'

export function validGrant(data: Data, e: Person, resource: string) {
  return data.requests.some(
    (r) =>
      r.person === e.id && r.resource === resource && r.status === 'granted' && r.until_date >= after(0),
  )
}

export function signing(data: Data, e: Person, signingIssue: string) {
  const canSign = e.active && e.canSign
  const hasCert = !!e.cert && e.cert >= after(0)
  const hasPower = data.powers.some(
    (p) =>
      p.person === e.id &&
      p.status === 'active' &&
      p.scope === 'Договоры поставки' &&
      p.until_date >= after(0),
  )
  const missing = [
    !canSign && 'право подписи',
    !hasCert && 'действующая ЭП',
    !hasPower && 'МЧД на договоры поставки',
  ]
    .filter(Boolean)
    .join(', ')
  return { canSign, hasCert, hasPower, missing, ready: !signingIssue && e.readyToSign === true }
}

export type EmployeeCardProps = {
  employee: Person
  data: Data
  orgTitle: string
  role: string
  person: string
  isHr: boolean
  nav: Tab[]
  signingIssue: string
  power: (p: Power) => ReactNode
  seal: (s: Seal) => ReactNode
  confirm: (f: Form) => void
  go: (tab: Tab, id?: string) => void
  setGraphEmployee: (e: Person) => void
  setError: (msg: string) => void
  setRevokePicker: (picker: {
    employee: Person
    powers: Power[]
    powerId: string
    comment: string
  }) => void
}

export function EmployeeCard({
  employee: e,
  data: d,
  orgTitle,
  role,
  person,
  isHr,
  nav,
  signingIssue,
  power,
  seal,
  confirm,
  go,
  setGraphEmployee,
  setError,
  setRevokePicker,
}: EmployeeCardProps) {
  const personSeals = d.seals.filter((s) => s.person === e.id)
  const revokablePowers = d.powers.filter(
    (p) => p.person === e.id && p.status === 'active' && !p.revokeRequestedAt,
  )
  const { canSign, ready, missing } = signing(d, e, signingIssue)
  return (
    <>
      <Panel>
        <div className="who hero">
          <Avatar name={e.name} />
          <div>
            <h2>{e.name}</h2>
            <small>
              {e.job} · {e.dept}
            </small>
          </div>
          <Badge>{employeeStatusLabel(e)}</Badge>
        </div>
        {e.status === 'suspended' && (
          <div className="alert">
            <b>Временная приостановка</b>
            {e.leaveReason ? ' · ' + e.leaveReason : ''}
            {e.leaveUntil ? ' · ориентировочно до ' + date(e.leaveUntil) : ''}
            . Право подписи и доступ в портал заморожены, личный сертификат ЭП не отзывается.
          </div>
        )}
        <div className="facts">
          {[
            ['Компания', orgTitle],
            ['Табельный номер', e.number],
            ...(e.city ? [['Город работы', e.city]] : []),
            ...(e.managerName
              ? [['Руководитель', [e.managerName, e.managerNumber].filter(Boolean).join(' · ')]]
              : []),
            ['ИНН', requisitesLabel(e, 'inn')],
            ['СНИЛС', requisitesLabel(e, 'snils')],
          ].map(([k, v]) => (
            <div key={k}>
              <small>{k}</small>
              <b>{v}</b>
            </div>
          ))}
        </div>
        <Item
          title="Личная электронная подпись"
          text={e.cert ? 'Сертификат действует по ' + date(e.cert) : 'Сертификат не внесён'}
        >
          <Badge>{expiry(e.cert)}</Badge>
        </Item>
      </Panel>
      {e.id === person && (
        <Panel title="Контакты для уведомлений">
          <div className="facts">
            <div>
              <small>Личная почта (email)</small>
              <b>{d.myContact?.email || 'Не указана'}</b>
            </div>
            <div>
              <small>Телефон</small>
              <b>{d.myContact?.phone || 'Не указан'}</b>
            </div>
          </div>
          <div className="actions">
            {d.myContact?.verifiedAt && (
              <Badge tone="ok">{'Подтверждено · ' + date(d.myContact.verifiedAt)}</Badge>
            )}
            <button
              onClick={() =>
                confirm({
                  title: d.myContact?.email || d.myContact?.phone ? 'Изменить контакты' : 'Добавить контакты',
                  help: 'Контакты используются для уведомлений о личной электронной подписи и изменениях статуса.',
                  path: 'me/contact',
                  submit: 'Сохранить контакты',
                  fields: [
                    ['email', 'Личная почта (email)', 'email', d.myContact?.email ?? ''],
                    ['phone', 'Телефон', 'tel', d.myContact?.phone ?? ''],
                  ],
                })
              }
            >
              {d.myContact?.email || d.myContact?.phone ? 'Изменить контакты' : 'Добавить контакты'}
            </button>
          </div>
        </Panel>
      )}
      {e.active && d.cases.some((c) => c.person === e.id && c.correctionStatus === 'approved') && (
        <Panel title="Кадровая запись исправлена">
          <p>
            При исправлении восстановлена базовая роль сотрудника. Для доступа к рабочим системам требуется
            отдельное согласование. Отозванные ключи VPN и доверенности не действуют.
          </p>
          {e.id === person && nav.includes('access') && (
            <div className="actions">
              <button onClick={() => go('access')}>Перейти к доступам</button>
            </div>
          )}
        </Panel>
      )}
      <Panel
        title={
          <div className="bar" style={{ width: '100%', gap: 10 }}>
            <span>Полномочия в документообороте</span>
            <button
              type="button"
              className="primary"
              style={{ minHeight: 34, padding: '4px 12px', fontSize: 13 }}
              onClick={() => setGraphEmployee(e)}
            >
              Интерактивный граф
            </button>
          </div>
        }
      >
        <Item title="Право подписи в системе" text="Договоры поставки">
          <Badge>{canSign ? 'Выдано' : 'Нет'}</Badge>
        </Item>
        <Item
          title="Подписание договора"
          text={
            !e.active
              ? 'Сотрудник уволен'
              : ready
                ? 'ЭП, МЧД и право подписи действуют'
                : signingIssue || (missing ? 'Требуется ' + missing : 'Дождитесь проверки полномочий')
          }
        >
          <Badge>{!e.active ? 'Заблокировано' : ready ? 'Разрешено' : 'Недоступно'}</Badge>
        </Item>
        <Item title="Согласование документов" text="Заявка на закупку">
          <Badge>{!e.active ? 'Заблокировано' : e.canApprove ? 'Разрешено' : 'Нет'}</Badge>
        </Item>
      </Panel>
      <Panel title="Машиночитаемые доверенности">
        {d.powers.some((p) => p.person === e.id) ? (
          <div className="accordion-list">
            {d.powers
              .filter((p) => p.person === e.id)
              .map((p) => (
                <Fragment key={p.id}>
                  {power(p)}
                  {p.revokeRequestedAt && (
                    <div className="status-banner warn">
                      Запрос на отзыв полномочий отправлен директору
                      {p.revokeRequestedReason ? `: ${p.revokeRequestedReason}` : '.'}
                    </div>
                  )}
                </Fragment>
              ))}
          </div>
        ) : (
          <Empty>Доверенностей нет</Empty>
        )}
      </Panel>
      {(personSeals.length > 0 || ['hr', 'security', 'audit'].includes(role)) && (
        <Panel title="Печати и штампы">
          {personSeals.map(seal)}
          {!personSeals.length && <Empty>Нет закреплённых печатей</Empty>}
        </Panel>
      )}
      {isHr && e.dismissalStage && (
        <div className="status-banner warn">
          {e.dismissalStage === 'awaiting_director'
            ? 'Заявка на увольнение отправлена директору и ожидает подтверждения.'
            : e.dismissalStage === 'scheduled'
              ? 'Увольнение запланировано по приказу.'
              : 'Сотрудник находится в процессе увольнения.'}
        </div>
      )}
      {isHr && e.active && !e.fired && !e.dismissalStage && e.id !== person && (
        <div className="actions">
          {e.status === 'suspended' ? (
            <button
              className="primary"
              onClick={() =>
                confirm({
                  title: 'Вернуть сотрудника в штат',
                  employee: e,
                  help: 'Сотрудник вернётся в активный штат. Ранее снятое право подписи автоматически не восстанавливается.',
                  submit: 'Вернуть в штат',
                  fields: [],
                  path: 'employees/' + e.id + '/resume',
                })
              }
            >
              Вернуть в штат
            </button>
          ) : (
            <>
              <Transfer data={d} employee={e} confirm={confirm} />
              <button
                onClick={() =>
                  confirm({
                    title: 'Приостановить (декрет / отпуск)',
                    employee: e,
                    help: 'Временно заморозит доступ в портал и право подписи без увольнения и без отзыва личной ЭП.',
                    submit: 'Приостановить доступ',
                    fields: [
                      ['confirmNumber', 'Введите табельный номер сотрудника'],
                      ['reason', 'Причина (например, декретный отпуск)', 'textarea'],
                      ['until', 'Ориентировочно до даты (необязательно)', 'date'],
                    ],
                    path: 'employees/' + e.id + '/suspend',
                  })
                }
              >
                Приостановить
              </button>
            </>
          )}
          <button
            className="danger"
            onClick={() =>
              confirm({
                title: 'Уволить сотрудника',
                employee: e,
                help: 'Сверьте сотрудника с приказом. В момент увольнения закроются корпоративные доступы и использование печатей. Личный сертификат останется действующим.',
                submit: 'Подтвердить увольнение',
                fields: [
                  ['confirmNumber', 'Введите табельный номер из приказа'],
                  ['orderNo', 'Номер приказа'],
                  ['reasonCode', 'Основание'],
                  ['effectiveAt', 'Время увольнения · оставьте пустым для немедленного', 'datetime-local'],
                ],
                path: 'employments/' + e.id + '/dismiss',
                danger: true,
                version: e.version,
              })
            }
          >
            Уволить сотрудника
          </button>
          {revokablePowers.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (revokablePowers.length === 1) {
                  const p = revokablePowers[0]
                  confirm({
                    title: 'Отозвать полномочия',
                    employee: e,
                    help: `Доверенность ${p.id} · ${p.scope}. Запрос на отзыв будет отправлен директору.`,
                    submit: 'Отправить директору',
                    fields: [['comment', 'Причина отзыва', 'textarea']],
                    path: 'powers/' + p.id + '/request-revoke',
                    version: p.version,
                  })
                } else {
                  setError('')
                  setRevokePicker({
                    employee: e,
                    powers: revokablePowers,
                    powerId: revokablePowers[0].id,
                    comment: '',
                  })
                }
              }}
            >
              Отозвать полномочия
            </button>
          )}
        </div>
      )}
    </>
  )
}
