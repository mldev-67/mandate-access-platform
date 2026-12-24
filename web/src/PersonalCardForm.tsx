import { useEffect, useState } from 'react'
import { api, date, read } from './model'
import { Badge, Empty, Panel } from './ui'

export type BlockKey = 'passport' | 'snils' | 'inn'

export type ScanMeta = {
  id: string
  block: BlockKey
  fileName: string
  mime: string
  sizeBytes: number
  version: number
  createdAt: string
}

export type PendingScan = {
  block: BlockKey
  fileName: string
  mime: string
  contentB64: string
  sizeBytes: number
}

export type PassportBlock = {
  series: string
  number: string
  issuedDate: string
  issuedBy: string
  deptCode?: string
}

export type PersonalCardRequest = {
  id: string
  org: string
  person: string
  personName?: string
  applicantLogin: string
  reqNumber: string
  version: number
  status: 'draft' | 'submitted' | 'rejected' | 'accepted'
  blocks: {
    passport?: PassportBlock
    snils?: { number: string }
    inn?: { number: string }
  }
  rejectedBlocks: Partial<Record<BlockKey, { reason: string; resubmitHint: string }>>
  scans: ScanMeta[]
  hrComment?: string | null
  reviewedBy?: string | null
  reviewedAt?: string | null
  submittedAt?: string | null
  history?: Array<{ at?: string; actor?: string; action?: string; version?: number; note?: string }>
  createdAt: string
  updatedAt: string
}

const BLOCK_LABEL: Record<BlockKey, string> = {
  passport: 'Паспорт РФ',
  snils: 'СНИЛС',
  inn: 'ИНН физлица',
}

const STATUS_META: Record<PersonalCardRequest['status'], { label: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' }> = {
  draft: { label: 'Черновик', tone: 'neutral' },
  submitted: { label: 'На проверке HR', tone: 'warn' },
  rejected: { label: 'Отклонена HR — нужны исправления', tone: 'bad' },
  accepted: { label: 'Принята', tone: 'ok' },
}

async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const s = String(reader.result || '')
      const idx = s.indexOf(',')
      resolve(idx >= 0 ? s.slice(idx + 1) : s)
    }
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'))
    reader.readAsDataURL(file)
  })
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`
}

export function PersonalCardPanel({
  org,
  csrf,
  orgTitle,
}: {
  org: string
  csrf: string
  orgTitle: string
}) {
  const [items, setItems] = useState<PersonalCardRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [openForm, setOpenForm] = useState(false)
  const [editing, setEditing] = useState<PersonalCardRequest | null>(null)
  const [usePassport, setUsePassport] = useState(true)
  const [useSnils, setUseSnils] = useState(false)
  const [useInn, setUseInn] = useState(false)
  const [passport, setPassport] = useState<PassportBlock>({
    series: '',
    number: '',
    issuedDate: '',
    issuedBy: '',
    deptCode: '',
  })
  const [snils, setSnils] = useState('')
  const [inn, setInn] = useState('')
  const [newScans, setNewScans] = useState<PendingScan[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const res = await read<{ items: PersonalCardRequest[] }>(
        `orgs/${encodeURIComponent(org)}/personal-cards`,
      )
      setItems(res.items ?? [])
    } catch {
      setItems([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org])

  function startNew() {
    setEditing(null)
    setUsePassport(true)
    setUseSnils(false)
    setUseInn(false)
    setPassport({ series: '', number: '', issuedDate: '', issuedBy: '', deptCode: '' })
    setSnils('')
    setInn('')
    setNewScans([])
    setError('')
    setNotice('')
    setOpenForm(true)
  }

  function startEdit(req: PersonalCardRequest) {
    setEditing(req)
    setUsePassport(!!req.blocks.passport)
    setUseSnils(!!req.blocks.snils)
    setUseInn(!!req.blocks.inn)
    setPassport(
      req.blocks.passport ?? { series: '', number: '', issuedDate: '', issuedBy: '', deptCode: '' },
    )
    setSnils(req.blocks.snils?.number ?? '')
    setInn(req.blocks.inn?.number ?? '')
    setNewScans([])
    setError('')
    setNotice('')
    setOpenForm(true)
  }

  async function onPickFile(block: BlockKey, files: FileList | null) {
    if (!files || !files.length) return
    setError('')
    const added: PendingScan[] = []
    for (const file of Array.from(files)) {
      if (!['application/pdf', 'image/png', 'image/jpeg'].includes(file.type)) {
        setError(`${BLOCK_LABEL[block]}: разрешены только PDF, PNG или JPG/JPEG.`)
        return
      }
      if (file.size > 2 * 1024 * 1024) {
        setError(`${BLOCK_LABEL[block]}: файл "${file.name}" превышает 2 МБ.`)
        return
      }
      const contentB64 = await fileToBase64(file)
      added.push({
        block,
        fileName: file.name,
        mime: file.type,
        contentB64,
        sizeBytes: file.size,
      })
    }
    setNewScans((prev) => [...prev, ...added])
  }

  function hasScanForBlock(block: BlockKey): boolean {
    const hasNew = newScans.some((s) => s.block === block)
    if (editing?.status === 'rejected' && editing.rejectedBlocks[block]) {
      return hasNew
    }
    return hasNew || (editing?.scans ?? []).some((s) => s.block === block)
  }

  function validate(submit: boolean): string {
    if (!usePassport && !useSnils && !useInn) {
      return 'Выберите хотя бы один блок: Паспорт, СНИЛС или ИНН.'
    }
    if (usePassport) {
      if (submit) {
        if (!/^\d{4}$/.test(passport.series.trim())) return 'Паспорт: укажите серию (4 цифры).'
        if (!/^\d{6}$/.test(passport.number.trim())) return 'Паспорт: укажите номер (6 цифр).'
        if (!passport.issuedDate) return 'Паспорт: укажите дату выдачи.'
        const yr = Number(passport.issuedDate.slice(0, 4))
        if (!yr || yr < 1991 || yr > 2100) return 'Паспорт: укажите корректный год выдачи (4 цифры).'
        if (!passport.issuedBy.trim()) return 'Паспорт: укажите, кем выдан.'
        if (!hasScanForBlock('passport')) {
          return editing?.rejectedBlocks?.passport
            ? 'Паспорт: приложите НОВЫЙ читаемый скан разворота для повторной проверки.'
            : 'Паспорт: прикрепите скан страницы или разворота.'
        }
      }
    }
    if (useSnils && submit) {
      const digits = snils.replace(/\D/g, '')
      if (digits.length !== 11) return 'СНИЛС: укажите 11 цифр.'
      if (!hasScanForBlock('snils')) {
        return editing?.rejectedBlocks?.snils
          ? 'СНИЛС: приложите НОВЫЙ скан документа.'
          : 'СНИЛС: прикрепите скан физического документа (скан паспорта не подходит).'
      }
    }
    if (useInn && submit) {
      const digits = inn.replace(/\D/g, '')
      if (digits.length !== 12) return 'ИНН физлица: укажите 12 цифр.'
      if (!hasScanForBlock('inn')) {
        return editing?.rejectedBlocks?.inn
          ? 'ИНН: приложите НОВЫЙ скан документа с ИНН.'
          : 'ИНН: прикрепите скан документа с ИНН (скан паспорта не подходит).'
      }
    }
    return ''
  }

  async function save(submit: boolean) {
    const err = validate(submit)
    if (err) {
      setError(err)
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const blocks: PersonalCardRequest['blocks'] = {}
      if (usePassport) blocks.passport = { ...passport }
      if (useSnils) blocks.snils = { number: snils.trim() }
      if (useInn) blocks.inn = { number: inn.trim() }

      const isResubmit = editing && editing.status === 'rejected'
      const body = {
        id: editing?.id,
        version: editing?.version,
        submit: isResubmit ? false : submit,
        blocks,
        scans: newScans.map((s) => ({
          block: s.block,
          fileName: s.fileName,
          mime: s.mime,
          contentB64: s.contentB64,
        })),
      }
      const res = await fetch(`${api}orgs/${encodeURIComponent(org)}/personal-cards`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.message || 'Не удалось сохранить заявку')
        return
      }
      if (isResubmit && submit && editing) {
        const res2 = await fetch(
          `${api}orgs/${encodeURIComponent(org)}/personal-cards/${encodeURIComponent(editing.id)}/submit`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRF-Token': csrf,
              'Idempotency-Key': crypto.randomUUID(),
            },
            body: JSON.stringify({
              version: data.version ?? editing.version,
              blocks,
              scans: newScans.map((s) => ({
                block: s.block,
                fileName: s.fileName,
                mime: s.mime,
                contentB64: s.contentB64,
              })),
            }),
          },
        )
        const d2 = await res2.json().catch(() => ({}))
        if (!res2.ok) {
          setError(d2.message || 'Не удалось повторно отправить заявку')
          return
        }
      }
      setNotice(submit ? 'Заявка отправлена на проверку HR.' : 'Черновик сохранён.')
      setOpenForm(false)
      setEditing(null)
      setNewScans([])
      await load()
    } catch {
      setError('Ошибка сети. Введённые поля сохранены — повторите попытку.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel
      title={
        <div className="bar" style={{ width: '100%' }}>
          <span>Личные данные (паспорт, СНИЛС, ИНН)</span>
          {!openForm && (
            <button type="button" className="primary" onClick={startNew}>
              Заполнить данные
            </button>
          )}
        </div>
      }
    >
      <p style={{ marginTop: 4 }}>
        Закрытая форма работодателя <b>{orgTitle}</b>. Доступ к введённым значениям и сканам есть только у вас и
        уполномоченного HR этого юрлица. Каждый заполненный блок требует собственного читаемого скана.
      </p>

      {notice && (
        <div role="status" className="callout ok" style={{ marginBottom: 12 }}>
          {notice}
        </div>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}

      {openForm && (
        <div style={{ display: 'grid', gap: 14, padding: '12px 0', borderTop: '1px solid var(--line)' }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 650 }}>
              <input type="checkbox" checked={usePassport} onChange={(e) => setUsePassport(e.target.checked)} />
              Паспорт РФ
            </label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 650 }}>
              <input type="checkbox" checked={useSnils} onChange={(e) => setUseSnils(e.target.checked)} />
              СНИЛС
            </label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 650 }}>
              <input type="checkbox" checked={useInn} onChange={(e) => setUseInn(e.target.checked)} />
              ИНН физлица
            </label>
          </div>

          {usePassport && (
            <div style={{ padding: 14, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--sheet)', display: 'grid', gap: 10 }}>
              <strong>Блок 1 · Паспорт РФ</strong>
              {editing?.rejectedBlocks?.passport && (
                <div role="alert" className="alert">
                  <b>Замечание HR:</b> {editing.rejectedBlocks.passport.reason} —{' '}
                  {editing.rejectedBlocks.passport.resubmitHint}
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                <label>
                  Серия (4 цифры)
                  <input value={passport.series} maxLength={4} onChange={(e) => setPassport({ ...passport, series: e.target.value.replace(/\D/g, '') })} placeholder="4519" />
                </label>
                <label>
                  Номер (6 цифр)
                  <input value={passport.number} maxLength={6} onChange={(e) => setPassport({ ...passport, number: e.target.value.replace(/\D/g, '') })} placeholder="123456" />
                </label>
                <label>
                  Дата выдачи
                  <input type="date" min="1991-01-01" max="2100-12-31" value={passport.issuedDate} onChange={(e) => setPassport({ ...passport, issuedDate: e.target.value })} />
                </label>
                <label>
                  Код подразделения
                  <input value={passport.deptCode ?? ''} maxLength={7} onChange={(e) => setPassport({ ...passport, deptCode: e.target.value })} placeholder="770-001" />
                </label>
              </div>
              <label>
                Кем выдан
                <input value={passport.issuedBy} onChange={(e) => setPassport({ ...passport, issuedBy: e.target.value })} placeholder="ОУФМС России…" />
              </label>
              <ScanPicker
                block="passport"
                existing={(editing?.scans ?? []).filter((s) => s.block === 'passport')}
                pending={newScans.filter((s) => s.block === 'passport')}
                onPick={(fl) => void onPickFile('passport', fl)}
                onRemovePending={(idx) => setNewScans((p) => p.filter((_, i) => i !== p.findIndex((x, j) => x.block === 'passport' && j >= idx)))}
              />
            </div>
          )}

          {useSnils && (
            <div style={{ padding: 14, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--sheet)', display: 'grid', gap: 10 }}>
              <strong>Блок 2 · СНИЛС</strong>
              {editing?.rejectedBlocks?.snils && (
                <div role="alert" className="alert">
                  <b>Замечание HR:</b> {editing.rejectedBlocks.snils.reason} —{' '}
                  {editing.rejectedBlocks.snils.resubmitHint}
                </div>
              )}
              <label>
                Номер СНИЛС (11 цифр)
                <input value={snils} onChange={(e) => setSnils(e.target.value)} placeholder="123-456-789 01" />
              </label>
              <ScanPicker
                block="snils"
                existing={(editing?.scans ?? []).filter((s) => s.block === 'snils')}
                pending={newScans.filter((s) => s.block === 'snils')}
                onPick={(fl) => void onPickFile('snils', fl)}
                onRemovePending={(idx) => {
                  const target = newScans.filter((s) => s.block === 'snils')[idx]
                  setNewScans((p) => p.filter((x) => x !== target))
                }}
              />
            </div>
          )}

          {useInn && (
            <div style={{ padding: 14, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--sheet)', display: 'grid', gap: 10 }}>
              <strong>Блок 3 · ИНН физлица</strong>
              {editing?.rejectedBlocks?.inn && (
                <div role="alert" className="alert">
                  <b>Замечание HR:</b> {editing.rejectedBlocks.inn.reason} —{' '}
                  {editing.rejectedBlocks.inn.resubmitHint}
                </div>
              )}
              <label>
                ИНН (12 цифр)
                <input value={inn} onChange={(e) => setInn(e.target.value)} placeholder="770123456789" />
              </label>
              <ScanPicker
                block="inn"
                existing={(editing?.scans ?? []).filter((s) => s.block === 'inn')}
                pending={newScans.filter((s) => s.block === 'inn')}
                onPick={(fl) => void onPickFile('inn', fl)}
                onRemovePending={(idx) => {
                  const target = newScans.filter((s) => s.block === 'inn')[idx]
                  setNewScans((p) => p.filter((x) => x !== target))
                }}
              />
            </div>
          )}

          <div className="actions">
            <button type="button" className="primary" disabled={busy} onClick={() => void save(true)}>
              {busy ? 'Отправка…' : editing?.status === 'rejected' ? 'Отправить исправления в HR' : 'Отправить в HR'}
            </button>
            <button type="button" disabled={busy} onClick={() => void save(false)}>
              Сохранить черновик
            </button>
            <button type="button" disabled={busy} onClick={() => { setOpenForm(false); setEditing(null); setError('') }}>
              Отмена
            </button>
          </div>
        </div>
      )}

      {!loading && items.length === 0 && !openForm && (
        <Empty>Заявлений на заполнение личных данных пока нет</Empty>
      )}
      {items.length > 0 && (
        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
          {items.map((req) => {
            const st = STATUS_META[req.status]
            return (
              <div key={req.id} className="item" style={{ flexWrap: 'wrap' }}>
                <div className="detail">
                  <strong>
                    {req.reqNumber} · v{req.version}
                  </strong>
                  <small>
                    Блоки:{' '}
                    {(['passport', 'snils', 'inn'] as BlockKey[])
                      .filter((k) => !!req.blocks[k])
                      .map((k) => BLOCK_LABEL[k])
                      .join(', ') || '—'}{' '}
                    · Сканов: {req.scans.length} · Обновлено: {date(req.updatedAt)}
                  </small>
                  {req.status === 'rejected' &&
                    Object.entries(req.rejectedBlocks).map(([k, v]) => (
                      <small key={k} style={{ color: 'var(--red)', marginTop: 3 }}>
                        {BLOCK_LABEL[k as BlockKey]}: {v?.reason} ({v?.resubmitHint})
                      </small>
                    ))}
                </div>
                <div className="actions">
                  <Badge tone={st.tone}>{st.label}</Badge>
                  {(req.status === 'draft' || req.status === 'rejected') && (
                    <button type="button" onClick={() => startEdit(req)}>
                      {req.status === 'rejected' ? 'Исправить и подать' : 'Открыть черновик'}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Panel>
  )
}

function ScanPicker({
  block,
  existing,
  pending,
  onPick,
  onRemovePending,
}: {
  block: BlockKey
  existing: ScanMeta[]
  pending: PendingScan[]
  onPick: (files: FileList | null) => void
  onRemovePending: (idx: number) => void
}) {
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <span className="button" style={{ cursor: 'pointer' }}>
          Прикрепить скан ({BLOCK_LABEL[block]})
        </span>
        <input
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            onPick(e.target.files)
            e.target.value = ''
          }}
        />
      </label>
      {existing.map((s) => (
        <small key={s.id}>
          Загружен ранее (v{s.version}): <b>{s.fileName}</b> · {fmtSize(s.sizeBytes)}
        </small>
      ))}
      {pending.map((s, idx) => (
        <div key={s.fileName + idx} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <small>
            Новый файл: <b>{s.fileName}</b> · {fmtSize(s.sizeBytes)}
          </small>
          <button type="button" onClick={() => onRemovePending(idx)} style={{ minHeight: 28, padding: '2px 8px' }}>
            Убрать
          </button>
        </div>
      ))}
    </div>
  )
}

export function HrPersonalCardsQueue({ org, csrf }: { org: string; csrf: string }) {
  const [items, setItems] = useState<PersonalCardRequest[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [rejectDraft, setRejectDraft] = useState<Record<string, { on: boolean; reason: string; hint: string }>>({})
  const [activeId, setActiveId] = useState<string | null>(null)

  async function load() {
    try {
      const res = await read<{ items: PersonalCardRequest[] }>(
        `orgs/${encodeURIComponent(org)}/personal-cards`,
      )
      setItems(res.items ?? [])
    } catch {
      setItems([])
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org])

  async function decide(req: PersonalCardRequest, action: 'accept' | 'reject') {
    setBusyId(req.id)
    setError('')
    setNotice('')
    try {
      const rejectedBlocks: Record<string, { reason: string; resubmitHint: string }> = {}
      if (action === 'reject') {
        for (const key of ['passport', 'snils', 'inn'] as BlockKey[]) {
          const st = rejectDraft[`${req.id}:${key}`]
          if (st?.on) {
            if (!st.reason.trim()) {
              setError(`Укажите причину отклонения для блока «${BLOCK_LABEL[key]}».`)
              setBusyId(null)
              return
            }
            rejectedBlocks[key] = {
              reason: st.reason.trim(),
              resubmitHint: st.hint.trim() || 'Проверьте реквизиты и приложите читаемый скан.',
            }
          }
        }
        if (Object.keys(rejectedBlocks).length === 0) {
          setError('Отметьте хотя бы один проблемный блок для повторного запроса.')
          setBusyId(null)
          return
        }
      }
      const res = await fetch(
        `${api}orgs/${encodeURIComponent(org)}/personal-cards/${encodeURIComponent(req.id)}/decide`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({
            version: req.version,
            action,
            rejectedBlocks: action === 'reject' ? rejectedBlocks : undefined,
          }),
        },
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.message || 'Не удалось сохранить решение')
        return
      }
      setNotice(action === 'accept' ? 'Заявка принята, карточка сотрудника обновлена.' : 'Запрос на повторное представление отправлен сотруднику.')
      setActiveId(null)
      await load()
    } catch {
      setError('Ошибка сети при сохранении решения.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Panel title={`Заполнение личных карточек · ${items.filter((i) => i.status === 'submitted').length}`}>
      {notice && <div role="status" className="callout ok" style={{ marginBottom: 10 }}>{notice}</div>}
      {error && <p role="alert" className="alert">{error}</p>}
      {items.length === 0 ? (
        <Empty>В очереди проверки личных карточек пока нет заявок</Empty>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {items.map((req) => {
            const st = STATUS_META[req.status]
            const isOpen = activeId === req.id
            const submittedBlocks = (['passport', 'snils', 'inn'] as BlockKey[]).filter((k) => !!req.blocks[k])
            return (
              <div key={req.id} style={{ border: '1px solid var(--line)', borderRadius: 14, padding: 14, background: 'var(--surface)', display: 'grid', gap: 10 }}>
                <div className="bar">
                  <div>
                    <strong>{req.personName || req.person} · {req.reqNumber} (v{req.version})</strong>
                    <small>Блоки: {submittedBlocks.map((k) => BLOCK_LABEL[k]).join(', ')} · Сканов: {req.scans.length}</small>
                  </div>
                  <div className="actions">
                    <Badge tone={st.tone}>{st.label}</Badge>
                    <button type="button" onClick={() => setActiveId(isOpen ? null : req.id)}>
                      {isOpen ? 'Скрыть' : 'Сверить'}
                    </button>
                  </div>
                </div>
                {isOpen && (
                  <div style={{ display: 'grid', gap: 10, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
                    {submittedBlocks.map((key) => {
                      const rk = `${req.id}:${key}`
                      const rd = rejectDraft[rk] ?? { on: false, reason: '', hint: '' }
                      const blockScans = req.scans.filter((s) => s.block === key)
                      return (
                        <div key={key} style={{ padding: 10, borderRadius: 10, background: 'var(--sheet)', border: '1px solid var(--line)', display: 'grid', gap: 6 }}>
                          <strong>{BLOCK_LABEL[key]}</strong>
                          <small>
                            {key === 'passport' && req.blocks.passport
                              ? `Серия ${req.blocks.passport.series} · № ${req.blocks.passport.number} · Выдан ${req.blocks.passport.issuedDate} · ${req.blocks.passport.issuedBy}${req.blocks.passport.deptCode ? ` · код ${req.blocks.passport.deptCode}` : ''}`
                              : key === 'snils'
                                ? `СНИЛС: ${req.blocks.snils?.number}`
                                : `ИНН: ${req.blocks.inn?.number}`}
                          </small>
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            {blockScans.map((s) => (
                              <a
                                key={s.id}
                                className="button"
                                href={`${api}orgs/${encodeURIComponent(org)}/personal-cards/${encodeURIComponent(req.id)}/scans/${encodeURIComponent(s.id)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Скачать скан: {s.fileName}
                              </a>
                            ))}
                          </div>
                          {req.status === 'submitted' && (
                            <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
                              <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
                                <input
                                  type="checkbox"
                                  checked={rd.on}
                                  onChange={(e) => setRejectDraft((p) => ({ ...p, [rk]: { ...rd, on: e.target.checked } }))}
                                />
                                Запросить исправление этого блока
                              </label>
                              {rd.on && (
                                <>
                                  <input
                                    placeholder="Причина (например, номер расходится со сканом)"
                                    value={rd.reason}
                                    onChange={(e) => setRejectDraft((p) => ({ ...p, [rk]: { ...rd, reason: e.target.value } }))}
                                  />
                                  <input
                                    placeholder="Что представить заново"
                                    value={rd.hint}
                                    onChange={(e) => setRejectDraft((p) => ({ ...p, [rk]: { ...rd, hint: e.target.value } }))}
                                  />
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                    {req.status === 'submitted' && (
                      <div className="actions">
                        <button type="button" className="primary" disabled={busyId === req.id} onClick={() => void decide(req, 'accept')}>
                          Принять заявку
                        </button>
                        <button type="button" className="danger" disabled={busyId === req.id} onClick={() => void decide(req, 'reject')}>
                          Отклонить и запросить повторно
                        </button>
                      </div>
                    )}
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
