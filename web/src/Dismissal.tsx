import { useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faChevronDown } from '@fortawesome/free-solid-svg-icons'
import { type Data, type Person, type Form, type Dismissal, time } from './model'
import { Badge } from './ui'
import { CounterpartyNotices } from './Counterparties'

const warning =
  'Восстановится только базовая роль сотрудника. Прежние права и отозванные ключи VPN останутся отключёнными. Для замены отозванной МЧД нужна новая заявка.'
type Props = {
  record: Dismissal
  employee: Person
  org: string
  csrf: string
  company: string
  role: string
  confirm: (form: Form) => void
  tasks: (items: Data['tasks']) => React.ReactNode
  data: Data
}

export function DismissalDetails({
  record: c,
  employee: e,
  org,
  csrf,
  company,
  role,
  confirm,
  tasks,
  data,
}: Props) {
  const [expanded, setExpanded] = useState(false)
  const hr = role === 'hr'
  const security = role === 'security'
  const waiting = c.correctionStatus === 'pending'
  const corrected = c.correctionStatus === 'approved'
  const rejected = c.correctionStatus === 'rejected'
  const future = new Date(c.effective) > new Date()
  const label = c.cancelled
    ? 'Приказ отменён'
    : future
      ? 'Ожидает даты'
      : corrected
        ? 'Запись исправлена'
        : waiting
          ? 'У ИБ'
          : rejected
            ? 'Исправление отклонено'
            : c.pending
              ? 'Ожидает исполнения'
              : 'Дело закрыто'
  const id = 'cases/' + c.id
  const context = [e.number, e.job, company, 'Приказ ' + c.order].filter(Boolean).join(' · ')
  const review = (approve: boolean) =>
    confirm({
      title: approve ? 'Одобрить исправление?' : 'Отклонить исправление?',
      help:
        e.name +
        ' · ' +
        e.number +
        ' · ' +
        company +
        '. Исправление ' +
        c.correctionNo +
        '. ' +
        (approve ? warning : 'Доступы останутся закрытыми. Укажите причину для кадровика.'),
      path: id + '/review',
      submit: approve ? 'Подтвердить исправление' : 'Отклонить',
      fields: approve ? [] : [['comment', 'Причина отказа', 'textarea']],
      body: approve ? { approve, comment: '' } : { approve },
      danger: !approve,
    })
  const request = () =>
    confirm({
      title: 'Исправить увольнение',
      help: 'Приказ ' + c.order + ' от ' + time(c.effective) + '. Решение принимает служба ИБ. ' + warning,
      employee: e,
      path: id + '/correct',
      submit: 'Передать в ИБ',
      fields: [
        ['confirmNumber', 'Введите табельный номер из приказа'],
        ['correctionNo', 'Номер исправляющего приказа'],
        ['reasonCode', 'Основание исправления', 'textarea'],
      ],
    })
  return (
    <div className={'accordion-card' + (expanded ? ' is-open' : '')}>
      <button
        type="button"
        className="accordion-head"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <div className="accordion-title">
          <strong>{e.name}</strong>
          <small>{context}</small>
        </div>
        <div className="accordion-meta">
          <Badge>{label}</Badge>
          <span className="accordion-chevron" aria-hidden="true">
            <FontAwesomeIcon icon={faChevronDown} />
          </span>
        </div>
      </button>
      {expanded && (
        <div className="accordion-body">
          <div className="facts">
            <div>
              <small>Приказ</small>
              <b>{c.order}</b>
            </div>
            <div>
              <small>Дата действия</small>
              <b>{time(c.effective)}</b>
            </div>
            <div>
              <small>Подразделение</small>
              <b>{e.dept}</b>
            </div>
            <div>
              <small>Основание</small>
              <b>{c.reason}</b>
            </div>
          </div>
          {c.cancelled ? (
            <p>
              Отменён · {time(c.cancelled)} · {c.cancelledBy} · {c.cancelReason}
            </p>
          ) : future ? (
            hr && (
              <div className="actions">
                <button
                  onClick={() =>
                    confirm({
                      title: 'Отменить приказ ' + c.order + '?',
                      help: e.name + ' · ' + e.number + ' · ' + company + ' · ' + time(c.effective),
                      path: 'employments/' + c.person + '/cancel',
                      fields: [['reasonCode', 'Причина отмены', 'textarea']],
                      body: { orderNo: c.order },
                      submit: 'Отменить приказ',
                      danger: true,
                    })
                  }
                >
                  Отменить приказ
                </button>
              </div>
            )
          ) : (
            <>
              <div className="detail-section">
                {tasks(
                  data.tasks.filter(
                    (t) => t.case_id === c.id || (!t.case_id && t.person === c.person && !corrected),
                  ),
                )}
              </div>
              {!corrected && data.powers.some((p) => p.person === c.person && p.status === 'registering') && (
                <p>Ждём ответ ФНС по регистрации доверенности.</p>
              )}
              {!corrected && data.powers.some((p) => p.person === c.person && p.status === 'revoking') && (
                <p className="alert">
                  Внутренний доступ закрыт, но отзыв МЧД ещё не подтверждён ФНС. До квитанции внешнее
                  подписание личной ЭП в ЭДО (Диадок/СБИС) может оставаться доступным.
                </p>
              )}
              <div className="detail-section">
                <p>
                  <small>
                    Уведомление сотруднику о личной ЭП (авторассылка · почта / SMS) ·{' '}
                    <b>{c.mail ?? 'Ожидает отправки'}</b>
                  </small>
                </p>
                {(c.counterpartyTotal ?? 0) > 0 && (
                  <p className={(c.counterpartyCriticalPending ?? 0) > 0 ? 'alert' : ''}>
                    {(c.counterpartySent ?? 0) >= (c.counterpartyTotal ?? 0) ? (
                      <b>
                        Уведомление контрагентам отправлено ({c.counterpartySent} из {c.counterpartyTotal}
                        {c.counterpartyLastAt ? ' · ' + time(c.counterpartyLastAt) : ''})
                      </b>
                    ) : (
                      <>
                        Уведомление контрагентам (ст. 189 ГК РФ): отправлено{' '}
                        <b>
                          {c.counterpartySent ?? 0} из {c.counterpartyTotal}
                        </b>
                        {(c.counterpartyCriticalPending ?? 0) > 0
                          ? ` · критичных ожидают: ${c.counterpartyCriticalPending}`
                          : ''}
                        . Исполнитель — юрист.
                      </>
                    )}
                  </p>
                )}
                {c.rpaTaskId && (
                  <p>
                    <small>
                      Проверка RPA / API-ключей / автоподписания ·{' '}
                      <b>{c.rpaDone ? 'Отключено и проверено' : 'Ожидает проверки ИТ/ИБ'}</b>
                    </small>
                  </p>
                )}
                {c.securityConfirmedAt && (
                  <p className="status-banner ok">
                    Выполнение задач подтверждено ИБ · {time(c.securityConfirmedAt)}
                    {c.securityConfirmedBy ? ' · ' + c.securityConfirmedBy : ''}
                  </p>
                )}
              </div>
              {(c.counterpartyTotal ?? 0) > 0 &&
                ['legal', 'security', 'director', 'hr', 'audit'].includes(role) && (
                  <CounterpartyNotices
                    org={org}
                    csrf={csrf}
                    role={role}
                    caseId={c.id}
                    title="Связанные контрагенты (ст. 189 ГК РФ)"
                  />
                )}
              {c.correctionStatus && (
                <div className="detail-section">
                  <p>
                    <b>Исправление {c.correctionNo}</b> · {c.correctionReason}
                  </p>
                  {c.correctionComment && <p>Решение ИБ · {c.correctionComment}</p>}
                  {corrected && (
                    <>
                      <p>
                        Исправлено{c.correctedAt ? ' · ' + time(c.correctedAt) : ''}. Прежние права,
                        отозванные МЧД и ключи VPN не восстановлены.
                      </p>
                      {(security || hr) && (
                        <p>
                          {c.replacementProfile
                            ? 'Новый профиль VPN · ' + c.replacementProfile
                            : 'Если у сотрудника нет действующего профиля VPN, обратитесь в ИТ.'}
                        </p>
                      )}
                    </>
                  )}
                  {waiting && (
                    <p>
                      {c.pending
                        ? 'Для одобрения закройте задачи по увольнению и дождитесь подтверждения отзыва МЧД.'
                        : warning}
                    </p>
                  )}
                </div>
              )}
              {hr && !e.active && !waiting && !corrected && (
                <div className="actions">
                  <button onClick={request}>
                    {rejected ? 'Подать исправление повторно' : 'Исправить увольнение'}
                  </button>
                </div>
              )}
              {security && waiting && (
                <div className="actions">
                  <button onClick={() => review(false)}>Отклонить</button>
                  <button disabled={c.pending} className="primary" onClick={() => review(true)}>
                    Одобрить исправление
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
