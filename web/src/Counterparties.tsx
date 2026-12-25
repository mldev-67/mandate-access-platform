import { useEffect, useState } from 'react'
import { read, time } from './model'
import { Badge, Empty, Item, Panel } from './ui'

export type CounterpartyNotice = {
  id: string
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  caseId: string
  powerId?: string | null
  orderNo: string
  employeeId: string
  employeeName: string
  employeeNumber: string
  counterpartyId: string
  counterpartyName: string
  innMasked?: string | null
  contactEmail?: string | null
  phone?: string | null
  criticality: 'high' | 'normal'
  contractRef?: string | null
  status: 'pending' | 'sent' | 'confirmed' | 'skipped'
  channel?: 'email' | 'sms' | 'edo' | 'letter' | null
  notifiedBy?: string | null
  notifiedAt?: string | null
  evidenceRef?: string | null
  deliveryNote?: string | null
  createdAt: string
}

type Summary = {
  total: number
  pending: number
  sent: number
  criticalPending: number
}

const channelLabel: Record<string, string> = {
  email: 'Почта (Mailpit)',
  sms: 'SMS (имитация)',
  edo: 'ЭДО',
  letter: 'Официальное письмо',
}

export function CounterpartyNotices({
  org,
  csrf,
  role,
  caseId,
  title = 'Уведомления контрагентам (ст. 189 ГК РФ)',
}: {
  org: string
  csrf: string
  role: string
  caseId?: string
  title?: string
}) {
  const [items, setItems] = useState<CounterpartyNotice[]>([])
  const [summary, setSummary] = useState<Summary>({ total: 0, pending: 0, sent: 0, criticalPending: 0 })
  const [busyId, setBusyId] = useState<string | null>(null)
  const [channelMap, setChannelMap] = useState<Record<string, 'email' | 'sms' | 'edo' | 'letter'>>({})
  const [refMap, setRefMap] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const canSend = role === 'legal' && org !== 'all'

  const load = async () => {
    try {
      const res = await read<{ items: CounterpartyNotice[]; summary: Summary }>(
        'orgs/' + org + '/counterparty-notices',
      )
      setItems(caseId ? res.items.filter((i) => i.caseId === caseId) : res.items)
      setSummary(res.summary)
    } catch {
      setItems([])
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, caseId])

  const send = async (notice: CounterpartyNotice) => {
    const channel = channelMap[notice.id] ?? (notice.contactEmail ? 'email' : 'sms')
    const evidenceRef = (refMap[notice.id] ?? '').trim()
    setBusyId(notice.id)
    setError(null)
    setMessage(null)
    try {
      const res = await fetch(
        '/api/v1/orgs/' +
          encodeURIComponent(org) +
          '/counterparty-notices/' +
          encodeURIComponent(notice.id) +
          '/send',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
          body: JSON.stringify({ channel, evidenceRef }),
          signal: AbortSignal.timeout(15000),
        },
      )
      const body = (await res.json().catch(() => ({}))) as {
        message?: string
        evidenceRef?: string
        deliveryNote?: string
      }
      if (!res.ok) {
        setError(body.message || 'Не удалось отправить уведомление')
      } else {
        setMessage(
          `Уведомление контрагенту «${notice.counterpartyName}» отправлено · ${body.evidenceRef ?? ''} (${body.deliveryNote ?? ''})`,
        )
        await load()
      }
    } catch {
      setError('Ошибка сети при отправке уведомления')
    } finally {
      setBusyId(null)
    }
  }

  if (caseId && !items.length) return null

  return (
    <Panel title={title}>
      <small>
        Уведомляются только контрагенты, связанные с уволенным сотрудником. Исполнитель — профильный юрист.
        {!caseId && summary.total > 0
          ? ` Всего: ${summary.total}, отправлено: ${summary.sent}, ожидают: ${summary.pending} (критичных: ${summary.criticalPending}).`
          : ''}
      </small>
      {error && <p className="alert">{error}</p>}
      {message && <p>{message}</p>}
      {items.length ? (
        items.map((n) => {
          const ch = channelMap[n.id] ?? (n.contactEmail ? 'email' : 'sms')
          return (
            <div key={n.id} style={{ borderTop: '1px solid var(--line)', paddingTop: '10px', marginTop: '10px' }}>
              <Item
                title={
                  n.counterpartyName +
                  (n.criticality === 'high' ? ' · Критичный' : '') +
                  (n.contractRef ? ' · ' + n.contractRef : '')
                }
                text={[
                  n.employeeName + ' (' + n.employeeNumber + ')',
                  'Приказ ' + n.orderNo,
                  n.contactEmail || (n.phone ? 'SMS ' + n.phone : null),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              >
                <Badge>
                  {n.status === 'pending'
                    ? n.criticality === 'high'
                      ? 'Срочно · ожидает'
                      : 'Ожидает юриста'
                    : 'Отправлено'}
                </Badge>
              </Item>
              {n.status === 'pending' ? (
                canSend ? (
                  <div className="bar tools" style={{ flexWrap: 'wrap', gap: '8px', marginTop: '6px' }}>
                    <select
                      value={ch}
                      onChange={(e) =>
                        setChannelMap((m) => ({
                          ...m,
                          [n.id]: e.target.value as 'email' | 'sms' | 'edo' | 'letter',
                        }))
                      }
                    >
                      <option value="email">Почта (Mailpit, бесплатно)</option>
                      <option value="sms">SMS (имитация, бесплатно)</option>
                      <option value="edo">ЭДО (№ квитанции)</option>
                      <option value="letter">Письмо (№ исходящего)</option>
                    </select>
                    <input
                      type="text"
                      placeholder={
                        ch === 'edo' || ch === 'letter'
                          ? 'Обязательный № исходящего'
                          : '№ исходящего (необязательно)'
                      }
                      value={refMap[n.id] ?? ''}
                      onChange={(e) => setRefMap((m) => ({ ...m, [n.id]: e.target.value }))}
                    />
                    <button
                      className="primary"
                      disabled={busyId === n.id}
                      onClick={() => void send(n)}
                    >
                      {busyId === n.id ? 'Отправка…' : 'Отправить уведомление'}
                    </button>
                  </div>
                ) : (
                  <small>Ожидает отправки юридической службой доверителя.</small>
                )
              ) : (
                <small>
                  {[
                    n.channel ? channelLabel[n.channel] || n.channel : null,
                    n.evidenceRef,
                    n.deliveryNote,
                    n.notifiedBy ? 'юрист ' + n.notifiedBy : null,
                    n.notifiedAt ? time(n.notifiedAt) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              )}
            </div>
          )
        })
      ) : (
        <Empty>Нет задач на уведомление контрагентов по ст. 189 ГК РФ</Empty>
      )}
    </Panel>
  )
}
