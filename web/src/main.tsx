import { Workspace } from './Workspace'
import { AuthorityCatalogPanel, HrDocumentsPanel, PdChangePanel } from './HrWorkflows'
import { PersonalCardPanel, HrPersonalCardsQueue } from './PersonalCardForm'
import { MyAssignmentsPanel, HrCareerQueue, ManagerCareerQueue } from './CareerMoves'
import { Notify } from './Notify'
import { Organization, Team, Transfer, Accounts, Database, UnitField, Grafana, VpnInvites } from './Administration'
import { Audit } from './Audit'
import { FnsStatus } from './Fns'
import { NotificationsBell } from './NotificationsBell'
import { ErrorBoundary } from './ErrorBoundary'
import { applyThemeWithWave } from './themeWave'
import React, { Fragment, Suspense, lazy, useEffect, useState, useRef, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useNavigate, useLocation, Link } from 'react-router'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import '@fontsource-variable/manrope'
import '@fontsource-variable/oswald'
import { FontAwesomeIcon as I } from '@fortawesome/react-fontawesome'
import {
  faDatabase,
  faUsersGear,
  faPeopleGroup,
  faSitemap,
  faEnvelope,
  faWandMagicSparkles,
  faKey,
  faUserGroup,
  faFileSignature,
  faStamp,
  faShieldHalved,
  faRightFromBracket,
  faMoon,
  faSun,
  faBars,
  faChevronRight,
  faChevronLeft,
  faChevronDown,
  faSort,
  faSortUp,
  faSortDown,
  faSliders,
  faPlus,
  faFolderOpen,
  faClockRotateLeft,
  faNetworkWired,
  faLaptop,
  faTruck,
  faHeadset,
  faFileLines,
  faSignature,
  faAddressBook,
  faBuilding,
  faArrowUpRightFromSquare,
  faLock,
  faXmark,
  faChartPie,
  faBoxArchive,
} from '@fortawesome/free-solid-svg-icons'
import { Avatar, Badge, Modal, Empty, Panel, Item, SearchBar } from './ui'
import {
  type User,
  type Data,
  type Power,
  type Person,
  type Mandate,
  type Seal,
  type Paged,
  roles,
  date,
  time,
  status,
  expiry,
  employeeStatusLabel,
  state,
  requisitesLabel,
  read,
  api,
  after,
} from './model'
import './style.css'
import { DismissalDetails } from './Dismissal'
import { CounterpartyNotices } from './Counterparties'
import type { Dismissal, Field, Form } from './model'

const Assistant = lazy(() => import('./Assistant').then((m) => ({ default: m.Assistant })))
const Archive = lazy(() => import('./Archive').then((m) => ({ default: m.Archive })))
const DirectorDashboard = lazy(() => import('./Dashboards').then((m) => ({ default: m.DirectorDashboard })))
const HrDashboard = lazy(() => import('./Dashboards').then((m) => ({ default: m.HrDashboard })))
const SecurityDashboard = lazy(() => import('./Dashboards').then((m) => ({ default: m.SecurityDashboard })))
const AuthorityGraphModal = lazy(() =>
  import('./AuthorityGraph').then((m) => ({ default: m.AuthorityGraphModal })),
)
const DismissalOrderPdfModal = lazy(() =>
  import('./DismissalOrderPdf').then((m) => ({ default: m.DismissalOrderPdfModal })),
)

const tabs = {
  dashboard: ['Дашборд', faChartPie],
  structure: ['Структура компании', faSitemap],
  workspace: ['Общение и файлы', faEnvelope],
  assistant: ['Н.И.К.А', faWandMagicSparkles],
  team: ['Моя команда', faPeopleGroup],
  accounts: ['Учётные записи', faUsersGear],
  database: ['База данных', faDatabase],
  employees: ['Сотрудники', faUserGroup],
  sign: ['На подпись', faSignature],
  mandates: ['Заявки на МЧД', faFileSignature],
  powers: ['Доверенности', faFileLines],
  seals: ['Печати и штампы', faStamp],
  control: ['Контроль ИБ', faShieldHalved],
  cases: ['Увольнения', faFolderOpen],
  devices: ['Устройства и VPN', faNetworkWired],
  events: ['Журнал событий', faClockRotateLeft],
  archive: ['Архив', faBoxArchive],
  access: ['Доступы', faKey],
  me: ['Мои полномочия', faAddressBook],
  office: ['Документы', faFileLines],
  shipment: ['Поставка', faTruck],
  tickets: ['Поддержка', faHeadset],
  equipment: ['Техника', faLaptop],
} as const
type Tab = keyof typeof tabs
const basic: Tab[] = ['me', 'mandates', 'access', 'office', 'tickets', 'assistant']
const navigation: Record<string, Tab[]> = {
  sysadmin: ['accounts', 'devices', 'mandates'],
  dba: ['database', 'mandates'],
  manager: ['me', 'team', 'access', 'office', 'powers', 'mandates'],
  hr: ['dashboard', 'employees', 'seals', 'cases', 'powers', 'mandates'],
  director: ['sign', 'powers', 'mandates', 'shipment'],
  security: ['control', 'me', 'access', 'devices', 'employees', 'powers', 'seals', 'cases', 'events', 'archive', 'mandates'],
  it: ['tickets', 'mandates'],
  legal: ['mandates', 'seals', 'archive'],
  employee: basic,
  warehouse: [...basic, 'shipment'],
  accountant: [...basic, 'shipment'],
  receiver: [...basic, 'shipment'],
  audit: ['events', 'powers', 'cases', 'seals', 'archive', 'mandates'],
}
const rejection: Field = ['comment', 'Причина', 'textarea']
const revisionNote: Field = ['comment', 'Что исправить', 'textarea']
const scope: Field = ['scope', 'Формулировка полномочий', 'textarea']
const until: Field = ['until', 'Действует по', 'date', after(90)]
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, networkMode: 'always', refetchOnWindowFocus: true, gcTime: 0 } },
})
function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="screen">
      <div>
        <Brand />
        {children}
      </div>
    </div>
  )
}
function SeverMark() {
  return (
    <svg
      className="sever-mark"
      viewBox="0 0 100 100"
      width="38"
      height="38"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M52 24.5 A32 32 0 1 0 75.5 60.5"
        stroke="currentColor"
        strokeWidth="11.5"
        strokeLinecap="butt"
      />
      <path
        d="M37 64 L57.5 30.5 L92 9 L66.5 45 Z"
        fill="currentColor"
      />
    </svg>
  )
}
function Brand() {
  return (
    <div className="brand">
      <SeverMark />
      <span>Север</span>
    </div>
  )
}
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
function Lost() {
  return (
    <Screen>
      <h1>Связь прервана</h1>
      <p>
        Данные скрыты. Проверьте корпоративный VPN. После восстановления связи мы проверим доступ заново. Если
        вы отправили запрос, проверьте его результат перед повтором.
      </p>
      <button className="primary" onClick={() => location.reload()}>
        Подключиться снова
      </button>
    </Screen>
  )
}
function Portal({ user, onLock }: { user: User; onLock: () => void }) {
  const commands = useRef(new AbortController())
  useEffect(() => () => commands.current.abort(), [])
  const loc = useLocation(),
    navigate = useNavigate()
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
  const [filter, setFilter] = useState(false),
    [search, setSearch] = useState(''),
    [only, setOnly] = useState('all'),
    [deptFilter, setDeptFilter] = useState(''),
    [cityFilter, setCityFilter] = useState(''),
    [page, setPage] = useState(1),
    [pageSize, setPageSize] = useState(25)
  const [sort, setSort] = useState({ i: 0, dir: 1 })
  const [stamp, setStamp] = useState<Seal>()
  const [powerModalId, setPowerModalId] = useState<string>()
  const [tabSearch, setTabSearch] = useState('')
  const [empSubTab, setEmpSubTab] = useState<'active' | 'dismissing'>('active')
  const [expandedSealTypes, setExpandedSealTypes] = useState<Record<string, boolean>>({})
  const [expandedCases, setExpandedCases] = useState<Record<string, boolean>>({})
  const [taskFilter, setTaskFilter] = useState<'all' | 'pending' | 'ready' | 'confirmed'>('all')
  const [stepUpNeeded, setStepUpNeeded] = useState(false)
  const [report, setReport] = useState<{ report: Record<string, unknown>; sha256: string }>()
  const [graphEmployee, setGraphEmployee] = useState<Person>()
  const [t8ModalCase, setT8ModalCase] = useState<Dismissal>()
  const pending = useRef(new Map<string, string>())
  const result = useQuery({
    queryKey: ['view', user.login, org.id],
    queryFn: () => read<Data>(prefix + 'dashboard'),
    refetchInterval: 1800,
    refetchIntervalInBackground: true,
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
  useEffect(() => {
    setTabSearch('')
  }, [tab, org.id])
  useEffect(() => {
    setSearch('')
    setOnly('all')
    setDeptFilter('')
    setCityFilter('')
    setPage(1)
    setTaskFilter('all')
    setEmpSubTab('active')
  }, [org.id])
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
  // A suspended background tab can resume after the last confirmed access has expired.
  useEffect(() => {
    if (leaving) return
    if (result.isError) {
      onLock()
      return
    }
    if (!result.dataUpdatedAt) return
    const deadline = result.dataUpdatedAt + 4700
    const check = () => {
      if (Date.now() >= deadline) onLock()
    }
    const timer = setTimeout(onLock, Math.max(0, deadline - Date.now()))
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [leaving, result.dataUpdatedAt, result.isError, onLock])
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
        signal: AbortSignal.any([commands.current.signal, AbortSignal.timeout(6000)]),
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': user.csrf,
          'Idempotency-Key': key,
          ...(version ? { 'If-Match': String(version) } : {}),
        },
        body: JSON.stringify(body),
      })
      const val = await r.json()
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
        location.replace(val.url)
        return true
      }
      setForm(undefined)
      setDoc(undefined)
      setNotice(
        path.startsWith('powers/') && path.endsWith('/revoke')
          ? 'Подпись заблокирована. Ожидается подтверждение отзыва.'
          : path.endsWith('/sign') && path.startsWith('powers/')
            ? 'Подписано. Ожидается подтверждение регистрации.'
            : val.message + (val.login ? ' · Логин ' + val.login : ''),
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
        signal: AbortSignal.any([commands.current.signal, AbortSignal.timeout(4000)]),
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
  function registry() {
    const depts = d.facets?.depts ?? []
    const cities = d.facets?.cities ?? []
    const extraFilterCount = [only !== 'all' ? only : '', deptFilter, cityFilter].filter(Boolean).length
    const activeBaseCount = d.employees.filter((e) => !e.dismissalStage).length
    const filteredDismissing = activeDismissals.filter((c) => {
      const emp = d.employees.find((e) => e.id === c.person)
      const q = search.trim().toLowerCase()
      if (!q) return true
      return [c.id, c.order, c.reason, emp?.name, emp?.number, emp?.job, emp?.dept].some((p) =>
        (p ?? '').toLowerCase().includes(q),
      )
    })
    return (
      <>
        <div className="bar tools">
          <span>
            {isHr && empSubTab === 'dismissing'
              ? `На увольнении: ${filteredDismissing.length} из ${activeDismissals.length} · ${org.city}`
              : isLarge
                ? `Показано ${employees.length} из ${totalEmployees} · Штаб-квартира: ${org.hq || org.city}`
                : `${employees.length} из ${isHr ? activeBaseCount : d.employees.length} · ${org.city}`}
          </span>
          <div className="actions">
            {isHr && (
              <>
                <button
                  onClick={() =>
                    confirm({
                      title: 'Новое подразделение',
                      path: 'units',
                      submit: 'Создать подразделение',
                      fields: [
                        ['name', 'Название'],
                        ['parent', 'Вышестоящее подразделение', 'parent', ''],
                        ['manager', 'Руководитель', 'manager', ''],
                      ],
                    })
                  }
                >
                  <I icon={faSitemap} />
                  Создать подразделение
                </button>
                <button className="primary" onClick={newEmployee}>
                  <I icon={faPlus} />
                  Принять сотрудника
                </button>
              </>
            )}
          </div>
        </div>
        {isHr && (
          <div className="sub-tabs" role="tablist" aria-label="Раздел сотрудников">
            <button
              type="button"
              role="tab"
              aria-selected={empSubTab === 'active'}
              className={'sub-tab' + (empSubTab === 'active' ? ' active' : '')}
              onClick={() => setEmpSubTab('active')}
            >
              Все сотрудники
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={empSubTab === 'dismissing'}
              className={'sub-tab' + (empSubTab === 'dismissing' ? ' active' : '')}
              onClick={() => setEmpSubTab('dismissing')}
            >
              На увольнении
              <span className="sub-tab-count">{activeDismissals.length}</span>
            </button>
          </div>
        )}
        <div className="search-row">
          <SearchBar
            value={search}
            onChange={(val) => {
              setSearch(val)
              setPage(1)
            }}
            placeholder={
              isHr && empSubTab === 'dismissing'
                ? 'Поиск по ФИО, табельному номеру, № приказа…'
                : org.dataset === 'meridian'
                  ? 'Поиск по ФИО, табельному номеру, должности…'
                  : 'Поиск по ФИО, табельному номеру, должности или ИНН…'
            }
            ariaLabel={isHr && empSubTab === 'dismissing' ? 'Поиск сотрудников на увольнении' : 'Поиск сотрудников'}
          />
          {!(isHr && empSubTab === 'dismissing') && (
            <button aria-expanded={filter} onClick={() => setFilter(!filter)}>
              <I icon={faSliders} />
              Фильтры{extraFilterCount ? ' · ' + extraFilterCount : ''}
            </button>
          )}
        </div>
        {isHr && empSubTab === 'dismissing' ? (
          filteredDismissing.length ? (
            <div className="accordion-list">
              {filteredDismissing.map((c) => dismissal(c, true))}
            </div>
          ) : (
            <Panel>
              <Empty>
                {activeDismissals.length ? 'По запросу приказов не найдено' : 'Нет сотрудников на увольнении'}
              </Empty>
            </Panel>
          )
        ) : (
          <>
        {filter && (
          <div className="filters">
            {isLarge && depts.length > 0 && (
              <select
                aria-label="Подразделение"
                value={deptFilter}
                onChange={(e) => {
                  setDeptFilter(e.target.value)
                  setPage(1)
                }}
              >
                <option value="">Все подразделения</option>
                {depts.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            )}
            {isLarge && cities.length > 0 && (
              <select
                aria-label="Город"
                value={cityFilter}
                onChange={(e) => {
                  setCityFilter(e.target.value)
                  setPage(1)
                }}
              >
                <option value="">Все города</option>
                {cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="Состояние"
              value={only}
              onChange={(e) => {
                setOnly(e.target.value)
                setPage(1)
              }}
            >
              <option value="all">Все статусы</option>
              <option value="active">В штате</option>
              <option value="suspended">Приостановлены</option>
              <option value="fired">Уволены</option>
            </select>
            <button
              onClick={() => {
                setSearch('')
                setOnly('all')
                setDeptFilter('')
                setCityFilter('')
                setPage(1)
              }}
            >
              Сбросить
            </button>
          </div>
        )}
        <section className="panel registry">
          <div className="grid head">
            {columns.map((col, i) => (
              <button
                key={col}
                className={sort.i === i ? 'sorted' : ''}
                aria-label={'Сортировка · ' + col}
                onClick={() => {
                  setSort({ i, dir: sort.i === i ? -sort.dir : 1 })
                  setPage(1)
                }}
              >
                {col} <I icon={sort.i === i ? (sort.dir > 0 ? faSortUp : faSortDown) : faSort} />
              </button>
            ))}
          </div>
          {isLarge && pagedQuery.isLoading && <Empty>Загружаем список…</Empty>}
          {employees.map((e) => (
            <button
              key={e.id}
              className={'grid row ' + (e.active ? '' : 'fired')}
              onClick={(event) => {
                setAnchor(event.currentTarget.querySelector('.avatar')?.getBoundingClientRect())
                go('employees', e.id)
              }}
            >
              <span className="who">
                <Avatar name={e.name} />
                <span>
                  <b>{e.name}</b>
                  <small>{e.active ? e.job : 'Вне штата'}</small>
                </span>
              </span>
              <span>{e.number}</span>
              {isLarge ? (
                <>
                  <span>{e.city || '—'}</span>
                  <span data-label="ЭП">
                    <Badge>{expiry(e.cert)}</Badge>
                  </span>
                  <span>
                    <Badge>{employeeStatusLabel(e)}</Badge>
                  </span>
                </>
              ) : (
                <>
                  <span data-label="ЭП">
                    <Badge>{expiry(e.cert)}</Badge>
                  </span>
                  <span data-label="МЧД">
                    <Badge>{values(e)[3]}</Badge>
                  </span>
                  <span>{values(e)[4]}</span>
                </>
              )}
              <I icon={faChevronRight} />
            </button>
          ))}
          {!(isLarge && pagedQuery.isLoading) && !employees.length && (
            <Empty>По заданным условиям сотрудников нет</Empty>
          )}
        </section>
        {isLarge && (
          <div className="bar tools">
            <span>
              Страница {page} из {totalPages} · Всего {totalEmployees}
            </span>
            <div className="actions">
              <select
                aria-label="Записей на странице"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value))
                  setPage(1)
                }}
              >
                <option value={25}>25 на странице</option>
                <option value={50}>50 на странице</option>
                <option value={100}>100 на странице</option>
              </select>
              <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Назад
              </button>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Далее
              </button>
            </div>
          </div>
        )}
          </>
        )}
      </>
    )
  }
  function powerDetails(p: Power | Mandate, request?: Mandate) {
    const fullHolder = d.employees.find((e) => e.id === p.person)
    const holder = fullHolder ?? d.people.find((e) => e.id === p.person)
    const isDocument = 'version' in p
    const hasSubmitter = !!(
      request &&
      (request.submittedRole || request.submittedBy || request.submittedByName)
    )
    const submitterRoleLabel = request?.submittedRole
      ? (roles[request.submittedRole] ?? request.submittedRole)
      : ''
    const submitterName = request?.submittedByName || request?.submittedBy || ''
    const isSelfSubmit = !!(
      request &&
      request.submittedByName &&
      request.submittedByName === name(request.person)
    )
    return (
      <>
        <Item
          title={name(p.person)}
          text={[holder?.job, holder?.dept, fullHolder?.number ? 'Таб. № ' + fullHolder.number : null]
            .filter(Boolean)
            .join(' · ')}
        >
          {request?.submittedRole && (
            <Badge tone="neutral">{`Подал: ${submitterRoleLabel}`}</Badge>
          )}
          <Badge>{isDocument ? state(p) : (status[p.status] ?? 'На проверке')}</Badge>
        </Item>
        <div className="facts">
          <div>
            <small>Компания</small>
            <b>{org.title}</b>
          </div>
          {fullHolder?.number && (
            <div>
              <small>Табельный номер</small>
              <b>{fullHolder.number}</b>
            </div>
          )}
          <div>
            <small>Срок личной ЭП</small>
            <b>{fullHolder?.cert ? `${date(fullHolder.cert)} · ${expiry(fullHolder.cert)}` : 'Не указан'}</b>
          </div>
          <div>
            <small>Действует по</small>
            <b>{date(p.until_date)}</b>
          </div>
          {isDocument ? (
            <div>
              <small>Номер доверенности</small>
              <b>{p.id}</b>
            </div>
          ) : (
            <div>
              <small>Дата заявки</small>
              <b>{date(p.created)}</b>
            </div>
          )}
          {hasSubmitter && (
            <div>
              <small>Подал заявку</small>
              <b>
                {[submitterRoleLabel, submitterName].filter(Boolean).join(' · ')}
                {isSelfSubmit ? ' (сам сотрудник)' : ''}
              </b>
            </div>
          )}
          {isDocument && p.receipt && (
            <div>
              <small>Квитанция ФНС</small>
              <b>{p.receipt}</b>
            </div>
          )}
        </div>
        <div>
          <small>Полномочия</small>
          <p>
            <b>{p.scope}</b>
          </p>
        </div>
        {request && (
          <div>
            <small>Основание</small>
            <p>{request.reason}</p>
          </div>
        )}
        {request?.exclusions && (
          <div>
            <small>Ограничения</small>
            <p>{request.exclusions}</p>
          </div>
        )}
        {request?.counsel_dept && (
          <div>
            <small>Правовой отдел</small>
            <p>{request.counsel_dept}</p>
          </div>
        )}
      </>
    )
  }
  function powerStepper(powerStatus: string) {
    const index = (
      {
        manager: 0,
        legal: 1,
        draft: 2,
        registering: 3,
        active: 4,
        revoking: 3,
        revoked: 4,
      } as Record<string, number>
    )[powerStatus]
    if (index == null) return null
    return (
      <ol className="steps" aria-label="Статус прохождения доверенности">
        {['Руководитель', 'Юрист', 'Директор', 'ФНС'].map((step, i) => (
          <Fragment key={step}>
            {i > 0 && (
              <li className={'step-arrow' + (index >= i ? ' done' : '')} aria-hidden="true">
                →
              </li>
            )}
            <li
              className={'step-pill ' + (index > i ? 'done' : i === index ? 'current' : 'waiting')}
              aria-current={index === i ? 'step' : undefined}
            >
              <span className="step-dot" aria-hidden="true">
                {index > i ? '✓' : i + 1}
              </span>
              {step}
            </li>
          </Fragment>
        ))}
      </ol>
    )
  }
  function powerActions(p: Power, blocked: boolean) {
    const needsNew =
      p.person === person &&
      p.status === 'revoked' &&
      nav.includes('me') &&
      !d.powers.some(
        (x) =>
          x.person === person &&
          x.scope === p.scope &&
          x.id !== p.id &&
          !['revoked', 'cancelled'].includes(x.status) &&
          x.until_date >= after(0),
      ) &&
      !d.mandates.some(
        (x) => x.person === person && x.scope === p.scope && ['manager', 'legal', 'returned'].includes(x.stage),
      )
    const path = 'powers/' + p.id + '/'
    return (
      <div className="actions">
        {needsNew && (
          <button className="primary" onClick={() => newMandate(undefined, p.scope)}>
            Подать новую заявку
          </button>
        )}
        {director && p.status === 'draft' && !blocked && (
          <>
            <button
              onClick={() =>
                confirm({
                  title: 'Вернуть доверенность на доработку',
                  help: name(p.person) + ' · ' + org.title + ' · ' + p.scope,
                  path: path + 'reject',
                  fields: [revisionNote],
                  submit: 'Вернуть сотруднику',
                  version: p.version,
                })
              }
            >
              Вернуть на доработку
            </button>
            <button
              disabled={busy || !!signingIssue}
              className="primary"
              onClick={() => send(path + 'sign', {}, p.version)}
            >
              Подписать
            </button>
          </>
        )}
        {director && p.status === 'active' && (
          <button
            className="danger"
            onClick={() =>
              confirm({
                title: 'Отозвать ' + p.id + '?',
                submit: 'Подтвердить отзыв',
                path: path + 'revoke',
                fields: [],
                version: p.version,
                danger: true,
                help: 'Подпись по этой доверенности заблокируется сразу. Для завершения отзыва нужно подтверждение ФНС.',
              })
            }
          >
            Отозвать
          </button>
        )}
      </div>
    )
  }
  function powerFull(p: Power) {
    const blocked = d.employees.find((e) => e.id === p.person)?.active === false
    const request = d.mandates.find((m) => m.power === p.id)
    return (
      <div key={p.id} className="block">
        {powerDetails(p, request)}
        {blocked && <Badge>Заблокировано</Badge>}
        {powerStepper(p.status)}
        {p.status === 'revoked' && p.person === person && (
          <p>
            Доверенность отозвана. Чтобы снова получить эти полномочия, подайте новую заявку. Юрист проверит
            её заново и передаст новый документ директору на подпись.
          </p>
        )}
        {p.status === 'cancelled' && p.receipt && (
          <p>
            <b>Что исправить</b> · {p.receipt}
          </p>
        )}
        <FnsStatus power={p} />
        {director && p.status === 'draft' && signingIssue && (
          <p className="alert" role="status">
            {signingIssue}
          </p>
        )}
        {powerActions(p, blocked)}
      </div>
    )
  }
  function power(p: Power) {
    const blocked = d.employees.find((e) => e.id === p.person)?.active === false
    const path = 'powers/' + p.id + '/'
    return (
      <div key={p.id} className="power-row">
        <button type="button" className="power-row-main" onClick={() => setPowerModalId(p.id)}>
          <div className="power-row-title">
            <strong>{p.id}</strong>
            {org.id === 'all' && p.orgCode && <Badge tone="">{p.orgCode}</Badge>}
            <span className="power-row-name">{name(p.person)}</span>
          </div>
          <small className="power-row-scope">{p.scope}</small>
        </button>
        <div className="power-compact-actions">
          <Badge>{blocked ? 'Заблокировано' : state(p)}</Badge>
          <button type="button" onClick={() => setPowerModalId(p.id)}>
            Подробнее
          </button>
          {director && p.status === 'draft' && !blocked && (
            <button
              type="button"
              className="primary"
              disabled={busy || !!signingIssue}
              onClick={() => void send(path + 'sign', {}, p.version)}
            >
              Подписать
            </button>
          )}
          {director && p.status === 'active' && (
            <button
              type="button"
              className="danger"
              onClick={() =>
                confirm({
                  title: 'Отозвать ' + p.id + '?',
                  submit: 'Подтвердить отзыв',
                  path: path + 'revoke',
                  fields: [],
                  version: p.version,
                  danger: true,
                  help: 'Подпись по этой доверенности заблокируется сразу. Для завершения отзыва нужно подтверждение ФНС.',
                })
              }
            >
              Отозвать
            </button>
          )}
        </div>
      </div>
    )
  }
  function sealCustody(s: Seal): { code: string; label: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' } {
    if (s.lost || s.custody_status === 'lost') return { code: 'lost', label: 'Утрата', tone: 'bad' }
    if (s.custody_status === 'missing') return { code: 'missing', label: 'Расхождение', tone: 'bad' }
    if (s.custody_status === 'returned_hr')
      return { code: 'returned_hr', label: 'Принята кадрами — ждёт юриста', tone: 'warn' }
    if (s.custody_status === 'issued' || s.person) return { code: 'issued', label: 'Выдана', tone: 'warn' }
    return { code: 'legal', label: 'В юротделе', tone: 'ok' }
  }
  function seal(s: Seal) {
    const blocked = !!s.person && !d.employees.find((e) => e.id === s.person)?.active
    const custody = sealCustody(s)
    const path = 'seals/' + s.id + '/'
    const sealTitle = s.serial_no ? `${s.serial_no} · ${s.id}` : s.id
    const locationText =
      custody.code === 'returned_hr'
        ? 'Принята кадрами — ожидает подтверждения юротделом'
        : custody.code === 'legal'
          ? 'В юротделе'
          : s.person
            ? 'У сотрудника: ' + name(s.person)
            : 'Без держателя'
    return (
      <div key={s.id} className="seal-row">
        <button type="button" className="seal-row-main" onClick={() => setStamp(s)}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong>{sealTitle}</strong>
            {org.id === 'all' && s.orgCode && <Badge tone="">{s.orgCode}</Badge>}
          </div>
          <small>
            {[locationText, s.label, s.requested_by ? 'Запросил: ' + name(s.requested_by) : null]
              .filter(Boolean)
              .join(' · ')}
          </small>
          {s.discrepancy_note && (
            <small className="seal-discrepancy">Расхождение: {s.discrepancy_note}</small>
          )}
        </button>
        <div className="actions">
          <Badge tone={blocked && custody.code === 'issued' ? 'bad' : custody.tone}>
            {blocked && custody.code === 'issued' ? 'Заблокировано' : custody.label}
          </Badge>
          <button type="button" onClick={() => setStamp(s)}>
            Оттиск и история
          </button>
          {custody.code === 'legal' && !s.person && !s.lost && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void send(path + 'request', {})}
            >
              Запросить печать
            </button>
          )}
          {legal && custody.code === 'returned_hr' && (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void send(path + 'legal-confirm', {})}
            >
              Подтвердить получение
            </button>
          )}
          {isHr &&
            (s.person ? (
              <>
                {custody.code !== 'returned_hr' && (
                  <button
                    onClick={() =>
                      confirm({
                        title: 'Принять ' + sealTitle,
                        submit: 'Зарегистрировать акт',
                        path: path + 'receive',
                        fields: [],
                        help: 'Сверьте номер и оттиск. Подтвердите, что печать вернули в отдел кадров (далее её подтверждает юротдел).',
                      })
                    }
                  >
                    Принять
                  </button>
                )}
                <button
                  className="danger"
                  onClick={() =>
                    confirm({
                      title: 'Зафиксировать расхождение · ' + sealTitle,
                      submit: 'Зафиксировать',
                      path: path + 'discrepancy',
                      fields: [['comment', 'Описание расхождения', 'textarea']],
                      danger: true,
                      help: 'Опишите выявленное расхождение при приёмке или проверке печати.',
                    })
                  }
                >
                  Зафиксировать расхождение
                </button>
                {!s.lost && (
                  <button
                    className="danger"
                    onClick={() =>
                      confirm({
                        title: 'Зафиксировать утрату?',
                        submit: 'Подтвердить',
                        path: path + 'lost',
                        fields: [],
                        danger: true,
                      })
                    }
                  >
                    Утрата
                  </button>
                )}
              </>
            ) : custody.code === 'legal' && !s.lost ? (
              <button
                onClick={() =>
                  confirm({
                    title: 'Выдать ' + sealTitle,
                    submit: 'Выдать',
                    path: path + 'assign',
                    fields: [['person', 'Сотрудник', 'person']],
                  })
                }
              >
                Выдать
              </button>
            ) : null)}
        </div>
      </div>
    )
  }
  function card(e: Person) {
    return (
      <>
        <Panel>
          <div className="who hero">
            <Avatar name={e.name} />
            <div>
              <h2>{e.name}</h2>
              <small>
                {e.job} · {e.dept}
              </small>
            </div>
            <Badge>{employeeStatusLabel(e)}</Badge>
          </div>
          {e.status === 'suspended' && (
            <div className="alert">
              <b>Временная приостановка</b>
              {e.leaveReason ? ' · ' + e.leaveReason : ''}
              {e.leaveUntil ? ' · ориентировочно до ' + date(e.leaveUntil) : ''}
              . Право подписи и доступ в портал заморожены, личный сертификат ЭП не отзывается.
            </div>
          )}
          <div className="facts">
            {[
              ['Компания', org.title],
              ['Табельный номер', e.number],
              ...(e.city ? [['Город работы', e.city]] : []),
              ...(e.managerName
                ? [['Руководитель', [e.managerName, e.managerNumber].filter(Boolean).join(' · ')]]
                : []),
              ['ИНН', requisitesLabel(e, 'inn')],
              ['СНИЛС', requisitesLabel(e, 'snils')],
            ].map(([k, v]) => (
              <div key={k}>
                <small>{k}</small>
                <b>{v}</b>
              </div>
            ))}
          </div>
          <Item
            title="Личная электронная подпись"
            text={e.cert ? 'Сертификат действует по ' + date(e.cert) : 'Сертификат не внесён'}
          >
            <Badge>{expiry(e.cert)}</Badge>
          </Item>
        </Panel>
        {e.id === person && (
          <Panel title="Контакты для уведомлений">
            <div className="facts">
              <div>
                <small>Личная почта (email)</small>
                <b>{d.myContact?.email || 'Не указана'}</b>
              </div>
              <div>
                <small>Телефон</small>
                <b>{d.myContact?.phone || 'Не указан'}</b>
              </div>
            </div>
            <div className="actions">
              {d.myContact?.verifiedAt && (
                <Badge tone="ok">{'Подтверждено · ' + date(d.myContact.verifiedAt)}</Badge>
              )}
              <button
                onClick={() =>
                  confirm({
                    title: d.myContact?.email || d.myContact?.phone ? 'Изменить контакты' : 'Добавить контакты',
                    help: 'Контакты используются для уведомлений о личной электронной подписи и изменениях статуса.',
                    path: 'me/contact',
                    submit: 'Сохранить контакты',
                    fields: [
                      ['email', 'Личная почта (email)', 'email', d.myContact?.email ?? ''],
                      ['phone', 'Телефон', 'tel', d.myContact?.phone ?? ''],
                    ],
                  })
                }
              >
                {d.myContact?.email || d.myContact?.phone ? 'Изменить контакты' : 'Добавить контакты'}
              </button>
            </div>
          </Panel>
        )}
        {e.active && d.cases.some((c) => c.person === e.id && c.correctionStatus === 'approved') && (
          <Panel title="Кадровая запись исправлена">
            <p>
              При исправлении восстановлена базовая роль сотрудника. Для доступа к рабочим системам требуется
              отдельное согласование. Отозванные ключи VPN и доверенности не действуют.
            </p>
            {e.id === person && nav.includes('access') && (
              <div className="actions">
                <button onClick={() => go('access')}>Перейти к доступам</button>
              </div>
            )}
          </Panel>
        )}
        {rights(e)}
        <Panel title="Машиночитаемые доверенности">
          {d.powers.some((p) => p.person === e.id) ? (
            <div className="accordion-list">{d.powers.filter((p) => p.person === e.id).map(power)}</div>
          ) : (
            <Empty>Доверенностей нет</Empty>
          )}
        </Panel>
        {(seals(e.id).length > 0 || ['hr', 'security', 'audit'].includes(role)) && (
          <Panel title="Печати и штампы">
            {seals(e.id).map(seal)}
            {!seals(e.id).length && <Empty>Нет закреплённых печатей</Empty>}
          </Panel>
        )}
        {isHr && e.dismissalStage && (
          <div className="status-banner warn">
            {e.dismissalStage === 'awaiting_director'
              ? 'Заявка на увольнение отправлена директору и ожидает подтверждения.'
              : e.dismissalStage === 'scheduled'
                ? 'Увольнение запланировано по приказу.'
                : 'Сотрудник находится в процессе увольнения.'}
          </div>
        )}
        {isHr && e.active && !e.fired && !e.dismissalStage && e.id !== person && (
          <div className="actions">
            {e.status === 'suspended' ? (
              <button
                className="primary"
                onClick={() =>
                  confirm({
                    title: 'Вернуть сотрудника в штат',
                    employee: e,
                    help: 'Сотрудник вернётся в активный штат. Ранее снятое право подписи автоматически не восстанавливается.',
                    submit: 'Вернуть в штат',
                    fields: [],
                    path: 'employees/' + e.id + '/resume',
                  })
                }
              >
                Вернуть в штат
              </button>
            ) : (
              <>
                <Transfer data={d} employee={e} confirm={confirm} />
                <button
                  onClick={() =>
                    confirm({
                      title: 'Приостановить (декрет / отпуск)',
                      employee: e,
                      help: 'Временно заморозит доступ в портал и право подписи без увольнения и без отзыва личной ЭП.',
                      submit: 'Приостановить доступ',
                      fields: [
                        ['confirmNumber', 'Введите табельный номер сотрудника'],
                        ['reason', 'Причина (например, декретный отпуск)', 'textarea'],
                        ['until', 'Ориентировочно до даты (необязательно)', 'date'],
                      ],
                      path: 'employees/' + e.id + '/suspend',
                    })
                  }
                >
                  Приостановить
                </button>
              </>
            )}
            <button
              className="danger"
              onClick={() =>
                confirm({
                  title: 'Уволить сотрудника',
                  employee: e,
                  help: 'Сверьте сотрудника с приказом. В момент увольнения закроются корпоративные доступы и использование печатей. Личный сертификат останется действующим.',
                  submit: 'Подтвердить увольнение',
                  fields: [
                    ['confirmNumber', 'Введите табельный номер из приказа'],
                    ['orderNo', 'Номер приказа'],
                    ['reasonCode', 'Основание'],
                    ['effectiveAt', 'Время увольнения · оставьте пустым для немедленного', 'datetime-local'],
                  ],
                  path: 'employments/' + e.id + '/dismiss',
                  danger: true,
                  version: e.version,
                })
              }
            >
              Уволить сотрудника
            </button>
          </div>
        )}
      </>
    )
  }
  function validGrant(e: Person, resource: string) {
    return d.requests.some(
      (r) =>
        r.person === e.id && r.resource === resource && r.status === 'granted' && r.until_date >= after(0),
    )
  }
  function signing(e: Person) {
    const canSign = e.active && e.canSign
    const hasCert = !!e.cert && e.cert >= after(0)
    const hasPower = d.powers.some(
      (p) =>
        p.person === e.id &&
        p.status === 'active' &&
        p.scope === 'Договоры поставки' &&
        p.until_date >= after(0),
    )
    const missing = [
      !canSign && 'право подписи',
      !hasCert && 'действующая ЭП',
      !hasPower && 'МЧД на договоры поставки',
    ]
      .filter(Boolean)
      .join(', ')
    return { canSign, hasCert, hasPower, missing, ready: !signingIssue && e.readyToSign === true }
  }
  function rights(e: Person) {
    const { canSign, ready, missing } = signing(e)
    return (
      <Panel
        title={
          <div className="bar" style={{ width: '100%', gap: 10 }}>
            <span>Полномочия в документообороте</span>
            <button
              type="button"
              className="primary"
              style={{ minHeight: 34, padding: '4px 12px', fontSize: 13 }}
              onClick={() => setGraphEmployee(e)}
            >
              Интерактивный граф
            </button>
          </div>
        }
      >
        <Item title="Право подписи в системе" text="Договоры поставки">
          <Badge>{canSign ? 'Выдано' : 'Нет'}</Badge>
        </Item>
        <Item
          title="Подписание договора"
          text={
            !e.active
              ? 'Сотрудник уволен'
              : ready
                ? 'ЭП, МЧД и право подписи действуют'
                : signingIssue || (missing ? 'Требуется ' + missing : 'Дождитесь проверки полномочий')
          }
        >
          <Badge>{!e.active ? 'Заблокировано' : ready ? 'Разрешено' : 'Недоступно'}</Badge>
        </Item>
        <Item title="Согласование документов" text="Заявка на закупку">
          <Badge>{!e.active ? 'Заблокировано' : e.canApprove ? 'Разрешено' : 'Нет'}</Badge>
        </Item>
      </Panel>
    )
  }
  const awaiting = (m: Mandate) =>
    (role === 'manager' && m.stage === 'manager' && m.person !== person) ||
    (legal && m.stage === 'legal') ||
    ((m.person === person || m.submittedBy === user.login || director || isHr) && m.stage === 'returned')
  const mandates = d.mandates
    .filter((m) => !['active', 'revoked', 'cancelled'].includes(m.status) && m.stage !== 'cancelled')
    .slice()
    .sort((a, b) => Number(awaiting(b)) - Number(awaiting(a)))
  function mandate(m: Mandate) {
    const path = 'mandates/' + m.id + '/'
    const body = { revision: m.revision }
    const power = d.powers.find((p) => p.id === m.power)
    const hi = m.holderInfo
    return (
      <div className="block" key={m.id}>
        {powerDetails(m, m)}
        {hi && (
          <div className="holder-card">
            <div className="bar">
              <strong>Карточка держателя МЧД</strong>
              <button type="button" onClick={() => go('workspace')}>
                Связаться с сотрудником
              </button>
            </div>
            <div className="facts">
              {hi.name && (
                <div>
                  <small>ФИО</small>
                  <b>{hi.name}</b>
                </div>
              )}
              {hi.orgTitle && (
                <div>
                  <small>Юрлицо</small>
                  <b>{hi.orgTitle}</b>
                </div>
              )}
              {hi.job && (
                <div>
                  <small>Должность</small>
                  <b>{hi.job}</b>
                </div>
              )}
              {hi.dept && (
                <div>
                  <small>Отдел</small>
                  <b>{hi.dept}</b>
                </div>
              )}
              <div>
                <small>Непосредственный руководитель</small>
                <b>{hi.managerName || 'Не назначен'}</b>
              </div>
              <div>
                <small>Рабочие контакты</small>
                <b>{[hi.workEmail, hi.workPhone].filter(Boolean).join(' · ') || 'Не указаны'}</b>
              </div>
              <div>
                <small>МЧД (действ. / отозв.)</small>
                <b>
                  {hi.activePowersCount ?? 0} / {hi.revokedPowersCount ?? 0}
                </b>
              </div>
              <div>
                <small>Срок ЭП</small>
                <b>{hi.certUntil ? date(hi.certUntil) : 'Не указан'}</b>
              </div>
            </div>
          </div>
        )}
        {powerStepper(m.stage === 'manager' ? 'manager' : m.status)}
        {power && <FnsStatus power={power} />}
        {m.managerNote && (
          <p>
            <b>Примечание руководителя</b> · {m.managerNote}
          </p>
        )}
        {m.managerComment && (
          <p>
            <b>Комментарий руководителя</b> · {m.managerComment}
          </p>
        )}
        {role === 'manager' && m.stage === 'manager' && m.person !== person && (
          <form
            key={m.id + '-mgr-' + m.revision}
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const managerNote = String(new FormData(e.currentTarget).get('managerNote') ?? '')
                .trim()
                .replace(/[\r\n\t]+/g, ' ')
              void send(path + 'manager-approve', {
                ...body,
                ...(managerNote ? { managerNote } : {}),
              })
            }}
          >
            <label>
              Обоснование / доп. функция (необязательно)
              <textarea
                name="managerNote"
                maxLength={240}
                defaultValue={m.managerNote ?? ''}
                placeholder="Укажите основание, если полномочия выходят за типовую должность"
              />
            </label>
            <div className="actions">
              <button
                type="button"
                className="danger"
                onClick={() =>
                  confirm({
                    title: 'Отклонить заявку на МЧД',
                    help: name(m.person) + ' · ' + org.title + ' · ' + m.scope,
                    submit: 'Отклонить',
                    path: path + 'manager-reject',
                    fields: [['comment', 'Причина отклонения', 'textarea']],
                    body,
                    danger: true,
                  })
                }
              >
                Отклонить
              </button>
              <button type="submit" className="primary" disabled={busy}>
                Согласовать
              </button>
            </div>
          </form>
        )}
        {legal && m.stage === 'legal' && m.person === person && (
          <p className="alert" role="status">
            Это ваша собственная заявка на МЧД — по внутренним правилам (ЛНА) её должен проверить и согласовать другой юрист.
          </p>
        )}
        {legal && m.stage === 'legal' && m.person !== person && (
          <form
            key={m.id + '-' + m.revision}
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const scope = String(new FormData(e.currentTarget).get('scope') ?? '')
                .trim()
                .replace(/[\r\n\t]+/g, ' ')
              if (!scope) {
                setError('Проверьте формулировку полномочий')
                return
              }
              void send(path + 'approve', { ...body, scope })
            }}
          >
            <label>
              Согласованная формулировка
              <textarea name="scope" required maxLength={240} defaultValue={m.scope} />
            </label>
            <div className="actions">
              <button
                type="button"
                className="danger"
                onClick={() =>
                  confirm({
                    title: 'Отказать в заявке на МЧД',
                    help: name(m.person) + ' · ' + org.title + ' · ' + m.scope,
                    submit: 'Отказать',
                    path: path + 'reject',
                    fields: [['comment', 'Причина отказа', 'textarea']],
                    body,
                    danger: true,
                  })
                }
              >
                Отказать
              </button>
              <button
                type="button"
                onClick={() =>
                  confirm({
                    title: 'Вернуть на доработку',
                    help: name(m.person) + ' · ' + org.title + ' · ' + m.scope,
                    submit: 'Вернуть сотруднику',
                    path: path + 'return',
                    fields: [revisionNote],
                    body,
                  })
                }
              >
                Вернуть на доработку
              </button>
              <button type="submit" className="primary" disabled={busy}>
                Одобрить и передать на подпись
              </button>
            </div>
          </form>
        )}
        {m.note && ['returned', 'cancelled'].includes(m.status) && (
          <p>
            <b>{m.status === 'returned' ? 'Что исправить' : 'Причина'}</b> · {m.note}
          </p>
        )}
        <div className="actions">
          {(m.person === person || m.submittedBy === user.login || director || isHr) &&
            m.stage === 'returned' && (
              <button className="primary" onClick={() => newMandate(m)}>
                Исправить заявку
              </button>
            )}
          {(m.person === person || m.submittedBy === user.login) &&
            ['manager', 'legal', 'returned'].includes(m.stage) &&
            !m.power && (
              <button
                type="button"
                className="danger"
                onClick={() =>
                  confirm({
                    title: 'Отозвать заявку на МЧД',
                    help:
                      name(m.person) +
                      ' · ' +
                      org.title +
                      ' · ' +
                      m.scope +
                      '. Заявка будет отменена и снята с рассмотрения.',
                    submit: 'Отозвать заявку',
                    path: path + 'withdraw',
                    fields: [],
                    danger: true,
                  })
                }
              >
                Отозвать заявку
              </button>
            )}
          {m.power && (director || m.person === person) && (
            <button onClick={() => go(director ? 'powers' : 'me', m.power!)}>
              {m.power} <I icon={faChevronRight} />
            </button>
          )}
        </div>
      </div>
    )
  }
  function tasks(items: Data['tasks']) {
    return items.map((t) => {
      const p = t.kind === 'revoke' ? d.powers.find((a) => a.id === t.object) : null
      const s = t.kind === 'receive' ? d.seals.find((a) => a.id === t.object) : null
      const label =
        t.kind === 'revoke'
          ? 'Отозвать МЧД'
          : t.kind === 'receive'
            ? 'Принять печать'
            : t.kind === 'notify_counterparty'
              ? 'Уведомить контрагентов (ст. 189 ГК)'
              : t.kind === 'revoke_automation'
                ? 'Отключить RPA / API-ключи'
                : 'Принять технику'
      const owner =
        p
          ? 'Директор'
          : s
            ? 'Отдел кадров'
            : t.kind === 'notify_counterparty'
              ? 'Юристы'
              : t.kind === 'revoke_automation'
                ? 'ИТ / ИБ'
                : 'Поддержка'
      return (
        <Item
          key={t.id}
          title={label + ' · ' + t.object}
          text={name(t.person) + ' · ' + owner + (t.closed ? ' · ' + time(t.closed) : '')}
        >
          <Badge>
            {t.closed ? 'Закрыта' : p?.status === 'revoking' ? 'Отзыв не подтверждён' : 'Ожидает'}
          </Badge>
          {!t.closed && director && p && <button onClick={() => go('powers', p.id)}>К документу</button>}
          {!t.closed && isHr && s && <button onClick={() => go('seals', s.id)}>К печати</button>}
          {!t.closed &&
            t.kind === 'revoke_automation' &&
            (security || role === 'sysadmin' || role === 'it') && (
              <button
                onClick={() =>
                  confirm({
                    title: 'Подтвердить отключение RPA и API-ключей',
                    help: 'Проверьте, что роботы, интеграции ЭДО и API-токены от имени сотрудника остановлены.',
                    path: 'tasks/' + t.id + '/complete-rpa',
                    fields: [['note', 'Комментарий проверки', 'textarea']],
                    submit: 'Отключено',
                  })
                }
              >
                Подтвердить отключение
              </button>
            )}
        </Item>
      )
    })
  }
  function decisions(r: Data['requests'][number]) {
    const expired = r.until_date < after(0) && !['closed', 'rejected'].includes(r.status)
    const path = 'requests/' + r.id + '/decisions'
    return (
      <Item
        key={r.id}
        title={
          name(r.person) + ' · ' + (r.resource === 'contract' ? 'Договоры поставки' : 'Складской журнал')
        }
        text={r.reason + ' · по ' + date(r.until_date) + (r.comment ? ' · ' + r.comment : '')}
      >
        <Badge>{expired ? 'Срок истёк' : status[r.status]}</Badge>
        {!expired && role === r.status && person !== r.person && (
          <>
            <button
              onClick={() =>
                confirm({
                  title: 'Отклонить заявку',
                  submit: 'Отклонить',
                  path,
                  fields: [rejection],
                  body: { approve: false },
                })
              }
            >
              Отклонить
            </button>
            <button className="primary" disabled={busy} onClick={() => send(path, { approve: true })}>
              {role === 'manager' ? 'Согласовать' : 'Выдать доступ'}
            </button>
          </>
        )}
        {!expired && r.status === 'granted' && (security || r.person === person) && (
          <button
            className="danger"
            onClick={() =>
              confirm({
                title: 'Закрыть доступ?',
                path: 'grants/' + r.id + '/close',
                fields: [],
                submit: 'Закрыть доступ',
                danger: true,
              })
            }
          >
            Закрыть доступ
          </button>
        )}
      </Item>
    )
  }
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
  const { stage, stock, received, act } = d.shipment
  function shipment() {
    const names = [
      'Ожидает подписания договора',
      'К отгрузке',
      'В пути',
      'Расхождение',
      'К сверке',
      'На подтверждении',
      'Закрыта',
    ]
    return (
      <Panel title="ПОСТ-001 · Комплектующие">
        <Item title="Склад Н-2 → Кемерово" text={'Заказано 32 палеты · На складе ' + stock}>
          <Badge>{names[stage]}</Badge>
        </Item>
        {received != null && <Item title={'Принято палет · ' + received} text={act} />}
        <div className="actions">
          {stage === 1 && role === 'warehouse' && (
            <button className="primary" disabled={busy} onClick={() => send('shipment/ship')}>
              Отгрузить 32 палеты
            </button>
          )}
          {stage === 2 && role === 'receiver' && (
            <button
              className="primary"
              onClick={() =>
                confirm({
                  title: 'Принять поставку',
                  path: 'shipment/accept',
                  fields: [
                    ['quantity', 'Количество палет', 'number', '32'],
                    ['act', 'Номер акта'],
                  ],
                  submit: 'Подтвердить приёмку',
                })
              }
            >
              Принять поставку
            </button>
          )}
          {stage === 3 && role === 'warehouse' && (
            <button
              onClick={() =>
                confirm({
                  title: 'Согласовать расхождение',
                  path: 'shipment/adjust',
                  fields: [['act', 'Акт корректировки']],
                  submit: 'Согласовать',
                })
              }
            >
              Оформить корректировку
            </button>
          )}
          {stage === 4 && role === 'accountant' && (
            <button disabled={busy} onClick={() => send('shipment/check')}>
              Подтвердить сверку
            </button>
          )}
          {stage === 5 && director && d.canFinishShipment && (
            <button disabled={busy} onClick={() => send('shipment/finish')}>
              Закрыть поставку
            </button>
          )}
        </div>
      </Panel>
    )
  }
  function office(self: Person) {
    const journal = role === 'warehouse' || validGrant(self, 'journal')
    const { canSign, ready, missing } = signing(self)
    return (
      <>
        <Panel title="Документооборот «Север»">
          {tomsk && (
            <Item
              title="Договор поставки № 18"
              text={
                stage > 0
                  ? 'Подписан'
                  : ready
                    ? 'Можно подписать'
                    : signingIssue ||
                      (missing ? 'Для подписания требуется ' + missing : 'Дождитесь проверки полномочий')
              }
            >
              {canSign ? (
                <button onClick={() => resource('contract')}>Открыть договор</button>
              ) : (
                <button onClick={() => requestAccess('contract')}>Запросить право подписи</button>
              )}
            </Item>
          )}
          {self.canApprove && (
            <Item
              title="Заявка на закупку № 81"
              text={d.approvalDone ? 'Согласована' : 'Требуется согласование'}
            >
              <button onClick={() => resource('approval')}>Открыть заявку</button>
            </Item>
          )}
          <Item title="Складской журнал" text="Приёмка № 81 · Только чтение">
            {journal ? (
              <button onClick={() => resource('journal')}>Открыть запись</button>
            ) : (
              <button onClick={() => requestAccess('journal')}>Запросить доступ</button>
            )}
          </Item>
        </Panel>
        {!location.hostname.startsWith('office.') && (
          <a href="https://office.sever.net/auth/login" target="_blank" rel="noopener noreferrer">
            Открыть документооборот через единый вход <I icon={faArrowUpRightFromSquare} />
          </a>
        )}
      </>
    )
  }

  function dismissal(c: Dismissal, defaultExpanded = false) {
    const employee = d.employees.find((e) => e.id === c.person)
    return employee ? (
      <DismissalDetails
        key={c.id}
        record={c}
        employee={employee}
        org={c.orgId ?? org.id}
        csrf={user.csrf}
        company={org.id === 'all' ? c.orgTitle || c.orgCode || org.title : org.title}
        role={role}
        confirm={confirm}
        send={send}
        busy={busy}
        tasks={tasks}
        data={d}
        defaultExpanded={defaultExpanded}
        onOpenEmployee={
          nav.includes('employees')
            ? (id) => {
                setAnchor(undefined)
                go('employees', id)
              }
            : undefined
        }
      />
    ) : (
      <Empty key={c.id}>Сотрудник недоступен</Empty>
    )
  }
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
              <header className="person-group-head">
                <span className="who">
                  <Avatar name={emp?.name || pid} />
                  <span>
                    <b>{emp?.name || name(pid)}</b>
                    <small>{[emp?.job, emp?.dept].filter(Boolean).join(' · ') || 'Сотрудник'}</small>
                  </span>
                </span>
                <span className="person-group-count">{label(list.length)}</span>
              </header>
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
            {registry()}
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
      case 'equipment':
        return (
          <Panel>
            {d.equipment.length ? (
              d.equipment.map((e) => (
                <Item key={e.id} title={e.label + ' · ' + e.id} text={name(e.person)}>
                  {e.person && (
                    <button
                      onClick={() =>
                        confirm({
                          title: 'Принять устройство?',
                          path: 'equipment/' + encodeURIComponent(e.id) + '/return',
                          fields: [],
                          help: e.label + ' · ' + e.id,
                          submit: 'Подтвердить возврат',
                        })
                      }
                    >
                      Принять
                    </button>
                  )}
                </Item>
              ))
            ) : (
              <Empty>Нет выданных устройств</Empty>
            )}
          </Panel>
        )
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
                .filter((c) => !c.cancelled && !c.correctedAt)
                .map((c) => {
                  const emp = d.employees.find((e) => e.id === c.person)
                  const cTasks = d.tasks.filter(
                    (t) => t.case_id === c.id || (!t.case_id && t.person === c.person),
                  )
                  for (const t of cTasks) matchedTaskIds.add(t.id)
                  const openCount = cTasks.filter((t) => !t.closed).length
                  const isConfirmed = !!c.securityConfirmedAt
                  const statusKey: 'pending' | 'ready' | 'confirmed' = isConfirmed
                    ? 'confirmed'
                    : openCount > 0 || c.pending
                      ? 'pending'
                      : 'ready'
                  const orderNum = statusKey === 'pending' ? 0 : statusKey === 'ready' ? 1 : 2
                  const badgeText = isConfirmed
                    ? 'Подтверждено'
                    : statusKey === 'ready'
                      ? 'Выполнено — ждёт подтверждения'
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
                  <Panel title="Задачи при увольнении">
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
                              {statusKey === 'ready' && (
                                <div className="accordion-footer">
                                  <small>Все задачи закрыты — требуется подтверждение службы ИБ.</small>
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
    if (tab === 'equipment')
      return (
        <button
          className="primary"
          onClick={() =>
            confirm({
              title: 'Выдача техники',
              path: 'equipment',
              submit: 'Выдать',
              fields: [
                ['person', 'Сотрудник', 'person'],
                ['label', 'Название устройства'],
                ['serial', 'Серийный номер'],
              ],
            })
          }
        >
          <I icon={faPlus} />
          Выдать технику
        </button>
      )
  }
  function renderField([key, label, type = 'text', value]: Field) {
    const common = {
      name: key,
      defaultValue: value,
      required:
        type !== 'datetime-local' &&
        key !== 'exclusions' &&
        !(key === 'note' && form?.path.endsWith('/disband')) &&
        !(key === 'until' && form?.path.endsWith('/suspend')),
      autoComplete: key === 'confirmNumber' ? 'off' : undefined,
    }
    return (
      <label key={key}>
        {label}
        {type === 'template' ? (
          <select
            name={key}
            defaultValue={d.mandateTemplates?.[0]?.id ?? ''}
            onChange={(e) => {
              const el = e.currentTarget.form
              if (!el) return
              const scopeInput = el.elements.namedItem('scope') as HTMLTextAreaElement | null
              const exclInput = el.elements.namedItem('exclusions') as HTMLTextAreaElement | null
              const untilInput = el.elements.namedItem('until') as HTMLInputElement | null
              if (!e.target.value) {
                if (scopeInput) scopeInput.value = ''
                if (exclInput) exclInput.value = ''
                return
              }
              const tpl = d.mandateTemplates?.find((t) => t.id === e.target.value)
              if (!tpl) return
              if (scopeInput) scopeInput.value = tpl.scope
              if (exclInput) exclInput.value = tpl.exclusions
              if (untilInput) untilInput.value = after(tpl.days)
            }}
          >
            <option value="">Без шаблона (вручную)</option>
            {(d.mandateTemplates ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        ) : ['dept', 'unit', 'manager', 'parent'].includes(type) ? (
          <UnitField data={d} form={form} name={key} value={value} />
        ) : type === 'person' ? (
          <select {...common} defaultValue={value ?? ''}>
            <option disabled value="">
              Выберите сотрудника
            </option>
            {(form?.path === 'mandates' && director
              ? d.people.filter((e) => e.id !== person)
              : d.people
            ).map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} · {e.dept}
              </option>
            ))}
          </select>
        ) : type === 'resource' ? (
          <select {...common}>
            {Object.entries(accessOptions).map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        ) : type === 'textarea' ? (
          <textarea {...common} maxLength={240} />
        ) : (
          <input
            {...common}
            type={type}
            maxLength={100}
            min={
              type === 'date'
                ? '2000-01-01'
                : type === 'datetime-local'
                  ? '2000-01-01T00:00'
                  : type === 'number'
                    ? 0
                    : undefined
            }
            max={
              type === 'number'
                ? 32
                : type === 'date'
                  ? form?.path === 'requests'
                    ? after(90)
                    : '2099-12-31'
                  : type === 'datetime-local'
                    ? '2099-12-31T23:59'
                    : undefined
            }
            pattern={key === 'inn' ? '[0-9]{12}' : key === 'snils' ? '[0-9]{11}' : undefined}
          />
        )}
      </label>
    )
  }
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
        <Suspense fallback={null}>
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
            <Suspense fallback={null}>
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
function decodeSafe(s: string) {
  try {
    return decodeURIComponent(s)
  } catch {
    return ''
  }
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
