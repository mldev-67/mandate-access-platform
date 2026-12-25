import { useEffect, useState } from 'react'
import { fetchJson } from '../../api/http'
import { api, date, read, time } from '../../api/model'
import { Badge, Empty, Item, Panel } from '../../components/ui'

export type AuthorityCatalogItem = {
  id: string | number
  title?: string | null
  scope?: string | null
  allowedActions?: string | null
  docCategories?: string | null
  exclusions?: string | null
  basis?: string | null
  status?: string | null
  reviewComment?: string | null
}

export type HrDocumentItem = {
  id: string | number
  docType?: string | null
  type?: string | null
  kind?: string | null
  title?: string | null
  number?: string | null
  status?: string | null
  person?: string | null
  personId?: string | null
  personName?: string | null
  employeeName?: string | null
  scanRef?: string | null
  storageLocation?: string | null
  employeeSignedAt?: string | null
  employee_signed_at?: string | null
  employerSignedAt?: string | null
  employer_signed_at?: string | null
  verifiedAt?: string | null
  verified_at?: string | null
  createdAt?: string | null
  created?: string | null
}

export type PdChangeItem = {
  id: string | number
  field?: string | null
  newValue?: string | null
  scanRef?: string | null
  status?: string | null
  person?: string | null
  personName?: string | null
  adv2Required?: boolean | null
  adv2Status?: string | null
  comment?: string | null
  reviewComment?: string | null
  createdAt?: string | null
  created?: string | null
}

export type WorkflowPanelData = {
  authorityCatalog?: readonly unknown[]
  hrDocuments?: readonly unknown[]
  pdChanges?: readonly unknown[]
}

export type WorkflowPanelProps = {
  org: string
  csrf: string
  role: string
  selfId?: string
  personId?: string
  people?: Array<{ id: string; name: string }>
  nameOf?: (id?: string | null) => string
  data?: WorkflowPanelData
  items?: readonly unknown[]
  hrDocuments?: readonly unknown[]
  pdChanges?: readonly unknown[]
  catalog?: readonly unknown[]
  onChanged?: () => void
  onRefresh?: () => void
  title?: string
}

async function postJson<T = unknown>(
  url: string,
  csrf: string,
  body?: Record<string, unknown>,
): Promise<T> {
  return fetchJson<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    body: body ? JSON.stringify(body) : '{}',
  })
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null
}

function hasId(val: unknown): val is { id: string | number } {
  return isRecord(val) && (typeof val.id === 'string' || typeof val.id === 'number')
}

function isCatalogItem(val: unknown): val is AuthorityCatalogItem {
  return hasId(val)
}

function isHrDocumentItem(val: unknown): val is HrDocumentItem {
  return hasId(val)
}

function isPdChangeItem(val: unknown): val is PdChangeItem {
  return hasId(val)
}

function asArray<T>(val: unknown, guard: (item: unknown) => item is T): T[] {
  if (Array.isArray(val)) return val.filter(guard)
  if (isRecord(val) && Array.isArray(val.items)) {
    return val.items.filter(guard)
  }
  return []
}

function fmtDate(val?: string | null): string {
  if (!val) return ''
  try {
    return val.includes('T') ? time(val) : date(val)
  } catch {
    return val
  }
}

/* -------------------------------------------------------------------------- */
/* 1. AuthorityCatalogPanel                                                    */
/* -------------------------------------------------------------------------- */

const CATALOG_STATUS_LABEL: Record<string, string> = {
  active: 'Действует',
  pending_director: 'На согласовании',
  rejected: 'Отклонено',
}

function catalogBadgeTone(st?: string | null): 'ok' | 'warn' | 'bad' | 'neutral' | '' {
  if (st === 'active') return 'ok'
  if (st === 'pending_director') return 'warn'
  if (st === 'rejected') return 'bad'
  return 'neutral'
}

export function AuthorityCatalogPanel({
  org,
  csrf,
  role,
  data,
  items,
  catalog,
  onChanged,
  onRefresh,
  title = 'Справочник полномочий',
}: WorkflowPanelProps) {
  const notifyChange = () => {
    onChanged?.()
    onRefresh?.()
  }
  const external = items ?? catalog ?? data?.authorityCatalog
  const [rows, setRows] = useState<AuthorityCatalogItem[]>(() => asArray(external, isCatalogItem))
  const [filter, setFilter] = useState<'all' | 'active' | 'pending_director' | 'rejected'>('all')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [rejectNotes, setRejectNotes] = useState<Record<string, string>>({})

  // Legal proposal form
  const [formTitle, setFormTitle] = useState('')
  const [scope, setScope] = useState('')
  const [allowedActions, setAllowedActions] = useState('')
  const [docCategories, setDocCategories] = useState('')
  const [exclusions, setExclusions] = useState('')
  const [basis, setBasis] = useState('')
  const [showForm, setShowForm] = useState(false)

  useEffect(() => {
    if (external !== undefined) setRows(asArray(external, isCatalogItem))
  }, [external])

  const load = async () => {
    try {
      const res = await read<unknown>(`orgs/${encodeURIComponent(org)}/authority-catalog`)
      setRows(asArray(res, isCatalogItem))
    } catch {
      // Keep existing external rows if endpoint is unavailable
    }
  }

  useEffect(() => {
    if (external === undefined) void load()
  }, [org])

  const submitProposal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!formTitle.trim() || !scope.trim()) return
    setBusyId('__create__')
    setError('')
    setMessage('')
    try {
      await postJson(`${api}orgs/${encodeURIComponent(org)}/authority-catalog`, csrf, {
        title: formTitle.trim(),
        scope: scope.trim(),
        allowedActions: allowedActions.trim(),
        docCategories: docCategories.trim(),
        exclusions: exclusions.trim(),
        basis: basis.trim(),
      })
      setFormTitle('')
      setScope('')
      setAllowedActions('')
      setDocCategories('')
      setExclusions('')
      setBasis('')
      setShowForm(false)
      setMessage('Предложение полномочия отправлено директору на согласование.')
      notifyChange()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось предложить полномочие')
    } finally {
      setBusyId(null)
    }
  }

  const review = async (id: string, decision: 'approve' | 'reject') => {
    setBusyId(id)
    setError('')
    setMessage('')
    try {
      await postJson(
        `${api}orgs/${encodeURIComponent(org)}/authority-catalog/${encodeURIComponent(id)}/review`,
        csrf,
        { decision, comment: (rejectNotes[id] ?? '').trim() },
      )
      setMessage(
        decision === 'approve' ? 'Полномочие согласовано и добавлено в справочник.' : 'Предложение отклонено.',
      )
      notifyChange()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить решение')
    } finally {
      setBusyId(null)
    }
  }

  const visible = filter === 'all' ? rows : rows.filter((r) => r.status === filter)

  return (
    <Panel title={title}>
      <div
        className="bar"
        style={{ paddingTop: 12, paddingBottom: 6, gap: 10, flexWrap: 'wrap' }}
      >
        <div className="filter-pills" style={{ margin: 0 }}>
          {(
            [
              ['all', 'Все'],
              ['active', 'Действует'],
              ['pending_director', 'На согласовании'],
              ['rejected', 'Отклонено'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
        {role === 'legal' && (
          <button
            type="button"
            className="primary"
            onClick={() => setShowForm((v) => !v)}
            style={{ minHeight: 36, fontSize: 13 }}
          >
            {showForm ? 'Скрыть форму' : 'Предложить полномочие'}
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {message && <p style={{ color: 'var(--green)', paddingBlock: 6 }}>{message}</p>}

      {role === 'legal' && showForm && (
        <form
          className="stack"
          onSubmit={(e) => void submitProposal(e)}
          style={{
            padding: 14,
            marginBlock: 10,
            borderRadius: 14,
            background: 'var(--sheet)',
            border: '1px solid var(--line)',
            gap: 10,
          }}
        >
          <strong style={{ color: 'var(--text)' }}>Новое полномочие на согласование директору</strong>
          <label className="stack" style={{ gap: 4 }}>
            <small>Название</small>
            <input
              required
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder="Например: Подписание УПД по поставкам"
            />
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <small>Объём полномочия (формулировка)</small>
            <textarea
              required
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              placeholder="Право подписывать универсальные передаточные документы…"
              style={{ minHeight: 72 }}
            />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            <label className="stack" style={{ gap: 4 }}>
              <small>Разрешённые действия</small>
              <input
                value={allowedActions}
                onChange={(e) => setAllowedActions(e.target.value)}
                placeholder="Подписание, передача в ЭДО"
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <small>Категории документов</small>
              <input
                value={docCategories}
                onChange={(e) => setDocCategories(e.target.value)}
                placeholder="УПД, акты сверки"
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <small>Исключения и лимиты</small>
              <input
                value={exclusions}
                onChange={(e) => setExclusions(e.target.value)}
                placeholder="Без права передоверия"
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <small>Правовое основание</small>
              <input
                value={basis}
                onChange={(e) => setBasis(e.target.value)}
                placeholder="ст. 185 ГК РФ, регламент"
              />
            </label>
          </div>
          <div className="actions">
            <button type="submit" className="primary" disabled={busyId === '__create__'}>
              {busyId === '__create__' ? 'Отправляем…' : 'Отправить директору'}
            </button>
            <button type="button" onClick={() => setShowForm(false)}>
              Отмена
            </button>
          </div>
        </form>
      )}

      <div style={{ paddingBottom: 12 }}>
        {visible.length > 0 ? (
          visible.map((item) => {
            const id = String(item.id)
            const isPending = item.status === 'pending_director'
            return (
              <div
                key={id}
                style={{
                  borderTop: '1px solid var(--line)',
                  paddingBlock: 12,
                  display: 'grid',
                  gap: 6,
                }}
              >
                <Item
                  title={item.title || item.scope || id}
                  text={[item.scope !== item.title ? item.scope : null, item.basis ? `Основание: ${item.basis}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                >
                  <Badge tone={catalogBadgeTone(item.status)}>
                    {(item.status && CATALOG_STATUS_LABEL[item.status]) || item.status || 'Неизвестно'}
                  </Badge>
                </Item>
                <small style={{ color: 'var(--subtle)' }}>
                  {[
                    item.allowedActions ? `Действия: ${item.allowedActions}` : null,
                    item.docCategories ? `Документы: ${item.docCategories}` : null,
                    item.exclusions ? `Исключения: ${item.exclusions}` : null,
                    item.reviewComment ? `Комментарий: ${item.reviewComment}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                {role === 'director' && isPending && (
                  <div className="actions" style={{ marginTop: 4, flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      placeholder="Комментарий при отклонении (необязательно)"
                      value={rejectNotes[id] ?? ''}
                      onChange={(e) => setRejectNotes((m) => ({ ...m, [id]: e.target.value }))}
                      style={{ flex: '1 1 200px', minHeight: 36, padding: '6px 10px', fontSize: 13 }}
                    />
                    <button
                      type="button"
                      className="primary"
                      disabled={busyId === id}
                      onClick={() => void review(id, 'approve')}
                      style={{ minHeight: 36, fontSize: 13 }}
                    >
                      Согласовать
                    </button>
                    <button
                      type="button"
                      className="danger"
                      disabled={busyId === id}
                      onClick={() => void review(id, 'reject')}
                      style={{ minHeight: 36, fontSize: 13 }}
                    >
                      Отклонить
                    </button>
                  </div>
                )}
              </div>
            )
          })
        ) : (
          <Empty>В справочнике пока нет записей</Empty>
        )}
      </div>
    </Panel>
  )
}

/* -------------------------------------------------------------------------- */
/* 2. HrDocumentsPanel                                                         */
/* -------------------------------------------------------------------------- */

const HR_DOC_TYPES: Array<[string, string]> = [
  ['employment_scan', 'Скан приёма / кадровый скан'],
  ['kedo_contract', 'Трудовой договор КЭДО'],
  ['dismissal_order', 'Приказ об увольнении'],
  ['unit_disband_order', 'Приказ о расформировании отдела'],
]

const HR_DOC_TYPE_LABEL: Record<string, string> = Object.fromEntries(HR_DOC_TYPES)

const HR_DOC_STATUS_LABEL: Record<string, string> = {
  draft: 'Черновик',
  uploaded: 'Загружен',
  verified: 'Проверен',
  pending_employee: 'На подписи сотрудника',
  employee_signed: 'Подписан сотрудником',
  pending_employer: 'На подписи работодателя',
  signed: 'Подписан обеими сторонами',
  archived: 'В архиве',
}

function hrDocTone(st?: string): 'ok' | 'warn' | 'bad' | 'neutral' | '' {
  if (/verified|signed/.test(st || '')) return 'ok'
  if (/pending|draft|uploaded/.test(st || '')) return 'warn'
  if (/archiv/.test(st || '')) return 'neutral'
  return ''
}

export function HrDocumentsPanel({
  org,
  csrf,
  role,
  selfId,
  personId: propPersonId,
  people,
  nameOf,
  data,
  hrDocuments,
  items,
  onChanged,
  onRefresh,
  title = 'Кадровые документы и КЭДО',
}: WorkflowPanelProps) {
  const activeSelfId = propPersonId ?? selfId
  const notifyChange = () => {
    onChanged?.()
    onRefresh?.()
  }
  const external = hrDocuments ?? items ?? data?.hrDocuments
  const [docs, setDocs] = useState<HrDocumentItem[]>(() => asArray(external, isHrDocumentItem))
  const [busyId, setBusyId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [showForm, setShowForm] = useState(false)

  // Upload metadata form (HR)
  const [docType, setDocType] = useState('employment_scan')
  const [docTitle, setDocTitle] = useState('')
  const [personId, setPersonId] = useState('')
  const [docNumber, setDocNumber] = useState('')
  const [scanRef, setScanRef] = useState('')
  const [storageLocation, setStorageLocation] = useState('')

  useEffect(() => {
    if (external !== undefined) setDocs(asArray(external, isHrDocumentItem))
  }, [external])

  const load = async () => {
    try {
      const res = await read<unknown>(`orgs/${encodeURIComponent(org)}/hr-documents`)
      setDocs(asArray(res, isHrDocumentItem))
    } catch {
      // Keep external docs if endpoint isn't wired yet
    }
  }

  useEffect(() => {
    if (external === undefined) void load()
  }, [org])

  const createDoc = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!docTitle.trim()) return
    setBusyId('__create__')
    setError('')
    setMessage('')
    try {
      await postJson(`${api}orgs/${encodeURIComponent(org)}/hr-documents`, csrf, {
        docType,
        title: docTitle.trim(),
        person: personId.trim() || undefined,
        number: docNumber.trim() || undefined,
        scanRef: scanRef.trim() || undefined,
        storageLocation: storageLocation.trim() || undefined,
      })
      setDocTitle('')
      setPersonId('')
      setDocNumber('')
      setScanRef('')
      setStorageLocation('')
      setShowForm(false)
      setMessage('Документ зарегистрирован.')
      notifyChange()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать документ')
    } finally {
      setBusyId(null)
    }
  }

  const runAction = async (id: string, action: 'verify' | 'sign-employee' | 'sign-employer', okText: string) => {
    setBusyId(id)
    setError('')
    setMessage('')
    try {
      await postJson(
        `${api}orgs/${encodeURIComponent(org)}/hr-documents/${encodeURIComponent(id)}/${action}`,
        csrf,
      )
      setMessage(okText)
      notifyChange()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось выполнить действие')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Panel title={title}>
      <div className="bar" style={{ paddingTop: 12, paddingBottom: 6 }}>
        <small style={{ color: 'var(--subtle)' }}>
          Сканы приёма, договоры КЭДО, приказы об увольнении и расформировании подразделений.
        </small>
        {role === 'hr' && (
          <button
            type="button"
            className="primary"
            onClick={() => setShowForm((v) => !v)}
            style={{ minHeight: 36, fontSize: 13 }}
          >
            {showForm ? 'Скрыть форму' : 'Добавить документ'}
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {message && <p style={{ color: 'var(--green)', paddingBlock: 6 }}>{message}</p>}

      {role === 'hr' && showForm && (
        <form
          className="stack"
          onSubmit={(e) => void createDoc(e)}
          style={{
            padding: 14,
            marginBlock: 10,
            borderRadius: 14,
            background: 'var(--sheet)',
            border: '1px solid var(--line)',
            gap: 10,
          }}
        >
          <strong style={{ color: 'var(--text)' }}>Регистрация кадрового документа</strong>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
            <label className="stack" style={{ gap: 4 }}>
              <small>Тип документа</small>
              <select value={docType} onChange={(e) => setDocType(e.target.value)}>
                {HR_DOC_TYPES.map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <small>Название</small>
              <input
                required
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder="Трудовой договор № 42"
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <small>Сотрудник (если применимо)</small>
              {people && people.length > 0 ? (
                <select value={personId} onChange={(e) => setPersonId(e.target.value)}>
                  <option value="">Без привязки к сотруднику</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={personId}
                  onChange={(e) => setPersonId(e.target.value)}
                  placeholder="Например: emp-01"
                />
              )}
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <small>Номер документа</small>
              <input
                value={docNumber}
                onChange={(e) => setDocNumber(e.target.value)}
                placeholder="№ 42-К"
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <small>Ссылка / код скана</small>
              <input
                value={scanRef}
                onChange={(e) => setScanRef(e.target.value)}
                placeholder="scan://hr/2026/0042"
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <small>Место хранения оригинала</small>
              <input
                value={storageLocation}
                onChange={(e) => setStorageLocation(e.target.value)}
                placeholder="Архив ОК, шкаф 2, папка 4"
              />
            </label>
          </div>
          <div className="actions">
            <button type="submit" className="primary" disabled={busyId === '__create__'}>
              {busyId === '__create__' ? 'Сохраняем…' : 'Сохранить'}
            </button>
            <button type="button" onClick={() => setShowForm(false)}>
              Отмена
            </button>
          </div>
        </form>
      )}

      <div style={{ paddingBottom: 12 }}>
        {docs.length > 0 ? (
          docs.map((doc) => {
            const id = String(doc.id)
            const typeKey = doc.docType || doc.type || doc.kind || ''
            const docStatus = String(doc.status || '')
            const isOwn =
              !activeSelfId ||
              !doc.person ||
              doc.person === activeSelfId ||
              doc.personId === activeSelfId
            const isKedo = typeKey === 'kedo_contract' || /кэдо|договор/i.test(String(doc.title || ''))
            const employeeSigned = Boolean(doc.employeeSignedAt || doc.employee_signed_at || docStatus === 'employee_signed' || docStatus === 'signed')
            const employerSigned = Boolean(doc.employerSignedAt || doc.employer_signed_at || docStatus === 'signed')
            const verified = Boolean(doc.verifiedAt || doc.verified_at || docStatus === 'verified')

            const canVerify = role === 'hr' && !verified
            const canSignEmployee = isKedo && isOwn && !employeeSigned
            const canSignEmployer = isKedo && (role === 'director' || role === 'hr') && !employerSigned

            return (
              <div
                key={id}
                style={{
                  borderTop: '1px solid var(--line)',
                  paddingBlock: 12,
                  display: 'grid',
                  gap: 6,
                }}
              >
                <Item
                  title={doc.title || HR_DOC_TYPE_LABEL[typeKey] || id}
                  text={[
                    HR_DOC_TYPE_LABEL[typeKey] || typeKey || null,
                    doc.number ? `№ ${doc.number}` : null,
                    doc.personName ||
                      doc.employeeName ||
                      (doc.person ? (nameOf ? nameOf(doc.person) : doc.person) : null),
                    doc.createdAt || doc.created ? fmtDate(doc.createdAt || doc.created) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                >
                  <Badge tone={hrDocTone(docStatus)}>
                    {HR_DOC_STATUS_LABEL[docStatus] || docStatus || 'Загружен'}
                  </Badge>
                </Item>
                {(doc.scanRef || doc.storageLocation || doc.employeeSignedAt || doc.employerSignedAt) && (
                  <small style={{ color: 'var(--subtle)' }}>
                    {[
                      doc.scanRef ? `Скан: ${doc.scanRef}` : null,
                      doc.storageLocation ? `Хранение: ${doc.storageLocation}` : null,
                      doc.employeeSignedAt ? `Подписан сотрудником: ${fmtDate(doc.employeeSignedAt)}` : null,
                      doc.employerSignedAt ? `Подписан работодателем: ${fmtDate(doc.employerSignedAt)}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                )}
                {(canVerify || canSignEmployee || canSignEmployer) && (
                  <div className="actions" style={{ marginTop: 2 }}>
                    {canVerify && (
                      <button
                        type="button"
                        disabled={busyId === id}
                        onClick={() => void runAction(id, 'verify', 'Документ проверен отделом кадров.')}
                        style={{ minHeight: 34, fontSize: 13 }}
                      >
                        Подтвердить проверку
                      </button>
                    )}
                    {canSignEmployee && (
                      <button
                        type="button"
                        className="primary"
                        disabled={busyId === id}
                        onClick={() => void runAction(id, 'sign-employee', 'Договор подписан сотрудником.')}
                        style={{ minHeight: 34, fontSize: 13 }}
                      >
                        Подписать (сотрудник)
                      </button>
                    )}
                    {canSignEmployer && (
                      <button
                        type="button"
                        className="primary"
                        disabled={busyId === id}
                        onClick={() => void runAction(id, 'sign-employer', 'Договор подписан работодателем.')}
                        style={{ minHeight: 34, fontSize: 13 }}
                      >
                        Подписать (работодатель)
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })
        ) : (
          <Empty>Кадровых документов пока нет</Empty>
        )}
      </div>
    </Panel>
  )
}

/* -------------------------------------------------------------------------- */
/* 3. PdChangePanel                                                            */
/* -------------------------------------------------------------------------- */

const PD_FIELDS: Array<[string, string]> = [
  ['full_name', 'ФИО'],
  ['passport', 'Паспортные данные'],
  ['address', 'Адрес регистрации'],
  ['phone', 'Телефон / контакт'],
  ['bank_details', 'Банковские реквизиты'],
]

const PD_FIELD_LABEL: Record<string, string> = Object.fromEntries(PD_FIELDS)

const PD_STATUS_LABEL: Record<string, string> = {
  pending: 'На проверке ОК',
  clarification: 'Нужно уточнение',
  approved: 'Подтверждено',
  rejected: 'Отклонено',
}

const ADV2_OPTIONS: Array<[string, string]> = [
  ['not_needed', 'Не требуется'],
  ['pending', 'Ожидает подачи АДВ-2'],
  ['submitted', 'АДВ-2 подано в СФР'],
  ['completed', 'Обновлено в СФР'],
]

const ADV2_LABEL: Record<string, string> = Object.fromEntries(ADV2_OPTIONS)

function pdTone(st?: string | null): 'ok' | 'warn' | 'bad' | 'neutral' | '' {
  if (st === 'approved') return 'ok'
  if (st === 'rejected') return 'bad'
  if (st === 'pending' || st === 'clarification') return 'warn'
  return 'neutral'
}

export function PdChangePanel({
  org,
  csrf,
  role,
  nameOf,
  data,
  pdChanges,
  items,
  onChanged,
  onRefresh,
  title = 'Изменение персональных данных',
}: WorkflowPanelProps) {
  const notifyChange = () => {
    onChanged?.()
    onRefresh?.()
  }
  const external = pdChanges ?? items ?? data?.pdChanges
  const [rows, setRows] = useState<PdChangeItem[]>(() => asArray(external, isPdChangeItem))
  const [busyId, setBusyId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  // Employee submit form
  const [field, setField] = useState('full_name')
  const [newValue, setNewValue] = useState('')
  const [scanRef, setScanRef] = useState('')
  const [adv2Required, setAdv2Required] = useState(false)
  const [comment, setComment] = useState('')

  // HR review state
  const [reviewComments, setReviewComments] = useState<Record<string, string>>({})
  const [adv2Map, setAdv2Map] = useState<Record<string, string>>({})

  useEffect(() => {
    if (external !== undefined) setRows(asArray(external, isPdChangeItem))
  }, [external])

  const load = async () => {
    try {
      const res = await read<unknown>(`orgs/${encodeURIComponent(org)}/pd-changes`)
      setRows(asArray(res, isPdChangeItem))
    } catch {
      // Keep external rows if endpoint isn't wired yet
    }
  }

  useEffect(() => {
    if (external === undefined) void load()
  }, [org])

  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newValue.trim() || !scanRef.trim()) return
    setBusyId('__create__')
    setError('')
    setMessage('')
    try {
      await postJson(`${api}orgs/${encodeURIComponent(org)}/pd-changes`, csrf, {
        field,
        newValue: newValue.trim(),
        scanRef: scanRef.trim(),
        adv2Required,
        comment: comment.trim() || undefined,
      })
      setNewValue('')
      setScanRef('')
      setAdv2Required(false)
      setComment('')
      setMessage('Заявка на изменение персональных данных отправлена в отдел кадров.')
      notifyChange()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить заявку')
    } finally {
      setBusyId(null)
    }
  }

  const review = async (id: string, decision: 'clarification' | 'approve' | 'reject' | 'adv2') => {
    setBusyId(id)
    setError('')
    setMessage('')
    try {
      const row = rows.find((r) => String(r.id) === id)
      await postJson(
        `${api}orgs/${encodeURIComponent(org)}/pd-changes/${encodeURIComponent(id)}/review`,
        csrf,
        {
          decision: decision === 'adv2' ? undefined : decision,
          comment: (reviewComments[id] ?? '').trim() || undefined,
          adv2Status: adv2Map[id] ?? row?.adv2Status ?? (row?.adv2Required ? 'pending' : 'not_needed'),
        },
      )
      setMessage(
        decision === 'approve'
          ? 'Изменение персональных данных подтверждено.'
          : decision === 'clarification'
            ? 'Запрошено уточнение у сотрудника.'
            : decision === 'reject'
              ? 'Заявка отклонена.'
              : 'Статус АДВ-2 обновлён.',
      )
      notifyChange()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось обновить заявку')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Panel title={title}>
      <div className="status-banner warn" style={{ marginTop: 12 }}>
        При смене ФИО или паспортных данных <strong>номер СНИЛС остаётся неизменным</strong>. При
        необходимости отдел кадров подаёт форму АДВ-2 для обновления сведений в СФР.
      </div>

      {error && (
        <p role="alert" className="alert" style={{ marginTop: 10 }}>
          {error}
        </p>
      )}
      {message && <p style={{ color: 'var(--green)', paddingBlock: 6 }}>{message}</p>}

      <form
        className="stack"
        onSubmit={(e) => void submitRequest(e)}
        style={{
          padding: 14,
          marginBlock: 12,
          borderRadius: 14,
          background: 'var(--sheet)',
          border: '1px solid var(--line)',
          gap: 10,
        }}
      >
        <strong style={{ color: 'var(--text)' }}>Подать заявку на изменение данных</strong>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
          <label className="stack" style={{ gap: 4 }}>
            <small>Поле для изменения</small>
            <select value={field} onChange={(e) => setField(e.target.value)}>
              {PD_FIELDS.map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <small>Новое значение</small>
            <input
              required
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              placeholder="Укажите актуальное значение"
            />
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <small>Ссылка / код скана документа</small>
            <input
              required
              value={scanRef}
              onChange={(e) => setScanRef(e.target.value)}
              placeholder="scan://pd/passport-2026"
            />
          </label>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)', fontSize: 14 }}>
          <input
            type="checkbox"
            checked={adv2Required}
            onChange={(e) => setAdv2Required(e.target.checked)}
            style={{ minHeight: 'auto', width: 18, height: 18 }}
          />
          Требуется подача заявления АДВ-2 в СФР (номер СНИЛС не меняется)
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <small>Комментарий (необязательно)</small>
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Основание, дата выдачи документа…"
          />
        </label>
        <div className="actions">
          <button type="submit" className="primary" disabled={busyId === '__create__'}>
            {busyId === '__create__' ? 'Отправляем…' : 'Отправить в кадры'}
          </button>
        </div>
      </form>

      <div style={{ paddingBottom: 12 }}>
        {rows.length > 0 ? (
          rows.map((r) => {
            const id = String(r.id)
            const adv2Val = adv2Map[id] ?? r.adv2Status ?? (r.adv2Required ? 'pending' : 'not_needed')
            return (
              <div
                key={id}
                style={{
                  borderTop: '1px solid var(--line)',
                  paddingBlock: 12,
                  display: 'grid',
                  gap: 6,
                }}
              >
                <Item
                  title={`${(r.field && PD_FIELD_LABEL[r.field]) || r.field || 'Персональные данные'}${
                    r.personName || (r.person && nameOf ? nameOf(r.person) : '')
                      ? ' · ' + (r.personName || nameOf?.(r.person))
                      : ''
                  }`}
                  text={[
                    r.newValue ? `Новое значение: ${r.newValue}` : null,
                    r.scanRef ? `Скан: ${r.scanRef}` : null,
                    r.createdAt || r.created ? fmtDate(r.createdAt || r.created) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                >
                  <Badge tone={pdTone(r.status)}>
                    {(r.status && PD_STATUS_LABEL[r.status]) || r.status || 'На проверке'}
                  </Badge>
                </Item>
                <small style={{ color: 'var(--subtle)' }}>
                  {[
                    `АДВ-2: ${ADV2_LABEL[r.adv2Status || (r.adv2Required ? 'pending' : 'not_needed')] || r.adv2Status}`,
                    r.comment ? `Заявка: ${r.comment}` : null,
                    r.reviewComment ? `ОК: ${r.reviewComment}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>

                {role === 'hr' && (
                  <div style={{ display: 'grid', gap: 8, marginTop: 4 }}>
                    <div className="actions" style={{ flexWrap: 'wrap' }}>
                      <select
                        aria-label="Статус АДВ-2"
                        value={adv2Val}
                        onChange={(e) => setAdv2Map((m) => ({ ...m, [id]: e.target.value }))}
                        style={{ minHeight: 36, padding: '4px 10px', fontSize: 13 }}
                      >
                        {ADV2_OPTIONS.map(([val, label]) => (
                          <option key={val} value={val}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={busyId === id}
                        onClick={() => void review(id, 'adv2')}
                        style={{ minHeight: 36, fontSize: 13 }}
                      >
                        Обновить АДВ-2
                      </button>
                      <input
                        type="text"
                        placeholder="Комментарий ОК"
                        value={reviewComments[id] ?? ''}
                        onChange={(e) => setReviewComments((m) => ({ ...m, [id]: e.target.value }))}
                        style={{ flex: '1 1 180px', minHeight: 36, padding: '6px 10px', fontSize: 13 }}
                      />
                    </div>
                    <div className="actions" style={{ flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        disabled={busyId === id}
                        onClick={() => void review(id, 'clarification')}
                        style={{ minHeight: 34, fontSize: 13 }}
                      >
                        Запросить уточнение
                      </button>
                      <button
                        type="button"
                        className="primary"
                        disabled={busyId === id}
                        onClick={() => void review(id, 'approve')}
                        style={{ minHeight: 34, fontSize: 13 }}
                      >
                        Подтвердить изменение
                      </button>
                      <button
                        type="button"
                        className="danger"
                        disabled={busyId === id}
                        onClick={() => void review(id, 'reject')}
                        style={{ minHeight: 34, fontSize: 13 }}
                      >
                        Отклонить
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })
        ) : (
          <Empty>Заявок на изменение персональных данных пока нет</Empty>
        )}
      </div>
    </Panel>
  )
}
