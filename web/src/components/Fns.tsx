import { type Power, type FnsMode } from '../api/model'
import { Panel, Item, Empty } from './ui'

const modes = {
  online: [
    'Работает',
    'Подтверждения приходят автоматически. После сбоя портал проверяет состояние прежних операций.',
  ],
  offline: ['Нет связи', 'ФНС недоступна. Запросы остаются в очереди до восстановления связи.'],
  lost: [
    'Ответ потерян',
    'ФНС получает запрос, но подтверждение не приходит. Портал сверяет статус без повторной отправки документа.',
  ],
} as const

export function waiting(p: Power) {
  return p.status === 'revoking' || p.status === 'registering'
}

function formatWait(sec?: number | null) {
  if (sec == null || sec < 60) return sec != null ? `${sec} сек.` : ''
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return h > 0 ? `${h} ч ${m} мин` : `${m} мин`
}

export function FnsStatus({ power: p, summary = false }: { power: Power; summary?: boolean }) {
  if (!waiting(p)) {
    if (p.syncStatus !== 'confirmed' && !p.receipt) return null
    return p.status === 'revoked' ? (
      <small>Отзыв подтверждён ФНС · Учебная квитанция</small>
    ) : p.status === 'active' ? (
      <small>Регистрация подтверждена ФНС · Учебная квитанция</small>
    ) : null
  }
  const lost = p.syncStatus === 'lost'
  const offline = p.syncStatus === 'offline'
  const revoke = p.status === 'revoking'
  const schedule = p.nextAttempt
    ? new Date(p.nextAttempt).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'medium' })
    : null
  const waited = formatWait(p.waitingSeconds)
  return (
    <div aria-live="polite" className={lost || offline ? 'alert' : undefined}>
      {summary && <b>{revoke ? 'Отзыв не подтверждён' : 'Регистрация не подтверждена'}</b>}
      <p>
        {revoke
          ? 'Подпись внутри портала уже заблокирована. До получения квитанции ФНС внешняя подпись личной ЭП в ЭДО (Диадок/СБИС) может оставаться доступной — при длительном сбое уведомите контрагентов и оператора вручную.'
          : 'Подписание по этой доверенности пока недоступно.'}
      </p>
      <p>
        {lost
          ? 'Ответ не получен, проверяем статус. Повторно отправлять документ не нужно.'
          : offline
            ? 'Нет связи с ФНС. Запрос ожидает отправки.'
            : 'Ожидаем подтверждения ФНС.'}
      </p>
      {(p.attempts > 0 || schedule || waited) && (
        <small>
          {[
            waited ? 'В ожидании · ' + waited : '',
            p.attempts > 0 ? 'Попыток связи · ' + p.attempts : '',
            schedule
              ? (lost ? 'Следующая сверка · ' : offline ? 'Следующая попытка · ' : 'Проверка · ') + schedule
              : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      )}
    </div>
  )
}

type Props = {
  mode: FnsMode
  busy: boolean
  powers: Power[]
  change: (mode: FnsMode) => void
  open: (id: string) => void
  name: (person: string) => string
}
export function FnsPanel({ mode, busy, powers, change, open, name }: Props) {
  const pending = powers.filter(waiting)
  const confirmed = powers.filter((p) => p.syncStatus === 'confirmed')
  const list = [...pending, ...confirmed]
  return (
    <>
      <Panel title="Имитатор ФНС">
        <div role="group" aria-label="Режим работы ФНС" className="actions">
          {(Object.keys(modes) as FnsMode[]).map((k) => (
            <button
              key={k}
              className={mode === k ? 'primary' : ''}
              aria-pressed={mode === k}
              disabled={busy}
              onClick={() => {
                if (mode !== k) change(k)
              }}
            >
              {modes[k][0]}
            </button>
          ))}
        </div>
        <p>{modes[mode]?.[1] ?? 'Статус ФНС неизвестен.'}</p>
        {mode !== 'online' && (
          <div className="alert">
            Подписание договоров и новых МЧД внутри портала заблокировано. Отзыв принимается в очередь (HTTP
            202). Пока нет квитанции ФНС, внешняя подпись личной ЭП в ЭДО (Диадок/СБИС) может оставаться
            возможной — при простое уведомите контрагентов вручную.
          </div>
        )}
      </Panel>
      <Panel title="Статусы МЧД в ФНС">
        {list.length ? (
          list.map((p) => (
            <div key={p.id} className="block">
              <Item title={p.id + ' · ' + name(p.person)}>
                <button onClick={() => open(p.id)}>К доверенности</button>
              </Item>
              <FnsStatus power={p} summary />
            </div>
          ))
        ) : (
          <Empty>Нет операций, ожидающих или подтверждённых ФНС</Empty>
        )}
      </Panel>
    </>
  )
}
