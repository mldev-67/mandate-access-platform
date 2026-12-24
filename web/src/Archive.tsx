import { useEffect, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faFolderOpen, faLocationDot, faRotateRight } from '@fortawesome/free-solid-svg-icons'
import { date, read } from './model'
import { Badge, Empty, SearchBar } from './ui'

type ArchiveCategory = 'all' | 'powers' | 'requests' | 'dismissals' | 'orders' | 'other'

type ArchiveRecord = {
  id?: string | number
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  category?: string
  kind?: string
  title?: string
  name?: string
  scope?: string
  person?: string
  personName?: string
  holderName?: string
  employeeName?: string
  number?: string
  docNumber?: string
  orderNo?: string
  order?: string
  date?: string
  docDate?: string
  until_date?: string
  createdAt?: string
  created?: string
  status?: string
  stage?: string
  statusLabel?: string
  storageLocation?: string
  originalLocation?: string
  location?: string
  scanRef?: string
  orderScanRef?: string
  ackStatus?: string
  t8Form?: string
  formType?: string
  t8Fields?: Record<string, unknown> | string
  linked?: string[]
  details?: string | Record<string, unknown>
  note?: string
  reason?: string
}

const CATEGORIES: Array<{ key: ArchiveCategory; label: string }> = [
  { key: 'all', label: 'Все' },
  { key: 'powers', label: 'Доверенности' },
  { key: 'requests', label: 'Заявления и заявки' },
  { key: 'dismissals', label: 'Документы об увольнении' },
  { key: 'orders', label: 'Приказы' },
  { key: 'other', label: 'Другие документы' },
]

const CATEGORY_LABEL: Record<string, string> = {
  powers: 'Доверенность',
  requests: 'Заявление / заявка',
  dismissals: 'Увольнение',
  orders: 'Приказ',
  other: 'Другое',
}

const STATUS_LABEL: Record<string, string> = {
  revoked: 'Отозвана',
  cancelled: 'Отменена',
  expired: 'Срок истёк',
  completed: 'Завершено',
  corrected: 'Исправлено',
  approved: 'Подтверждено',
  rejected: 'Отклонена',
  closed: 'Закрыта',
  archived: 'В архиве',
  signed: 'Подписано',
  active: 'Действует',
  verified: 'Подтверждено',
  pending: 'Ожидает',
}

const ACK_LABEL: Record<string, string> = {
  acknowledged: 'Ознакомлен',
  signed: 'Ознакомлен (подписано)',
  refused: 'Акт об отказе от подписи',
  sent: 'Направлено заказным письмом',
  pending: 'Ожидает ознакомления',
}

function formatDate(val?: string | null): string {
  if (!val) return '—'
  const parsed = Date.parse(val)
  if (Number.isNaN(parsed)) return val
  return date(val)
}

function formatT8Summary(item: ArchiveRecord): string | null {
  const parts: string[] = []
  if (item.t8Form) parts.push(`Т-8: ${item.t8Form}`)
  if (typeof item.t8Fields === 'string' && item.t8Fields.trim()) {
    parts.push(item.t8Fields.trim())
  } else if (item.t8Fields && typeof item.t8Fields === 'object') {
    const entries = Object.entries(item.t8Fields)
      .filter(([, v]) => v != null && String(v).trim() !== '')
      .map(([k, v]) => `${k}: ${String(v)}`)
    if (entries.length) parts.push(`Т-8 (${entries.join(', ')})`)
  }
  return parts.length ? parts.join(' · ') : null
}

function badgeTone(statusKey?: string): 'ok' | 'warn' | 'bad' | 'neutral' | '' {
  const s = (statusKey || '').toLowerCase()
  if (/revok|reject|expir|refus/.test(s)) return 'bad'
  if (/complet|approv|verif|sign/.test(s)) return 'ok'
  if (/correct|pend/.test(s)) return 'warn'
  if (/cancel|clos|archiv/.test(s)) return 'neutral'
  return ''
}

export function Archive({ org, title = 'Архив документов' }: { org: string; title?: string }) {
  const [category, setCategory] = useState<ArchiveCategory>('all')
  const [query, setQuery] = useState('')
  const [debouncedQ, setDebouncedQ] = useState('')
  const [items, setItems] = useState<ArchiveRecord[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const requestSeq = useRef(0)

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQ(query.trim()), 200)
    return () => clearTimeout(timer)
  }, [query])

  async function load(cat: ArchiveCategory = category, q: string = debouncedQ) {
    const seq = ++requestSeq.current
    setBusy(true)
    setError('')
    try {
      const qs = new URLSearchParams()
      qs.set('category', cat)
      if (q) qs.set('q', q)
      const res = await read<
        | ArchiveRecord[]
        | {
            items?: ArchiveRecord[]
            records?: ArchiveRecord[]
            counts?: Record<string, number>
            powers?: ArchiveRecord[]
            requests?: ArchiveRecord[]
            dismissals?: ArchiveRecord[]
            documents?: ArchiveRecord[]
            acts?: ArchiveRecord[]
          }
      >(`orgs/${encodeURIComponent(org)}/archive?${qs.toString()}`)
      if (seq !== requestSeq.current) return
      if (Array.isArray(res)) {
        setItems(res)
        setCounts({})
      } else if (res.powers || res.requests || res.dismissals || res.documents || res.acts) {
        const powers = (res.powers ?? []).map((p) => ({
          ...p,
          category: 'powers',
          title: p.title || p.scope || `МЧД ${p.id ?? ''}`,
          personName: p.personName || p.holderName,
          docDate: p.docDate || p.until_date || p.created,
        }))
        const reqs = (res.requests ?? []).map((r) => ({
          ...r,
          category: 'requests',
          title:
            r.title ||
            (r.kind === 'pd_change' ? 'Заявление на смену ПДн' : r.scope || 'Отменённая заявка на МЧД'),
          personName: r.personName || r.holderName,
          status: r.status || r.stage,
        }))
        const dism = (res.dismissals ?? []).map((c) => ({
          ...c,
          category: 'dismissals',
          title: c.title || `Увольнение (${c.formType || 'Т-8'})`,
          personName: c.personName || c.holderName,
          orderNo: c.orderNo || c.order,
          scanRef: c.scanRef || c.orderScanRef,
          status: c.status || 'completed',
        }))
        const docs = (res.documents ?? []).map((d) => ({
          ...d,
          category: d.category || 'orders',
        }))
        const acts = (res.acts ?? []).map((a) => ({
          ...a,
          category: 'other',
          title: a.title || `Акт по печати (${a.kind || 'учёт'})`,
          personName: a.personName || a.holderName,
        }))
        setItems([...powers, ...reqs, ...dism, ...docs, ...acts])
        setCounts({
          all: powers.length + reqs.length + dism.length + docs.length + acts.length,
          powers: powers.length,
          requests: reqs.length,
          dismissals: dism.length,
          orders: docs.length,
          other: acts.length,
        })
      } else {
        setItems(res.items ?? res.records ?? [])
        setCounts(res.counts ?? {})
      }
    } catch (e) {
      if (seq !== requestSeq.current) return
      setItems([])
      if (e instanceof Error && ['401', '403'].includes(e.message)) {
        setError('Доступ к архиву ограничен для вашей роли.')
      } else {
        setError('Не удалось загрузить архив документов. Повторите попытку позже.')
      }
    } finally {
      if (seq === requestSeq.current) setBusy(false)
    }
  }

  useEffect(() => {
    void load(category, debouncedQ)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, category, debouncedQ])

  return (
    <div className="stack">
      <section className="panel" style={{ paddingBottom: 18 }}>
        <div
          className="bar"
          style={{
            padding: '16px 0 12px',
            borderBottom: '1px solid var(--line)',
            marginBottom: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <FontAwesomeIcon icon={faFolderOpen} style={{ color: 'var(--link)' }} />
            <h2 style={{ margin: 0, border: 0, padding: 0 }}>{title}</h2>
          </div>
          <button type="button" disabled={busy} onClick={() => void load(category, debouncedQ)}>
            <FontAwesomeIcon icon={faRotateRight} />
            Обновить
          </button>
        </div>

        <SearchBar
          value={query}
          onChange={setQuery}
          placeholder="Поиск по названию, ФИО, номеру документа или месту хранения…"
          ariaLabel="Поиск по архиву документов"
        />

        <div className="filter-pills" role="group" aria-label="Категории архива" style={{ marginTop: 14, marginBottom: 4 }}>
          {CATEGORIES.map((c) => {
            const count = counts[c.key]
            const active = category === c.key
            return (
              <button
                key={c.key}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(c.key)}
              >
                {c.label}
                {typeof count === 'number' ? ` · ${count}` : ''}
              </button>
            )
          })}
        </div>
      </section>

      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}

      <section aria-busy={busy} style={{ display: 'grid', gap: 12 }}>
        {items.length > 0 ? (
          items.map((item, idx) => {
            const docTitle = item.title || item.name || item.kind || 'Архивный документ'
            const person = item.personName || item.employeeName || item.person
            const number = item.number || item.docNumber || item.orderNo
            const docDate = item.docDate || item.date || item.createdAt || item.created
            const statusText =
              item.statusLabel || (item.status ? STATUS_LABEL[item.status] || item.status : 'В архиве')
            const location = item.storageLocation || item.originalLocation || item.location
            const catLabel = item.category ? CATEGORY_LABEL[item.category] || item.category : undefined
            const t8 = formatT8Summary(item)
            const ackText = item.ackStatus ? ACK_LABEL[item.ackStatus] || item.ackStatus : null
            const detailText =
              typeof item.details === 'string'
                ? item.details
                : item.details && typeof item.details === 'object'
                  ? Object.entries(item.details)
                      .filter(([, v]) => v != null && String(v).trim() !== '')
                      .map(([k, v]) => `${k}: ${String(v)}`)
                      .join(' · ')
                  : null

            return (
              <article
                key={String(item.id ?? `${category}-${idx}`)}
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--line)',
                  borderRadius: 16,
                  padding: '15px 18px',
                  boxShadow: 'var(--shadow-card)',
                  display: 'grid',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: 0, display: 'grid', gap: 3 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 15.5, color: 'var(--text)' }}>{docTitle}</strong>
                      {org === 'all' && (item.orgCode || item.orgTitle) && (
                        <Badge tone="">{item.orgCode || item.orgTitle || ''}</Badge>
                      )}
                      {catLabel && (
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 650,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: 'var(--neutral-bg)',
                            color: 'var(--subtle)',
                            border: '1px solid var(--line)',
                          }}
                        >
                          {catLabel}
                        </span>
                      )}
                    </div>
                    <small style={{ color: 'var(--subtle)' }}>
                      {[
                        person ? `Сотрудник: ${person}` : null,
                        number ? `№ ${number}` : null,
                        docDate ? `Дата: ${formatDate(docDate)}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Реквизиты не указаны'}
                    </small>
                  </div>
                  <Badge tone={badgeTone(item.status)}>{statusText}</Badge>
                </div>

                {(location || item.scanRef || ackText || t8 || item.reason || item.note || detailText || (item.linked && item.linked.length > 0)) && (
                  <div
                    style={{
                      display: 'grid',
                      gap: 6,
                      paddingTop: 10,
                      borderTop: '1px solid var(--line)',
                      fontSize: 13.5,
                      color: 'var(--subtle)',
                    }}
                  >
                    {location && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--text)' }}>
                        <FontAwesomeIcon icon={faLocationDot} style={{ color: 'var(--link)', fontSize: 12 }} />
                        <span>
                          <strong>Место хранения:</strong> {location}
                        </span>
                      </div>
                    )}
                    {item.originalLocation && item.originalLocation !== location && (
                      <div>
                        <strong>Оригинал:</strong> {item.originalLocation}
                      </div>
                    )}
                    {ackText && (
                      <div>
                        <strong>Ознакомление:</strong> {ackText}
                      </div>
                    )}
                    {t8 && (
                      <div>
                        <strong>Форма Т-8:</strong> {t8}
                      </div>
                    )}
                    {item.scanRef && (
                      <div>
                        <strong>Скан:</strong> <span className="mono">{item.scanRef}</span>
                      </div>
                    )}
                    {item.reason && (
                      <div>
                        <strong>Основание:</strong> {item.reason}
                      </div>
                    )}
                    {detailText && <div>{detailText}</div>}
                    {item.note && (
                      <div>
                        <strong>Примечание:</strong> {item.note}
                      </div>
                    )}
                    {item.linked && item.linked.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                        {item.linked.map((lnk) => (
                          <span
                            key={lnk}
                            style={{
                              fontSize: 12,
                              padding: '2px 8px',
                              borderRadius: 999,
                              background: 'var(--tint)',
                              color: 'var(--link)',
                              border: '1px solid var(--blue-line)',
                            }}
                          >
                            {lnk}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            )
          })
        ) : (
          <section className="panel">
            <Empty>
              {busy
                ? 'Загружаем архив…'
                : error
                  ? 'Архив недоступен'
                  : query.trim()
                    ? 'По вашему запросу документы не найдены'
                    : 'В выбранной категории пока нет архивных документов'}
            </Empty>
          </section>
        )}
      </section>
    </div>
  )
}
