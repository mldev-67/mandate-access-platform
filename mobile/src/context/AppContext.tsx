import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { useColorScheme } from 'react-native'
import { SeverApiClient, createIdempotencyKey } from '../api/client'
import {
  DEMO_USERS,
  INITIAL_ALERTS,
  INITIAL_ARCHIVE,
  INITIAL_AUDIT,
  INITIAL_DISMISSALS,
  INITIAL_FNS_MODE,
  INITIAL_MANDATES,
  INITIAL_PD_CHANGES,
  INITIAL_PEOPLE,
  INITIAL_POWERS,
  INITIAL_SEALS,
  INITIAL_VPN_DEVICES,
} from '../data/mock'
import { getPalette, type Palette, type ThemeMode } from '../theme/tokens'
import type {
  AppMode,
  ArchiveRecord,
  AuditEvent,
  DismissalCase,
  FnsMode,
  Mandate,
  Org,
  OrgSelection,
  PdChangeRequest,
  Person,
  PortalAlert,
  Power,
  RoleKey,
  Seal,
  SealCustodyStatus,
  TabKey,
  UserSession,
  VpnDeviceSummary,
} from '../types/models'
import { afterDays } from '../types/models'

interface ToastMessage {
  text: string
  tone: 'info' | 'ok' | 'warn' | 'bad'
}

interface AppContextValue {
  themeMode: ThemeMode
  setThemeMode: (mode: ThemeMode) => void
  toggleTheme: () => void
  palette: Palette

  appMode: AppMode
  setAppMode: (mode: AppMode) => void
  vpnStatus: 'connected' | 'connecting' | 'disconnected'
  checkVpn: () => Promise<void>

  session: UserSession | null
  loginDemo: (role: RoleKey) => void
  loginLive: (login: string, password: string, secondFactor: 'totp' | 'hardware_key', code: string) => Promise<void>
  logout: () => void

  isLocked: boolean
  lockApp: () => void
  unlockApp: () => void
  biometricEnabled: boolean
  setBiometricEnabled: (v: boolean) => void

  selectedOrg: OrgSelection
  setSelectedOrg: (org: OrgSelection) => void
  availableOrgs: Org[]
  isAllOrgsMode: boolean
  activeOrgLabel: string

  activeTab: TabKey
  setActiveTab: (tab: TabKey) => void

  alertsModalOpen: boolean
  setAlertsModalOpen: (open: boolean) => void
  drawerOpen: boolean
  setDrawerOpen: (open: boolean) => void

  fnsMode: FnsMode
  setFnsMode: (mode: FnsMode) => void
  lastIdempotencyKey: string | null

  people: Person[]
  powers: Power[]
  mandates: Mandate[]
  seals: Seal[]
  archive: ArchiveRecord[]
  dismissals: DismissalCase[]
  pdChanges: PdChangeRequest[]
  audit: AuditEvent[]
  vpnDevices: VpnDeviceSummary[]
  alerts: PortalAlert[]
  unreadAlertsCount: number

  markAllAlertsRead: () => void
  markAlertRead: (id: number) => void

  createMandate: (input: { reason: string; scope: string; exclusions: string; untilDate: string }) => void
  approveMandateByManager: (id: string, managerNote: string) => void
  approveMandateByLegal: (id: string) => void
  returnMandateToEmployee: (id: string, note: string) => void
  signMandateByDirector: (id: string) => void

  updateSealCustody: (id: string, next: SealCustodyStatus, note?: string) => void
  toggleDismissalCheck: (
    caseId: string,
    field: 'acquainted' | 'scanUploaded' | 'originalLocated' | 'paperPowersReturned',
  ) => void
  notifyNextCounterparty: (caseId: string) => void
  confirmDismissalBySecurity: (caseId: string) => void
  submitPdChange: (personId: string, fields: string[], note: string) => void
  appendAuditNote: (category: AuditEvent['category'], action: string, target: string, details: string) => void

  toast: ToastMessage | null
  showToast: (text: string, tone?: ToastMessage['tone']) => void
  apiClient: SeverApiClient
}

const AppContext = createContext<AppContextValue | null>(null)

function computeDismissalPercent(c: DismissalCase['checklist']): number {
  const parts = [
    c.acquainted,
    c.scanUploaded,
    c.originalLocated,
    c.paperPowersReturned,
    c.counterpartiesTotal === 0 || c.counterpartiesNotified >= c.counterpartiesTotal,
    c.securityConfirmed,
  ]
  const done = parts.filter(Boolean).length
  return Math.round((done / parts.length) * 100)
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme()
  const [themeMode, setThemeMode] = useState<ThemeMode>(systemScheme === 'dark' ? 'dark' : 'light')
  const [appMode, setAppModeState] = useState<AppMode>('demo')
  const [vpnStatus, setVpnStatus] = useState<'connected' | 'connecting' | 'disconnected'>('disconnected')
  const [session, setSession] = useState<UserSession | null>(null)
  const [isLocked, setIsLocked] = useState(false)
  const [biometricEnabled, setBiometricEnabled] = useState(true)
  const [selectedOrg, setSelectedOrg] = useState<OrgSelection>('all')
  const [activeTab, setActiveTab] = useState<TabKey>('dashboard')
  const [alertsModalOpen, setAlertsModalOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [lastIdempotencyKey, setLastIdempotencyKey] = useState<string | null>(null)
  const [toast, setToast] = useState<ToastMessage | null>(null)

  const [fnsMode, setFnsModeState] = useState<FnsMode>(INITIAL_FNS_MODE)
  const [people] = useState<Person[]>(INITIAL_PEOPLE)
  const [powers, setPowers] = useState<Power[]>(INITIAL_POWERS)
  const [mandates, setMandates] = useState<Mandate[]>(INITIAL_MANDATES)
  const [seals, setSeals] = useState<Seal[]>(INITIAL_SEALS)
  const [archive, setArchive] = useState<ArchiveRecord[]>(INITIAL_ARCHIVE)
  const [dismissals, setDismissals] = useState<DismissalCase[]>(INITIAL_DISMISSALS)
  const [pdChanges, setPdChanges] = useState<PdChangeRequest[]>(INITIAL_PD_CHANGES)
  const [audit, setAudit] = useState<AuditEvent[]>(INITIAL_AUDIT)
  const [vpnDevices] = useState<VpnDeviceSummary[]>(INITIAL_VPN_DEVICES)
  const [alerts, setAlerts] = useState<PortalAlert[]>(INITIAL_ALERTS)

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sessionRef = useRef<UserSession | null>(null)
  sessionRef.current = session

  const apiClient = useMemo(
    () =>
      new SeverApiClient({
        mode: appMode,
        getCsrf: () => sessionRef.current?.csrf,
      }),
    [appMode],
  )

  const palette = useMemo(() => getPalette(themeMode), [themeMode])

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    setToast({ text, tone })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 3200)
  }, [])

  const setAppMode = useCallback(
    (mode: AppMode) => {
      setAppModeState(mode)
      apiClient.setMode(mode)
      if (mode === 'demo') {
        showToast('Включён автономный демо-режим', 'info')
      } else {
        showToast('Включён режим Live API (portal.sever.net)', 'info')
      }
    },
    [apiClient, showToast],
  )

  const checkVpn = useCallback(async () => {
    setVpnStatus('connecting')
    const ok = await apiClient.checkVpnHealth()
    setVpnStatus(ok ? 'connected' : 'disconnected')
  }, [apiClient])

  const toggleTheme = useCallback(() => {
    setThemeMode((prev) => (prev === 'light' ? 'dark' : 'light'))
  }, [])

  const appendAuditNote = useCallback(
    (category: AuditEvent['category'], action: string, target: string, details: string) => {
      const s = sessionRef.current
      const org = s?.orgs.find((o) => o.id === selectedOrg) ?? s?.orgs[0]
      const event: AuditEvent = {
        id: `EV-${Math.floor(9100 + Math.random() * 8900)}`,
        orgId: org?.id ?? 'ao-sm',
        orgCode: org?.code ?? 'АО',
        timestamp: new Date().toISOString(),
        actor: s?.login ?? 'system',
        actorRole: s ? s.activeRole : 'system',
        category,
        action,
        target,
        details,
        severity: category === 'security' || category === 'fns' ? 'warn' : 'info',
      }
      setAudit((prev) => [event, ...prev])
    },
    [selectedOrg],
  )

  const loginDemo = useCallback((role: RoleKey) => {
    const user = DEMO_USERS[role]
    setSession(user)
    setAppModeState('demo')
    setIsLocked(false)
    setActiveTab('dashboard')
    setSelectedOrg(role === 'security' ? 'all' : (user.orgs[0]?.id ?? 'ao-sm'))
    showToast(`Вход выполнен: ${user.fullName}`, 'ok')
  }, [showToast])

  const loginLive = useCallback(
    async (login: string, password: string, secondFactor: 'totp' | 'hardware_key', code: string) => {
      if (!login.trim() || !password.trim()) {
        throw new Error('Введите корпоративный логин и пароль.')
      }
      if (secondFactor === 'totp' && !/^\d{6}$/.test(code.trim())) {
        throw new Error('Введите 6-значный код из приложения-аутентификатора (TOTP).')
      }
      const user = await apiClient.login({
        login: login.trim(),
        password,
        secondFactorType: secondFactor,
        totpCode: secondFactor === 'totp' ? code.trim() : undefined,
        hardwareAssertion: secondFactor === 'hardware_key' ? 'fido2-webauthn-assertion' : undefined,
      })
      setSession(user)
      setIsLocked(false)
      setActiveTab('dashboard')
      setSelectedOrg(user.activeRole === 'security' ? 'all' : (user.orgs[0]?.id ?? 'all'))
    },
    [apiClient],
  )

  const logout = useCallback(() => {
    setSession(null)
    setIsLocked(false)
    setDrawerOpen(false)
    setAlertsModalOpen(false)
    setActiveTab('dashboard')
  }, [])

  const lockApp = useCallback(() => {
    if (sessionRef.current && biometricEnabled) {
      setIsLocked(true)
    }
  }, [biometricEnabled])

  const unlockApp = useCallback(() => {
    setIsLocked(false)
  }, [])

  const availableOrgs = session?.orgs ?? []
  const isAllOrgsMode = session?.activeRole === 'security' && selectedOrg === 'all'
  const activeOrgObj = availableOrgs.find((o) => o.id === selectedOrg)
  const activeOrgLabel = isAllOrgsMode
    ? 'Все компании (10)'
    : activeOrgObj
      ? `${activeOrgObj.code} · ${activeOrgObj.title}`
      : 'Компания'

  const setFnsMode = useCallback(
    (mode: FnsMode) => {
      setFnsModeState(mode)
      appendAuditNote('fns', 'Изменение режима ФНС', 'fns-gateway', `Шлюз переведён в режим: ${mode}.`)
      showToast(`Режим шлюза ФНС: ${mode}`, mode === 'online' ? 'ok' : 'warn')
    },
    [appendAuditNote, showToast],
  )

  const markAllAlertsRead = useCallback(() => {
    const key = createIdempotencyKey('alerts-all')
    setLastIdempotencyKey(key)
    setAlerts((prev) =>
      prev.map((a) =>
        selectedOrg === 'all' || a.orgId === selectedOrg ? { ...a, read: true } : a,
      ),
    )
    showToast('Все уведомления отмечены прочитанными', 'ok')
  }, [selectedOrg, showToast])

  const markAlertRead = useCallback((id: number) => {
    setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, read: true } : a)))
  }, [])

  const unreadAlertsCount = useMemo(
    () =>
      alerts.filter(
        (a) => !a.read && (selectedOrg === 'all' || a.orgId === selectedOrg),
      ).length,
    [alerts, selectedOrg],
  )

  const createMandate = useCallback(
    (input: { reason: string; scope: string; exclusions: string; untilDate: string }) => {
      const s = sessionRef.current
      if (!s) return
      const targetOrg =
        s.orgs.find((o) => o.id === selectedOrg) ?? s.orgs[0]
      const person = people.find((p) => p.orgId === targetOrg.id) ?? people[0]
      const id = `REQ-2026-${Math.floor(200 + Math.random() * 700)}`
      const next: Mandate = {
        id,
        orgId: targetOrg.id,
        orgCode: targetOrg.code,
        person: person.id,
        personName: s.fullName,
        reason: input.reason.trim(),
        scope: input.scope.trim(),
        exclusions: input.exclusions.trim() || 'Без права передоверия',
        status: 'manager',
        stage: 'manager',
        until_date: input.untilDate || afterDays(180),
        revision: 1,
        power: null,
        note: 'Заявка создана в мобильном приложении «Север · Допуск».',
        created: new Date().toISOString(),
        submittedByName: s.fullName,
        deptManager: person.managerName ?? 'Руководитель подразделения',
        holderInfo: {
          name: s.fullName,
          orgTitle: targetOrg.title,
          orgCode: targetOrg.code,
          job: person.job,
          dept: person.dept,
          managerName: person.managerName,
          workEmail: person.email,
          workPhone: person.phone,
          activePowersCount: powers.filter((p) => p.person === person.id && p.status === 'active').length,
          revokedPowersCount: 0,
          certUntil: person.cert,
        },
      }
      setMandates((prev) => [next, ...prev])
      setArchive((prev) => [
        {
          id: `AR-${Date.now()}`,
          orgId: targetOrg.id,
          orgCode: targetOrg.code,
          category: 'requests',
          title: `Заявка ${id} на выпуск МЧД`,
          personName: s.fullName,
          docNumber: id,
          docDate: afterDays(0),
          status: 'pending',
          statusLabel: 'У руководителя',
          storageLocation: `Электронный архив ${targetOrg.code}`,
        },
        ...prev,
      ])
      appendAuditNote('mandate', 'Создание заявки на МЧД', id, input.scope.trim())
      showToast(`Заявка ${id} отправлена руководителю отдела`, 'ok')
    },
    [appendAuditNote, people, powers, selectedOrg, showToast],
  )

  const approveMandateByManager = useCallback(
    (id: string, managerNote: string) => {
      const note = managerNote.trim() || 'Согласовано руководителем подразделения.'
      setMandates((prev) =>
        prev.map((m) =>
          m.id === id
            ? {
                ...m,
                status: 'legal',
                stage: 'legal',
                managerNote: note,
                managerDecidedAt: new Date().toISOString(),
              }
            : m,
        ),
      )
      appendAuditNote('mandate', 'Согласование руководителем', id, note)
      showToast(`Заявка ${id} передана юристу`, 'ok')
    },
    [appendAuditNote, showToast],
  )

  const approveMandateByLegal = useCallback(
    (id: string) => {
      setMandates((prev) =>
        prev.map((m) =>
          m.id === id
            ? {
                ...m,
                status: 'draft',
                stage: 'director',
                note: 'Правовая проверка пройдена. Направлено директору на подпись.',
              }
            : m,
        ),
      )
      appendAuditNote('mandate', 'Одобрение юристом', id, 'Проверка holderInfo без ИНН/СНИЛС завершена.')
      showToast(`Заявка ${id} передана директору`, 'ok')
    },
    [appendAuditNote, showToast],
  )

  const returnMandateToEmployee = useCallback(
    (id: string, note: string) => {
      const reason = note.trim() || 'Уточните формулировку полномочий.'
      setMandates((prev) =>
        prev.map((m) =>
          m.id === id
            ? {
                ...m,
                status: 'returned',
                stage: 'returned',
                revision: m.revision + 1,
                note: `Возвращено сотруднику: ${reason}`,
              }
            : m,
        ),
      )
      appendAuditNote('mandate', 'Возврат заявки сотруднику', id, reason)
      showToast(`Заявка ${id} возвращена напрямую сотруднику`, 'warn')
    },
    [appendAuditNote, showToast],
  )

  const signMandateByDirector = useCallback(
    (id: string) => {
      const target = mandates.find((m) => m.id === id)
      if (!target) return
      const newPowerId = target.power ?? `МЧД-2026-${Math.floor(520 + Math.random() * 400)}`
      const fnsOnline = fnsMode === 'online'
      setMandates((prev) =>
        prev.map((m) =>
          m.id === id
            ? {
                ...m,
                power: newPowerId,
                status: fnsOnline ? 'active' : 'registering',
                stage: fnsOnline ? 'archive' : 'fns',
                note: fnsOnline
                  ? 'Подписано директором и зарегистрировано в ФНС.'
                  : 'Подписано директором. Ожидается квитанция ФНС.',
              }
            : m,
        ),
      )
      setPowers((prev) => [
        {
          id: newPowerId,
          orgId: target.orgId,
          orgCode: target.orgCode,
          person: target.person,
          personName: target.personName,
          scope: target.scope,
          until_date: target.until_date,
          status: fnsOnline ? 'active' : 'registering',
          syncStatus: fnsOnline ? 'confirmed' : 'offline',
          attempts: 1,
          nextAttempt: fnsOnline ? null : new Date(Date.now() + 120_000).toISOString(),
          waitingSeconds: fnsOnline ? null : 15,
          operationId: `fns-${Date.now()}`,
          receipt: fnsOnline ? `FNS-RCP-${Date.now().toString().slice(-6)}` : null,
          version: 1,
        },
        ...prev.filter((p) => p.id !== newPowerId),
      ])
      appendAuditNote('mandate', 'Подпись директором', newPowerId, fnsOnline ? 'Ушло в ФНС и архив.' : 'В очереди ФНС.')
      showToast(
        fnsOnline ? `Подписано и зарегистрировано (${newPowerId})` : `Подписано, ожидает ФНС (${newPowerId})`,
        fnsOnline ? 'ok' : 'warn',
      )
    },
    [appendAuditNote, fnsMode, mandates, showToast],
  )

  const updateSealCustody = useCallback(
    (id: string, next: SealCustodyStatus, note?: string) => {
      const actor = sessionRef.current?.fullName ?? 'Сотрудник'
      setSeals((prev) =>
        prev.map((s) => {
          if (s.id !== id) return s
          return {
            ...s,
            custody_status: next,
            lost: next === 'missing',
            person: next === 'legal' ? null : (s.person ?? 'p-cf-1'),
            personName: next === 'legal' ? null : (s.personName ?? 'Орлова Мария Дмитриевна'),
            received_hr_at: next === 'returned_hr' ? new Date().toISOString() : s.received_hr_at,
            received_hr_by: next === 'returned_hr' ? actor : s.received_hr_by,
            legal_confirmed_at: next === 'legal' ? new Date().toISOString() : s.legal_confirmed_at,
            legal_confirmed_by: next === 'legal' ? actor : s.legal_confirmed_by,
            discrepancy_note: next === 'missing' ? (note?.trim() || 'Зафиксировано расхождение при проверке.') : null,
          }
        }),
      )
      appendAuditNote('seal', 'Смена статуса печати', id, `Новый статус: ${next}${note ? ` · ${note}` : ''}`)
      showToast(`Печать ${id} обновлена`, next === 'missing' ? 'bad' : 'ok')
    },
    [appendAuditNote, showToast],
  )

  const toggleDismissalCheck = useCallback(
    (
      caseId: string,
      field: 'acquainted' | 'scanUploaded' | 'originalLocated' | 'paperPowersReturned',
    ) => {
      setDismissals((prev) =>
        prev.map((c) => {
          if (c.id !== caseId) return c
          const nextVal = !c.checklist[field]
          const nextAck: DismissalCase['checklist']['ackStatus'] =
            field === 'acquainted'
              ? nextVal
                ? 'acknowledged'
                : 'pending'
              : c.checklist.ackStatus
          const checklist: DismissalCase['checklist'] = {
            ...c.checklist,
            [field]: nextVal,
            ackStatus: nextAck,
          }
          return {
            ...c,
            checklist,
            percent: computeDismissalPercent(checklist),
          }
        }),
      )
    },
    [],
  )

  const notifyNextCounterparty = useCallback(
    (caseId: string) => {
      setDismissals((prev) =>
        prev.map((c) => {
          if (c.id !== caseId) return c
          const next = Math.min(c.checklist.counterpartiesTotal, c.checklist.counterpartiesNotified + 1)
          const checklist = { ...c.checklist, counterpartiesNotified: next }
          return { ...c, checklist, percent: computeDismissalPercent(checklist) }
        }),
      )
      showToast('Уведомление контрагенту направлено', 'ok')
    },
    [showToast],
  )

  const confirmDismissalBySecurity = useCallback(
    (caseId: string) => {
      const actor = sessionRef.current?.fullName ?? 'Служба ИБ'
      setDismissals((prev) =>
        prev.map((c) => {
          if (c.id !== caseId) return c
          const checklist = {
            ...c.checklist,
            securityConfirmed: true,
            securityConfirmedAt: new Date().toISOString(),
            securityConfirmedBy: actor,
          }
          const percent = computeDismissalPercent(checklist)
          return {
            ...c,
            checklist,
            percent,
            pending: percent < 100,
            stage: percent === 100 ? 'completed' : c.stage,
          }
        }),
      )
      appendAuditNote('dismissal', 'Подтверждение ИБ по увольнению Т-8', caseId, 'Доступы и VPN проверены без экспорта ключей.')
      showToast(`Увольнение ${caseId}: задача ИБ закрыта`, 'ok')
    },
    [appendAuditNote, showToast],
  )

  const submitPdChange = useCallback(
    (personId: string, fields: string[], note: string) => {
      const person = people.find((p) => p.id === personId) ?? people[0]
      const req: PdChangeRequest = {
        id: `ADV-2026-${Math.floor(100 + Math.random() * 899)}`,
        orgId: person.orgId,
        orgCode: person.orgCode,
        personId: person.id,
        personName: person.name,
        formCode: 'АДВ-2',
        fieldsChanged: fields,
        snilsImmutable: true,
        status: 'pending',
        createdAt: new Date().toISOString(),
        note: note.trim() || 'Подано через закрытую форму АДВ-2 (СНИЛС неизменен).',
      }
      setPdChanges((prev) => [req, ...prev])
      appendAuditNote('pd', 'Подача формы АДВ-2', req.id, `Поля: ${fields.join(', ')}. СНИЛС заблокирован.`)
      showToast(`Форма ${req.id} (АДВ-2) отправлена в кадры`, 'ok')
    },
    [appendAuditNote, people, showToast],
  )

  const value: AppContextValue = {
    themeMode,
    setThemeMode,
    toggleTheme,
    palette,
    appMode,
    setAppMode,
    vpnStatus,
    checkVpn,
    session,
    loginDemo,
    loginLive,
    logout,
    isLocked,
    lockApp,
    unlockApp,
    biometricEnabled,
    setBiometricEnabled,
    selectedOrg,
    setSelectedOrg,
    availableOrgs,
    isAllOrgsMode,
    activeOrgLabel,
    activeTab,
    setActiveTab,
    alertsModalOpen,
    setAlertsModalOpen,
    drawerOpen,
    setDrawerOpen,
    fnsMode,
    setFnsMode,
    lastIdempotencyKey,
    people,
    powers,
    mandates,
    seals,
    archive,
    dismissals,
    pdChanges,
    audit,
    vpnDevices,
    alerts,
    unreadAlertsCount,
    markAllAlertsRead,
    markAlertRead,
    createMandate,
    approveMandateByManager,
    approveMandateByLegal,
    returnMandateToEmployee,
    signMandateByDirector,
    updateSealCustody,
    toggleDismissalCheck,
    notifyNextCounterparty,
    confirmDismissalBySecurity,
    submitPdChange,
    appendAuditNote,
    toast,
    showToast,
    apiClient,
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}
