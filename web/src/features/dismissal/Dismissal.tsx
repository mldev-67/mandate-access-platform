import { lazy, Suspense, useState } from 'react'

const DismissalOrderPdfModal = lazy(() =>
  import('./DismissalOrderPdf').then((m) => ({ default: m.DismissalOrderPdfModal })),
)
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faChevronDown, faCheck } from '@fortawesome/free-solid-svg-icons'
import {
  type Data,
  type Person,
  type Form,
  type Dismissal,
  type DismissalProgress,
  time,
} from '../../api/model'
import { Badge, Modal } from '../../components/ui'
import { CounterpartyNotices } from '../security/Counterparties'

const ackStatusLabels: Record<NonNullable<Dismissal['ack_status']>, { label: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' }> = {
  pending: { label: 'Ожидает', tone: 'warn' },
  acknowledged: { label: 'Ознакомлен', tone: 'ok' },
  refused: { label: 'Отказ от ознакомления', tone: 'bad' },
  impossible: { label: 'Невозможно ознакомить', tone: 'neutral' },
}

const warning =
  'Восстановится только базовая роль сотрудника. Прежние права и отозванные ключи VPN останутся отключёнными. Для замены отозванной МЧД нужна новая заявка.'

export function dismissalStageInfo(c: Dismissal): {
  label: string
  tone: 'ok' | 'warn' | 'bad' | 'neutral' | ''
} {
  const future = new Date(c.effective) > new Date()
  if (c.cancelled || c.stage === 'cancelled') {
    return c.directorRejectedAt
      ? { label: 'Отклонено директором', tone: 'bad' }
      : { label: 'Приказ отменён', tone: 'neutral' }
  }
  if (c.stage === 'awaiting_director') {
    return { label: 'Ждёт подтверждения директора', tone: 'warn' }
  }
  if (c.stage === 'scheduled' || (!c.stage && future)) {
    return { label: 'Ожидает даты', tone: 'warn' }
  }
  if (c.correctionStatus === 'approved' || c.stage === 'corrected') {
    return { label: 'Запись исправлена', tone: 'neutral' }
  }
  if (c.correctionStatus === 'pending') {
    return { label: 'У ИБ', tone: 'warn' }
  }
  if (c.correctionStatus === 'rejected') {
    return { label: 'Исправление отклонено', tone: 'bad' }
  }
  if (c.stage === 'completed') {
    return { label: 'Дело закрыто', tone: 'ok' }
  }
  if (c.stage === 'in_progress') {
    const pct = Math.max(0, Math.min(100, Math.round(c.progress?.percent ?? 0)))
    return {
      label: `В процессе · ${pct}%`,
      tone: c.pending ? 'warn' : 'ok',
    }
  }
  return c.pending
    ? { label: 'Ожидает исполнения', tone: 'warn' }
    : { label: 'Дело закрыто', tone: 'ok' }
}

export function DismissalProgressBar({
  progress,
  compact = false,
}: {
  progress: DismissalProgress
  compact?: boolean
}) {
  const pct = Math.max(0, Math.min(100, Math.round(progress.percent)))
  const checks: { label: string; done: boolean }[] = []

  if (progress.powersTotal > 0) {
    checks.push({
      label: `МЧД отозваны: ${progress.powersDone}/${progress.powersTotal}`,
      done: progress.powersDone >= progress.powersTotal,
    })
  }
  if (progress.sealsTotal > 0) {
    checks.push({
      label: `Печати возвращены: ${progress.sealsDone}/${progress.sealsTotal}`,
      done: progress.sealsDone >= progress.sealsTotal,
    })
  }
  if (progress.equipmentTotal > 0) {
    checks.push({
      label: `Техника возвращена: ${progress.equipmentDone}/${progress.equipmentTotal}`,
      done: progress.equipmentDone >= progress.equipmentTotal,
    })
  }
  if (progress.rpaTotal > 0) {
    checks.push({
      label:
        progress.rpaTotal > 1
          ? `RPA / API отключены: ${progress.rpaDone}/${progress.rpaTotal}`
          : 'RPA / API отключены',
      done: progress.rpaDone >= progress.rpaTotal,
    })
  }
  if (progress.counterpartyTotal > 0) {
    checks.push({
      label: `Контрагенты уведомлены (ст. 189 ГК): ${progress.counterpartyDone}/${progress.counterpartyTotal}`,
      done: progress.counterpartyDone >= progress.counterpartyTotal,
    })
  }
  checks.push({
    label: `Уведомление сотруднику: ${progress.mailDone ? 'готово' : 'ожидает'}`,
    done: progress.mailDone,
  })
  checks.push({
    label: `Подтверждение ИБ: ${progress.securityConfirmed ? 'готово' : 'ожидает'}`,
    done: progress.securityConfirmed,
  })

  return (
    <div className={'progress-wrap' + (compact ? ' compact' : '')}>
      <div className="progress-head">
        <span className="progress-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <span
            className={'progress-fill' + (pct >= 100 ? ' done' : '')}
            style={{ width: `${pct}%` }}
          />
        </span>
        <span className="progress-pct">{pct}%</span>
      </div>
      {!compact && (
        <div className="progress-checks">
          {checks.map((ch) => (
            <span key={ch.label} className={'progress-chip' + (ch.done ? ' done' : '')}>
              {ch.done && <FontAwesomeIcon icon={faCheck} aria-hidden="true" />}
              {ch.label}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

type Props = {
  record: Dismissal
  employee: Person
  org: string
  csrf: string
  company: string
  role: string
  confirm: (form: Form) => void
  send?: (path: string, body?: object, version?: number) => Promise<boolean>
  busy?: boolean
  tasks: (items: Data['tasks']) => React.ReactNode
  data: Data
  defaultExpanded?: boolean
  onOpenEmployee?: (personId: string) => void
}

export function DismissalDetails({
  record: c,
  employee: e,
  org,
  csrf,
  company,
  role,
  confirm,
  send,
  busy = false,
  tasks,
  data,
  defaultExpanded = false,
  onOpenEmployee,
}: Props) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [t8Open, setT8Open] = useState(false)
  const [t8Status, setT8Status] = useState<NonNullable<Dismissal['ack_status']>>(c.ack_status ?? 'pending')
  const [t8Note, setT8Note] = useState(c.ack_note ?? '')
  const [t8Scan, setT8Scan] = useState(c.order_scan_ref ?? '')
  const [t8Location, setT8Location] = useState(c.original_location ?? '')
  const [t8PaperReturned, setT8PaperReturned] = useState(!!c.paper_powers_returned)
  const [t8Busy, setT8Busy] = useState(false)
  const [t8Error, setT8Error] = useState('')
  const [t8PdfOpen, setT8PdfOpen] = useState(false)
  const ackMeta = ackStatusLabels[c.ack_status ?? 'pending'] ?? ackStatusLabels.pending
  const hr = role === 'hr'

  const openT8 = () => {
    setT8Status(c.ack_status ?? 'pending')
    setT8Note(c.ack_note ?? '')
    setT8Scan(c.order_scan_ref ?? '')
    setT8Location(c.original_location ?? '')
    setT8PaperReturned(!!c.paper_powers_returned)
    setT8Error('')
    setT8Open(true)
  }

  const submitT8 = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (t8Busy) return
    setT8Busy(true)
    setT8Error('')
    const payload = {
      ackStatus: t8Status,
      ackNote: t8Note.trim() || undefined,
      orderScanRef: t8Scan.trim() || undefined,
      originalLocation: t8Location.trim() || undefined,
      paperPowersReturned: t8PaperReturned,
    }
    try {
      if (send) {
        const ok = await send(id + '/t8-meta', payload)
        if (ok) setT8Open(false)
        else setT8Error('Не удалось сохранить сведения Т-8')
      } else {
        const res = await fetch(
          '/api/v1/orgs/' + encodeURIComponent(org) + '/cases/' + encodeURIComponent(c.id) + '/t8-meta',
          {
            method: 'POST',
            signal: AbortSignal.timeout(15000),
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
            body: JSON.stringify(payload),
          },
        )
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { message?: string }
          setT8Error(errData.message || 'Не удалось сохранить сведения Т-8')
        } else {
          setT8Open(false)
        }
      }
    } catch {
      setT8Error('Ошибка сети при сохранении сведений Т-8')
    } finally {
      setT8Busy(false)
    }
  }
  const director = role === 'director'
  const security = role === 'security'
  const waiting = c.correctionStatus === 'pending'
  const corrected = c.correctionStatus === 'approved'
  const rejected = c.correctionStatus === 'rejected'
  const awaitingDirector = !c.cancelled && c.stage === 'awaiting_director'
  const future = !awaitingDirector && new Date(c.effective) > new Date()
  const showProgress =
    !!c.progress && !c.cancelled && !awaitingDirector && !corrected && c.stage !== 'scheduled'
  const stageBadge = dismissalStageInfo(c)
  const id = 'cases/' + c.id
  const context = [e.number, e.job, company, 'Приказ ' + c.order].filter(Boolean).join(' · ')

  const approveDirector = () => {
    if (send) {
      void send(id + '/director-approve', {})
    } else {
      confirm({
        title: 'Подтвердить увольнение?',
        help: e.name + ' · ' + e.number + ' · Приказ ' + c.order + '. После подтверждения начнётся отзыв доступов и документов.',
        path: id + '/director-approve',
        submit: 'Подтвердить увольнение',
        fields: [],
      })
    }
  }

  const rejectDirector = () =>
    confirm({
      title: 'Отклонить увольнение?',
      help: e.name + ' · ' + e.number + ' · Приказ ' + c.order + '. Укажите причину отклонения для отдела кадров.',
      path: id + '/director-reject',
      submit: 'Отклонить',
      fields: [['comment', 'Причина отклонения', 'textarea']],
      danger: true,
    })

  const cancelOrder = (buttonLabel: string) =>
    confirm({
      title: 'Отменить приказ ' + c.order + '?',
      help: e.name + ' · ' + e.number + ' · ' + company + ' · ' + time(c.effective),
      path: 'employments/' + c.person + '/cancel',
      fields: [['reasonCode', 'Причина отмены', 'textarea']],
      body: { orderNo: c.order },
      submit: buttonLabel,
      danger: true,
    })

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
          {onOpenEmployee ? (
            <span
              role="link"
              tabIndex={0}
              className="emp-card-link"
              title="Открыть карточку сотрудника"
              onClick={(ev) => {
                ev.stopPropagation()
                onOpenEmployee(e.id)
              }}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault()
                  ev.stopPropagation()
                  onOpenEmployee(e.id)
                }
              }}
            >
              {e.name}
            </span>
          ) : (
            <strong>{e.name}</strong>
          )}
          <small>{context}</small>
          {c.stage === 'in_progress' && c.progress && !expanded && (
            <div className="accordion-progress-mini">
              <DismissalProgressBar progress={c.progress} compact />
            </div>
          )}
        </div>
        <div className="accordion-meta">
          <Badge tone={stageBadge.tone}>{stageBadge.label}</Badge>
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

          <div className="detail-section t8-meta">
            <div className="bar">
              <strong>{c.form_type || 'Форма Т-8'} · Ознакомление и оригинал приказа</strong>
              <div className="actions">
                <Badge tone={ackMeta.tone}>{ackMeta.label}</Badge>
                <button
                  type="button"
                  className="primary"
                  onClick={() => setT8PdfOpen(true)}
                >
                  Приказ Т-8 (PDF)
                </button>
                {hr && (
                  <button type="button" onClick={openT8}>
                    Заполнить Т-8 / ознакомление
                  </button>
                )}
              </div>
            </div>
            <div className="facts">
              <div>
                <small>Форма приказа</small>
                <b>{c.form_type || 'Форма Т-8'}</b>
              </div>
              <div>
                <small>Ознакомление</small>
                <b>{ackMeta.label}{c.ack_at ? ' · ' + time(c.ack_at) : ''}</b>
              </div>
              <div>
                <small>Место хранения оригинала</small>
                <b>{c.original_location || 'Не указано'}</b>
              </div>
              <div>
                <small>PDF приказа</small>
                <b>Сформирован автоматически · ожидает подписей обеих сторон</b>
              </div>
              <div>
                <small>Скан приказа</small>
                <b>{c.order_scan_ref || 'Не приложен'}</b>
              </div>
              <div>
                <small>Бумажные доверенности</small>
                <b>{c.paper_powers_returned ? 'Возвращены' : 'Не отмечено'}</b>
              </div>
            </div>
            {c.ack_note && (
              <small>Примечание по ознакомлению: {c.ack_note}</small>
            )}
          </div>

          {c.directorRejectedAt && (
            <div className="alert">
              <b>Отклонено директором</b>
              {c.directorRejectedBy ? ' · ' + c.directorRejectedBy : ''}
              {' · ' + time(c.directorRejectedAt)}
              {c.directorRejectReason ? ' · ' + c.directorRejectReason : ''}
            </div>
          )}

          {c.directorApprovedAt && !c.directorRejectedAt && (
            <div className="status-banner ok">
              Подтверждено директором · {time(c.directorApprovedAt)}
              {c.directorApprovedBy ? ' · ' + c.directorApprovedBy : ''}
            </div>
          )}

          {showProgress && c.progress && <DismissalProgressBar progress={c.progress} />}

          {c.cancelled ? (
            !c.directorRejectedAt && (
              <p>
                Отменён · {time(c.cancelled)} · {c.cancelledBy} · {c.cancelReason}
              </p>
            )
          ) : awaitingDirector ? (
            <>
              {hr && (
                <div className="status-banner warn">
                  Заявка отправлена директору. После подтверждения начнётся отзыв доступов и документов.
                </div>
              )}
              {director && (
                <div className="actions">
                  <button
                    type="button"
                    className="primary"
                    disabled={busy}
                    onClick={approveDirector}
                  >
                    Подтвердить увольнение
                  </button>
                  <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={rejectDirector}
                  >
                    Отклонить
                  </button>
                </div>
              )}
              {hr && (
                <div className="actions">
                  <button
                    type="button"
                    className="danger"
                    onClick={() => cancelOrder('Отменить заявку')}
                  >
                    Отменить заявку
                  </button>
                </div>
              )}
            </>
          ) : future ? (
            hr && (
              <div className="actions">
                <button type="button" onClick={() => cancelOrder('Отменить приказ')}>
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
      {t8Open && (
        <Modal title={'Форма Т-8 · Приказ ' + c.order} close={() => setT8Open(false)}>
          <form className="stack" onSubmit={(ev) => void submitT8(ev)}>
            <small>{e.name} · {e.number} · {company}</small>
            <label>
              Статус ознакомления
              <select
                value={t8Status}
                onChange={(ev) => setT8Status(ev.target.value as NonNullable<Dismissal['ack_status']>)}
              >
                <option value="pending">Ожидает</option>
                <option value="acknowledged">Ознакомлен</option>
                <option value="refused">Отказ от ознакомления</option>
                <option value="impossible">Невозможно ознакомить</option>
              </select>
            </label>
            <label>
              Примечание по ознакомлению
              <textarea
                maxLength={240}
                value={t8Note}
                onChange={(ev) => setT8Note(ev.target.value)}
                placeholder="Дата, свидетели при отказе, отправка уведомления…"
              />
            </label>
            <label>
              Место хранения оригинала приказа
              <input
                type="text"
                maxLength={120}
                value={t8Location}
                onChange={(ev) => setT8Location(ev.target.value)}
                placeholder="Например, Архив кадров, шкаф 2, папка 2026"
              />
            </label>
            <label>
              Ссылка / идентификатор скана приказа
              <input
                type="text"
                maxLength={120}
                value={t8Scan}
                onChange={(ev) => setT8Scan(ev.target.value)}
                placeholder="Например, arch://t8-2026-014.pdf"
              />
            </label>
            <label className="cmd-check">
              <input
                type="checkbox"
                checked={t8PaperReturned}
                onChange={(ev) => setT8PaperReturned(ev.target.checked)}
              />
              <span>Бумажные доверенности возвращены</span>
            </label>
            {t8Error && <div role="alert" className="alert">{t8Error}</div>}
            <div className="actions">
              <button type="button" onClick={() => setT8Open(false)}>Отмена</button>
              <button type="submit" className="primary" disabled={t8Busy}>
                {t8Busy ? 'Сохраняем…' : 'Сохранить Т-8'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {t8PdfOpen && (
        <Suspense
          fallback={
            <div className="modal-skeleton" role="status" aria-live="polite">
              Загрузка приказа…
            </div>
          }
        >
          <DismissalOrderPdfModal
            dismissal={c}
            employee={e}
            org={{ id: org, title: company, city: e.city || '', name: e.name, person: e.id, role }}
            data={data}
            onClose={() => setT8PdfOpen(false)}
          />
        </Suspense>
      )}
    </div>
  )
}
