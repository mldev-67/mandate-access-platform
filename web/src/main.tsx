import { Workspace } from './features/workspace/Workspace'
import { AuthorityCatalogPanel, HrDocumentsPanel, PdChangePanel } from './features/hr/HrWorkflows'
import { PersonalCardPanel, HrPersonalCardsQueue } from './features/hr/PersonalCardForm'
import { MyAssignmentsPanel, HrCareerQueue, ManagerCareerQueue } from './features/hr/CareerMoves'
import { MyLeaveRequestsPanel, HrLeaveRequestsQueue } from './features/hr/LeaveRequests'
import { Notify } from './components/Notify'
import { Organization, Team, Accounts, Database, Grafana, VpnInvites } from './features/security/Administration'
import { Audit } from './features/security/Audit'
import { NotificationsBell } from './components/NotificationsBell'
import { ErrorBoundary } from './app/ErrorBoundary'
import { applyThemeWithWave } from './app/themeWave'
import React, { Suspense, lazy, useEffect, useState, useRef, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useNavigate, useLocation, useSearchParams, Link } from 'react-router'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import '@fontsource-variable/manrope'
import { FontAwesomeIcon as I } from '@fortawesome/react-fontawesome'
import {
  faRightFromBracket,
  faMoon,
  faSun,
  faBars,
  faChevronRight,
  faChevronLeft,
  faChevronDown,
  faPlus,
  faFileLines,
  faBuilding,
  faLock,
  faXmark,
} from '@fortawesome/free-solid-svg-icons'
import { Avatar, Badge, Modal, Empty, Panel, Item, SearchBar } from './components/ui'
import {
  type User,
  type Data,
  type Power,
  type Person,
  type Mandate,
  type Seal,
  type Paged,
  roles,
  time,
  status,
  expiry,
  employeeStatusLabel,
  state,
  read,
  api,
  after,
} from './api/model'
import './styles/style.css'
import { CounterpartyNotices } from './features/security/Counterparties'
import type { Dismissal, Field, Form } from './api/model'
import { tabs, type Tab, basic, navigation, scope, until, Screen, Brand, Lost } from './app/chrome'
import { powerFull as renderPowerFull, power as renderPower } from './features/mandates/PowerViews'
import { seal as renderSeal, sealCustody } from './features/seals/SealViews'
import { mandate as renderMandate } from './features/mandates/MandateViews'
import { EmployeeRegistry } from './features/employees/EmployeeRegistry'
import {
  EmployeeCard,
  validGrant as isValidGrant,
  signing as getSigning,
} from './features/employees/EmployeeCard'
import {
  tasks as renderTasks,
  decisions as renderDecisions,
  shipment as renderShipment,
  office as renderOffice,
  dismissal as renderDismissal,
} from './features/ops/OpsViews'
import { renderField as renderFormField, decodeSafe } from './components/formFields'

const Assistant = lazy(() => import('./features/assistant/Assistant').then((m) => ({ default: m.Assistant })))
const Archive = lazy(() => import('./features/security/Archive').then((m) => ({ default: m.Archive })))
const DirectorDashboard = lazy(() => import('./features/dashboards/Dashboards').then((m) => ({ default: m.DirectorDashboard })))
const HrDashboard = lazy(() => import('./features/dashboards/Dashboards').then((m) => ({ default: m.HrDashboard })))
const SecurityDashboard = lazy(() => import('./features/dashboards/Dashboards').then((m) => ({ default: m.SecurityDashboard })))
const AuthorityGraphModal = lazy(() =>
  import('./features/mandates/AuthorityGraph').then((m) => ({ default: m.AuthorityGraphModal })),
)
const DismissalOrderPdfModal = lazy(() =>
  import('./features/dismissal/DismissalOrderPdf').then((m) => ({ default: m.DismissalOrderPdfModal })),
)

type TaskFilter = 'all' | 'pending' | 'ready' | 'confirmed'
const VALID_ONLY = new Set(['all', 'active', 'suspended', 'fired'])
const VALID_TASK_FILTER = new Set<TaskFilter>(['all', 'pending', 'ready', 'confirmed'])

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, networkMode: 'always', refetchOnWindowFocus: true, gcTime: 0 } },
})
function Main() {
  const [locked, setLocked] = useState(!navigator.onLine)
  const [generation, setGeneration] = useState(0)
  const lock = React.useCallback(() => setLocked(true), [])
  const oid = useLocation().pathname.split('/')[1]
  const result = useQuery({
    queryKey: ['session', generation],
    queryFn: () => read<User>('me'),
    enabled: !locked,
    refetchInterval: (query) => (query.state.error && query.state.error.message !== '401' ? 1800 : 12000),
  })
  useEffect(() => {
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) lock()
    }
    window.addEventListener('offline', lock)
    window.addEventListener('pageshow', back)
    return () => {
      window.removeEventListener('offline', lock)
      window.removeEventListener('pageshow', back)
    }
  }, [lock])
  useEffect(() => {
    if (!locked) return
    const restart = () => {
      if (!navigator.onLine) return
      setGeneration((n) => n + 1)
      setLocked(false)
    }
    const timer = setTimeout(restart, 1500)
    window.addEventListener('online', restart)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', restart)
    }
  }, [locked])
  if (locked) return <Lost />
  if (result.isError)
    return result.error.message === '401' ? (
      <Screen>
        <h1>Вход в портал</h1>
        <p>Используйте рабочий логин, пароль и код из приложения для аутентификации.</p>
        <a className="primary button" href="/auth/login">
          <I icon={faLock} />
          Войти через Север ID
        </a>
      </Screen>
    ) : (
      <Lost />
    )
  if (!result.data) return <Screen>Проверяем доступ…</Screen>
  const user = result.data
  const current = user.orgs.find((o) => o.id === oid) ?? user.orgs[0]
  return current ? (
    <Portal
      key={[generation, user.login, current.id, current.role, current.person].join('/')}
      user={user}
      onLock={lock}
    />
  ) : (
    <Screen>Нет действующих назначений</Screen>
  )
}
function Portal({ user, onLock }: { user: User; onLock: () => void }) {
  const commands = useRef(new AbortController())
  useEffect(() => () => commands.current.abort(), [])
  const loc = useLocation(),
    navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [oid, target, arg] = loc.pathname.slice(1).split('/')
  const org = user.orgs.find((o) => o.id === oid) ?? user.orgs[0]
  const isLegalClient = org.access === 'legal_client'
  const allowedAssistant = org.role === 'employee' || org.role === 'manager'
  const baseNav: Tab[] = isLegalClient
    ? ['mandates']
    : Array.from(
        new Set([
          ...(navigation[org.role] ?? basic).filter((t) => allowedAssistant || t !== 'assistant'),
          'structure',
          'workspace',
          'tickets',
          ...(allowedAssistant ? (['assistant'] as Tab[]) : []),
        ]),
      )
  const nav: Tab[] =
    org.dataset === 'meridian' ? baseNav.filter((t) => t !== 'shipment') : baseNav
  const tab =
    nav.find((x) => x === target) ??
    (location.hostname.startsWith('office.') && nav.includes('office') ? 'office' : nav[0])
  const root = '/' + org.id + '/'
  const link = (key: Tab, id?: string) => root + key + (id ? '/' + encodeURIComponent(id) : '')
  const go = (key: Tab, id?: string) => navigate(link(key, id))
  const back = () => (window.history.state?.idx ? navigate(-1) : navigate(arg ? link(tab) : link(nav[0])))
  const prefix = 'orgs/' + org.id + '/'
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem('theme')
    if (saved === 'dark') return true
    if (saved === 'light') return false
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
  })
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<Form>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [anchor, setAnchor] = useState<DOMRect>()
  const [doc, setDoc] = useState<{ title: string; text: string; resource: string; approved?: boolean }>()
  const initialQ = searchParams.get('q') ?? ''
  const initialFilter = searchParams.get('filter') ?? ''
  const [filter, setFilter] = useState(false),
    [search, setSearch] = useState(() => (tab === 'employees' ? initialQ : '')),
    [only, setOnly] = useState(() =>
      tab === 'employees' && VALID_ONLY.has(initialFilter) ? initialFilter : 'all',
    ),
    [deptFilter, setDeptFilter] = useState(''),
    [cityFilter, setCityFilter] = useState(''),
    [page, setPage] = useState(1),
    [pageSize, setPageSize] = useState(25)
  const [sort, setSort] = useState({ i: 0, dir: 1 })
  const [stamp, setStamp] = useState<Seal>()
  const [powerModalId, setPowerModalId] = useState<string>()
  const [tabSearch, setTabSearch] = useState(() => (tab !== 'employees' ? initialQ : ''))
  const [empSubTab, setEmpSubTab] = useState<'active' | 'dismissing'>('active')
  const [expandedSealTypes, setExpandedSealTypes] = useState<Record<string, boolean>>({})
  const [expandedCases, setExpandedCases] = useState<Record<string, boolean>>({})
  const [taskFilter, setTaskFilter] = useState<TaskFilter>(() =>
    tab === 'control' && VALID_TASK_FILTER.has(initialFilter as TaskFilter)
      ? (initialFilter as TaskFilter)
      : 'all',
  )
  const [stepUpNeeded, setStepUpNeeded] = useState(false)
  const [report, setReport] = useState<{ report: Record<string, unknown>; sha256: string }>()
  const [graphEmployee, setGraphEmployee] = useState<Person>()
  const [t8ModalCase, setT8ModalCase] = useState<Dismissal>()
  const [revokePicker, setRevokePicker] = useState<{
    employee: Person
    powers: Power[]
    powerId: string
    comment: string
  }>()
  const pending = useRef(new Map<string, string>())
  const result = useQuery({
    queryKey: ['view', user.login, org.id],
    queryFn: () => read<Data>(prefix + 'dashboard'),
    refetchInterval: 10000,
    refetchIntervalInBackground: false,
  })
  const isLarge = !!result.data?.isLargeOrg
  const serverSortKeys = ['name', 'number', 'city', 'cert', 'state'] as const
  const pagedQuery = useQuery({
    queryKey: [
      'employees-page',
      user.login,
      org.id,
      page,
      pageSize,
      sort.i,
      sort.dir,
      only,
      deptFilter,
      cityFilter,
      search.trim(),
    ],
    enabled: isLarge && tab === 'employees' && !leaving && !result.isError,
    queryFn: () => {
      const qs = new URLSearchParams({
        paged: '1',
        page: String(page),
        pageSize: String(pageSize),
        sort: serverSortKeys[sort.i] ?? 'name',
        dir: sort.dir < 0 ? 'desc' : 'asc',
        state: only,
      })
      if (deptFilter) qs.set('dept', deptFilter)
      if (cityFilter) qs.set('city', cityFilter)
      if (search.trim()) qs.set('q', search.trim())
      return read<Paged<Person>>(prefix + 'employees?' + qs)
    },
    staleTime: 1000,
  })
  const employeeArg = tab === 'employees' && arg ? decodeSafe(arg) : ''
  const cardQuery = useQuery({
    queryKey: ['employee-card', user.login, org.id, employeeArg],
    enabled: isLarge && !!employeeArg && !leaving && !result.isError,
    queryFn: () => read<Person>(prefix + 'employees/' + encodeURIComponent(employeeArg)),
  })
  useEffect(() => {
    setOpen(false)
    setForm(undefined)
    setError('')
    setDoc(undefined)
    setStamp(undefined)
    setPowerModalId(undefined)
    window.scrollTo(0, 0)
  }, [loc.pathname])
  const prevTabRef = useRef(tab)
  const prevOrgRef = useRef(org.id)
  useEffect(() => {
    if (prevTabRef.current !== tab || prevOrgRef.current !== org.id) {
      prevTabRef.current = tab
      setTabSearch('')
    }
    if (prevOrgRef.current !== org.id) {
      prevOrgRef.current = org.id
      setSearch('')
      setOnly('all')
      setDeptFilter('')
      setCityFilter('')
      setPage(1)
      setTaskFilter('all')
      setEmpSubTab('active')
    }
  }, [tab, org.id])
  const urlQ = (tab === 'employees' ? search : tabSearch).trim()
  const urlFilter =
    tab === 'employees'
      ? only !== 'all'
        ? only
        : ''
      : tab === 'control'
        ? taskFilter !== 'all'
          ? taskFilter
          : ''
        : ''
  useEffect(() => {
    setSearchParams(
      (prev) => {
        const prevQ = prev.get('q') ?? ''
        const prevFilter = prev.get('filter') ?? ''
        if (prevQ === urlQ && prevFilter === urlFilter) return prev
        const next = new URLSearchParams(prev)
        if (urlQ) next.set('q', urlQ)
        else next.delete('q')
        if (urlFilter) next.set('filter', urlFilter)
        else next.delete('filter')
        return next
      },
      { replace: true },
    )
  }, [urlQ, urlFilter, setSearchParams])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    localStorage.setItem('theme', dark ? 'dark' : 'light')
  }, [dark])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(''), 4200)
    return () => clearTimeout(t)
  }, [notice])
  // A visible tab locks if access hasn't been confirmed within 2.5 poll intervals;
  // background tabs pause polling and revalidate immediately on return.
  useEffect(() => {
    if (leaving) return
    if (result.isError) {
      onLock()
      return
    }
    if (!result.dataUpdatedAt) return
    const deadline = result.dataUpdatedAt + 25000
    const check = () => {
      if (!document.hidden && Date.now() >= deadline) onLock()
    }
    let timer = setTimeout(check, Math.max(0, deadline - Date.now()))
    const onVisibility = () => {
      clearTimeout(timer)
      if (!document.hidden) {
        if (Date.now() >= deadline) {
          void result.refetch()
          timer = setTimeout(check, 6500)
        } else {
          timer = setTimeout(check, deadline - Date.now())
        }
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', check)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', check)
    }
  }, [leaving, result.dataUpdatedAt, result.isError, result.refetch, onLock])
  if (leaving) return <Screen>Завершаем сеанс…</Screen>
  if (result.isError) return <Lost />
  if (!result.data) return <Screen>Загружаем данные…</Screen>
  const d = result.data
  const { role, person } = org
  const signingIssue =
    d.fnsMode === 'online'
      ? ''
      : d.fnsMode === 'offline'
        ? 'Подписание временно заблокировано. Нет связи с ФНС.'
        : d.fnsMode === 'lost'
          ? 'Подписание временно заблокировано. ФНС не подтвердила статус.'
          : 'Подписание временно заблокировано. Статус ФНС неизвестен.'
  const isHr = role === 'hr',
    director = role === 'director',
    security = role === 'security',
    support = role === 'it',
    legal = role === 'legal'
  const name = (id?: string | null) =>
    [...d.employees, ...d.people].find((x) => x.id === id)?.name ?? id ?? 'Не назначен'
  const self = d.employees.find((x) => x.id === person)
  if (!self) return <Lost />
  const selected =
    tab === 'employees' && employeeArg
      ? isLarge
        ? (cardQuery.data ??
            pagedQuery.data?.items.find((x) => x.id === employeeArg) ??
            d.employees.find((x) => x.id === employeeArg))
        : d.employees.find((x) => x.id === employeeArg)
      : undefined
  const employeeLoading = tab === 'employees' && isLarge && !!employeeArg && cardQuery.isLoading && !selected
  const confirm = (f: Form) => {
    setError('')
    setForm(f)
  }
  async function send(path: string, body: object = {}, version?: number, targetOrg?: string) {
    if (busy || commands.current.signal.aborted) return false
    setBusy(true)
    if (path === 'logout') setLeaving(true)
    setError('')
    const sendPrefix = targetOrg ? 'orgs/' + targetOrg + '/' : prefix
    const tag = sendPrefix + path + JSON.stringify(body)
    const key = pending.current.get(tag) ?? crypto.randomUUID()
    pending.current.set(tag, key)
    try {
      const r = await fetch(api + (path === 'logout' ? path : sendPrefix + path), {
        method: 'POST',
        signal: AbortSignal.any([commands.current.signal, AbortSignal.timeout(15000)]),
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': user.csrf,
          'Idempotency-Key': key,
          ...(version ? { 'If-Match': String(version) } : {}),
        },
        body: JSON.stringify(body),
      })
      const val = (await r.json().catch(() => ({}))) as { message?: string; url?: string; login?: string }
      if (commands.current.signal.aborted) return false
      if (r.status < 500) pending.current.delete(tag)
      if (!r.ok) {
        if (path === 'logout') setLeaving(false)
        setError(val.message || 'Запрос отклонён')
        if (r.status === 503 && path.endsWith('/sign')) await result.refetch()
        return false
      }
      if (path === 'logout') {
        client.clear()
        if (val.url) location.replace(val.url)
        return true
      }
      setForm(undefined)
      setDoc(undefined)
      setNotice(
        path.startsWith('powers/') && path.endsWith('/revoke')
          ? 'Подпись заблокирована. Ожидается подтверждение отзыва.'
          : path.endsWith('/sign') && path.startsWith('powers/')
            ? 'Подписано. Ожидается подтверждение регистрации.'
            : (val.message ?? 'Готово') + (val.login ? ' · Логин ' + val.login : ''),
      )
      await result.refetch()
      if (!commands.current.signal.aborted && path.endsWith('/dismiss')) go('cases')
      return true
    } catch {
      if (path === 'logout') setLeaving(false)
      setError('Нет ответа. Проверьте VPN и состояние операции перед повтором.')
      return false
    } finally {
      setBusy(false)
    }
  }
  async function readAlerts(body: { ids?: number[]; all?: boolean }) {
    if (commands.current.signal.aborted) return false
    try {
      const r = await fetch(api + prefix + 'alerts/read', {
        method: 'POST',
        signal: AbortSignal.any([commands.current.signal, AbortSignal.timeout(15000)]),
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': user.csrf,
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      })
      if (!r.ok) return false
      await result.refetch()
      return true
    } catch {
      return false
    }
  }
  async function resource(id: string) {
    try {
      setDoc({
        ...(await read<{ title: string; text: string; approved?: boolean }>(prefix + 'resources/' + id)),
        resource: id,
      })
    } catch (e) {
      setError(String(e).includes('503') ? 'Офис недоступен' : 'Нет права на чтение')
    }
  }
  const home = nav[0]
  const title = (k: Tab) =>
    k === 'mandates' && !['legal', 'director', 'hr', 'security', 'audit'].includes(role)
      ? 'Заявка на МЧД'
      : tabs[k][0]
  const entry = (id: string) =>
    d.powers
      .filter((p) => p.person === id)
      .sort(
        (a, b) =>
          Number(['revoked', 'cancelled'].includes(a.status)) -
          Number(['revoked', 'cancelled'].includes(b.status)),
      )[0]
  const seals = (id: string) => d.seals.filter((s) => s.person === id)
  const activeDismissals = d.cases.filter(
    (c) =>
      !c.cancelled &&
      (c.stage === 'awaiting_director' ||
        c.stage === 'scheduled' ||
        c.stage === 'in_progress' ||
        (!c.stage && c.pending && c.correctionStatus !== 'approved')),
  )
  const employees = isLarge
    ? (pagedQuery.data?.items ?? []).filter((e) => !(isHr && e.dismissalStage))
    : d.employees.filter(
        (e) =>
          !(isHr && e.dismissalStage) &&
          (only === 'all' ||
            (only === 'suspended'
              ? e.active && e.status === 'suspended'
              : only === 'active'
                ? e.active && e.status !== 'suspended'
                : !e.active)) &&
          ([e.name, e.job, e.number].some((t) => t.toLowerCase().includes(search.trim().toLowerCase())) ||
            (!!search && e.inn === search)),
      )
  const totalEmployees = isLarge ? (pagedQuery.data?.total ?? d.employeeTotal ?? 0) : d.employees.length
  const totalPages = Math.max(1, Math.ceil(totalEmployees / pageSize))
  const columns = isLarge
    ? ['Сотрудник', 'Табельный номер', 'Город', 'Личная ЭП', 'Состояние']
    : ['Сотрудник', 'Табельный номер', 'Личная ЭП', 'МЧД', 'Печать']
  const values = (e: Person) =>
    isLarge
      ? [e.name, e.number, e.city || '—', expiry(e.cert), employeeStatusLabel(e)]
      : [
          e.name,
          e.number,
          expiry(e.cert),
          e.active ? (e.status === 'suspended' ? 'Приостановлен' : state(entry(e.id))) : 'Заблокировано',
          seals(e.id)
            .map((s) => s.id)
            .join(', ') || 'Нет',
        ]
  if (!isLarge) {
    employees.sort(
      (a, b) => sort.dir * values(a)[sort.i].localeCompare(values(b)[sort.i], 'ru', { numeric: true }),
    )
  }
  const newEmployee = () =>
    confirm({
      title: 'Принять сотрудника',
      submit: 'Создать карточку',
      path: 'employees',
      help:
        org.dataset === 'meridian'
          ? 'Работодатель — ' +
            org.title +
            '. Учётная запись и профиль VPN не создаются автоматически.'
          : 'Работодатель — ' + org.title + '. ИТ выдаст сотруднику учётные данные и профиль VPN.',
      fields: [
        ['name', 'ФИО'],
        ['number', 'Табельный номер'],
        ['job', 'Должность'],
        ['dept', 'Подразделение', 'dept'],
        ...(org.dataset === 'meridian'
          ? ([['city', 'Город работы']] as Field[])
          : ([
              ['inn', 'ИНН · 12 цифр'],
              ['snils', 'СНИЛС · 11 цифр'],
            ] as Field[])),
      ],
    })
  const newMandate = (m?: Mandate, requestedScope = 'Договоры поставки') => {
    const firstTemplate = d.mandateTemplates?.[0]
    confirm({
      title: m ? 'Исправить заявку' : 'Заявка на МЧД',
      path: m ? 'mandates/' + m.id + '/resubmit' : 'mandates',
      submit: 'Отправить на согласование',
      help: director
        ? 'Выберите сотрудника (кроме себя). По внутренним правилам (ЛНА) после проверки юристом документ поступит вам на подпись.'
        : isHr
          ? 'Выберите сотрудника. По внутренним правилам (ЛНА) заявку проверит руководитель отдела и юрист, затем подпишет директор доверителя.'
          : legal
            ? 'Выберите типовой шаблон или заполните вручную. По внутренним правилам (ЛНА) вашу заявку проверит другой юрист, затем подпишет директор.'
            : 'Выберите типовой шаблон или заполните вручную. По внутренним правилам (ЛНА) заявку проверит руководитель отдела и юрист, затем подпишет директор доверителя.',
      fields: [
        ...(!m && (director || isHr)
          ? ([['person', 'Сотрудник (на кого оформляется МЧД)', 'person', director ? '' : person]] as Field[])
          : []),
        ...(m || !d.mandateTemplates?.length ? [] : ([['template', 'Шаблон полномочий', 'template']] as Field[])),
        ['scope', scope[1], 'textarea', m?.scope ?? firstTemplate?.scope ?? requestedScope],
        ['exclusions', 'Ограничения (исключения)', 'textarea', m?.exclusions ?? firstTemplate?.exclusions ?? ''],
        ['reason', 'Для чего нужна доверенность', 'textarea', m?.reason],
        ['until', until[1], 'date', m?.until_date ?? after(firstTemplate?.days ?? 90)],
      ],
    })
  }
  const matches = (...parts: (string | null | undefined)[]) => {
    const q = tabSearch.trim().toLowerCase()
    if (!q) return true
    return parts.some((p) => (p ?? '').toLowerCase().includes(q))
  }
  const powerFull = (p: Power) =>
    renderPowerFull({ p, data: d, orgTitle: org.title, person, nav, director, busy, signingIssue, name, newMandate, confirm, send })
  const power = (p: Power) =>
    renderPower({ p, data: d, orgId: org.id, director, busy, signingIssue, name, setPowerModalId, confirm, send })
  const seal = (s: Seal) =>
    renderSeal({ s, data: d, orgId: org.id, userLogin: user.login, busy, legal, isHr, name, setStamp, confirm, send })
  const validGrant = (e: Person, resource: string) => isValidGrant(d, e, resource)
  const signing = (e: Person) => getSigning(d, e, signingIssue)
  const card = (e: Person) => (
    <EmployeeCard
      employee={e}
      data={d}
      orgTitle={org.title}
      role={role}
      person={person}
      isHr={isHr}
      nav={nav}
      signingIssue={signingIssue}
      power={power}
      seal={seal}
      confirm={confirm}
      go={go}
      setGraphEmployee={setGraphEmployee}
      setError={setError}
      setRevokePicker={setRevokePicker}
    />
  )
  const awaiting = (m: Mandate) =>
    (role === 'manager' && m.stage === 'manager' && m.person !== person) ||
    (legal && m.stage === 'legal') ||
    ((m.person === person || m.submittedBy === user.login || director || isHr) && m.stage === 'returned')
  const mandates = d.mandates
    .filter((m) => !['active', 'revoked', 'cancelled'].includes(m.status) && m.stage !== 'cancelled')
    .slice()
    .sort((a, b) => Number(awaiting(b)) - Number(awaiting(a)))
  const mandate = (m: Mandate) =>
    renderMandate({
      m,
      data: d,
      orgTitle: org.title,
      role,
      person,
      userLogin: user.login,
      director,
      isHr,
      legal,
      busy,
      name,
      go,
      send,
      confirm,
      setError,
      newMandate,
    })
  const tasks = (items: Data['tasks']) =>
    renderTasks({ items, data: d, role, director, isHr, security, name, go, confirm })
  const decisions = (r: Data['requests'][number]) =>
    renderDecisions({ r, role, person, security, busy, name, confirm, send })
  const tomsk = !!d.hasContract
  const accessOptions: Record<string, string> = {
    journal: 'Складской журнал · чтение',
    ...(tomsk ? { contract: 'Договоры поставки · подпись' } : {}),
  }
  const requestAccess = (resource?: string) =>
    confirm({
      title: 'Запросить доступ',
      path: 'requests',
      help: 'Сначала заявку проверит руководитель отдела, если он назначен. Затем её согласует директор, а доступ выдаст служба ИБ. Максимальный срок — 90 дней.',
      fields: [['resource', 'Ресурс', 'resource', resource], ['reason', 'Основание', 'textarea'], until],
      submit: 'Отправить на согласование',
    })
  const { stage } = d.shipment
  const shipment = () => renderShipment({ data: d, role, director, busy, send, confirm })
  const office = (self: Person) =>
    renderOffice({ self, data: d, role, tomsk, stage, signingIssue, validGrant, signing, resource, requestAccess })
  const dismissal = (c: Dismissal, defaultExpanded = false) =>
    renderDismissal({
      c,
      defaultExpanded,
      data: d,
      org,
      csrf: user.csrf,
      role,
      director,
      isHr,
      security,
      nav,
      busy,
      name,
      confirm,
      send,
      setAnchor,
      go,
    })
  const detail = arg ? decodeSafe(arg) : ''
  const pickedPower = d.powers.find((p) => p.id === detail)
  const pickedSeal = d.seals.find((s) => s.id === detail)
  const detailTitle =
    (tab === 'employees' && selected?.name) ||
    ((tab === 'powers' || tab === 'me') && pickedPower?.id) ||
    (tab === 'seals' && pickedSeal?.id) ||
    ''
  function groupedByPerson<T extends { id: string; person: string }>(
    items: T[],
    renderItem: (item: T) => ReactNode,
    label: (n: number) => string,
  ) {
    const groups = new Map<string, T[]>()
    for (const item of items) {
      const list = groups.get(item.person)
      if (list) list.push(item)
      else groups.set(item.person, [item])
    }
    return (
      <div className="person-groups">
        {[...groups.entries()].map(([pid, list]) => {
          const emp = d.employees.find((e) => e.id === pid)
          return (
            <section className="person-group" key={pid}>
              <div className="person-group-head">
                <span className="who">
                  <Avatar name={emp?.name || pid} />
                  <span>
                    <b>{emp?.name || name(pid)}</b>
                    <small>{[emp?.job, emp?.dept].filter(Boolean).join(' · ') || 'Сотрудник'}</small>
                  </span>
                </span>
                <span className="person-group-count">{label(list.length)}</span>
              </div>
              <div className="person-group-body">{list.map(renderItem)}</div>
            </section>
          )
        })}
      </div>
    )
  }
  function contents(self: Person) {
    switch (tab) {
      case 'assistant':
        return (
          <Assistant
            key={JSON.stringify([org.id, org.homeOrg, user.login, self.id])}
            org={org.homeOrg ?? org.id}
            csrf={user.csrf}
            d={d}
            self={self}
            confirm={confirm}
            onOpenTab={nav.includes('mandates') ? (t) => go(t as Tab) : undefined}
          />
        )
      case 'archive':
        return <Archive key={org.id} org={org.id} />
      case 'workspace':
        return (
          <Workspace
            key={(org.homeOrg ?? org.id) + user.login}
            org={org.id === 'all' && org.homeOrg ? { ...org, id: org.homeOrg } : org}
            user={user}
            data={d}
            prefix={org.id === 'all' && org.homeOrg ? 'orgs/' + org.homeOrg + '/' : prefix}
            send={send}
            busy={busy}
          />
        )
      case 'structure':
        return (
          <Organization
            key={org.id}
            data={d}
            org={org}
            confirm={confirm}
            open={
              nav.includes('employees')
                ? (id) => {
                    setAnchor(undefined)
                    go('employees', id)
                  }
                : undefined
            }
          />
        )
      case 'accounts':
        return (
          <>
            <Accounts data={d} confirm={confirm} role={role} />
            <VpnInvites org={org.id} csrf={user.csrf} />
          </>
        )
      case 'database':
        return <Database data={d} />
      case 'team': {
        const queue = d.requests.filter((r) => r.status === 'manager' && r.until_date >= after(0))
        return (
          <>
            <Team data={d} />
            <div className="hr-subpanel">
              <ManagerCareerQueue org={org.id} csrf={user.csrf} />
            </div>
            <Panel title="На согласовании">
              {queue.length ? queue.map(decisions) : <Empty>Нет заявок на доступ</Empty>}
            </Panel>
          </>
        )
      }
      case 'dashboard':
        return (
          <HrDashboard
            org={org}
            data={d}
            name={name}
            confirm={confirm}
            openEmployee={(id) => {
              setAnchor(undefined)
              go('employees', id)
            }}
            openSeal={(s) => setStamp(s)}
            newMandate={newMandate}
            goTab={(t) => go(t)}
          />
        )
      case 'employees':
        return (
          <>
            <EmployeeRegistry
              data={d}
              org={org}
              isHr={isHr}
              isLarge={isLarge}
              empSubTab={empSubTab}
              setEmpSubTab={setEmpSubTab}
              activeDismissals={activeDismissals}
              employees={employees}
              totalEmployees={totalEmployees}
              totalPages={totalPages}
              columns={columns}
              values={values}
              page={page}
              setPage={setPage}
              pageSize={pageSize}
              setPageSize={setPageSize}
              sort={sort}
              setSort={setSort}
              filter={filter}
              setFilter={setFilter}
              search={search}
              setSearch={setSearch}
              only={only}
              setOnly={setOnly}
              deptFilter={deptFilter}
              setDeptFilter={setDeptFilter}
              cityFilter={cityFilter}
              setCityFilter={setCityFilter}
              isLoading={pagedQuery.isLoading}
              confirm={confirm}
              newEmployee={newEmployee}
              dismissal={dismissal}
              setAnchor={setAnchor}
              go={go}
            />
            {!(isHr && empSubTab === 'dismissing') && (
              <>
                {(isHr || director) && (
                  <div className="hr-subpanel">
                    <HrDocumentsPanel
                      items={d.hrDocuments ?? []}
                      role={role}
                      selfId={person}
                      data={d}
                      org={org.id}
                      csrf={user.csrf}
                      onChanged={() => {
                        void result.refetch()
                      }}
                    />
                  </div>
                )}
                {isHr && (
                  <>
                    <div className="hr-subpanel">
                      <HrLeaveRequestsQueue
                        org={org.id}
                        csrf={user.csrf}
                        onChanged={() => {
                          void result.refetch()
                        }}
                      />
                    </div>
                    <div className="hr-subpanel">
                      <HrPersonalCardsQueue org={org.id} csrf={user.csrf} />
                    </div>
                    <div className="hr-subpanel">
                      <HrCareerQueue org={org.id} csrf={user.csrf} />
                    </div>
                    <div className="hr-subpanel">
                      <PdChangePanel
                        items={d.pdChanges ?? []}
                        role={role}
                        selfId={person}
                        data={d}
                        org={org.id}
                        csrf={user.csrf}
                        onChanged={() => {
                          void result.refetch()
                        }}
                      />
                    </div>
                  </>
                )}
              </>
            )}
          </>
        )
      case 'me':
        return pickedPower ? (
          <Panel>{powerFull(pickedPower)}</Panel>
        ) : (
          <>
            {card(self)}
            {!d.isLegalClientView &&
              !['director', 'hr', 'legal'].includes(role) &&
              (org.id !== 'all' || !!org.homeOrg) && (
                <div className="hr-subpanel">
                  <MyLeaveRequestsPanel
                    org={org.homeOrg ?? org.id}
                    csrf={user.csrf}
                    onChanged={() => {
                      void result.refetch()
                    }}
                  />
                </div>
              )}
            {(role === 'employee' || role === 'manager') && (
              <>
                <div className="hr-subpanel">
                  <MyAssignmentsPanel
                    org={org.homeOrg ?? org.id}
                    csrf={user.csrf}
                    role={role}
                  />
                </div>
                <div className="hr-subpanel">
                  <PersonalCardPanel
                    org={org.homeOrg ?? org.id}
                    csrf={user.csrf}
                    orgTitle={org.id === 'all' ? 'Основной работодатель' : org.title}
                  />
                </div>
                <div className="hr-subpanel">
                  <HrDocumentsPanel
                    items={d.hrDocuments ?? []}
                    role={role}
                    selfId={person}
                    data={d}
                    org={org.homeOrg ?? org.id}
                    csrf={user.csrf}
                    onChanged={() => {
                      void result.refetch()
                    }}
                  />
                </div>
                <div className="hr-subpanel">
                  <PdChangePanel
                    items={d.pdChanges ?? []}
                    role={role}
                    selfId={person}
                    data={d}
                    org={org.homeOrg ?? org.id}
                    csrf={user.csrf}
                    onChanged={() => {
                      void result.refetch()
                    }}
                  />
                </div>
              </>
            )}
          </>
        )
      case 'powers': {
        if (pickedPower) return <Panel>{powerFull(pickedPower)}</Panel>
        const filtered = d.powers.filter((p) => matches(p.id, name(p.person), p.scope, state(p)))
        return (
          <>
            <SearchBar
              value={tabSearch}
              onChange={setTabSearch}
              placeholder="Поиск по номеру МЧД, ФИО, полномочиям…"
              ariaLabel="Поиск доверенностей"
            />
            {filtered.length ? (
              groupedByPerson(filtered, power, (n) => `${n} МЧД`)
            ) : (
              <Panel>
                <Empty>{d.powers.length ? 'По запросу ничего не найдено' : 'Доверенностей нет'}</Empty>
              </Panel>
            )}
          </>
        )
      }
      case 'seals': {
        if (pickedSeal) return <Panel>{seal(pickedSeal)}</Panel>
        const filtered = d.seals.filter((s) =>
          matches(s.id, s.serial_no, s.seal_type, s.label, s.person ? name(s.person) : 'свободна'),
        )
        const groups = new Map<string, Seal[]>()
        for (const s of filtered) {
          const key = s.seal_type || s.label
          const list = groups.get(key)
          if (list) list.push(s)
          else groups.set(key, [s])
        }
        return (
          <>
            <SearchBar
              value={tabSearch}
              onChange={setTabSearch}
              placeholder="Поиск по типу, серийному номеру, ID печати или ФИО…"
              ariaLabel="Поиск печатей и штампов"
            />
            {groups.size ? (
              <div className="accordion-list">
                {[...groups.entries()].map(([typeName, list]) => {
                  const freeCount = list.filter((x) => sealCustody(x).code === 'legal').length
                  const issuedCount = list.filter((x) => sealCustody(x).code === 'issued').length
                  const returnedHrCount = list.filter((x) => sealCustody(x).code === 'returned_hr').length
                  const missingCount = list.filter((x) => sealCustody(x).code === 'missing').length
                  const lostCount = list.filter((x) => sealCustody(x).code === 'lost').length
                  const isOpen = !!tabSearch.trim() || !!expandedSealTypes[typeName]
                  return (
                    <div className={'accordion-card' + (isOpen ? ' is-open' : '')} key={typeName}>
                      <button
                        type="button"
                        className="accordion-head"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpandedSealTypes((prev) => ({ ...prev, [typeName]: !prev[typeName] }))
                        }
                      >
                        <div className="accordion-title">
                          <strong>{typeName}</strong>
                          <small>
                            {[
                              `${list.length} шт.`,
                              `В юротделе: ${freeCount}`,
                              `Выдано: ${issuedCount}`,
                              returnedHrCount ? `Ждёт юриста: ${returnedHrCount}` : null,
                              missingCount ? `Расхождение: ${missingCount}` : null,
                              lostCount ? `Утрата: ${lostCount}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </small>
                        </div>
                        <div className="accordion-meta">
                          <Badge tone={lostCount > 0 || missingCount > 0 ? 'bad' : ''}>{`${list.length} шт.`}</Badge>
                          <span className="accordion-chevron" aria-hidden="true">
                            <I icon={faChevronDown} />
                          </span>
                        </div>
                      </button>
                      {isOpen && <div className="accordion-body">{list.map(seal)}</div>}
                    </div>
                  )
                })}
              </div>
            ) : (
              <Panel>
                <Empty>{d.seals.length ? 'По запросу печатей не найдено' : 'Печатей нет'}</Empty>
              </Panel>
            )}
          </>
        )
      }
      case 'mandates': {
        const filtered = mandates.filter((m) =>
          matches(m.id, name(m.person), m.scope, m.reason, status[m.status]),
        )
        return (
          <>
            {d.isLegalClientView && (
              <Panel title="Правовое сопровождение клиента">
                <p>
                  {d.legalClient?.dept || 'Правовой отдел'} · Доступ ограничен только делами МЧД выбранного
                  доверителя. Кадровый реестр, файлы и внутренние разделы клиента закрыты.
                </p>
              </Panel>
            )}
            <SearchBar
              value={tabSearch}
              onChange={setTabSearch}
              placeholder="Поиск по номеру заявки, ФИО, полномочиям или основанию…"
              ariaLabel="Поиск заявок на МЧД"
            />
            {filtered.length ? (
              groupedByPerson(filtered, mandate, (n) => `${n} заяв.`)
            ) : (
              <Panel>
                <Empty>
                  {mandates.length
                    ? 'По запросу ничего не найдено'
                    : !['legal', 'director', 'hr', 'security', 'audit'].includes(role)
                      ? 'Вы ещё не запрашивали доверенности'
                      : 'Заявок в работе нет'}
                </Empty>
                {!mandates.length && (
                  <div className="mandates-note">
                    <span>Подтверждённые доверенности перенесены в раздел «Доверенности».</span>
                    {nav.includes('powers') && (
                      <button type="button" onClick={() => go('powers')}>
                        Перейти в «Доверенности» <I icon={faChevronRight} />
                      </button>
                    )}
                  </div>
                )}
              </Panel>
            )}
            {filtered.length > 0 && (
              <div className="mandates-note subtle">
                <span>Подтверждённые доверенности перенесены в раздел «Доверенности».</span>
                {nav.includes('powers') && (
                  <button type="button" onClick={() => go('powers')}>
                    К доверенностям <I icon={faChevronRight} />
                  </button>
                )}
              </div>
            )}
            {(legal || director) && (
              <div className="hr-subpanel">
                <AuthorityCatalogPanel
                  items={d.authorityCatalog ?? []}
                  role={role}
                  selfId={person}
                  data={d}
                  org={org.id}
                  csrf={user.csrf}
                  onChanged={() => {
                    void result.refetch()
                  }}
                />
              </div>
            )}
            {role === 'legal' && <CounterpartyNotices org={org.id} csrf={user.csrf} role={role} />}
          </>
        )
      }
      case 'sign': {
        const awaitingDirectorCases = d.cases.filter(
          (c) => !c.cancelled && !c.correctedAt && c.stage === 'awaiting_director',
        )
        return (
          <>
            <DirectorDashboard
              org={org}
              data={d}
              busy={busy}
              signingIssue={signingIssue}
              name={name}
              send={send}
              confirm={confirm}
              openPower={(id) => setPowerModalId(id)}
              newMandate={newMandate}
              goTab={(t) => go(t)}
            />
            {awaitingDirectorCases.length > 0 && (
              <div style={{ marginTop: 18 }}>
                <Panel title={`Увольнения на подтверждение · ${awaitingDirectorCases.length}`}>
                  <div className="accordion-list">
                    {awaitingDirectorCases.map((c) => dismissal(c, true))}
                  </div>
                </Panel>
              </div>
            )}
          </>
        )
      }
      case 'cases': {
        const filteredCases = d.cases.filter((c) => {
          const emp = d.employees.find((e) => e.id === c.person)
          return matches(c.id, c.order, c.reason, emp?.name, emp?.number, emp?.job)
        })
        if (director) {
          const awaitingDirectorCases = filteredCases.filter(
            (c) => !c.cancelled && c.stage === 'awaiting_director',
          )
          const inProgressCases = filteredCases.filter(
            (c) =>
              !c.cancelled &&
              c.stage !== 'awaiting_director' &&
              c.stage !== 'completed' &&
              c.stage !== 'corrected',
          )
          const archivedCases = filteredCases.filter(
            (c) => c.cancelled || c.stage === 'completed' || c.stage === 'corrected',
          )
          return (
            <>
              <SearchBar
                value={tabSearch}
                onChange={setTabSearch}
                placeholder="Поиск по ФИО, табельному номеру, № приказа…"
                ariaLabel="Поиск увольнений"
              />
              <Panel title={`Ожидают вашего подтверждения · ${awaitingDirectorCases.length}`}>
                {awaitingDirectorCases.length ? (
                  <div className="accordion-list">
                    {awaitingDirectorCases.map((c) => dismissal(c, true))}
                  </div>
                ) : (
                  <Empty>Нет заявок, ожидающих подтверждения</Empty>
                )}
              </Panel>
              <Panel title={`В процессе увольнения · ${inProgressCases.length}`}>
                {inProgressCases.length ? (
                  <div className="accordion-list">
                    {inProgressCases.map((c) => dismissal(c, true))}
                  </div>
                ) : (
                  <Empty>Нет активных увольнений</Empty>
                )}
              </Panel>
              {archivedCases.length > 0 && (
                <Panel title={`Завершённые и отменённые · ${archivedCases.length}`}>
                  <div className="accordion-list">
                    {archivedCases.map((c) => dismissal(c))}
                  </div>
                </Panel>
              )}
            </>
          )
        }
        return (
          <>
            {isHr && <Notify key={org.id} org={org.id} confirm={confirm} />}
            <SearchBar
              value={tabSearch}
              onChange={setTabSearch}
              placeholder="Поиск по ФИО, табельному номеру, № приказа…"
              ariaLabel="Поиск увольнений"
            />
            {filteredCases.length ? (
              <div className="accordion-list">{filteredCases.map((c) => dismissal(c))}</div>
            ) : (
              <Panel>
                <Empty>{d.cases.length ? 'По запросу приказов не найдено' : 'Нет приказов об увольнении'}</Empty>
              </Panel>
            )}
          </>
        )
      }
      case 'access': {
        const filtered = d.requests.filter((r) =>
          matches(
            r.id,
            name(r.person),
            r.reason,
            r.comment,
            r.resource === 'contract' ? 'Договоры поставки' : 'Складской журнал',
          ),
        )
        return (
          <>
            <SearchBar
              value={tabSearch}
              onChange={setTabSearch}
              placeholder="Поиск по ФИО, ресурсу, основанию…"
              ariaLabel="Поиск заявок на доступ"
            />
            <Panel>
              {filtered.length ? (
                filtered.map(decisions)
              ) : (
                <Empty>{d.requests.length ? 'По запросу ничего не найдено' : 'Заявок на доступ нет'}</Empty>
              )}
            </Panel>
          </>
        )
      }
      case 'office':
        return office(self)
      case 'shipment':
        return shipment()
      case 'tickets': {
        const filtered = d.tickets.filter((t) => matches(t.id, t.subject, t.kind, t.result, name(t.person)))
        return (
          <>
            <SearchBar
              value={tabSearch}
              onChange={setTabSearch}
              placeholder="Поиск по теме, тексту обращения, ФИО…"
              ariaLabel="Поиск обращений"
            />
            <Panel>
              {filtered.length ? (
                filtered.map((t) => (
                  <Item
                    key={t.id}
                    title={t.subject}
                    text={[name(t.person), t.kind, t.result].filter(Boolean).join(' · ')}
                  >
                    <Badge>{t.result ? 'Закрыта' : 'Ожидает ответа'}</Badge>
                    {support && !t.result && (
                      <button
                        onClick={() =>
                          confirm({
                            title: 'Ответить сотруднику',
                            path: 'tickets/' + t.id + '/resolve',
                            fields: [['result', 'Решение', 'textarea']],
                            submit: 'Отправить и закрыть',
                          })
                        }
                      >
                        Ответить
                      </button>
                    )}
                  </Item>
                ))
              ) : (
                <Empty>{d.tickets.length ? 'По запросу ничего не найдено' : 'Нет обращений'}</Empty>
              )}
            </Panel>
          </>
        )
      }
      case 'events':
        return security || role === 'audit' ? (
          <Audit key={org.id + '-' + user.login + '-' + role} org={org.id} />
        ) : null
      case 'devices': {
        const filteredDevices = d.devices.filter((v) => matches(v.name, v.profile, v.ip))
        return (
          <>
            {(security || role === 'sysadmin') && org.id !== 'all' && (
              <VpnInvites org={org.id} csrf={user.csrf} />
            )}
            {security && (
              <Panel title="Связь с офисами">
                {d.offices.map((o) => (
                  <Item key={o.id} title={o.city} text={o.title}>
                    <Badge>{o.online ? 'На связи' : 'Недоступен'}</Badge>
                    {org.id === o.id && (
                      <button
                        onClick={() =>
                          confirm({
                            title: o.online ? 'Отключить учебный узел?' : 'Включить учебный узел?',
                            path: 'network/toggle',
                            fields: [],
                            help: o.city,
                            submit: 'Подтвердить',
                          })
                        }
                      >
                        {o.online ? 'Отключить узел' : 'Включить узел'}
                      </button>
                    )}
                  </Item>
                ))}
              </Panel>
            )}
            <SearchBar
              value={tabSearch}
              onChange={setTabSearch}
              placeholder="Поиск по ФИО, профилю VPN или IP…"
              ariaLabel="Поиск устройств и VPN"
            />
            <Panel title="Профили VPN">
              {filteredDevices.length ? (
                filteredDevices.map((v) => (
                  <Item
                    key={v.profile}
                    title={v.name}
                    text={
                      [org.id === 'all' && v.orgCode ? v.orgCode : null, v.profile, v.ip]
                        .filter(Boolean)
                        .join(' · ')
                    }
                  >
                    <Badge>
                      {v.stale
                        ? 'Ожидает ответа'
                        : v.revoked
                          ? v.connected
                            ? 'Ожидает отключения'
                            : 'Отключён'
                          : v.connected
                            ? 'Разрешён'
                            : 'Ожидает подключения'}
                    </Badge>
                    {!v.revoked && v.profile !== user.login && (v.manageable ?? security) && (
                      <button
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
                  </Item>
                ))
              ) : (
                <Empty>По запросу профилей VPN не найдено</Empty>
              )}
            </Panel>
          </>
        )
      }
      case 'control': {
        const matchQuery = (q: string, ...parts: (string | null | undefined)[]) => {
          const s = q.trim().toLowerCase()
          if (!s) return true
          return parts.some((p) => (p ?? '').toLowerCase().includes(s))
        }
        return (
          <SecurityDashboard
            org={org}
            data={d}
            busy={busy}
            name={name}
            send={send}
            confirm={confirm}
            openPower={(id) => setPowerModalId(id)}
            openEmployee={(id) => {
              setAnchor(undefined)
              go('employees', id)
            }}
            openSeal={(s) => setStamp(s)}
            goTab={(t) => go(t)}
            goOrg={(orgId) => navigate('/' + orgId + '/' + tab)}
            renderCasesBlock={(query) => {
              const corrections = d.cases.filter((c) => {
                const emp = d.employees.find((e) => e.id === c.person)
                return (
                  c.correctionStatus === 'pending' &&
                  matchQuery(query, c.id, c.order, emp?.name, emp?.number, c.correctionNo)
                )
              })
              const matchedTaskIds = new Set<string>()
              const caseBlocks = d.cases
                .filter(
                  (c) =>
                    !c.cancelled &&
                    !c.correctedAt &&
                    (!!c.hasIssue || c.correctionStatus === 'pending'),
                )
                .map((c) => {
                  const emp = d.employees.find((e) => e.id === c.person)
                  const cTasks = d.tasks.filter(
                    (t) => t.case_id === c.id || (!t.case_id && t.person === c.person),
                  )
                  for (const t of cTasks) matchedTaskIds.add(t.id)
                  const openCount = cTasks.filter((t) => !t.closed).length
                  const isConfirmed = !!c.securityConfirmedAt
                  const hasIssue = !!c.hasIssue
                  const statusKey: 'pending' | 'ready' | 'confirmed' = isConfirmed
                    ? 'confirmed'
                    : openCount > 0 || c.pending
                      ? 'pending'
                      : hasIssue
                        ? 'ready'
                        : 'confirmed'
                  const orderNum = statusKey === 'pending' ? 0 : statusKey === 'ready' ? 1 : 2
                  const badgeText = isConfirmed
                    ? 'Подтверждено'
                    : statusKey === 'ready'
                      ? 'Выявлены проблемы — ждёт подтверждения'
                      : statusKey === 'confirmed'
                        ? 'Завершено автоматически'
                        : 'Ожидает выполнения'
                  return { c, emp, cTasks, openCount, statusKey, orderNum, badgeText }
                })
                .sort((a, b) => a.orderNum - b.orderNum)
              const orphanTasks = d.tasks.filter(
                (t) => !matchedTaskIds.has(t.id) && matchQuery(query, t.id, t.object, name(t.person)),
              )
              const counts = {
                all: caseBlocks.length,
                pending: caseBlocks.filter((x) => x.statusKey === 'pending').length,
                ready: caseBlocks.filter((x) => x.statusKey === 'ready').length,
                confirmed: caseBlocks.filter((x) => x.statusKey === 'confirmed').length,
              }
              const visibleCaseBlocks = caseBlocks.filter((b) => {
                if (taskFilter !== 'all' && b.statusKey !== taskFilter) return false
                return matchQuery(
                  query,
                  b.c.id,
                  b.c.order,
                  b.emp?.name,
                  b.emp?.number,
                  b.emp?.job,
                  ...b.cTasks.map((t) => t.object),
                )
              })
              return (
                <>
                  {corrections.length > 0 && (
                    <Panel title="Исправления увольнений (решение ИБ)">
                      <div className="accordion-list">{corrections.map((c) => dismissal(c))}</div>
                    </Panel>
                  )}
                  <Panel title="Сбои и проблемные процессы">
                    <div className="filter-pills" role="group" aria-label="Фильтр задач по статусу">
                      {(
                        [
                          ['all', `Все · ${counts.all}`],
                          ['pending', `В работе · ${counts.pending}`],
                          ['ready', `Ждут подтверждения · ${counts.ready}`],
                          ['confirmed', `Подтверждённые · ${counts.confirmed}`],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={taskFilter === key}
                          onClick={() => setTaskFilter(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {visibleCaseBlocks.length > 0 || orphanTasks.length > 0 ? (
                      <div className="accordion-list">
                        {visibleCaseBlocks.map(({ c, emp, cTasks, openCount, statusKey, badgeText }) => {
                          const isOpen = !!expandedCases[c.id] || !!query.trim()
                          const doneCount = cTasks.length - openCount
                          return (
                            <div
                              key={c.id}
                              className={
                                'accordion-card' +
                                (isOpen ? ' is-open' : '') +
                                (statusKey === 'confirmed'
                                  ? ' tone-confirmed'
                                  : statusKey === 'ready'
                                    ? ' tone-ready'
                                    : '')
                              }
                            >
                              <button
                                type="button"
                                className="accordion-head"
                                aria-expanded={isOpen}
                                onClick={() => setExpandedCases((prev) => ({ ...prev, [c.id]: !prev[c.id] }))}
                              >
                                <div className="accordion-title">
                                  <strong>{emp?.name ?? name(c.person)}</strong>
                                  <small>
                                    {[
                                      emp?.number,
                                      emp?.job,
                                      'Приказ ' + c.order,
                                      cTasks.length ? `Задачи: ${doneCount}/${cTasks.length}` : 'Без подзадач',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </small>
                                </div>
                                <div className="accordion-meta">
                                  <Badge
                                    tone={
                                      statusKey === 'confirmed'
                                        ? 'ok'
                                        : statusKey === 'ready'
                                          ? 'warn'
                                          : ''
                                    }
                                  >
                                    {badgeText}
                                  </Badge>
                                  <span className="accordion-chevron" aria-hidden="true">
                                    <I icon={faChevronDown} />
                                  </span>
                                </div>
                              </button>
                              {isOpen && (
                                <div className="accordion-body">
                                  {cTasks.length ? (
                                    <div className="detail-section">{tasks(cTasks)}</div>
                                  ) : (
                                    <small>Все подзадачи по приказу отсутствуют или закрыты.</small>
                                  )}
                                  {c.securityConfirmedAt && (
                                    <div className="status-banner ok">
                                      Подтверждено · {time(c.securityConfirmedAt)}
                                      {c.securityConfirmedBy ? ' · ' + c.securityConfirmedBy : ''}
                                    </div>
                                  )}
                                </div>
                              )}
                              {statusKey === 'ready' && c.hasIssue && (
                                <div className="accordion-footer">
                                  <small>Выявлены проблемы при увольнении — требуется подтверждение службы ИБ.</small>
                                  <button
                                    type="button"
                                    className="primary"
                                    disabled={busy}
                                    onClick={() => void send('cases/' + c.id + '/confirm-security', {})}
                                  >
                                    Подтвердить выполнение
                                  </button>
                                </div>
                              )}
                              {!isOpen && statusKey === 'confirmed' && c.securityConfirmedAt && (
                                <div className="accordion-footer">
                                  <small>
                                    Подтверждено · {time(c.securityConfirmedAt)}
                                    {c.securityConfirmedBy ? ' · ' + c.securityConfirmedBy : ''}
                                  </small>
                                </div>
                              )}
                            </div>
                          )
                        })}
                        {orphanTasks.length > 0 && taskFilter !== 'confirmed' && (
                          <div className="accordion-card is-open">
                            <div className="accordion-head">
                              <div className="accordion-title">
                                <strong>Прочие задачи (без привязки к приказу)</strong>
                                <small>{`Задач: ${orphanTasks.length}`}</small>
                              </div>
                              <Badge tone="warn">Ожидает проверки</Badge>
                            </div>
                            <div className="accordion-body">
                              <div className="detail-section">{tasks(orphanTasks)}</div>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <Empty>
                        {caseBlocks.length
                          ? 'Нет задач, подходящих под выбранный фильтр'
                          : 'Все задачи при увольнении закрыты'}
                      </Empty>
                    )}
                  </Panel>
                </>
              )
            }}
          />
        )
      }
    }
  }
  function pageActions() {
    if (tab === 'sign' && director)
      return (
        <div className="actions">
          <span className="cmd-fns-pill" title="Текущий статус шлюза ФНС">
            <span
              className={'cmd-dot ' + (d.fnsMode === 'online' ? 'ok' : 'bad')}
              aria-hidden="true"
            />
            {d.fnsMode === 'online'
              ? 'ФНС на связи'
              : d.fnsMode === 'offline'
                ? 'ФНС недоступна'
                : 'Ответ потерян'}
          </span>
          <button className="primary" onClick={() => newMandate()}>
            <I icon={faPlus} />
            Выдать МЧД сотруднику
          </button>
        </div>
      )
    if (tab === 'dashboard' && isHr)
      return (
        <div className="actions">
          <button onClick={() => newMandate()}>
            <I icon={faPlus} />
            Оформить МЧД
          </button>
          <button className="primary" onClick={() => newEmployee()}>
            <I icon={faPlus} />
            Принять сотрудника
          </button>
        </div>
      )
    if (tab === 'control' && security)
      return (
        <div className="actions">
          <button
            onClick={async () => {
              try {
                setReport(await read<{ report: Record<string, unknown>; sha256: string }>(prefix + 'security-report'))
              } catch {
                setError('Не удалось сформировать отчёт ИБ')
              }
            }}
          >
            <I icon={faFileLines} />
            Отчёт ИБ (PDF)
          </button>
          <Grafana />
        </div>
      )
    if (tab === 'mandates' && !d.isLegalClientView)
      return (
        <button className="primary" onClick={() => newMandate()}>
          <I icon={faPlus} />
          {director || isHr ? 'Оформить заявку на МЧД' : 'Подать заявку'}
        </button>
      )
    if (tab === 'access' && (nav.includes('me') || role === 'manager'))
      return (
        <button className="primary" onClick={() => requestAccess()}>
          <I icon={faPlus} />
          Запросить доступ
        </button>
      )
    if (tab === 'tickets' && !support)
      return (
        <button
          className="primary"
          onClick={() =>
            confirm({
              title: 'Обращение в поддержку',
              path: 'tickets',
              submit: 'Отправить',
              fields: [
                ['kind', 'Тема'],
                ['subject', 'Опишите проблему', 'textarea'],
              ],
            })
          }
        >
          <I icon={faPlus} />
          Новое обращение
        </button>
      )
  }
  const renderField = (field: Field) =>
    renderFormField({ field, data: d, form, director, person, accessOptions })
  function submitForm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!form) return
    const body: Record<string, unknown> = { ...form.body }
    for (const [key, value] of new FormData(e.currentTarget)) {
      const text = String(value)
        .trim()
        .replace(/[\r\n\t]+/g, ' ')
      if (key === 'template') continue
      if (key === 'parent' || key === 'manager') {
        body[key] = text || null
        continue
      }
      if (
        !text &&
        key !== 'effectiveAt' &&
        key !== 'exclusions' &&
        !(key === 'note' && form.path.endsWith('/disband')) &&
        !(key === 'until' && form.path.endsWith('/suspend'))
      ) {
        setError('Заполните все обязательные поля')
        return
      }
      if (!text) continue
      const inputEl = e.currentTarget.elements.namedItem(key)
      if (
        inputEl instanceof HTMLInputElement &&
        (inputEl.type === 'date' || inputEl.type === 'datetime-local')
      ) {
        const match = /^(\d+)-(\d{2})-(\d{2})/.exec(text)
        const year = match ? Number(match[1]) : NaN
        const parsed = new Date(text)
        if (
          !match ||
          match[1].length !== 4 ||
          !Number.isFinite(year) ||
          year < 2000 ||
          year > 2100 ||
          Number.isNaN(parsed.getTime())
        ) {
          setError('Укажите корректную дату с 4-значным годом (2000–2100)')
          return
        }
      }
      body[key] =
        key === 'quantity' ? Number(text) : key === 'effectiveAt' ? new Date(text).toISOString() : text
    }
    if (form.employee && body.confirmNumber !== form.employee.number) {
      setError('Табельный номер не совпадает. Сверьте приказ с карточкой сотрудника.')
      return
    }
    void send(form.path, body, form.version)
  }
  const showBack = !!arg || (!['dashboard', 'employees', 'sign', 'control', 'seals'].includes(tab) && tab !== home)
  const clearForm = () => {
    setForm(undefined)
    setError('')
  }
  const breadcrumb = (
    <nav aria-label="Путь" className="crumbs">
      <Link to={link(home)}>{org.title}</Link>
      <I icon={faChevronRight} />
      <Link to={link(tab)}>{title(tab)}</Link>
      {detailTitle && (
        <>
          <I icon={faChevronRight} />
          <span aria-current="page">{detailTitle}</span>
        </>
      )}
    </nav>
  )
  const warning = error && (
    <div role="alert" className="alert">
      {error}{' '}
      {stepUpNeeded && (
        <a className="button primary" href="/auth/step-up">
          Подтвердить вход
        </a>
      )}
      <button
        type="button"
        aria-label="Закрыть сообщение"
        onClick={() => {
          setError('')
          setStepUpNeeded(false)
        }}
      >
        <I icon={faXmark} />
      </button>
    </div>
  )
  const signState = signing(self)
  return (
    <div className="shell">
      <a href="#main-content" className="skip-link">
        Перейти к содержимому
      </a>
      {open && <button className="overlay" onClick={() => setOpen(false)} aria-label="Закрыть меню" />}
      <aside className={'sidebar' + (open ? ' open' : '')}>
        <Brand />
        <label className="company">
          <I icon={faBuilding} />
          <select
            aria-label="Компания"
            disabled={user.orgs.length === 1}
            value={org.id}
            onChange={(e) => navigate('/' + e.target.value + '/' + tab)}
          >
            {user.orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.access === 'security_all'
                  ? 'Все компании (холдинг)'
                  : o.access === 'legal_client'
                    ? o.title + ' · Правовое сопровождение'
                    : o.title + ' · ' + o.city}
              </option>
            ))}
          </select>
        </label>
        <nav aria-label="Разделы">
          {nav.map((key) => (
            <Link
              className={key === tab ? 'active' : ''}
              aria-current={key === tab ? 'page' : undefined}
              onClick={() => setOpen(false)}
              to={link(key)}
              key={key}
            >
              <I icon={tabs[key][1]} />
              <span>{title(key)}</span>
            </Link>
          ))}
        </nav>
        <div className="profile">
          <Avatar name={org.name} />
          <div>
            <b>{org.name}</b>
            <small>{roles[role]}</small>
          </div>
          <button title="Выйти" aria-label="Выйти" disabled={busy} onClick={() => send('logout')}>
            <I icon={faRightFromBracket} />
          </button>
        </div>
      </aside>
      <div className="content">
        <header className="topbar">
          <button className="menu" aria-label="Меню" aria-expanded={open} onClick={() => setOpen(!open)}>
            <I icon={faBars} />
          </button>
          {breadcrumb}
          <div className="actions">
            {security && user.orgs.length > 1 && (
              <select
                aria-label="Фильтр компании для ИБ"
                title="Переключить компанию без повторного входа"
                value={org.id}
                onChange={(e) => navigate('/' + e.target.value + '/' + tab)}
                style={{
                  minHeight: 36,
                  padding: '4px 10px',
                  fontSize: 13,
                  fontWeight: 700,
                  borderRadius: 10,
                  maxWidth: 230,
                }}
              >
                {user.orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.id === 'all' ? 'Все компании' : (o.code ? o.code + ' · ' : '') + o.title}
                  </option>
                ))}
              </select>
            )}
            <NotificationsBell
              alerts={d.alerts}
              showOrg={org.id === 'all'}
              onRead={readAlerts}
              onNavigate={(linkTab, linkId) => {
                const targetTab = linkTab === 'cases' && org.role === 'director' ? 'sign' : linkTab
                if (nav.includes(targetTab as Tab)) {
                  go(targetTab as Tab, linkId ?? undefined)
                }
              }}
            />
            <button
              aria-label={dark ? 'Светлая тема' : 'Тёмная тема'}
              title={dark ? 'Светлая тема' : 'Тёмная тема'}
              className="theme"
              onClick={() => {
                const next = dark ? 'light' : 'dark'
                applyThemeWithWave(next, (mode) => {
                  document.documentElement.dataset.theme = mode
                  localStorage.setItem('theme', mode)
                  setDark(mode === 'dark')
                })
              }}
            >
              <span key={dark ? 'sun' : 'moon'} className="theme-icon-pop">
                <I icon={dark ? faSun : faMoon} />
              </span>
            </button>
            {showBack && (
              <button className="back" onClick={back} aria-label="Назад">
                <I icon={faChevronLeft} />
                <span>Назад</span>
              </button>
            )}
          </div>
        </header>
        <main id="main-content" tabIndex={-1}>
        <div className="page-title">
          <h1>{detailTitle && tab !== 'employees' ? detailTitle : title(tab)}</h1>
          <div className="actions">{pageActions()}</div>
        </div>
        {!form && !doc && !(tab === 'employees' && selected) && warning}
        {arg && !detailTitle && !employeeLoading ? (
          <Panel>
            <Empty>Запись недоступна</Empty>
            <Link to={link(tab)}>Вернуться в раздел</Link>
          </Panel>
        ) : (
          <Suspense fallback={<Panel><Empty>Загрузка…</Empty></Panel>}>
            <div key={tab} className="page-enter">
              {contents(self)}
            </div>
          </Suspense>
        )}
        </main>
      </div>
      {tab === 'employees' && selected && (
        <Modal title="Карточка сотрудника" anchor={anchor} close={back}>
          <div className="tools bar modal-crumbs">
            {breadcrumb}
          </div>
          {!form && warning}
          {card(selected)}
        </Modal>
      )}
      {form && (
        <Modal title={form.title} close={clearForm}>
          <form className="stack" onSubmit={submitForm}>
            {form.help && <p>{form.help}</p>}
            {form.employee && (
              <div className="alert">
                <b>
                  {form.employee.name} · {form.employee.number}
                </b>
                <small>
                  {org.title} · {org.city}
                </small>
                <small>
                  {form.employee.dept} · {form.employee.job}
                </small>
              </div>
            )}
            {form.fields.map(renderField)}
            {warning}
            <div className="actions">
              <button type="button" onClick={clearForm}>
                Отмена
              </button>
              <button type="submit" className={form.danger ? 'danger' : 'primary'} disabled={busy}>
                {busy ? 'Отправляем…' : form.submit}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {revokePicker && (
        <Modal
          title="Отозвать полномочия"
          close={() => {
            setRevokePicker(undefined)
            setError('')
          }}
        >
          <form
            className="stack"
            onSubmit={async (ev) => {
              ev.preventDefault()
              const reason = revokePicker.comment.trim()
              if (!reason) {
                setError('Укажите причину отзыва полномочий')
                return
              }
              const target = revokePicker.powers.find((p) => p.id === revokePicker.powerId)
              if (!target) return
              const ok = await send(
                'powers/' + target.id + '/request-revoke',
                { comment: reason },
                target.version,
              )
              if (ok) setRevokePicker(undefined)
            }}
          >
            <p>Выберите действующую доверенность и укажите причину отзыва. Запрос будет отправлен директору.</p>
            <div className="alert">
              <b>
                {revokePicker.employee.name} · {revokePicker.employee.number}
              </b>
              <small>
                {revokePicker.employee.dept} · {revokePicker.employee.job}
              </small>
            </div>
            <label>
              Доверенность
              <select
                value={revokePicker.powerId}
                onChange={(ev) => setRevokePicker((prev) => (prev ? { ...prev, powerId: ev.target.value } : prev))}
                disabled={busy}
              >
                {revokePicker.powers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id} · {p.scope}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Причина отзыва
              <textarea
                value={revokePicker.comment}
                onChange={(ev) => setRevokePicker((prev) => (prev ? { ...prev, comment: ev.target.value } : prev))}
                maxLength={240}
                required
                disabled={busy}
              />
            </label>
            {warning}
            <div className="actions">
              <button
                type="button"
                onClick={() => {
                  setRevokePicker(undefined)
                  setError('')
                }}
              >
                Отмена
              </button>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? 'Отправляем…' : 'Отправить директору'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {doc && (
        <Modal
          title={doc.title}
          close={() => {
            setDoc(undefined)
            setError('')
          }}
        >
          <p>{doc.text}</p>
          <small>Учебный образец · {org.title}</small>
          {doc.resource === 'contract' &&
            (stage > 0 ? (
              <Badge>Подписан</Badge>
            ) : (
              <>
                <p>
                  {signState.ready
                    ? 'ЭП, МЧД и право подписи действуют'
                    : signingIssue ||
                      (signState.missing
                        ? 'Требуется ' + signState.missing
                        : 'Дождитесь проверки полномочий')}
                </p>
                <button
                  disabled={!signState.ready || busy}
                  className="primary"
                  onClick={() => send('resources/contract/sign')}
                >
                  Подписать договор
                </button>
              </>
            ))}
          {doc.resource === 'approval' &&
            (doc.approved || d.approvalDone ? (
              <Badge>Согласовано</Badge>
            ) : (
              <button className="primary" disabled={busy} onClick={() => send('resources/approval/approve')}>
                Согласовать заявку
              </button>
            ))}
          {warning}
        </Modal>
      )}
      {stamp && (
        <Modal
          title={'Печать ' + (stamp.serial_no || stamp.id)}
          close={() => setStamp(undefined)}
        >
          <div className="detail-dialog-section">
            <div className="stamp" role="img" aria-label={'Учебный оттиск ' + (stamp.serial_no || stamp.id)}>
              <b>{org.title}</b>
              <span>{stamp.serial_no || stamp.id}</span>
              <small>{stamp.seal_type || stamp.label}</small>
            </div>
            <div className="facts">
              <div>
                <small>Тип печати</small>
                <b>{stamp.seal_type || stamp.label}</b>
              </div>
              <div>
                <small>Серийный номер</small>
                <b>{stamp.serial_no || stamp.id}</b>
              </div>
              <div>
                <small>Идентификатор</small>
                <b>{stamp.id}</b>
              </div>
              <div>
                <small>Держатель</small>
                <b>{stamp.person ? name(stamp.person) : 'В юротделе'}</b>
              </div>
              <div>
                <small>Статус</small>
                <Badge tone={sealCustody(stamp).tone}>{sealCustody(stamp).label}</Badge>
              </div>
              {stamp.received_hr_at && (
                <div>
                  <small>Принята кадрами</small>
                  <b>{time(stamp.received_hr_at)}{stamp.received_hr_by ? ' · ' + name(stamp.received_hr_by) : ''}</b>
                </div>
              )}
              {stamp.legal_confirmed_at && (
                <div>
                  <small>Подтверждена юристом</small>
                  <b>{time(stamp.legal_confirmed_at)}{stamp.legal_confirmed_by ? ' · ' + name(stamp.legal_confirmed_by) : ''}</b>
                </div>
              )}
              {stamp.discrepancy_note && (
                <div>
                  <small>Расхождение</small>
                  <b>{stamp.discrepancy_note}</b>
                </div>
              )}
            </div>
            <small>Учебный образец · {org.city}</small>
          </div>
          <Panel title="История выдач, возвратов и актов">
            {d.acts
              .filter((a) => a.seal === stamp.id)
              .slice()
              .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
              .map((a) => (
                <Item
                  key={a.id}
                  title={a.kind + ' · ' + name(a.person)}
                  text={time(a.created) + ' · Акт ' + a.id.slice(0, 8)}
                />
              ))}
            {!d.acts.some((a) => a.seal === stamp.id) && <Empty>Нет актов по этой печати</Empty>}
          </Panel>
        </Modal>
      )}
      {powerModalId &&
        (() => {
          const modalPower = d.powers.find((p) => p.id === powerModalId)
          if (!modalPower) return null
          return (
            <Modal title={'Доверенность ' + modalPower.id} close={() => setPowerModalId(undefined)}>
              <div className="tools bar modal-crumbs">
                <nav aria-label="Путь" className="crumbs">
                  <span>{org.title}</span>
                  <I icon={faChevronRight} />
                  <span>Доверенности</span>
                  <I icon={faChevronRight} />
                  <span aria-current="page">{modalPower.id}</span>
                </nav>
              </div>
              {!form && warning}
              <Panel>{powerFull(modalPower)}</Panel>
            </Modal>
          )
        })()}
      {report && (
        <Modal title="Отчёт информационной безопасности" close={() => setReport(undefined)}>
          <div className="stack">
            <small>
              {String(report.report.org)} · {time(String(report.report.generatedAt))} · Сформировал:{' '}
              {String(report.report.generatedBy)} · Режим ФНС: {String(report.report.fnsMode)}
            </small>
            <div className="metrics">
              {Object.entries((report.report.summary as Record<string, number>) ?? {}).map(([k, v]) => {
                const labels: Record<string, string> = {
                  employeesTotal: 'Всего в штате',
                  employeesActive: 'Активных',
                  employeesSuspended: 'Приостановлены',
                  employeesFired: 'Уволены',
                  activePowers: 'Действующих МЧД',
                  waitingFns: 'Ожидают ФНС',
                  fnsIncidentsOpen: 'Открытых сбоев ФНС',
                  expiringPowers30: 'МЧД ≤ 30 дн.',
                  expiringPowers7: 'МЧД ≤ 7 дн.',
                  expiringCerts30: 'ЭП ≤ 30 дн.',
                  openTasks: 'Задач увольнения',
                  pendingNotices: 'Уведомлений ЭП',
                  criticalCounterpartiesPending: 'Критич. контрагенты (ст. 189)',
                  openRpaTasks: 'Задач RPA / API',
                  unconfirmedVpn: 'Неподтв. VPN',
                  journalTamper24h: 'Попыток правки журнала (24 ч)',
                  accessDenied24h: 'Отказов доступа (24 ч)',
                }
                return (
                  <div key={k} className="metric-card">
                    <small>{labels[k] || k}</small>
                    <b>{v}</b>
                  </div>
                )
              })}
            </div>
            <small>{String(report.report.note)}</small>
            <small className="mono">SHA-256: {report.sha256}</small>
            <div className="actions no-print">
              <button className="primary" onClick={() => window.print()}>
                Сохранить / распечатать PDF
              </button>
              <button onClick={() => setReport(undefined)}>Закрыть</button>
            </div>
          </div>
        </Modal>
      )}
      {graphEmployee && (
        <Suspense
          fallback={
            <div className="modal-skeleton" role="status" aria-live="polite">
              Загрузка…
            </div>
          }
        >
          <AuthorityGraphModal
            employee={graphEmployee}
            data={d}
            orgTitle={org.title}
            onClose={() => setGraphEmployee(undefined)}
            onOpenT8={(c) => {
              setGraphEmployee(undefined)
              setT8ModalCase(c)
            }}
          />
        </Suspense>
      )}
      {t8ModalCase &&
        (() => {
          const emp = d.employees.find((x) => x.id === t8ModalCase.person)
          if (!emp) return null
          return (
            <Suspense
              fallback={
                <div className="modal-skeleton" role="status" aria-live="polite">
                  Загрузка…
                </div>
              }
            >
              <DismissalOrderPdfModal
                dismissal={t8ModalCase}
                employee={emp}
                org={org}
                data={d}
                onClose={() => setT8ModalCase(undefined)}
              />
            </Suspense>
          )
        })()}
      {notice && (
        <div role="status" className="toast">
          {notice}
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Main />
      </BrowserRouter>
    </QueryClientProvider>
  </ErrorBoundary>,
)
