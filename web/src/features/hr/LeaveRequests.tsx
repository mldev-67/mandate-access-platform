import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { fetchJson, HttpError } from '../../api/http'
import { api, date, time, type LeaveRequestItem } from '../../api/model'
import { Badge, Empty, Panel } from '../../components/ui'

type LeaveKind = LeaveRequestItem['kind']

const MAX_SCAN_BYTES = 2 * 1024 * 1024
const ALLOWED_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg'])

const KIND_LABEL: Record<LeaveKind, string> = {
  vacation: 'Отпуск',
  maternity: 'Декрет',
  sick: 'Больничный',
}

const STATUS_META: Record<
  LeaveRequestItem['status'],
  { label: string; tone: 'warn' | 'ok' | 'bad' }
> = {
  pending: { label: 'На рассмотрении', tone: 'warn' },
  approved: { label: 'Одобрено', tone: 'ok' },
  rejected: { label: 'Отклонено', tone: 'bad' },
}

type PendingScan = {
  fileName: string
  mime: string
  contentBase64: string
  sizeBytes: number
}

function resolveMime(file: File): string {
  const raw = file.type.trim().toLowerCase()
  if (ALLOWED_MIMES.has(raw)) return raw
  const lower = file.name.toLowerCase()
  if (lower.endsWith('.pdf')) return 'application/pdf'
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  return raw
}

function formatSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result ?? '')
      const commaIdx = result.indexOf(',')
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result)
    }
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'))
    reader.readAsDataURL(file)
  })
}

function scanDownloadUrl(orgId: string, requestId: string): string {
  return `${api}orgs/${encodeURIComponent(orgId)}/leave-requests/${encodeURIComponent(requestId)}/scan`
}

export function MyLeaveRequestsPanel({
  org,
  csrf,
  onChanged,
}: {
  org: string
  csrf: string
  onChanged?: () => void
}) {
  const [items, setItems] = useState<LeaveRequestItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [kind, setKind] = useState<LeaveKind>('vacation')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [comment, setComment] = useState('')
  const [scan, setScan] = useState<PendingScan | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{
    startDate?: string
    endDate?: string
    scan?: string
  }>({})
  const [notice, setNotice] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  const scanRequired = kind === 'sick' || kind === 'maternity'

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const res = await fetchJson<{ items: LeaveRequestItem[] }>(
        `${api}orgs/${encodeURIComponent(org)}/leave-requests`,
        { cache: 'no-store' },
      )
      setItems(res.items ?? [])
    } catch (err) {
      setLoadError(
        err instanceof HttpError
          ? err.message
          : 'Не удалось загрузить заявки на отсутствие.',
      )
    } finally {
      setLoading(false)
    }
  }, [org])

  useEffect(() => {
    void load()
  }, [load])

  async function onPickFile(file: File | null) {
    setError('')
    setFieldErrors((prev) => ({ ...prev, scan: undefined }))
    if (!file) {
      setScan(null)
      return
    }
    const mime = resolveMime(file)
    if (!ALLOWED_MIMES.has(mime)) {
      setScan(null)
      const msg = 'Допустимы только файлы PDF, PNG или JPEG.'
      setError(msg)
      setFieldErrors((prev) => ({ ...prev, scan: msg }))
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    if (file.size <= 0 || file.size > MAX_SCAN_BYTES) {
      setScan(null)
      const msg = 'Размер скана должен быть от 1 байта до 2 МБ.'
      setError(msg)
      setFieldErrors((prev) => ({ ...prev, scan: msg }))
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    try {
      const contentBase64 = await fileToBase64(file)
      setScan({
        fileName: file.name,
        mime,
        contentBase64,
        sizeBytes: file.size,
      })
    } catch {
      setScan(null)
      const msg = 'Не удалось прочитать выбранный файл.'
      setError(msg)
      setFieldErrors((prev) => ({ ...prev, scan: msg }))
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    setNotice('')
    const nextErrors: { startDate?: string; endDate?: string; scan?: string } = {}
    if (!startDate) {
      nextErrors.startDate = 'Укажите дату начала.'
    }
    if (!endDate) {
      nextErrors.endDate = 'Укажите дату окончания.'
    } else if (startDate && endDate < startDate) {
      nextErrors.endDate = 'Дата окончания не может быть раньше даты начала.'
    }
    if (scanRequired && !scan) {
      nextErrors.scan =
        'Для больничного и декретного отпуска необходимо прикрепить скан подтверждающего документа.'
    }
    if (nextErrors.startDate || nextErrors.endDate || nextErrors.scan) {
      setFieldErrors(nextErrors)
      setError(
        nextErrors.startDate || nextErrors.endDate
          ? !startDate || !endDate
            ? 'Укажите дату начала и дату окончания.'
            : nextErrors.endDate!
          : nextErrors.scan!,
      )
      return
    }
    setFieldErrors({})

    setBusy(true)
    try {
      await fetchJson<{ id: string; message?: string }>(
        `${api}orgs/${encodeURIComponent(org)}/leave-requests`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({
            kind,
            startDate,
            endDate,
            comment: comment.trim() || null,
            scan: scan
              ? {
                  fileName: scan.fileName,
                  mime: scan.mime,
                  contentBase64: scan.contentBase64,
                }
              : null,
          }),
        },
      )
      setNotice('Заявка отправлена в отдел кадров.')
      setStartDate('')
      setEndDate('')
      setComment('')
      setScan(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      await load()
      onChanged?.()
    } catch (err) {
      setError(
        err instanceof HttpError
          ? err.message
          : 'Ошибка сети при отправке заявки.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel title="Отпуск, декрет и больничный">
      <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
        <div className="field-group">
          <label htmlFor="leave-kind">Тип отсутствия</label>
          <select
            id="leave-kind"
            value={kind}
            onChange={(e) => {
              const nextKind = e.target.value as LeaveKind
              setKind(nextKind)
              if (nextKind === 'vacation') {
                setFieldErrors((prev) => ({ ...prev, scan: undefined }))
              }
            }}
            disabled={busy}
          >
            <option value="vacation">Отпуск</option>
            <option value="maternity">Декрет</option>
            <option value="sick">Больничный</option>
          </select>
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 12,
          }}
        >
          <div className="field-group">
            <label htmlFor="leave-start-date">Дата начала</label>
            <input
              id="leave-start-date"
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value)
                setFieldErrors((prev) => ({ ...prev, startDate: undefined }))
              }}
              min="2000-01-01"
              max="2099-12-31"
              required
              aria-required="true"
              aria-invalid={fieldErrors.startDate ? true : undefined}
              aria-describedby={fieldErrors.startDate ? 'leave-start-date-error' : undefined}
              disabled={busy}
            />
            {fieldErrors.startDate && (
              <small id="leave-start-date-error" role="alert" className="field-error">
                {fieldErrors.startDate}
              </small>
            )}
          </div>
          <div className="field-group">
            <label htmlFor="leave-end-date">Дата окончания</label>
            <input
              id="leave-end-date"
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value)
                setFieldErrors((prev) => ({ ...prev, endDate: undefined }))
              }}
              min={startDate || '2000-01-01'}
              max="2099-12-31"
              required
              aria-required="true"
              aria-invalid={fieldErrors.endDate ? true : undefined}
              aria-describedby={fieldErrors.endDate ? 'leave-end-date-error' : undefined}
              disabled={busy}
            />
            {fieldErrors.endDate && (
              <small id="leave-end-date-error" role="alert" className="field-error">
                {fieldErrors.endDate}
              </small>
            )}
          </div>
        </div>
        <div className="field-group">
          <label htmlFor="leave-comment">Комментарий (необязательно)</label>
          <textarea
            id="leave-comment"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={1000}
            rows={2}
            placeholder="Уточнения для отдела кадров"
            disabled={busy}
          />
        </div>
        <div className="field-group" style={{ display: 'grid', gap: 6 }}>
          <label htmlFor="leave-scan-input">
            {scanRequired
              ? 'Скан подтверждающего документа (обязательно)'
              : 'Скан документа (необязательно)'}
          </label>
          <div
            id="leave-scan-hint"
            className={scanRequired && !scan ? 'status-banner warn' : 'status-banner'}
            style={{ fontWeight: 500 }}
          >
            {scanRequired
              ? 'Для больничного и декрета обязательно приложите скан (PDF, PNG или JPEG, до 2 МБ).'
              : 'Можно приложить заявление или подтверждающий документ (PDF, PNG или JPEG, до 2 МБ).'}
          </div>
          <input
            ref={fileInputRef}
            id="leave-scan-input"
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
            onChange={(e) => void onPickFile(e.target.files?.[0] ?? null)}
            aria-required={scanRequired || undefined}
            aria-invalid={fieldErrors.scan ? true : undefined}
            aria-describedby={
              fieldErrors.scan ? 'leave-scan-hint leave-scan-error' : 'leave-scan-hint'
            }
            disabled={busy}
          />
          {fieldErrors.scan && (
            <small id="leave-scan-error" role="alert" className="field-error">
              {fieldErrors.scan}
            </small>
          )}
          {scan && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <small>
                Выбран файл: <b>{scan.fileName}</b> · {formatSize(scan.sizeBytes)}
              </small>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setScan(null)
                  if (fileInputRef.current) fileInputRef.current.value = ''
                }}
              >
                Убрать файл
              </button>
            </div>
          )}
        </div>
        {error && (
          <div role="alert" className="alert">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="status-banner ok">
            {notice}
          </div>
        )}
        <div className="actions">
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Отправляем…' : 'Отправить заявку'}
          </button>
        </div>
      </form>

      <div style={{ marginTop: 18, display: 'grid', gap: 10 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>Мои заявки</h3>
        {loadError && (
          <div role="alert" className="alert">
            {loadError}
          </div>
        )}
        {loading ? (
          <Empty>Загрузка заявок…</Empty>
        ) : items.length === 0 ? (
          <Empty>Вы пока не подавали заявок на отпуск, декрет или больничный</Empty>
        ) : (
          <div className="accordion-list">
            {items.map((item) => {
              const st = STATUS_META[item.status]
              return (
                <div
                  key={item.id}
                  style={{
                    border: '1px solid var(--line)',
                    borderRadius: 12,
                    padding: 12,
                    background: 'var(--surface)',
                    display: 'grid',
                    gap: 8,
                  }}
                >
                  <div className="bar" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <div>
                      <strong>
                        {KIND_LABEL[item.kind]} · {date(item.startDate)} — {date(item.endDate)}
                      </strong>
                      <small style={{ display: 'block' }}>
                        Подана {time(item.createdAt)}
                      </small>
                    </div>
                    <Badge tone={st.tone}>{st.label}</Badge>
                  </div>
                  {item.comment && <small>Комментарий: {item.comment}</small>}
                  {item.hrComment && (
                    <div className={item.status === 'rejected' ? 'status-banner warn' : 'status-banner ok'}>
                      {item.status === 'rejected' ? 'Причина отклонения HR: ' : 'Комментарий HR: '}
                      {item.hrComment}
                    </div>
                  )}
                  {item.hasScan && (
                    <div className="actions">
                      <a
                        className="button"
                        href={scanDownloadUrl(item.orgId || org, item.id)}
                        download={item.scanName || undefined}
                      >
                        Скачать скан
                        {item.scanName ? `: ${item.scanName}` : ''}
                        {item.scanSize ? ` (${formatSize(item.scanSize)})` : ''}
                      </a>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Panel>
  )
}

export function HrLeaveRequestsQueue({
  org,
  csrf,
  onChanged,
}: {
  org: string
  csrf: string
  onChanged?: () => void
}) {
  const [items, setItems] = useState<LeaveRequestItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [rejectErrorId, setRejectErrorId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchJson<{ items: LeaveRequestItem[] }>(
        `${api}orgs/${encodeURIComponent(org)}/leave-requests`,
        { cache: 'no-store' },
      )
      const list = [...(res.items ?? [])].sort((a, b) => {
        const ap = a.status === 'pending' ? 0 : 1
        const bp = b.status === 'pending' ? 0 : 1
        if (ap !== bp) return ap - bp
        return Date.parse(b.createdAt) - Date.parse(a.createdAt)
      })
      setItems(list)
    } catch (err) {
      setError(
        err instanceof HttpError
          ? err.message
          : 'Не удалось загрузить очередь заявок на отсутствие.',
      )
    } finally {
      setLoading(false)
    }
  }, [org])

  useEffect(() => {
    void load()
  }, [load])

  async function decide(item: LeaveRequestItem, decision: 'approve' | 'reject') {
    const trimmed = rejectReason.trim()
    if (decision === 'reject' && !trimmed) {
      setRejectErrorId(item.id)
      setError('Укажите причину отклонения заявки.')
      return
    }
    setRejectErrorId(null)
    setBusyId(item.id)
    setError('')
    setNotice('')
    try {
      const targetOrg = item.orgId || org
      await fetchJson<{ id: string; status: string; message?: string }>(
        `${api}orgs/${encodeURIComponent(targetOrg)}/leave-requests/${encodeURIComponent(item.id)}/decide`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify(
            decision === 'reject'
              ? { decision, comment: trimmed }
              : { decision },
          ),
        },
      )
      setNotice(
        decision === 'approve'
          ? `Заявка сотрудника ${item.personName} одобрена.`
          : `Заявка сотрудника ${item.personName} отклонена.`,
      )
      setRejectingId(null)
      setRejectReason('')
      await load()
      onChanged?.()
    } catch (err) {
      setError(
        err instanceof HttpError
          ? err.message
          : 'Ошибка сети при сохранении решения.',
      )
    } finally {
      setBusyId(null)
    }
  }

  const pendingCount = items.filter((i) => i.status === 'pending').length

  return (
    <Panel title={`Заявки на отпуск, декрет и больничный · ${pendingCount} / ${items.length}`}>
      {notice && (
        <div role="status" className="status-banner ok" style={{ marginBottom: 10 }}>
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="alert" style={{ marginBottom: 10 }}>
          {error}
        </div>
      )}
      {loading ? (
        <Empty>Загрузка заявок…</Empty>
      ) : items.length === 0 ? (
        <Empty>Заявок на отсутствие пока нет</Empty>
      ) : (
        <div className="accordion-list">
          {items.map((item) => {
            const st = STATUS_META[item.status]
            const isRejecting = rejectingId === item.id
            const isBusy = busyId === item.id
            return (
              <div
                key={item.id}
                style={{
                  border: '1px solid var(--line)',
                  borderRadius: 12,
                  padding: 12,
                  background: 'var(--surface)',
                  display: 'grid',
                  gap: 8,
                }}
              >
                <div className="bar" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <div>
                    <strong>
                      {item.personName} · {KIND_LABEL[item.kind]}
                    </strong>
                    <small style={{ display: 'block' }}>
                      {[
                        item.personNumber,
                        item.personJob,
                        item.personDept,
                        org === 'all' ? item.orgTitle || item.orgCode : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                    <small style={{ display: 'block' }}>
                      Период: <b>{date(item.startDate)}</b> — <b>{date(item.endDate)}</b> · подана{' '}
                      {time(item.createdAt)}
                    </small>
                  </div>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </div>
                {item.comment && <small>Комментарий сотрудника: {item.comment}</small>}
                {item.hrComment && (
                  <div className={item.status === 'rejected' ? 'status-banner warn' : 'status-banner ok'}>
                    {item.status === 'rejected' ? 'Причина отклонения: ' : 'Комментарий HR: '}
                    {item.hrComment}
                  </div>
                )}
                {item.reviewedAt && (
                  <small>
                    Рассмотрено {time(item.reviewedAt)}
                    {item.reviewedBy ? ` · ${item.reviewedBy}` : ''}
                  </small>
                )}
                <div className="actions">
                  {item.hasScan && (
                    <a
                      className="button"
                      href={scanDownloadUrl(item.orgId || org, item.id)}
                      download={item.scanName || undefined}
                    >
                      Скачать скан
                      {item.scanName ? `: ${item.scanName}` : ''}
                      {item.scanSize ? ` (${formatSize(item.scanSize)})` : ''}
                    </a>
                  )}
                  {item.status === 'pending' && !isRejecting && (
                    <>
                      <button
                        type="button"
                        className="primary"
                        disabled={isBusy}
                        onClick={() => void decide(item, 'approve')}
                      >
                        Одобрить
                      </button>
                      <button
                        type="button"
                        className="danger"
                        disabled={isBusy}
                        onClick={() => {
                          setError('')
                          setRejectErrorId(null)
                          setRejectingId(item.id)
                          setRejectReason('')
                        }}
                      >
                        Отклонить
                      </button>
                    </>
                  )}
                </div>
                {item.status === 'pending' && isRejecting && (
                  <div
                    className="stack"
                    style={{
                      paddingTop: 8,
                      borderTop: '1px solid var(--line)',
                    }}
                  >
                    <div className="field-group">
                      <label htmlFor={`leave-reject-${item.id}`}>
                        Причина отклонения (обязательно)
                      </label>
                      <textarea
                        id={`leave-reject-${item.id}`}
                        value={rejectReason}
                        onChange={(e) => {
                          setRejectReason(e.target.value)
                          if (rejectErrorId === item.id) setRejectErrorId(null)
                        }}
                        rows={2}
                        maxLength={1000}
                        placeholder="Укажите, почему заявка отклонена"
                        disabled={isBusy}
                        required
                        aria-required="true"
                        aria-invalid={rejectErrorId === item.id ? true : undefined}
                        aria-describedby={
                          rejectErrorId === item.id ? `leave-reject-${item.id}-error` : undefined
                        }
                      />
                      {rejectErrorId === item.id && (
                        <small
                          id={`leave-reject-${item.id}-error`}
                          role="alert"
                          className="field-error"
                        >
                          Укажите причину отклонения заявки.
                        </small>
                      )}
                    </div>
                    <div className="actions">
                      <button
                        type="button"
                        className="danger"
                        disabled={isBusy}
                        onClick={() => void decide(item, 'reject')}
                      >
                        {isBusy ? 'Сохраняем…' : 'Подтвердить отклонение'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setRejectingId(null)
                          setRejectErrorId(null)
                          setRejectReason('')
                        }}
                      >
                        Отмена
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Panel>
  )
}
