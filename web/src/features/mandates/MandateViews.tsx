import { FontAwesomeIcon as I } from '@fortawesome/react-fontawesome'
import { faChevronRight } from '@fortawesome/free-solid-svg-icons'
import { FnsStatus } from '../../components/Fns'
import { powerDetails, powerStepper } from './PowerViews'
import { type Data, type Form, type Mandate, date } from '../../api/model'
import { type Tab, revisionNote } from '../../app/chrome'

export type MandateViewProps = {
  m: Mandate
  data: Data
  orgTitle: string
  role: string
  person: string
  userLogin: string
  director: boolean
  isHr: boolean
  legal: boolean
  busy: boolean
  name: (id?: string | null) => string
  go: (key: Tab, id?: string) => void
  send: (path: string, body?: object, version?: number, targetOrg?: string) => Promise<boolean>
  confirm: (f: Form) => void
  setError: (message: string) => void
  newMandate: (m?: Mandate, requestedScope?: string) => void
}

export function mandate({
  m,
  data: d,
  orgTitle,
  role,
  person,
  userLogin,
  director,
  isHr,
  legal,
  busy,
  name,
  go,
  send,
  confirm,
  setError,
  newMandate,
}: MandateViewProps) {
  const path = 'mandates/' + m.id + '/'
  const body = { revision: m.revision }
  const power = d.powers.find((p) => p.id === m.power)
  const hi = m.holderInfo
  return (
    <div className="block" key={m.id}>
      {powerDetails({ p: m, request: m, data: d, orgTitle, name })}
      {hi && (
        <div className="holder-card">
          <div className="bar">
            <strong>Карточка держателя МЧД</strong>
            <button type="button" onClick={() => go('workspace')}>
              Связаться с сотрудником
            </button>
          </div>
          <div className="facts">
            {hi.name && (
              <div>
                <small>ФИО</small>
                <b>{hi.name}</b>
              </div>
            )}
            {hi.orgTitle && (
              <div>
                <small>Юрлицо</small>
                <b>{hi.orgTitle}</b>
              </div>
            )}
            {hi.job && (
              <div>
                <small>Должность</small>
                <b>{hi.job}</b>
              </div>
            )}
            {hi.dept && (
              <div>
                <small>Отдел</small>
                <b>{hi.dept}</b>
              </div>
            )}
            <div>
              <small>Непосредственный руководитель</small>
              <b>{hi.managerName || 'Не назначен'}</b>
            </div>
            <div>
              <small>Рабочие контакты</small>
              <b>{[hi.workEmail, hi.workPhone].filter(Boolean).join(' · ') || 'Не указаны'}</b>
            </div>
            <div>
              <small>МЧД (действ. / отозв.)</small>
              <b>
                {hi.activePowersCount ?? 0} / {hi.revokedPowersCount ?? 0}
              </b>
            </div>
            <div>
              <small>Срок ЭП</small>
              <b>{hi.certUntil ? date(hi.certUntil) : 'Не указан'}</b>
            </div>
          </div>
        </div>
      )}
      {powerStepper({ powerStatus: m.stage === 'manager' ? 'manager' : m.status })}
      {power && <FnsStatus power={power} />}
      {m.managerNote && (
        <p>
          <b>Примечание руководителя</b> · {m.managerNote}
        </p>
      )}
      {m.managerComment && (
        <p>
          <b>Комментарий руководителя</b> · {m.managerComment}
        </p>
      )}
      {role === 'manager' && m.stage === 'manager' && m.person !== person && (
        <form
          key={m.id + '-mgr-' + m.revision}
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            const managerNote = String(new FormData(e.currentTarget).get('managerNote') ?? '')
              .trim()
              .replace(/[\r\n\t]+/g, ' ')
            void send(path + 'manager-approve', {
              ...body,
              ...(managerNote ? { managerNote } : {}),
            })
          }}
        >
          <label>
            Обоснование / доп. функция (необязательно)
            <textarea
              name="managerNote"
              maxLength={240}
              defaultValue={m.managerNote ?? ''}
              placeholder="Укажите основание, если полномочия выходят за типовую должность"
            />
          </label>
          <div className="actions">
            <button
              type="button"
              className="danger"
              onClick={() =>
                confirm({
                  title: 'Отклонить заявку на МЧД',
                  help: name(m.person) + ' · ' + orgTitle + ' · ' + m.scope,
                  submit: 'Отклонить',
                  path: path + 'manager-reject',
                  fields: [['comment', 'Причина отклонения', 'textarea']],
                  body,
                  danger: true,
                })
              }
            >
              Отклонить
            </button>
            <button type="submit" className="primary" disabled={busy}>
              Согласовать
            </button>
          </div>
        </form>
      )}
      {legal && m.stage === 'legal' && m.person === person && (
        <p className="alert" role="status">
          Это ваша собственная заявка на МЧД — по внутренним правилам (ЛНА) её должен проверить и согласовать другой юрист.
        </p>
      )}
      {legal && m.stage === 'legal' && m.person !== person && (
        <form
          key={m.id + '-' + m.revision}
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            const scope = String(new FormData(e.currentTarget).get('scope') ?? '')
              .trim()
              .replace(/[\r\n\t]+/g, ' ')
            if (!scope) {
              setError('Проверьте формулировку полномочий')
              return
            }
            void send(path + 'approve', { ...body, scope })
          }}
        >
          <label>
            Согласованная формулировка
            <textarea name="scope" required maxLength={240} defaultValue={m.scope} />
          </label>
          <div className="actions">
            <button
              type="button"
              className="danger"
              onClick={() =>
                confirm({
                  title: 'Отказать в заявке на МЧД',
                  help: name(m.person) + ' · ' + orgTitle + ' · ' + m.scope,
                  submit: 'Отказать',
                  path: path + 'reject',
                  fields: [['comment', 'Причина отказа', 'textarea']],
                  body,
                  danger: true,
                })
              }
            >
              Отказать
            </button>
            <button
              type="button"
              onClick={() =>
                confirm({
                  title: 'Вернуть на доработку',
                  help: name(m.person) + ' · ' + orgTitle + ' · ' + m.scope,
                  submit: 'Вернуть сотруднику',
                  path: path + 'return',
                  fields: [revisionNote],
                  body,
                })
              }
            >
              Вернуть на доработку
            </button>
            <button type="submit" className="primary" disabled={busy}>
              Одобрить и передать на подпись
            </button>
          </div>
        </form>
      )}
      {m.note && ['returned', 'cancelled'].includes(m.status) && (
        <p>
          <b>{m.status === 'returned' ? 'Что исправить' : 'Причина'}</b> · {m.note}
        </p>
      )}
      <div className="actions">
        {(m.person === person || m.submittedBy === userLogin || director || isHr) &&
          m.stage === 'returned' && (
            <button className="primary" onClick={() => newMandate(m)}>
              Исправить заявку
            </button>
          )}
        {(m.person === person || m.submittedBy === userLogin) &&
          ['manager', 'legal', 'returned'].includes(m.stage) &&
          !m.power && (
            <button
              type="button"
              className="danger"
              onClick={() =>
                confirm({
                  title: 'Отозвать заявку на МЧД',
                  help:
                    name(m.person) +
                    ' · ' +
                    orgTitle +
                    ' · ' +
                    m.scope +
                    '. Заявка будет отменена и снята с рассмотрения.',
                  submit: 'Отозвать заявку',
                  path: path + 'withdraw',
                  fields: [],
                  danger: true,
                })
              }
            >
              Отозвать заявку
            </button>
          )}
        {m.power && (director || m.person === person) && (
          <button onClick={() => go(director ? 'powers' : 'me', m.power!)}>
            {m.power} <I icon={faChevronRight} />
          </button>
        )}
      </div>
    </div>
  )
}
