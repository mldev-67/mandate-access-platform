import { useState } from 'react'
import {
  type Data,
  type Org,
  type Power,
  type Mandate,
  type Seal,
  type Dismissal,
  type Form,
  after,
  date,
  time,
  expiry,
  state,
} from './model'
import { Badge, Empty, Panel, SearchBar } from './ui'
import { FnsPanel } from './Fns'
import { DismissalProgressBar, dismissalStageInfo } from './Dismissal'

type KpiDef<T extends string> = {
  id: T
  label: string
  value: number
  sub: string
  tone?: 'warn' | 'bad' | 'ok' | 'neutral' | 'info'
}

function KpiTabs<T extends string>({
  items,
  active,
  onSelect,
  ariaLabel,
}: {
  items: KpiDef<T>[]
  active: T
  onSelect: (id: T) => void
  ariaLabel: string
}) {
  return (
    <section className="cmd-kpis" aria-label={ariaLabel}>
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          className={'cmd-kpi' + (active === it.id ? ' active' : '')}
          aria-pressed={active === it.id}
          onClick={() => onSelect(it.id)}
        >
          <span className="cmd-kpi-top">
            <span>{it.label}</span>
            <span className={'cmd-dot ' + (it.tone && it.tone !== 'info' ? it.tone : '')} />
          </span>
          <span className="cmd-kpi-mid">
            <b>{it.value}</b>
            <span className="cmd-kpi-link">Открыть</span>
          </span>
          <span className="cmd-kpi-sub">{it.sub}</span>
        </button>
      ))}
    </section>
  )
}

function QuickLinks({
  links,
}: {
  links: { label: string; onClick: () => void }[]
}) {
  if (!links.length) return null
  return (
    <section className="cmd-shortcuts">
      <small>Быстрые переходы в разделы:</small>
      <div className="cmd-shortcuts-btns">
        {links.map((l) => (
          <button key={l.label} type="button" onClick={l.onClick}>
            {l.label}
          </button>
        ))}
      </div>
    </section>
  )
}

function badgeToneForPower(p: Power): 'ok' | 'warn' | 'bad' | 'neutral' | undefined {
  if (p.status === 'active') {
    if (p.until_date <= after(7)) return 'bad'
    if (p.until_date <= after(30)) return 'warn'
    return 'ok'
  }
  if (p.status === 'draft') return 'warn'
  if (p.status === 'revoking') return 'bad'
  if (p.status === 'registering') return undefined
  return 'neutral'
}

export function DirectorDashboard({
  org,
  data: d,
  busy,
  signingIssue,
  name,
  send,
  confirm,
  openPower,
  newMandate: _newMandate,
  goTab,
}: {
  org: Org
  data: Data
  busy: boolean
  signingIssue: string
  name: (id: string | null | undefined) => string
  send: (path: string, body?: object, version?: number) => Promise<boolean>
  confirm: (f: Form) => void
  openPower: (id: string) => void
  newMandate: (m?: Mandate, requestedScope?: string) => void
  goTab: (tab: 'cases' | 'powers' | 'mandates' | 'shipment' | 'structure' | 'workspace') => void
}) {
  type DirTab = 'sign' | 'dismissals' | 'fns' | 'expiring' | 'active' | 'all'
  const [view, setView] = useState<DirTab>('sign')
  const [q, setQ] = useState('')
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [bulkBusy, setBulkBusy] = useState(false)

  const matchText = (...parts: (string | null | undefined)[]) => {
    const s = q.trim().toLowerCase()
    if (!s) return true
    return parts.some((p) => (p ?? '').toLowerCase().includes(s))
  }

  const drafts = d.powers.filter(
    (p) => p.status === 'draft' && d.employees.find((e) => e.id === p.person)?.active !== false,
  )
  const pendingDismissals = d.cases.filter((c) => c.stage === 'awaiting_director' && !c.cancelled)
  const waitingFns = d.powers.filter((p) => p.status === 'registering' || p.status === 'revoking')
  const expiring = d.powers.filter((p) => p.status === 'active' && p.until_date <= after(30))
  const activePowers = d.powers.filter((p) => p.status === 'active')

  const listByTab: Record<Exclude<DirTab, 'dismissals'>, Power[]> = {
    sign: drafts,
    fns: waitingFns,
    expiring,
    active: activePowers,
    all: d.powers,
  }

  const filteredDismissals = pendingDismissals.filter((c) => {
    const emp = d.employees.find((e) => e.id === c.person)
    return matchText(c.id, c.order, c.reason, emp?.name, emp?.number, emp?.job, emp?.dept, org.title)
  })

  const filtered =
    view === 'dismissals'
      ? []
      : listByTab[view].filter((p) => {
          const emp = d.employees.find((e) => e.id === p.person)
          const req = d.mandates.find((m) => m.power === p.id)
          return matchText(p.id, emp?.name, emp?.number, emp?.job, emp?.dept, org.title, p.scope, req?.exclusions, state(p))
        })

  const visibleDrafts = filtered.filter((p) => p.status === 'draft')
  const selectedIds = visibleDrafts.map((p) => p.id).filter((id) => selected[id])
  const allDraftsSelected = visibleDrafts.length > 0 && selectedIds.length === visibleDrafts.length

  const toggleAllDrafts = (checked: boolean) => {
    const next: Record<string, boolean> = { ...selected }
    for (const p of visibleDrafts) {
      if (checked) next[p.id] = true
      else delete next[p.id]
    }
    setSelected(next)
  }

  const signBulk = async () => {
    if (bulkBusy || busy || signingIssue || !selectedIds.length) return
    setBulkBusy(true)
    try {
      for (const id of selectedIds) {
        const p = d.powers.find((x) => x.id === id)
        if (!p || p.status !== 'draft') continue
        const ok = await send('powers/' + p.id + '/sign', {}, p.version)
        if (!ok) break
      }
      setSelected({})
    } finally {
      setBulkBusy(false)
    }
  }

  const hintByTab: Record<DirTab, string> = {
    sign: 'Проверьте сотрудника, компанию и полномочия — подпись в один клик',
    dismissals: 'Подтвердите или отклоните приказы об увольнении от отдела кадров',
    fns: 'Отправлены в ФНС, ожидается квитанция регистрации или отзыва',
    expiring: 'Срок действия истекает в ближайшие 30 дней',
    active: 'Действующие доверенности, подтверждённые ФНС',
    all: 'Полный реестр доверенностей организации',
  }

  return (
    <div className="cmd-dashboard">
      {(d.fnsMode !== 'online' || signingIssue) && (
        <div className="cmd-banner" role="status">
          <div>
            <strong>{d.fnsMode !== 'online' ? 'Связь с ФНС ограничена.' : 'Подписание недоступно.'}</strong>{' '}
            <span>
              {signingIssue ||
                'Новое подписание заблокировано. Отзыв принимается в очередь, внутренний доступ закрывается сразу.'}
            </span>
          </div>
        </div>
      )}

      <KpiTabs
        ariaLabel="Разделы панели директора"
        active={view}
        onSelect={(id) => {
          setView(id)
          setSelected({})
        }}
        items={[
          {
            id: 'sign',
            label: 'Ждут подписи',
            value: drafts.length,
            sub: 'Проверены юристом',
            tone: drafts.length > 0 ? 'warn' : 'ok',
          },
          {
            id: 'dismissals',
            label: 'Увольнения',
            value: pendingDismissals.length,
            sub: 'Ждут подтверждения',
            tone: pendingDismissals.length > 0 ? 'bad' : 'ok',
          },
          {
            id: 'fns',
            label: 'Ожидают ФНС',
            value: waitingFns.length,
            sub: 'Регистрация и отзыв',
            tone: waitingFns.length > 0 ? 'bad' : 'neutral',
          },
          {
            id: 'expiring',
            label: 'Истекают ≤ 30 дн.',
            value: expiring.length,
            sub: 'Нужно продление или отзыв',
            tone: expiring.length > 0 ? 'warn' : 'neutral',
          },
          {
            id: 'active',
            label: 'Действующие МЧД',
            value: activePowers.length,
            sub: 'Подтверждены ФНС',
            tone: 'ok',
          },
          {
            id: 'all',
            label: 'Весь реестр',
            value: d.powers.length,
            sub: 'Включая отозванные',
            tone: 'info',
          },
        ]}
      />

      <section className="cmd-toolbar">
        <SearchBar
          value={q}
          onChange={setQ}
          placeholder="Поиск по ФИО, компании, номеру МЧД, полномочиям или ограничениям…"
          ariaLabel="Поиск доверенностей директора"
        />
        <div className="cmd-toolbar-foot">
          <div className="actions">
            {visibleDrafts.length > 0 && (
              <label className="cmd-check">
                <input
                  type="checkbox"
                  checked={allDraftsSelected}
                  onChange={(e) => toggleAllDrafts(e.target.checked)}
                />
                <span>Выбрать все на подпись ({visibleDrafts.length})</span>
              </label>
            )}
            <span>
              {hintByTab[view]} · найдено {view === 'dismissals' ? filteredDismissals.length : filtered.length}
            </span>
          </div>
          {selectedIds.length > 0 && (
            <div className="cmd-bulk">
              <b>Выбрано: {selectedIds.length}</b>
              <button
                type="button"
                className="primary"
                disabled={busy || bulkBusy || !!signingIssue}
                onClick={() => void signBulk()}
              >
                {bulkBusy ? 'Подписание…' : 'Подписать выбранные'}
              </button>
              <button type="button" onClick={() => setSelected({})}>
                Отмена
              </button>
            </div>
          )}
        </div>
      </section>

      {view === 'dismissals' ? (
        filteredDismissals.length ? (
          <section className="cmd-list" aria-live="polite">
            {filteredDismissals.map((c) => {
              const emp = d.employees.find((e) => e.id === c.person)
              return (
                <article key={c.id} className="cmd-row">
                  <div className="cmd-row-who">
                    <div className="cmd-row-who-body">
                      <button type="button" className="cmd-row-title" onClick={() => goTab('cases')}>
                        {emp?.name ?? name(c.person)}
                      </button>
                      <span className="cmd-row-sub">
                        {[emp?.job, emp?.dept, emp?.number].filter(Boolean).join(' · ')}
                      </span>
                      <div className="cmd-chips">
                        <span className="cmd-chip">{org.title}</span>
                        <span className="cmd-chip muted">Приказ {c.order}</span>
                      </div>
                    </div>
                  </div>
                  <div className="cmd-row-mid">
                    <span className="cmd-scope">{c.reason}</span>
                    <div className="cmd-meta-row">
                      <span>
                        Дата действия: <strong>{time(c.effective)}</strong>
                      </span>
                    </div>
                  </div>
                  <div className="cmd-row-side">
                    <Badge tone="warn">Ждёт подтверждения</Badge>
                    <div className="cmd-row-actions">
                      <button type="button" onClick={() => goTab('cases')}>
                        Подробнее
                      </button>
                      <button
                        type="button"
                        className="danger"
                        disabled={busy}
                        onClick={() =>
                          confirm({
                            title: 'Отклонить увольнение?',
                            help:
                              (emp?.name ?? name(c.person)) +
                              ' · Приказ ' +
                              c.order +
                              '. Укажите причину отклонения для отдела кадров.',
                            path: 'cases/' + c.id + '/director-reject',
                            submit: 'Отклонить',
                            fields: [['comment', 'Причина отклонения', 'textarea']],
                            danger: true,
                          })
                        }
                      >
                        Отклонить
                      </button>
                      <button
                        type="button"
                        className="primary"
                        disabled={busy}
                        onClick={() => void send('cases/' + c.id + '/director-approve', {})}
                      >
                        Подтвердить увольнение
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </section>
        ) : (
          <Panel>
            <Empty>
              {pendingDismissals.length
                ? 'По запросу ничего не найдено'
                : 'Приказов об увольнении, ожидающих подтверждения, нет'}
            </Empty>
          </Panel>
        )
      ) : filtered.length ? (
        <section className="cmd-list" aria-live="polite">
          {filtered.map((p) => {
            const emp = d.employees.find((e) => e.id === p.person)
            const req = d.mandates.find((m) => m.power === p.id)
            const blocked = emp?.active === false
            const isExp = p.status === 'active' && p.until_date <= after(30)
            const checked = !!selected[p.id]
            const canSelect = p.status === 'draft' && !blocked
            return (
              <article key={p.id} className={'cmd-row' + (checked ? ' selected' : '')}>
                <div className="cmd-row-who">
                  {canSelect && (
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={'Выбрать ' + p.id}
                      onChange={(e) =>
                        setSelected((prev) => {
                          const next = { ...prev }
                          if (e.target.checked) next[p.id] = true
                          else delete next[p.id]
                          return next
                        })
                      }
                    />
                  )}
                  <div className="cmd-row-who-body">
                    <button type="button" className="cmd-row-title" onClick={() => openPower(p.id)}>
                      {name(p.person)}
                    </button>
                    <span className="cmd-row-sub">
                      {[emp?.job, emp?.dept, emp?.number].filter(Boolean).join(' · ')}
                    </span>
                    <div className="cmd-chips">
                      <span className="cmd-chip">{org.title}</span>
                      <span className="cmd-chip muted">{p.id}</span>
                    </div>
                  </div>
                </div>

                <div className="cmd-row-mid">
                  <span className="cmd-scope">{p.scope}</span>
                  {req?.exclusions && (
                    <span className="cmd-meta">
                      <strong>Ограничения:</strong> {req.exclusions}
                    </span>
                  )}
                  <div className="cmd-meta-row">
                    <span>
                      Срок до <strong>{date(p.until_date)}</strong>
                    </span>
                    {req?.counsel_dept && <span>Отдел: {req.counsel_dept}</span>}
                    {p.receipt && <span>Квитанция: {p.receipt}</span>}
                    {p.renewal_confirmed_at && (
                      <span>
                        Необходимость подтверждена · <strong>{date(p.renewal_confirmed_at)}</strong>
                      </span>
                    )}
                  </div>
                </div>

                <div className="cmd-row-side">
                  <Badge tone={blocked ? 'bad' : badgeToneForPower(p)}>
                    {blocked ? 'Заблокировано' : state(p)}
                  </Badge>
                  <div className="cmd-row-actions">
                    <button type="button" onClick={() => openPower(p.id)}>
                      Подробнее
                    </button>
                    {p.status === 'draft' && !blocked && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            confirm({
                              title: 'Вернуть доверенность на доработку',
                              help: name(p.person) + ' · ' + org.title + ' · ' + p.scope,
                              path: 'powers/' + p.id + '/reject',
                              fields: [['comment', 'Что исправить', 'textarea']],
                              submit: 'Вернуть сотруднику',
                              version: p.version,
                            })
                          }
                        >
                          Вернуть
                        </button>
                        <button
                          type="button"
                          className="primary"
                          disabled={busy || bulkBusy || !!signingIssue}
                          onClick={() => void send('powers/' + p.id + '/sign', {}, p.version)}
                        >
                          Подписать
                        </button>
                      </>
                    )}
                    {p.status === 'active' && isExp && emp?.role === 'hr' && !p.renewal_confirmed_at && (
                      <button
                        type="button"
                        className="primary"
                        disabled={busy || bulkBusy}
                        onClick={() => void send('powers/' + p.id + '/confirm-renewal', {})}
                      >
                        Подтвердить необходимость
                      </button>
                    )}
                    {p.status === 'active' && (
                      <button
                        type="button"
                        className="danger"
                        onClick={() =>
                          confirm({
                            title: 'Отозвать ' + p.id + '?',
                            submit: 'Подтвердить отзыв',
                            path: 'powers/' + p.id + '/revoke',
                            fields: [],
                            version: p.version,
                            danger: true,
                            help: 'Подпись заблокируется сразу. Для завершения отзыва требуется подтверждение ФНС.',
                          })
                        }
                      >
                        Отозвать
                      </button>
                    )}
                  </div>
                </div>
              </article>
            )
          })}
        </section>
      ) : (
        <Panel>
          <Empty>
            {listByTab[view].length
              ? 'По запросу ничего не найдено'
              : 'В этом разделе сейчас пусто'}
          </Empty>
        </Panel>
      )}

      <QuickLinks
        links={[
          { label: 'Увольнения', onClick: () => goTab('cases') },
          { label: 'Доверенности', onClick: () => goTab('powers') },
          { label: 'Заявки на МЧД', onClick: () => goTab('mandates') },
          ...(org.dataset !== 'meridian'
            ? [{ label: 'Поставка', onClick: () => goTab('shipment') }]
            : []),
          { label: 'Структура компании', onClick: () => goTab('structure') },
          { label: 'Общение и файлы', onClick: () => goTab('workspace') },
        ]}
      />
    </div>
  )
}

export function HrDashboard({
  org,
  data: d,
  name,
  confirm,
  openEmployee,
  openSeal,
  newMandate,
  goTab,
}: {
  org: Org
  data: Data
  name: (id: string | null | undefined) => string
  confirm: (f: Form) => void
  openEmployee: (id: string) => void
  openSeal: (s: Seal) => void
  newMandate: (m?: Mandate, requestedScope?: string) => void
  goTab: (tab: 'employees' | 'seals' | 'cases' | 'powers' | 'mandates' | 'structure') => void
}) {
  type HrTab = 'cases' | 'sealsHeld' | 'sealsFree' | 'certs' | 'suspended'
  const [view, setView] = useState<HrTab>('cases')
  const [q, setQ] = useState('')

  const matchText = (...parts: (string | null | undefined)[]) => {
    const s = q.trim().toLowerCase()
    if (!s) return true
    return parts.some((p) => (p ?? '').toLowerCase().includes(s))
  }

  const activeCases = d.cases.filter((c) => !c.cancelled && c.correctionStatus !== 'approved')
  const heldSeals = d.seals.filter((s) => !!s.person)
  const freeSeals = d.seals.filter((s) => !s.person && !s.lost)
  const expiringCerts = d.employees.filter((e) => e.active && e.cert && e.cert <= after(30))
  const suspended = d.employees.filter((e) => e.active && e.status === 'suspended')

  const pendingNotices = d.summary?.pendingNotices ?? 0
  const openTasksCount = (c: Dismissal) =>
    d.tasks.filter((t) => (t.case_id === c.id || (!t.case_id && t.person === c.person)) && !t.closed).length

  const filteredCases = activeCases.filter((c) => {
    const emp = d.employees.find((e) => e.id === c.person)
    return matchText(c.id, c.order, c.reason, emp?.name, emp?.number, emp?.job, emp?.dept, org.title)
  })
  const filteredHeldSeals = heldSeals.filter((s) =>
    matchText(s.id, s.serial_no, s.seal_type, s.label, name(s.person), org.title),
  )
  const filteredFreeSeals = freeSeals.filter((s) =>
    matchText(s.id, s.serial_no, s.seal_type, s.label, org.title),
  )
  const filteredCerts = expiringCerts.filter((e) =>
    matchText(e.name, e.number, e.job, e.dept, org.title),
  )
  const filteredSuspended = suspended.filter((e) =>
    matchText(e.name, e.number, e.job, e.dept, e.leaveReason, org.title),
  )

  return (
    <div className="cmd-dashboard">
      {pendingNotices > 0 && (
        <div className="cmd-banner warn" role="status">
          <div>
            <strong>Незакрытые уведомления о личной ЭП: {pendingNotices}.</strong>{' '}
            <span>Откройте раздел «Увольнения» и напомните сотрудникам забрать свою ЭП.</span>
          </div>
          <button type="button" onClick={() => goTab('cases')}>
            К увольнениям
          </button>
        </div>
      )}

      <KpiTabs
        ariaLabel="Разделы панели HR"
        active={view}
        onSelect={setView}
        items={[
          {
            id: 'cases',
            label: 'Увольнения в работе',
            value: activeCases.length,
            sub: 'Приказы и задачи возврата',
            tone: activeCases.some((c) => c.pending) ? 'bad' : activeCases.length > 0 ? 'warn' : 'ok',
          },
          {
            id: 'sealsHeld',
            label: 'Печати на руках',
            value: heldSeals.length,
            sub: 'Выданы сотрудникам',
            tone: heldSeals.some((s) => s.lost) ? 'bad' : 'info',
          },
          {
            id: 'sealsFree',
            label: 'Свободные печати',
            value: freeSeals.length,
            sub: 'Готовы к выдаче',
            tone: 'ok',
          },
          {
            id: 'certs',
            label: 'ЭП истекают ≤ 30 дн.',
            value: expiringCerts.length,
            sub: 'Контроль сертификатов',
            tone: expiringCerts.length > 0 ? 'warn' : 'neutral',
          },
          {
            id: 'suspended',
            label: 'Приостановлены',
            value: suspended.length,
            sub: 'Декрет / длительный отпуск',
            tone: suspended.length > 0 ? 'warn' : 'neutral',
          },
        ]}
      />

      <section className="cmd-toolbar">
        <SearchBar
          value={q}
          onChange={setQ}
          placeholder="Поиск по ФИО, табельному номеру, приказу, печати или подразделению…"
          ariaLabel="Поиск на панели HR"
        />
        <div className="cmd-toolbar-foot">
          <span>
            {org.title} · найдено:{' '}
            {view === 'cases'
              ? filteredCases.length
              : view === 'sealsHeld'
                ? filteredHeldSeals.length
                : view === 'sealsFree'
                  ? filteredFreeSeals.length
                  : view === 'certs'
                    ? filteredCerts.length
                    : filteredSuspended.length}
          </span>
        </div>
      </section>

      {view === 'cases' && (
        filteredCases.length ? (
          <section className="cmd-list">
            {filteredCases.map((c) => {
              const emp = d.employees.find((e) => e.id === c.person)
              const openCnt = openTasksCount(c)
              const future = c.stage !== 'awaiting_director' && new Date(c.effective) > new Date()
              const info = dismissalStageInfo(c)
              const badgeLabel =
                c.stage === 'awaiting_director'
                  ? 'Ждёт директора'
                  : c.stage === 'in_progress'
                    ? `В процессе · ${Math.round(c.progress?.percent ?? 0)}%`
                    : info.label
              const badgeTone = c.stage === 'awaiting_director' ? 'warn' : info.tone
              return (
                <article key={c.id} className="cmd-row">
                  <div className="cmd-row-who">
                    <div className="cmd-row-who-body">
                      <button
                        type="button"
                        className="cmd-row-title"
                        onClick={() => emp && openEmployee(emp.id)}
                      >
                        {emp?.name ?? name(c.person)}
                      </button>
                      <span className="cmd-row-sub">
                        {[emp?.job, emp?.dept, emp?.number].filter(Boolean).join(' · ')}
                      </span>
                      <div className="cmd-chips">
                        <span className="cmd-chip">{org.title}</span>
                        <span className="cmd-chip muted">Приказ {c.order}</span>
                      </div>
                    </div>
                  </div>
                  <div className="cmd-row-mid">
                    <span className="cmd-scope">{c.reason}</span>
                    {c.stage === 'in_progress' && c.progress && (
                      <DismissalProgressBar progress={c.progress} compact />
                    )}
                    <div className="cmd-meta-row">
                      <span>
                        Дата: <strong>{time(c.effective)}</strong>
                      </span>
                      {c.stage !== 'awaiting_director' && <span>Открытых задач: {openCnt}</span>}
                      {(c.counterpartyTotal ?? 0) > 0 && (
                        <span>
                          Контрагенты: {c.counterpartySent ?? 0}/{c.counterpartyTotal}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="cmd-row-side">
                    <Badge tone={badgeTone}>{badgeLabel}</Badge>
                    <div className="cmd-row-actions">
                      <button type="button" onClick={() => goTab('cases')}>
                        Подробнее
                      </button>
                      {(c.stage === 'awaiting_director' || future) && (
                        <button
                          type="button"
                          className="danger"
                          onClick={() =>
                            confirm({
                              title: 'Отменить приказ ' + c.order + '?',
                              help: (emp?.name ?? name(c.person)) + ' · ' + org.title,
                              path: 'employments/' + c.person + '/cancel',
                              fields: [['reasonCode', 'Причина отмены', 'textarea']],
                              body: { orderNo: c.order },
                              submit: c.stage === 'awaiting_director' ? 'Отменить заявку' : 'Отменить приказ',
                              danger: true,
                            })
                          }
                        >
                          {c.stage === 'awaiting_director' ? 'Отменить заявку' : 'Отменить приказ'}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </section>
        ) : (
          <Panel>
            <Empty>Активных приказов об увольнении нет</Empty>
          </Panel>
        )
      )}

      {(view === 'sealsHeld' || view === 'sealsFree') && (
        (view === 'sealsHeld' ? filteredHeldSeals : filteredFreeSeals).length ? (
          <section className="cmd-list">
            {(view === 'sealsHeld' ? filteredHeldSeals : filteredFreeSeals).map((s) => {
              const emp = d.employees.find((e) => e.id === s.person)
              const blocked = !!s.person && emp?.active === false
              return (
                <article key={s.id} className="cmd-row">
                  <div className="cmd-row-who">
                    <div className="cmd-row-who-body">
                      <button type="button" className="cmd-row-title" onClick={() => openSeal(s)}>
                        {s.seal_type || s.label}
                      </button>
                      <span className="cmd-row-sub">
                        {s.person ? `У сотрудника: ${name(s.person)}` : 'Свободна в отделе кадров'}
                      </span>
                      <div className="cmd-chips">
                        <span className="cmd-chip">{org.title}</span>
                        <span className="cmd-chip muted">{s.serial_no ? `${s.serial_no} · ${s.id}` : s.id}</span>
                      </div>
                    </div>
                  </div>
                  <div className="cmd-row-mid">
                    <span className="cmd-scope">{s.label}</span>
                    {emp && (
                      <div className="cmd-meta-row">
                        <span>{emp.job}</span>
                        <span>{emp.dept}</span>
                        <span>{emp.number}</span>
                      </div>
                    )}
                  </div>
                  <div className="cmd-row-side">
                    <Badge
                      tone={
                        s.lost || s.custody_status === 'lost' || s.custody_status === 'missing'
                          ? 'bad'
                          : blocked
                            ? 'bad'
                            : s.custody_status === 'returned_hr' || s.person
                              ? 'warn'
                              : 'ok'
                      }
                    >
                      {s.lost || s.custody_status === 'lost'
                        ? 'Утрата'
                        : s.custody_status === 'missing'
                          ? 'Расхождение'
                          : s.custody_status === 'returned_hr'
                            ? 'Принята кадрами — ждёт юриста'
                            : blocked
                              ? 'Заблокировано'
                              : s.person
                                ? 'Выдана'
                                : 'В юротделе'}
                    </Badge>
                    <div className="cmd-row-actions">
                      <button type="button" onClick={() => openSeal(s)}>
                        Оттиск и история
                      </button>
                      {s.person ? (
                        <>
                          {s.custody_status !== 'returned_hr' && (
                            <button
                              type="button"
                              className="primary"
                              onClick={() =>
                                confirm({
                                  title: 'Принять ' + s.id,
                                  submit: 'Зарегистрировать акт',
                                  path: 'seals/' + s.id + '/receive',
                                  fields: [],
                                  help: 'Сверьте номер и оттиск. Подтвердите возврат печати в отдел кадров (далее передаётся в юротдел).',
                                })
                              }
                            >
                              Принять
                            </button>
                          )}
                          <button
                            type="button"
                            className="danger"
                            onClick={() =>
                              confirm({
                                title: 'Зафиксировать расхождение · ' + s.id,
                                submit: 'Зафиксировать',
                                path: 'seals/' + s.id + '/discrepancy',
                                fields: [['comment', 'Описание расхождения', 'textarea']],
                                danger: true,
                                help: 'Укажите выявленное расхождение при приёмке или инвентаризации печати.',
                              })
                            }
                          >
                            Зафиксировать расхождение
                          </button>
                          {!s.lost && (
                            <button
                              type="button"
                              className="danger"
                              onClick={() =>
                                confirm({
                                  title: 'Зафиксировать утрату?',
                                  submit: 'Подтвердить',
                                  path: 'seals/' + s.id + '/lost',
                                  fields: [],
                                  danger: true,
                                })
                              }
                            >
                              Утрата
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          className="primary"
                          onClick={() =>
                            confirm({
                              title: 'Выдать ' + s.id,
                              submit: 'Выдать',
                              path: 'seals/' + s.id + '/assign',
                              fields: [['person', 'Сотрудник', 'person']],
                            })
                          }
                        >
                          Выдать
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </section>
        ) : (
          <Panel>
            <Empty>В этой категории печатей нет</Empty>
          </Panel>
        )
      )}

      {view === 'certs' && (
        filteredCerts.length ? (
          <section className="cmd-list">
            {filteredCerts.map((e) => (
              <article key={e.id} className="cmd-row">
                <div className="cmd-row-who">
                  <div className="cmd-row-who-body">
                    <button type="button" className="cmd-row-title" onClick={() => openEmployee(e.id)}>
                      {e.name}
                    </button>
                    <span className="cmd-row-sub">
                      {[e.job, e.dept, e.number].filter(Boolean).join(' · ')}
                    </span>
                    <div className="cmd-chips">
                      <span className="cmd-chip">{org.title}</span>
                    </div>
                  </div>
                </div>
                <div className="cmd-row-mid">
                  <span className="cmd-scope">Личная ЭП действует по {date(e.cert)}</span>
                  <span className="cmd-meta">Проверьте, потребуется ли продление сертификата и новая заявка на МЧД.</span>
                </div>
                <div className="cmd-row-side">
                  <Badge tone={e.cert && e.cert <= after(7) ? 'bad' : 'warn'}>{expiry(e.cert)}</Badge>
                  <div className="cmd-row-actions">
                    <button type="button" onClick={() => openEmployee(e.id)}>
                      Карточка
                    </button>
                    <button type="button" className="primary" onClick={() => newMandate()}>
                      Оформить МЧД
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </section>
        ) : (
          <Panel>
            <Empty>В ближайшие 30 дней сертификаты ЭП не истекают</Empty>
          </Panel>
        )
      )}

      {view === 'suspended' && (
        filteredSuspended.length ? (
          <section className="cmd-list">
            {filteredSuspended.map((e) => (
              <article key={e.id} className="cmd-row">
                <div className="cmd-row-who">
                  <div className="cmd-row-who-body">
                    <button type="button" className="cmd-row-title" onClick={() => openEmployee(e.id)}>
                      {e.name}
                    </button>
                    <span className="cmd-row-sub">
                      {[e.job, e.dept, e.number].filter(Boolean).join(' · ')}
                    </span>
                    <div className="cmd-chips">
                      <span className="cmd-chip">{org.title}</span>
                    </div>
                  </div>
                </div>
                <div className="cmd-row-mid">
                  <span className="cmd-scope">{e.leaveReason || 'Временная приостановка доступа'}</span>
                  <span className="cmd-meta">
                    Ориентировочно до <strong>{date(e.leaveUntil ?? null)}</strong>
                  </span>
                </div>
                <div className="cmd-row-side">
                  <Badge tone="warn">Приостановлен</Badge>
                  <div className="cmd-row-actions">
                    <button type="button" onClick={() => openEmployee(e.id)}>
                      Карточка
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={() =>
                        confirm({
                          title: 'Вернуть сотрудника в штат',
                          employee: e,
                          help: 'Сотрудник вернётся в активный штат без автовосстановления права подписи.',
                          submit: 'Вернуть в штат',
                          fields: [],
                          path: 'employees/' + e.id + '/resume',
                        })
                      }
                    >
                      Вернуть в штат
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </section>
        ) : (
          <Panel>
            <Empty>Приостановленных сотрудников нет</Empty>
          </Panel>
        )
      )}

      <QuickLinks
        links={[
          { label: 'Сотрудники', onClick: () => goTab('employees') },
          { label: 'Печати и штампы', onClick: () => goTab('seals') },
          { label: 'Увольнения', onClick: () => goTab('cases') },
          { label: 'Доверенности', onClick: () => goTab('powers') },
          { label: 'Заявки на МЧД', onClick: () => goTab('mandates') },
          { label: 'Структура компании', onClick: () => goTab('structure') },
        ]}
      />
    </div>
  )
}

export function SecurityDashboard({
  org,
  data: d,
  busy,
  name,
  send,
  confirm,
  openPower,
  openEmployee,
  openSeal,
  goTab,
  goOrg,
  renderCasesBlock,
}: {
  org: Org
  data: Data
  busy: boolean
  name: (id: string | null | undefined) => string
  send: (path: string, body?: object, version?: number, targetOrg?: string) => Promise<boolean>
  confirm: (f: Form) => void
  openPower: (id: string) => void
  openEmployee: (id: string) => void
  openSeal: (s: Seal) => void
  goTab: (tab: 'access' | 'devices' | 'employees' | 'powers' | 'seals' | 'cases' | 'events') => void
  goOrg?: (orgId: string) => void
  renderCasesBlock: (query: string) => React.ReactNode
}) {
  type SecTab = 'fns' | 'vpn' | 'access' | 'tasks' | 'deadlines'
  const [view, setView] = useState<SecTab>('tasks')
  const [q, setQ] = useState('')

  const matchText = (...parts: (string | null | undefined)[]) => {
    const s = q.trim().toLowerCase()
    if (!s) return true
    return parts.some((p) => (p ?? '').toLowerCase().includes(s))
  }

  const waitingFnsPowers = d.powers.filter((p) => p.status === 'registering' || p.status === 'revoking')
  const vpnAlerts = d.devices.filter((v) => v.stale || (v.revoked && v.connected))
  const pendingAccess = d.requests.filter((r) => r.status === 'security' && r.until_date >= after(0))
  const activeCases = d.cases.filter((c) => !c.cancelled)
  const pendingCasesCount = activeCases.filter(
    (c) => !c.securityConfirmedAt && (c.pending || d.tasks.some((t) => t.case_id === c.id && !t.closed)),
  ).length
  const expiringCerts = d.employees.filter((e) => e.active && e.cert && e.cert <= after(30))
  const expiringPowers = d.powers.filter((p) => p.status === 'active' && p.until_date <= after(30))
  const lostSeals = d.seals.filter((s) => s.lost)

  const filteredFns = d.powers.filter((p) => matchText(p.id, name(p.person), p.scope, state(p)))
  const filteredVpn = vpnAlerts.filter((v) => matchText(v.name, v.profile, v.ip))
  const filteredAccess = pendingAccess.filter((r) =>
    matchText(r.id, name(r.person), r.reason, r.resource === 'contract' ? 'Договоры поставки' : 'Складской журнал'),
  )
  const filteredCerts = expiringCerts.filter((e) => matchText(e.name, e.number, e.dept, e.job))
  const filteredExpPowers = expiringPowers.filter((p) => matchText(p.id, name(p.person), p.scope))
  const filteredLost = lostSeals.filter((s) => matchText(s.id, s.serial_no, s.label, name(s.person)))

  const fnsCount = (d.summary?.fnsIncidents ?? 0) + waitingFnsPowers.length
  const deadlineCount = expiringCerts.length + expiringPowers.length + lostSeals.length

  return (
    <div className="cmd-dashboard">
      <KpiTabs
        ariaLabel="Разделы панели ИБ"
        active={view}
        onSelect={setView}
        items={[
          {
            id: 'tasks',
            label: 'Увольнения и задачи ИБ',
            value: pendingCasesCount > 0 ? pendingCasesCount : activeCases.length,
            sub: `Всего дел: ${activeCases.length}`,
            tone: pendingCasesCount > 0 ? 'warn' : 'ok',
          },
          {
            id: 'fns',
            label: 'Сбои / ожидание ФНС',
            value: fnsCount,
            sub: d.fnsMode === 'online' ? 'Шлюз ФНС на связи' : 'Сбой связи с ФНС',
            tone: fnsCount > 0 || d.fnsMode !== 'online' ? 'bad' : 'ok',
          },
          {
            id: 'vpn',
            label: 'Неподтв. VPN',
            value: vpnAlerts.length,
            sub: `Всего профилей: ${d.devices.length}`,
            tone: vpnAlerts.length > 0 ? 'warn' : 'ok',
          },
          {
            id: 'access',
            label: 'Заявки на доступ',
            value: pendingAccess.length,
            sub: 'Ожидают решения ИБ',
            tone: pendingAccess.length > 0 ? 'warn' : 'neutral',
          },
          {
            id: 'deadlines',
            label: 'Сроки и утраты',
            value: deadlineCount,
            sub: `Утрачено печатей: ${lostSeals.length}`,
            tone: lostSeals.length > 0 ? 'bad' : deadlineCount > 0 ? 'warn' : 'ok',
          },
        ]}
      />

      <section className="cmd-toolbar">
        <SearchBar
          value={q}
          onChange={setQ}
          placeholder="Поиск по ФИО, номеру МЧД, приказу, печати, IP или VPN…"
          ariaLabel="Поиск в панели ИБ"
        />
        <div className="cmd-toolbar-foot">
          <span>{org.title} · контроль доступов, ключей VPN, ФНС и увольнений</span>
        </div>
      </section>

      {view === 'tasks' && renderCasesBlock(q)}

      {view === 'fns' && (
        <>
          {org.id === 'all' && d.offices.length > 0 && (
            <Panel title="Статус ФНС по компаниям холдинга">
              <div className="cmd-list">
                {d.offices.map((o) => (
                  <article key={o.id} className="cmd-row">
                    <div className="cmd-row-who">
                      <div className="cmd-row-who-body">
                        <span className="cmd-row-title">{o.title}</span>
                        <span className="cmd-row-sub">{o.code ? o.code + ' · ' : ''}{o.city}</span>
                      </div>
                    </div>
                    <div className="cmd-row-side">
                      <Badge tone={o.fns_mode === 'online' || !o.fns_mode ? 'ok' : 'bad'}>
                        {o.fns_mode === 'lost' ? 'Ответ потерян' : o.fns_mode === 'offline' ? 'Нет связи' : 'На связи'}
                      </Badge>
                      {goOrg && (
                        <button type="button" onClick={() => goOrg(o.id)}>
                          Открыть компанию
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </Panel>
          )}
          <FnsPanel
            mode={d.fnsMode}
            busy={busy}
            change={(mode) => send('fns', { mode }, undefined, org.id === 'all' ? d.offices[0]?.id : undefined)}
            powers={filteredFns}
            name={name}
            open={openPower}
          />
        </>
      )}

      {view === 'vpn' && (
        filteredVpn.length ? (
          <section className="cmd-list">
            {filteredVpn.map((v) => (
              <article key={v.profile} className="cmd-row">
                <div className="cmd-row-who">
                  <div className="cmd-row-who-body">
                    <span className="cmd-row-title">{v.name}</span>
                    <span className="cmd-row-sub">Профиль {v.profile}</span>
                    <div className="cmd-chips">
                      <span className="cmd-chip">{v.orgCode || v.orgTitle || org.title}</span>
                      <span className="cmd-chip muted">{v.ip}</span>
                    </div>
                  </div>
                </div>
                <div className="cmd-row-mid">
                  <span className="cmd-scope">
                    {v.revoked && v.connected
                      ? 'Ключ отозван, но соединение ещё активно'
                      : 'Нет свежей отметки от шлюза WireGuard'}
                  </span>
                </div>
                <div className="cmd-row-side">
                  <Badge tone="bad">{v.revoked ? 'Ожидает отключения' : 'Нет ответа'}</Badge>
                  <div className="cmd-row-actions">
                    <button type="button" onClick={() => goTab('devices')}>
                      Все устройства
                    </button>
                    {!v.revoked && (v.manageable ?? true) && (
                      <button
                        type="button"
                        className="danger"
                        onClick={() =>
                          confirm({
                            title: 'Отключить устройство?',
                            path: 'devices/' + v.profile + '/revoke',
                            submit: 'Отозвать ключ',
                            fields: [],
                            danger: true,
                            help: v.name + ' · ' + v.profile + '. Остальные устройства сохранят доступ.',
                          })
                        }
                      >
                        Отозвать ключ
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </section>
        ) : (
          <Panel>
            <Empty>Все активные VPN-профили подтверждены шлюзом</Empty>
          </Panel>
        )
      )}

      {view === 'access' && (
        filteredAccess.length ? (
          <section className="cmd-list">
            {filteredAccess.map((r) => (
              <article key={r.id} className="cmd-row">
                <div className="cmd-row-who">
                  <div className="cmd-row-who-body">
                    <button type="button" className="cmd-row-title" onClick={() => openEmployee(r.person)}>
                      {name(r.person)}
                    </button>
                    <span className="cmd-row-sub">
                      {r.resource === 'contract' ? 'Договоры поставки' : 'Складской журнал'}
                    </span>
                    <div className="cmd-chips">
                      <span className="cmd-chip">{r.orgCode || r.orgTitle || org.title}</span>
                      <span className="cmd-chip muted">до {date(r.until_date)}</span>
                    </div>
                  </div>
                </div>
                <div className="cmd-row-mid">
                  <span className="cmd-scope">{r.reason}</span>
                  {r.comment && <span className="cmd-meta">Комментарий: {r.comment}</span>}
                </div>
                <div className="cmd-row-side">
                  <Badge tone="warn">Ожидает ИБ</Badge>
                  <div className="cmd-row-actions">
                    <button
                      type="button"
                      className="danger"
                      onClick={() =>
                        confirm({
                          title: 'Отклонить заявку на доступ',
                          help: name(r.person),
                          path: 'requests/' + r.id + '/decisions',
                          fields: [['comment', 'Причина', 'textarea']],
                          body: { approve: false },
                          submit: 'Отклонить',
                          danger: true,
                        })
                      }
                    >
                      Отклонить
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => void send('requests/' + r.id + '/decisions', { approve: true }, undefined, r.orgId)}
                    >
                      Выдать доступ
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </section>
        ) : (
          <Panel>
            <Empty>Новых заявок на доступ нет</Empty>
          </Panel>
        )
      )}

      {view === 'deadlines' && (
        filteredLost.length || filteredCerts.length || filteredExpPowers.length ? (
          <section className="cmd-list">
            {filteredLost.map((s) => (
              <article key={'seal-' + s.id} className="cmd-row">
                <div className="cmd-row-who">
                  <div className="cmd-row-who-body">
                    <button type="button" className="cmd-row-title" onClick={() => openSeal(s)}>
                      Утрачена печать {s.serial_no || s.id}
                    </button>
                    <span className="cmd-row-sub">{name(s.person)}</span>
                    <div className="cmd-chips">
                      <span className="cmd-chip">{s.orgCode || s.orgTitle || org.title}</span>
                      <span className="cmd-chip muted">{s.id}</span>
                    </div>
                  </div>
                </div>
                <div className="cmd-row-mid">
                  <span className="cmd-scope">{s.label}</span>
                  <span className="cmd-meta">Требуется служебная проверка и фиксация акта утраты.</span>
                </div>
                <div className="cmd-row-side">
                  <Badge tone="bad">Утрата</Badge>
                  <div className="cmd-row-actions">
                    <button type="button" onClick={() => openSeal(s)}>
                      Оттиск и история
                    </button>
                  </div>
                </div>
              </article>
            ))}
            {filteredCerts.map((e) => (
              <article key={'cert-' + e.id} className="cmd-row">
                <div className="cmd-row-who">
                  <div className="cmd-row-who-body">
                    <button type="button" className="cmd-row-title" onClick={() => openEmployee(e.id)}>
                      {e.name}
                    </button>
                    <span className="cmd-row-sub">{[e.job, e.dept, e.number].filter(Boolean).join(' · ')}</span>
                    <div className="cmd-chips">
                      <span className="cmd-chip">{e.orgCode || e.orgTitle || org.title}</span>
                    </div>
                  </div>
                </div>
                <div className="cmd-row-mid">
                  <span className="cmd-scope">Сертификат личной ЭП истекает {date(e.cert)}</span>
                </div>
                <div className="cmd-row-side">
                  <Badge tone={e.cert && e.cert <= after(7) ? 'bad' : 'warn'}>{expiry(e.cert)}</Badge>
                  <div className="cmd-row-actions">
                    <button type="button" onClick={() => openEmployee(e.id)}>
                      Карточка
                    </button>
                  </div>
                </div>
              </article>
            ))}
            {filteredExpPowers.map((p) => (
              <article key={'pwr-' + p.id} className="cmd-row">
                <div className="cmd-row-who">
                  <div className="cmd-row-who-body">
                    <button type="button" className="cmd-row-title" onClick={() => openPower(p.id)}>
                      {name(p.person)}
                    </button>
                    <span className="cmd-row-sub">{p.id}</span>
                    <div className="cmd-chips">
                      <span className="cmd-chip">{p.orgCode || p.orgTitle || org.title}</span>
                    </div>
                  </div>
                </div>
                <div className="cmd-row-mid">
                  <span className="cmd-scope">{p.scope}</span>
                  <span className="cmd-meta">Действует до <strong>{date(p.until_date)}</strong></span>
                </div>
                <div className="cmd-row-side">
                  <Badge tone={badgeToneForPower(p)}>{state(p)}</Badge>
                  <div className="cmd-row-actions">
                    <button type="button" onClick={() => openPower(p.id)}>
                      Подробнее
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </section>
        ) : (
          <Panel>
            <Empty>В ближайшие 30 дней сроки не истекают, утраченных печатей нет</Empty>
          </Panel>
        )
      )}

      <QuickLinks
        links={[
          { label: 'Доступы', onClick: () => goTab('access') },
          { label: 'Устройства и VPN', onClick: () => goTab('devices') },
          { label: 'Сотрудники', onClick: () => goTab('employees') },
          { label: 'Доверенности', onClick: () => goTab('powers') },
          { label: 'Печати и штампы', onClick: () => goTab('seals') },
          { label: 'Увольнения', onClick: () => goTab('cases') },
          { label: 'Журнал событий', onClick: () => goTab('events') },
        ]}
      />
    </div>
  )
}
