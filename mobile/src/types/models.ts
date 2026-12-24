export type RoleKey =
  | 'security'
  | 'director'
  | 'hr'
  | 'manager'
  | 'legal'
  | 'employee'
  | 'audit'

export type AppMode = 'demo' | 'live'

export type VpnStatus = 'connected' | 'connecting' | 'disconnected'

export type TabKey =
  | 'dashboard'
  | 'mandates'
  | 'archive'
  | 'people'
  | 'audit'
  | 'assistant'
  | 'profile'

export type OrgSelection = 'all' | string

export type Org = {
  id: string
  code: string
  title: string
  city: string
  hq?: string | null
  name: string
  person: string
  role: RoleKey
  access?: 'employment' | 'legal_client'
  legalOrg?: string
  legalDept?: string
  legalBasis?: string
  dataset?: string
}

export type UserSession = {
  csrf: string
  login: string
  fullName: string
  activeRole: RoleKey
  stepUpFresh: boolean
  stepUpRemainingSec: number
  totpEnabled: boolean
  hardwareKeyRegistered: boolean
  orgs: Org[]
}

export type FnsMode = 'online' | 'offline' | 'lost'

export type Person = {
  id: string
  orgId: string
  orgCode: string
  role: RoleKey | string
  name: string
  job: string
  dept: string
  number: string
  city: string
  managerName?: string | null
  email: string
  phone: string
  inn: string | null
  snils: string | null
  cert: string | null
  active: boolean
  status: 'active' | 'suspended' | 'fired'
  leaveReason?: string | null
  fired: string | null
  canSign: boolean
  canApprove: boolean
  readyToSign: boolean
  version: number
  powerStatus?: string | null
  powerUntil?: string | null
  sealIds: string[]
  dismissalStage?: DismissalStage | null
}

export type PortalAlert = {
  id: number
  orgId: string
  orgCode: string
  title: string
  body: string
  kind: 'fns' | 'mandate' | 'dismissal' | 'seal' | 'security' | 'system'
  linkTab?: TabKey | null
  linkId?: string | null
  createdAt: string
  read: boolean
}

export type Power = {
  id: string
  orgId: string
  orgCode: string
  person: string
  personName: string
  scope: string
  until_date: string
  status: 'draft' | 'registering' | 'active' | 'revoking' | 'revoked' | 'cancelled'
  syncStatus: 'pending' | 'offline' | 'lost' | 'confirmed' | 'cancelled' | null
  attempts: number
  nextAttempt: string | null
  waitingSeconds?: number | null
  operationId: string | null
  receipt: string | null
  version: number
}

export type MandateStage =
  | 'employee'
  | 'manager'
  | 'legal'
  | 'director'
  | 'fns'
  | 'archive'
  | 'returned'

export type HolderInfo = {
  name: string
  orgTitle: string
  orgCode: string
  job: string
  dept: string
  managerName?: string | null
  workEmail: string
  workPhone: string
  activePowersCount: number
  revokedPowersCount: number
  certUntil?: string | null
}

export type Mandate = {
  id: string
  orgId: string
  orgCode: string
  person: string
  personName: string
  reason: string
  scope: string
  exclusions?: string | null
  status: 'manager' | 'legal' | 'returned' | 'draft' | 'registering' | 'active' | 'revoked' | 'rejected'
  stage: MandateStage
  until_date: string
  revision: number
  power: string | null
  note: string | null
  created: string
  submittedByName?: string | null
  deptManager?: string | null
  managerNote?: string | null
  managerDecidedAt?: string | null
  managerComment?: string | null
  holderInfo: HolderInfo
}

export type SealCustodyStatus = 'legal' | 'issued' | 'returned_hr' | 'missing'

export type Seal = {
  id: string
  orgId: string
  orgCode: string
  person: string | null
  personName?: string | null
  label: string
  seal_type: string
  serial_no: string
  lost: boolean
  custody_status: SealCustodyStatus
  requested_at?: string | null
  received_hr_at?: string | null
  received_hr_by?: string | null
  legal_confirmed_at?: string | null
  legal_confirmed_by?: string | null
  discrepancy_note?: string | null
}

export type ArchiveCategory = 'all' | 'powers' | 'requests' | 'dismissals' | 'orders' | 'other'

export type ArchiveRecord = {
  id: string
  orgId: string
  orgCode: string
  category: Exclude<ArchiveCategory, 'all'>
  title: string
  personName: string
  docNumber: string
  docDate: string
  status: string
  statusLabel: string
  storageLocation: string
  scanRef?: string
  t8Form?: string
  note?: string
}

export type DismissalStage =
  | 'cancelled'
  | 'corrected'
  | 'awaiting_director'
  | 'scheduled'
  | 'in_progress'
  | 'completed'

export type DismissalT8Checklist = {
  acquainted: boolean
  ackStatus: 'pending' | 'acknowledged' | 'refused' | 'impossible'
  scanUploaded: boolean
  scanRef?: string | null
  originalLocated: boolean
  originalLocation?: string | null
  paperPowersReturned: boolean
  counterpartiesNotified: number
  counterpartiesTotal: number
  securityConfirmed: boolean
  securityConfirmedAt?: string | null
  securityConfirmedBy?: string | null
}

export type DismissalCase = {
  id: string
  orgId: string
  orgCode: string
  person: string
  personName: string
  personJob: string
  personDept: string
  order: string
  effective: string
  pending: boolean
  reason: string
  stage: DismissalStage
  cancelled: string | null
  formType: 'Т-8'
  checklist: DismissalT8Checklist
  percent: number
}

export type PdChangeRequest = {
  id: string
  orgId: string
  orgCode: string
  personId: string
  personName: string
  formCode: 'АДВ-2'
  fieldsChanged: string[]
  snilsImmutable: true
  status: 'pending' | 'verified' | 'rejected'
  createdAt: string
  note: string
}

export type AuditCategory =
  | 'all'
  | 'auth'
  | 'mandate'
  | 'fns'
  | 'dismissal'
  | 'seal'
  | 'security'
  | 'pd'

export type AuditEvent = {
  id: string
  orgId: string
  orgCode: string
  timestamp: string
  actor: string
  actorRole: string
  category: Exclude<AuditCategory, 'all'>
  action: string
  target: string
  details: string
  severity: 'info' | 'warn' | 'bad'
}

export type VpnDeviceSummary = {
  profile: string
  orgId: string
  orgCode: string
  ownerName: string
  ip: string
  connected: boolean
  stale: boolean
  revoked: boolean
  lastHandshake: string
  /** Приватные ключи WireGuard на сервере и в мобильном приложении никогда не хранятся и не отдаются. */
  privateKeyStored: false
}

export type SourceLink = {
  title?: string
  url?: string
}

export type RagSource = {
  id?: string
  title?: string
  section?: string
  url?: string
  links?: SourceLink[]
}

export type DedupSource = {
  key: string
  title: string
  section?: string
  url?: string
}

export type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  mode: 'greeting' | 'qa' | 'topic' | 'error'
  text: string
  engine?: string
  sources?: RagSource[]
  time: string
}

export type RoleTabConfig = {
  key: TabKey
  label: string
  shortLabel: string
  icon: string
}

export const ROLE_LABELS: Record<RoleKey, string> = {
  security: 'Единый отдел ИБ',
  director: 'Директор',
  hr: 'Отдел кадров',
  manager: 'Руководитель отдела',
  legal: 'Юрист',
  employee: 'Сотрудник',
  audit: 'Аудитор',
}

export const MANDATE_STAGE_LABELS: Record<MandateStage, string> = {
  employee: 'Сотрудник',
  manager: 'Руководитель отдела',
  legal: 'Юрист',
  director: 'Директор',
  fns: 'ФНС',
  archive: 'Архив',
  returned: 'На доработке',
}

export const SEAL_CUSTODY_LABELS: Record<SealCustodyStatus, string> = {
  legal: 'В юротделе',
  issued: 'Выдана',
  returned_hr: 'Принята кадрами — ждёт юриста',
  missing: 'Расхождение',
}

export const ARCHIVE_CATEGORY_LABELS: Record<ArchiveCategory, string> = {
  all: 'Все',
  powers: 'Доверенности',
  requests: 'Заявления и заявки',
  dismissals: 'Увольнения',
  orders: 'Приказы',
  other: 'Другое',
}

export const AUDIT_CATEGORY_LABELS: Record<AuditCategory, string> = {
  all: 'Все события',
  auth: 'Вход и 2FA',
  mandate: 'МЧД',
  fns: 'Шлюз ФНС',
  dismissal: 'Увольнения Т-8',
  seal: 'Печати',
  security: 'ИБ и VPN',
  pd: 'ПДн / АДВ-2',
}

export const FNS_MODE_LABELS: Record<FnsMode, string> = {
  online: 'Онлайн',
  offline: 'Офлайн (очередь)',
  lost: 'Сбой доставки',
}

export function formatDateRu(iso?: string | null): string {
  if (!iso) return '—'
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return iso
  return new Date(parsed).toLocaleDateString('ru-RU')
}

export function formatTimeRu(iso: string): string {
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return iso
  return new Date(parsed).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function relativeRu(iso: string): string {
  const diffMs = Date.now() - Date.parse(iso)
  if (!Number.isFinite(diffMs) || diffMs < 60_000) return 'только что'
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 60) return `${mins} мин назад`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} ч назад`
  const days = Math.floor(hours / 24)
  return `${days} дн. назад`
}

export function afterDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}

export function maskRequisite(value: string | null, field: 'inn' | 'snils'): string {
  if (!value) return 'Скрыто'
  return field === 'inn' ? `•••• •••• ${value.slice(-4)}` : `•••-•••-${value.slice(-5)}`
}

export function stripTechIds(raw?: string | null): string {
  if (!raw) return ''
  return raw
    .replace(/\s*\[\s*(?:KB|LAW)-[A-Za-z0-9_-]+(?:\s*[,;]\s*(?:KB|LAW)-[A-Za-z0-9_-]+)*\s*\]/gi, '')
    .replace(/\s*\(\s*(?:KB|LAW)-[A-Za-z0-9_-]+(?:\s*[,;]\s*(?:KB|LAW)-[A-Za-z0-9_-]+)*\s*\)/gi, '')
    .replace(/\b(?:KB|LAW)-[A-Za-z0-9_-]+\b/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.;:!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function safeHttpUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed
    }
  } catch {
    return undefined
  }
  return undefined
}

export function collectDedupSources(sources?: RagSource[]): DedupSource[] {
  if (!Array.isArray(sources) || sources.length === 0) return []
  const seenUrls = new Set<string>()
  const seenText = new Set<string>()
  const result: DedupSource[] = []

  const pushLinked = (titleRaw: string | undefined, sectionRaw: string | undefined, urlRaw: string | undefined) => {
    const url = safeHttpUrl(urlRaw)
    if (!url) return false
    const norm = url.trim()
    if (seenUrls.has(norm)) return true
    seenUrls.add(norm)
    const cleanTitle = stripTechIds(titleRaw)
    const cleanSection = stripTechIds(sectionRaw)
    const displayTitle = cleanTitle || cleanSection || norm
    result.push({
      key: `u:${norm}`,
      title: displayTitle,
      section: cleanSection && cleanSection !== displayTitle ? cleanSection : undefined,
      url: norm,
    })
    return true
  }

  for (const s of sources) {
    if (!s || typeof s !== 'object') continue
    let addedLink = false

    if (Array.isArray(s.links)) {
      for (const ln of s.links) {
        if (!ln || typeof ln !== 'object') continue
        if (pushLinked(ln.title || s.title, s.section, ln.url)) {
          addedLink = true
        }
      }
    }

    if (s.url && pushLinked(s.title, s.section, s.url)) {
      addedLink = true
    }

    if (!addedLink) {
      const cleanTitle = stripTechIds(s.title) || stripTechIds(s.section)
      const cleanSection = stripTechIds(s.section)
      if (!cleanTitle) continue
      const textKey = `${cleanTitle.toLowerCase()}||${cleanSection.toLowerCase()}`
      if (seenText.has(textKey)) continue
      seenText.add(textKey)
      result.push({
        key: `t:${textKey}`,
        title: cleanTitle,
        section: cleanSection && cleanSection !== cleanTitle ? cleanSection : undefined,
      })
    }
  }

  return result
}
