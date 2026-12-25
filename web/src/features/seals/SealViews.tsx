import { Badge } from '../../components/ui'
import { type Data, type Form, type Seal } from '../../api/model'

export function sealCustody(s: Seal): { code: string; label: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' } {
  if (s.lost || s.custody_status === 'lost') return { code: 'lost', label: 'Утрата', tone: 'bad' }
  if (s.custody_status === 'missing') return { code: 'missing', label: 'Расхождение', tone: 'bad' }
  if (s.custody_status === 'returned_hr')
    return { code: 'returned_hr', label: 'Принята кадрами — ждёт юриста', tone: 'warn' }
  if (s.custody_status === 'issued' || s.person) return { code: 'issued', label: 'Выдана', tone: 'warn' }
  return { code: 'legal', label: 'В юротделе', tone: 'ok' }
}

export type SealRowProps = {
  s: Seal
  data: Data
  orgId: string
  userLogin: string
  busy: boolean
  legal: boolean
  isHr: boolean
  name: (id?: string | null) => string
  setStamp: (s: Seal) => void
  confirm: (f: Form) => void
  send: (path: string, body?: object, version?: number, targetOrg?: string) => Promise<boolean>
}

export function seal({
  s,
  data: d,
  orgId,
  userLogin,
  busy,
  legal,
  isHr,
  name,
  setStamp,
  confirm,
  send,
}: SealRowProps) {
  const blocked = !!s.person && !d.employees.find((e) => e.id === s.person)?.active
  const custody = sealCustody(s)
  const path = 'seals/' + s.id + '/'
  const sealTitle = s.serial_no ? `${s.serial_no} · ${s.id}` : s.id
  const locationText =
    custody.code === 'returned_hr'
      ? 'Принята кадрами — ожидает подтверждения юротделом'
      : custody.code === 'legal'
        ? 'В юротделе'
        : s.person
          ? 'У сотрудника: ' + name(s.person)
          : 'Без держателя'
  return (
    <div key={s.id} className="seal-row">
      <button type="button" className="seal-row-main" onClick={() => setStamp(s)}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <strong>{sealTitle}</strong>
          {orgId === 'all' && s.orgCode && <Badge tone="">{s.orgCode}</Badge>}
        </div>
        <small>
          {[locationText, s.label, s.requested_by ? 'Запросил: ' + name(s.requested_by) : null]
            .filter(Boolean)
            .join(' · ')}
        </small>
        {s.discrepancy_note && (
          <small className="seal-discrepancy">Расхождение: {s.discrepancy_note}</small>
        )}
      </button>
      <div className="actions">
        <Badge tone={blocked && custody.code === 'issued' ? 'bad' : custody.tone}>
          {blocked && custody.code === 'issued' ? 'Заблокировано' : custody.label}
        </Badge>
        <button type="button" onClick={() => setStamp(s)}>
          Оттиск и история
        </button>
        {custody.code === 'legal' && !s.person && !s.lost && (
          s.requested_by ? (
            <Badge tone="warn">
              {s.requested_by === userLogin ? 'Заявка отправлена' : 'Уже запрошена'}
            </Badge>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void send(path + 'request', {})}
            >
              Запросить печать
            </button>
          )
        )}
        {legal && custody.code === 'returned_hr' && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void send(path + 'legal-confirm', {})}
          >
            Подтвердить получение
          </button>
        )}
        {isHr &&
          (s.person ? (
            <>
              {custody.code !== 'returned_hr' && (
                <button
                  onClick={() =>
                    confirm({
                      title: 'Принять ' + sealTitle,
                      submit: 'Зарегистрировать акт',
                      path: path + 'receive',
                      fields: [],
                      help: 'Сверьте номер и оттиск. Подтвердите, что печать вернули в отдел кадров (далее её подтверждает юротдел).',
                    })
                  }
                >
                  Принять
                </button>
              )}
              <button
                className="danger"
                onClick={() =>
                  confirm({
                    title: 'Зафиксировать расхождение · ' + sealTitle,
                    submit: 'Зафиксировать',
                    path: path + 'discrepancy',
                    fields: [['comment', 'Описание расхождения', 'textarea']],
                    danger: true,
                    help: 'Опишите выявленное расхождение при приёмке или проверке печати.',
                  })
                }
              >
                Зафиксировать расхождение
              </button>
              {!s.lost && (
                <button
                  className="danger"
                  onClick={() =>
                    confirm({
                      title: 'Зафиксировать утрату?',
                      submit: 'Подтвердить',
                      path: path + 'lost',
                      fields: [],
                      danger: true,
                    })
                  }
                >
                  Утрата
                </button>
              )}
            </>
          ) : custody.code === 'legal' && !s.lost ? (
            <button
              onClick={() =>
                confirm({
                  title: 'Выдать ' + sealTitle,
                  submit: 'Выдать',
                  path: path + 'assign',
                  fields: [['person', 'Сотрудник', 'person']],
                })
              }
            >
              Выдать
            </button>
          ) : null)}
      </div>
    </div>
  )
}
