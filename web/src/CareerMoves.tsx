import { useEffect, useMemo, useState } from 'react'
import { api, date, read, roles } from './model'
import { Badge, Empty, Panel } from './ui'

export type Assignment = {
  id: string
  org: string
  orgCode?: string | null
  orgTitle?: string | null
  person: string
  dept: string
  job: string
  managerId?: string | null
  serviceRole: string
  basis?: string | null
  validFrom: string
  validTo?: string | null
  isPrimary: boolean
  status: 'active' | 'ended' | 'scheduled'
  version: number
}

export type PublishedTarget = {
  orgId: string
  orgCode?: string | null
  orgTitle: string
  dept: string
}

export type OrgRef = {
  id: string
  code?: string | null
  title: string
  city: string
}

export type HrMoveDoc = {
  id: string
  kind: string
  title: string
  docNumber?: string | null
  version: number
  basis?: string | null
  employeeSignedAt?: string | null
  employerSignedAt?: string | null
  employerSigner?: string | null
  scanRef?: string | null
  originalLocation?: string | null
}

export type HrMove = {
  id: string
  org: string
  orgCode?: string | null
  orgTitle?: string | null
  transferGroupId?: string | null
  op: 'transfer_org' | 'change_job' | 'add_job' | 'add_org'
  routeCode: string
  applicantPerson: string
  applicantName?: string | null
  applicantLogin: string
  applicantRole: string
  sourceAssignmentId?: string | null
  targetOrg: string
  targetOrgCode?: string | null
  targetOrgTitle?: string | null
  targetDept: string
  targetJob: string
  isManagerRole: boolean
  effectiveDate: string
  endDate?: string | null
  reason: string
  basis?: string | null
  status: string
  currentOwnerRole: string
  version: number
  summary?: { willEnd?: string[]; willKeep?: string[]; willAdd?: string[]; approverRole?: string }
  docs?: HrMoveDoc[]
  comment?: string | null
  createdAt: string
}

const OP_LABEL: Record<HrMove['op'], string> = {
  transfer_org: 'Переход в другую компанию',
  change_job: 'Смена должности',
  add_job: 'Добавление должности',
  add_org: 'Добавление компании',
}

const STATUS_LABEL: Record<string, { text: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' }> = {
  draft: { text: 'Черновик', tone: 'neutral' },
  submitted: { text: 'Подано', tone: 'warn' },
  manager_review: { text: 'У руководителя отдела', tone: 'warn' },
  hr_processing: { text: 'У HR', tone: 'warn' },
  awaiting_signatures: { text: 'Ожидает подписей', tone: 'warn' },
  scheduled: { text: 'Оформлено, ждёт даты', tone: 'ok' },
  applied: { text: 'Вступило в силу', tone: 'ok' },
  returned: { text: 'На доработке', tone: 'bad' },
  rejected: { text: 'Отклонено', tone: 'bad' },
  cancelled: { text: 'Отозвано', tone: 'neutral' },
}

export function MyAssignmentsPanel({
  org,
  csrf,
  role,
}: {
  org: string
  csrf: string
  role: string
}) {
  const [mine, setMine] = useState<Assignment[]>([])
  const [orgs, setOrgs] = useState<OrgRef[]>([])
  const [targets, setTargets] = useState<PublishedTarget[]>([])
  const [moves, setMoves] = useState<HrMove[]>([])
  const [open, setOpen] = useState(false)
  const [op, setOp] = useState<HrMove['op']>('change_job')
  const [sourceId, setSourceId] = useState('')
  const [targetOrgId, setTargetOrgId] = useState(org)
  const [targetDept, setTargetDept] = useState('')
  const [targetJob, setTargetJob] = useState('')
  const [isManagerRole, setIsManagerRole] = useState(false)
  const [effectiveDate, setEffectiveDate] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10))
  const [endDate, setEndDate] = useState('')
  const [reason, setReason] = useState('')
  const [basis, setBasis] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function load() {
    try {
      const [aRes, mRes] = await Promise.all([
        read<{ mine: Assignment[]; publishedTargets: PublishedTarget[]; orgs: OrgRef[] }>(
          `orgs/${encodeURIComponent(org)}/assignments`,
        ),
        read<{ mine: HrMove[]; managerQueue: HrMove[]; hrQueue: HrMove[] }>(
          `orgs/${encodeURIComponent(org)}/hr-moves`,
        ),
      ])
      setMine(aRes.mine ?? [])
      setOrgs(aRes.orgs ?? [])
      setTargets(aRes.publishedTargets ?? [])
      setMoves(mRes.mine ?? [])
      if (!sourceId && aRes.mine?.[0]) setSourceId(aRes.mine[0].id)
    } catch {
      setMine([])
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org])

  const isCrossOrg = op === 'transfer_org' || op === 'add_org'
  const effectiveTargetOrg = isCrossOrg ? targetOrgId : org
  const deptChoices = useMemo(
    () => targets.filter((t) => t.orgId === effectiveTargetOrg).map((t) => t.dept),
    [targets, effectiveTargetOrg],
  )
  const selectedSource = mine.find((a) => a.id === sourceId) ?? mine[0]
  const targetOrgObj = orgs.find((o) => o.id === effectiveTargetOrg)
  const isManagerSelf = role === 'manager'

  const summary = useMemo(() => {
    const willEnd =
      op === 'change_job' || op === 'transfer_org'
        ? selectedSource
          ? [`${selectedSource.orgTitle || selectedSource.orgCode || ''} · ${selectedSource.dept} · ${selectedSource.job}`]
          : []
        : []
    const willKeep = mine
      .filter((a) => a.status === 'active' && !((op === 'change_job' || op === 'transfer_org') && a.id === selectedSource?.id))
      .map((a) => `${a.orgTitle || a.orgCode || ''} · ${a.dept} · ${a.job}`)
    const willAdd =
      targetDept || targetJob
        ? [`${targetOrgObj?.title || ''} · ${targetDept || '—'} · ${targetJob || '—'}${isManagerRole ? ' (рук. отдела)' : ''}`]
        : []
    return { willEnd, willKeep, willAdd }
  }, [op, selectedSource, mine, targetDept, targetJob, targetOrgObj, isManagerRole])

  async function submitMove(submit: boolean) {
    setError('')
    setNotice('')
    if (!targetDept.trim() || !targetJob.trim()) {
      setError('Укажите целевое подразделение и должность.')
      return
    }
    if (!effectiveDate || !/^20\d{2}-\d{2}-\d{2}$/.test(effectiveDate)) {
      setError('Укажите корректную дату (4 цифры в году).')
      return
    }
    if (!reason.trim()) {
      setError('Укажите основание / причину заявления.')
      return
    }
    setBusy(true)
    try {
      const res = await fetch(`${api}orgs/${encodeURIComponent(org)}/hr-moves`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          op,
          sourceAssignmentId: selectedSource?.id,
          targetOrgId: effectiveTargetOrg,
          targetDept: targetDept.trim(),
          targetJob: targetJob.trim(),
          isManagerRole,
          effectiveDate,
          endDate: endDate || undefined,
          reason: reason.trim(),
          basis: basis.trim() || undefined,
          submit,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.message || 'Не удалось подать заявление')
        return
      }
      setNotice(submit ? 'Кадровое заявление подано.' : 'Черновик сохранён.')
      setOpen(false)
      setTargetJob('')
      setReason('')
      setBasis('')
      await load()
    } catch {
      setError('Ошибка сети. Повторите попытку.')
    } finally {
      setBusy(false)
    }
  }

  async function act(m: HrMove, action: string) {
    setBusy(true)
    setError('')
    try {
      const res = await fetch(
        `${api}orgs/${encodeURIComponent(m.org)}/hr-moves/${encodeURIComponent(m.id)}/action`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ version: m.version, action }),
        },
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.message || 'Действие не выполнено')
        return
      }
      await load()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <Panel
        title={
          <div className="bar" style={{ width: '100%' }}>
            <span>Мои назначения</span>
            {(role === 'employee' || role === 'manager') && !open && (
              <button type="button" className="primary" onClick={() => setOpen(true)}>
                Подать кадровое заявление
              </button>
            )}
          </div>
        }
      >
        {notice && <div role="status" className="callout ok" style={{ marginBottom: 10 }}>{notice}</div>}
        {error && <p role="alert" className="alert">{error}</p>}

        {isManagerSelf && (
          <div className="callout" style={{ marginBottom: 10 }}>
            Собственное кадровое заявление руководителя отдела согласует <b>HR</b> (для всех 4 операций). Самоутверждение через «Моя команда» запрещено.
          </div>
        )}

        {mine.length === 0 ? (
          <Empty>Активных назначений не найдено</Empty>
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            {mine.map((a) => (
              <div key={a.id} className="item">
                <div className="detail">
                  <strong>{a.job} · {a.dept}</strong>
                  <small>
                    {a.orgTitle || a.orgCode || a.org} · Роль в сервисе: {roles[a.serviceRole] || a.serviceRole} · с {date(a.validFrom)}
                    {a.validTo ? ` по ${date(a.validTo)}` : ''}
                  </small>
                </div>
                <div className="actions">
                  {a.isPrimary && <Badge tone="">Основное</Badge>}
                  <Badge tone={a.status === 'active' ? 'ok' : a.status === 'scheduled' ? 'warn' : 'neutral'}>
                    {a.status === 'active' ? 'Действует' : a.status === 'scheduled' ? 'Запланировано' : 'Завершено'}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        )}

        {open && (
          <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--line)', display: 'grid', gap: 10 }}>
            <h3>Новое кадровое заявление</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <label>
                Операция
                <select value={op} onChange={(e) => setOp(e.target.value as HrMove['op'])}>
                  <option value="change_job">Смена должности (внутри компании)</option>
                  <option value="add_job">Добавление должности (внутри компании)</option>
                  <option value="transfer_org">Переход в другую компанию</option>
                  <option value="add_org">Добавление компании (совместительство)</option>
                </select>
              </label>
              <label>
                Исходное назначение
                <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                  {mine.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.job} · {a.dept}
                    </option>
                  ))}
                </select>
              </label>
              {isCrossOrg && (
                <label>
                  Целевая компания
                  <select value={targetOrgId} onChange={(e) => { setTargetOrgId(e.target.value); setTargetDept('') }}>
                    {orgs
                      .filter((o) => o.id !== 'all')
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.code ? `${o.code} · ` : ''}{o.title}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                Целевое подразделение
                <input
                  list="hr-move-depts"
                  value={targetDept}
                  onChange={(e) => setTargetDept(e.target.value)}
                  placeholder="Выберите или уточните отдел"
                />
                <datalist id="hr-move-depts">
                  {deptChoices.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </label>
              <label>
                Целевая должность
                <input value={targetJob} onChange={(e) => setTargetJob(e.target.value)} placeholder="Например, Ведущий инженер" />
              </label>
              <label>
                Желаемая дата вступления
                <input type="date" min="2020-01-01" max="2100-12-31" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
              </label>
              <label>
                Дата окончания (если временно)
                <input type="date" min="2020-01-01" max="2100-12-31" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </label>
            </div>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 600 }}>
              <input type="checkbox" checked={isManagerRole} onChange={(e) => setIsManagerRole(e.target.checked)} />
              Управленческая должность (требуется отдельное подтверждение HR)
            </label>
            <label>
              Причина / служебное основание
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Опишите основание изменения…" />
            </label>
            <label>
              Документ-основание (необязательно)
              <input value={basis} onChange={(e) => setBasis(e.target.value)} placeholder="Приглашение, служебная записка…" />
            </label>

            <div style={{ padding: 12, borderRadius: 12, border: '1px solid var(--blue-line)', background: 'var(--tint)', display: 'grid', gap: 6, fontSize: 13 }}>
              <strong>Сводка перед отправкой</strong>
              <div><b>Завершится:</b> {summary.willEnd.length ? summary.willEnd.join('; ') : 'ничего (работа сохраняется)'}</div>
              <div><b>Сохранится:</b> {summary.willKeep.length ? summary.willKeep.join('; ') : 'нет'}</div>
              <div><b>Добавится:</b> {summary.willAdd.length ? summary.willAdd.join('; ') : 'укажите целевой отдел и должность'}</div>
              <div><b>Согласующий:</b> {isManagerSelf ? 'HR (собственное заявление руководителя)' : op === 'add_org' ? 'Руководитель/HR принимающей компании' : 'Руководитель подразделения → HR'}</div>
            </div>

            <div className="actions">
              <button type="button" className="primary" disabled={busy} onClick={() => void submitMove(true)}>
                Отправить заявление
              </button>
              <button type="button" disabled={busy} onClick={() => void submitMove(false)}>
                Сохранить черновик
              </button>
              <button type="button" disabled={busy} onClick={() => setOpen(false)}>
                Отмена
              </button>
            </div>
          </div>
        )}
      </Panel>

      <Panel title={`Мои кадровые заявления · ${moves.length}`}>
        {moves.length === 0 ? (
          <Empty>Поданных кадровых заявлений нет</Empty>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {moves.map((m) => {
              const st = STATUS_LABEL[m.status] ?? { text: m.status, tone: 'neutral' as const }
              return (
                <div key={m.id} className="item" style={{ flexWrap: 'wrap' }}>
                  <div className="detail">
                    <strong>
                      {m.routeCode} · {OP_LABEL[m.op]} → {m.targetJob}
                    </strong>
                    <small>
                      {m.targetOrgTitle || m.targetOrgCode || m.targetOrg} · {m.targetDept} · дата {date(m.effectiveDate)} · v{m.version}
                    </small>
                    {m.comment && <small>Комментарий: {m.comment}</small>}
                  </div>
                  <div className="actions">
                    <Badge tone={st.tone}>{st.text}</Badge>
                    {m.status === 'awaiting_signatures' && (
                      <button type="button" className="primary" disabled={busy} onClick={() => void act(m, 'sign_employee')}>
                        Подписать
                      </button>
                    )}
                    {['draft', 'submitted', 'manager_review', 'hr_processing', 'returned'].includes(m.status) && (
                      <button type="button" className="danger" disabled={busy} onClick={() => void act(m, 'withdraw')}>
                        Отозвать
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Panel>
    </div>
  )
}

export function HrCareerQueue({ org, csrf }: { org: string; csrf: string }) {
  const [items, setItems] = useState<HrMove[]>([])
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  async function load() {
    try {
      const res = await read<{ hrQueue: HrMove[] }>(`orgs/${encodeURIComponent(org)}/hr-moves`)
      setItems(res.hrQueue ?? [])
    } catch {
      setItems([])
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org])

  async function act(m: HrMove, action: string, extra: object = {}) {
    setBusyId(m.id)
    setError('')
    try {
      const res = await fetch(
        `${api}orgs/${encodeURIComponent(org)}/hr-moves/${encodeURIComponent(m.id)}/action`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ version: m.version, action, ...extra }),
        },
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.message || 'Операция отклонена')
        return
      }
      await load()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Panel title={`Кадровые перемещения · ${items.length}`}>
      {error && <p role="alert" className="alert">{error}</p>}
      {items.length === 0 ? (
        <Empty>В очереди HR кадровых заявлений нет</Empty>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {items.map((m) => {
            const st = STATUS_LABEL[m.status] ?? { text: m.status, tone: 'neutral' as const }
            return (
              <div key={m.id} className="item" style={{ flexWrap: 'wrap' }}>
                <div className="detail">
                  <strong>
                    {m.routeCode} · {m.applicantName || m.applicantPerson} — {OP_LABEL[m.op]}
                  </strong>
                  <small>
                    → {m.targetOrgTitle || m.targetOrgCode || ''} · {m.targetDept} · {m.targetJob} · дата {date(m.effectiveDate)}
                    {m.applicantRole === 'manager' ? ' · Заявление руководителя (согласует HR)' : ''}
                  </small>
                  <small>Основание: {m.reason}</small>
                </div>
                <div className="actions">
                  <Badge tone={st.tone}>{st.text}</Badge>
                  {m.status === 'hr_processing' && (
                    <>
                      <button type="button" className="primary" disabled={busyId === m.id} onClick={() => void act(m, 'hr_approve')}>
                        Согласовать
                      </button>
                      <button type="button" disabled={busyId === m.id} onClick={() => void act(m, 'hr_return', { comment: 'Уточните основание и дату' })}>
                        Вернуть
                      </button>
                      <button type="button" className="danger" disabled={busyId === m.id} onClick={() => void act(m, 'hr_reject', { comment: 'Отклонено HR' })}>
                        Отклонить
                      </button>
                    </>
                  )}
                  {m.status === 'awaiting_signatures' && (
                    <button type="button" className="primary" disabled={busyId === m.id} onClick={() => void act(m, 'sign_employer')}>
                      Подпись работодателя
                    </button>
                  )}
                  {m.status === 'scheduled' && (
                    <button type="button" className="primary" disabled={busyId === m.id} onClick={() => void act(m, 'apply')}>
                      Применить назначение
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

export function ManagerCareerQueue({ org, csrf }: { org: string; csrf: string }) {
  const [items, setItems] = useState<HrMove[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')

  async function load() {
    try {
      const res = await read<{ managerQueue: HrMove[] }>(`orgs/${encodeURIComponent(org)}/hr-moves`)
      setItems(res.managerQueue ?? [])
    } catch {
      setItems([])
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org])

  async function act(m: HrMove, action: string, comment?: string) {
    setBusyId(m.id)
    setError('')
    try {
      const res = await fetch(
        `${api}orgs/${encodeURIComponent(org)}/hr-moves/${encodeURIComponent(m.id)}/action`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ version: m.version, action, comment }),
        },
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.message || 'Операция отклонена')
        return
      }
      await load()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Panel title={`Кадровые заявления команды · ${items.length}`}>
      {error && <p role="alert" className="alert">{error}</p>}
      <p style={{ marginTop: 4 }}>
        Здесь отображаются только заявления подчинённых сотрудников. Ваши собственные заявления направляются напрямую в HR.
      </p>
      {items.length === 0 ? (
        <Empty>Нет заявлений от сотрудников подразделения</Empty>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {items.map((m) => (
            <div key={m.id} className="item" style={{ flexWrap: 'wrap' }}>
              <div className="detail">
                <strong>
                  {m.routeCode} · {m.applicantName || m.applicantPerson} — {OP_LABEL[m.op]}
                </strong>
                <small>
                  → {m.targetDept} · {m.targetJob} · дата {date(m.effectiveDate)} · {m.reason}
                </small>
              </div>
              <div className="actions">
                <button type="button" className="primary" disabled={busyId === m.id} onClick={() => void act(m, 'manager_approve')}>
                  Согласовать → HR
                </button>
                <button type="button" className="danger" disabled={busyId === m.id} onClick={() => void act(m, 'manager_reject', 'Отклонено руководителем')}>
                  Отклонить
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}
