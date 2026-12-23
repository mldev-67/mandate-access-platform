import { type Data, type Person, type Form, type Dismissal, time } from './model'
import { Item, Badge } from './ui'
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
  const context = [company, e.dept, e.job].join(' · ')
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
    <div className="block">
      <Item title={e.name + ' · ' + e.number} text={context}>
        <Badge>{label}</Badge>
      </Item>
      <p>
        Приказ {c.order} · {time(c.effective)} · {c.reason}
      </p>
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
          {tasks(
            data.tasks.filter(
              (t) => t.case_id === c.id || (!t.case_id && t.person === c.person && !corrected),
            ),
          )}
          {!corrected && data.powers.some((p) => p.person === c.person && p.status === 'registering') && (
            <p>Ждём ответ ФНС по регистрации доверенности.</p>
          )}
          {!corrected && data.powers.some((p) => p.person === c.person && p.status === 'revoking') && (
            <p className="alert">
              Внутренний доступ закрыт, но отзыв МЧД ещё не подтверждён ФНС. До квитанции внешнее подписание
              личной ЭП в ЭДО (Диадок/СБИС) может оставаться доступным.
            </p>
          )}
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
            <div>
              <p>
                <b>Исправление {c.correctionNo}</b> · {c.correctionReason}
              </p>
              {c.correctionComment && <p>Решение ИБ · {c.correctionComment}</p>}
              {corrected && (
                <>
                  <p>
                    Исправлено{c.correctedAt ? ' · ' + time(c.correctedAt) : ''}. Прежние права, отозванные
                    МЧД и ключи VPN не восстановлены.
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
  )
}
