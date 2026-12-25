export type Org = {
  id: string
  code?: string | null
  title: string
  city: string
  hq?: string | null
  name: string
  person: string
  role: string
  access?: 'employment' | 'legal_client' | 'security_all' | 'security_holding'
  homeOrg?: string
  legalOrg?: string
  legalDept?: string
  legalBasis?: string
  dataset?: string
}
export type User = {
  csrf: string
  login: string
  stepUpFresh?: boolean
  stepUpRemainingSec?: number
  orgs: Org[]
}
export type Person = {
  role: string
  id: string
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  name: string
  job: string
  dept: string
  number: string
  city?: string | null
  managerId?: string | null
  managerName?: string | null
  managerNumber?: string | null
  managerJob?: string | null
  requisitesStatus?: 'present' | 'missing_source' | 'synthetic_demo' | 'hidden_legal'
  sourcePage?: number | null
  inn: string | null
  snils: string | null
  cert: string | null
  active: boolean
  status?: 'active' | 'suspended' | 'fired'
  leaveReason?: string | null
  leaveUntil?: string | null
  fired: string | null
  canSign: boolean
  canApprove: boolean
  readyToSign: boolean
  version: number
  powerStatus?: string | null
  powerUntil?: string | null
  sealIds?: string[]
  dismissalStage?: 'awaiting_director' | 'scheduled' | 'in_progress' | null
}
export type PortalAlert = {
  id: number
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  title: string
  body: string
  kind: string
  linkTab?: string | null
  linkId?: string | null
  createdAt: string
  read: boolean
}
export type AlertsState = {
  unread: number
  items: PortalAlert[]
}
export type MandateTemplate = {
  id: string
  title: string
  scope: string
  exclusions: string
  days: number
}
export type Summary = {
  awaitingSign: number
  waitingFns: number
  activePowers: number
  expiring30: number
  expiring7: number
  expiringCerts30: number
  suspendedStaff: number
  openTasks: number
  pendingNotices: number
  unconfirmedVpn: number
  fnsIncidents: number
}
export type Paged<T> = { items: T[]; total: number; page: number; pageSize: number }
export type FnsMode = 'online' | 'offline' | 'lost'
export type Power = {
  syncStatus: 'pending' | 'offline' | 'lost' | 'confirmed' | 'cancelled' | null
  attempts: number
  nextAttempt: string | null
  waitingSeconds?: number | null
  operationId: string | null
  id: string
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  person: string
  scope: string
  until_date: string
  status: string
  receipt: string | null
  version: number
  renewal_confirmed_at?: string | null
  renewal_confirmed_by?: string | null
  holderDismissed?: boolean
  holderDismissalOrder?: string | null
  revokeRequestedAt?: string | null
  revokeRequestedBy?: string | null
  revokeRequestedReason?: string | null
}
export type Mandate = {
  id: string
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  person: string
  reason: string
  scope: string
  status: string
  until_date: string
  stage: string
  revision: number
  power: string | null
  note: string | null
  created: string
  counsel_org?: string | null
  counsel_dept?: string | null
  exclusions?: string | null
  submittedBy?: string | null
  submittedRole?: string | null
  submittedByName?: string | null
  deptManager?: string | null
  managerNote?: string | null
  managerDecidedAt?: string | null
  managerComment?: string | null
  holderInfo?: {
    name?: string
    orgTitle?: string
    job?: string
    dept?: string
    managerName?: string | null
    workEmail?: string | null
    workPhone?: string | null
    activePowersCount?: number
    revokedPowersCount?: number
    certUntil?: string | null
  } | null
}
export type Seal = {
  id: string
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  person: string | null
  label: string
  lost: boolean
  seal_type?: string | null
  serial_no?: string | null
  custody_status?: 'legal' | 'issued' | 'returned_hr' | 'missing' | 'lost'
  requested_by?: string | null
  requested_at?: string | null
  received_hr_at?: string | null
  received_hr_by?: string | null
  legal_confirmed_at?: string | null
  legal_confirmed_by?: string | null
  discrepancy_note?: string | null
}
export type Unit = {
  id: string
  name: string
  parent: string | null
  manager: string | null
  employeeCount?: number
  status?: 'active' | 'disbanded'
  disbanded_at?: string | null
  disband_order_no?: string | null
  disband_date?: string | null
  disband_order_doc?: string | null
  disband_note?: string | null
}
export type Data = {
  isLegalClientView?: boolean
  myContact?: { email: string | null; phone: string | null; verifiedAt?: string | null } | null
  legalClient?: { homeOrg: string; dept: string | null; basis: string | null }
  isLargeOrg?: boolean
  employeeTotal?: number
  hasContract?: boolean
  canFinishShipment?: boolean
  facets?: { depts: string[]; cities: string[] }
  summary?: Summary
  mandateTemplates?: MandateTemplate[]
  workspace: import('../features/workspace/Workspace').WorkspaceData
  admin: {
    units: Unit[]
    managers?: { id: string; name: string }[]
    accounts?: {
      id: string
      login: string
      name: string
      active: boolean
      sessions: number
      manageable: boolean
    }[]
    database?: {
      bytes: number
      connections: number
      transactions: number
      rollbacks: number
      tables: number
      backups: { id: number; created: string; bytes: number; verified: boolean }[]
    }
    team?: Pick<Person, 'id' | 'name' | 'job' | 'dept' | 'number'>[]
  }
  fnsMode: FnsMode
  approvalDone: boolean
  employees: Person[]
  people: Pick<Person, 'id' | 'name' | 'job' | 'dept'>[]
  powers: Power[]
  mandates: Mandate[]
  seals: Seal[]
  acts: { id: string; orgId?: string; orgCode?: string | null; orgTitle?: string | null; person: string; seal: string; kind: string; created: string }[]
  requests: {
    id: string
    orgId?: string
    orgCode?: string | null
    orgTitle?: string | null
    person: string
    reason: string
    resource: string
    status: string
    until_date: string
    comment: string
  }[]
  tasks: {
    id: string
    orgId?: string
    orgCode?: string | null
    orgTitle?: string | null
    case_id: string | null
    person: string
    kind: string
    object: string
    closed: string | null
  }[]
  cases: Dismissal[]
  devices: {
    manageable?: boolean
    orgId?: string
    orgCode?: string | null
    orgTitle?: string | null
    profile: string
    ip: string
    name: string
    revoked: string
    connected: boolean
    stale: boolean
  }[]
  offices: (Org & { online: boolean; fns_mode?: FnsMode })[]
  tickets: { id: string; person: string; kind: string; subject: string; result: string }[]
  equipment: { id: string; person: string; label: string }[]
  shipment: { stage: number; received: number; stock: number; act: string }
  alerts?: AlertsState
  hrDocuments?: HrDocumentItem[]
  pdChanges?: PdChangeItem[]
  authorityCatalog?: AuthorityCatalogItem[]
}
export type HrDocumentItem = {
  id: string
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  person?: string | null
  personId?: string | null
  personName?: string | null
  employeeName?: string | null
  category?: string | null
  docType?: string | null
  type?: string | null
  kind?: string | null
  title?: string | null
  docNumber?: string | null
  number?: string | null
  fileName?: string | null
  scanRef?: string | null
  storageLocation?: string | null
  status?: string | null
  employeeSignedAt?: string | null
  employee_signed_at?: string | null
  employerSignedAt?: string | null
  employer_signed_at?: string | null
  employerSigner?: string | null
  verifiedBy?: string | null
  verifiedAt?: string | null
  verified_at?: string | null
  note?: string | null
  createdBy?: string | null
  createdAt?: string | null
  created?: string | null
}
export type PdChangeItem = {
  id: string
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  person?: string | null
  personName?: string | null
  fieldName?: string | null
  field?: string | null
  newValue?: string | null
  reason?: string | null
  comment?: string | null
  scanRef?: string | null
  status?: string | null
  hrComment?: string | null
  reviewComment?: string | null
  adv2Required?: boolean | null
  adv2Status?: string | null
  adv2Note?: string | null
  reviewedBy?: string | null
  reviewedAt?: string | null
  createdAt?: string | null
  created?: string | null
}
export type AuthorityCatalogItem = {
  id: string
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  title?: string | null
  scope?: string | null
  allowedActions?: string | null
  docCategories?: string | null
  exclusions?: string | null
  basis?: string | null
  status?: string | null
  proposedBy?: string | null
  approvedBy?: string | null
  approvedAt?: string | null
  reviewComment?: string | null
  createdAt?: string | null
}
export const roles: Record<string, string> = {
  hr: 'Отдел кадров',
  dba: 'Администратор БД',
  sysadmin: 'Системный администратор',
  manager: 'Руководитель отдела',
  director: 'Директор',
  security: 'Служба ИБ',
  employee: 'Сотрудник',
  legal: 'Юрист',
  it: 'Поддержка',
  audit: 'Аудитор',
  warehouse: 'Склад',
  receiver: 'Приёмка',
  accountant: 'Бухгалтерия',
}
export const after = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
export const date = (s: string | null) => (s ? new Date(s).toLocaleDateString('ru-RU') : 'Нет')
export const time = (s: string) =>
  new Date(s).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
export function expiry(s: string | null) {
  if (!s) return 'Нет'
  const days = (Date.parse(s) - Date.parse(after(0))) / 86400000
  return days < 0
    ? 'Срок истёк'
    : days === 0
      ? 'Истекает сегодня'
      : days <= 7
        ? 'Истекает ≤ 7 дн.'
        : days <= 30
          ? 'Истекает'
          : 'Действует'
}
export function employeeStatusLabel(e: Person) {
  if (!e.active) return 'Вне штата'
  if (e.status === 'suspended') return 'Приостановлен'
  if (e.fired) return 'До ' + date(e.fired)
  return 'В штате'
}
export const status: Record<string, string> = {
  legal: 'У юриста',
  manager: 'У руководителя отдела',
  returned: 'На доработке',
  draft: 'На подпись',
  registering: 'Регистрация не подтверждена',
  revoking: 'Отзыв не подтверждён',
  revoked: 'Отозвана',
  cancelled: 'Отменена',
  director: 'У директора',
  security: 'У ИБ',
  granted: 'Доступ выдан',
  rejected: 'Отклонена',
  closed: 'Закрыта',
  active: 'Действует',
}
export const state = (p?: Power) =>
  !p ? 'Нет' : p.status === 'active' ? expiry(p.until_date) : status[p.status]
export function requisitesLabel(e: Person, field: 'inn' | 'snils') {
  const val = e[field]
  if (val) return field === 'inn' ? '•••• •••• ' + val.slice(-4) : '•••-•••-' + val.slice(-5)
  if (e.requisitesStatus === 'missing_source') return 'Отсутствует в справочнике'
  if (e.requisitesStatus === 'hidden_legal') return 'Недоступен'
  return 'Скрыт'
}
export const initials = (s: string) =>
  s
    .split(' ')
    .map((i) => i[0])
    .slice(0, 2)
    .join('')
export const api = '/api/v1/'
export async function read<T>(path: string): Promise<T> {
  const res = await fetch(api + path, { signal: AbortSignal.timeout(2400), cache: 'no-store' })
  if (!res.ok) throw Error(String(res.status))
  return res.json()
}

export type Field = [string, string, string?, string?]
export type Form = {
  title: string
  path: string
  submit: string
  fields: Field[]
  body?: object
  help?: string
  danger?: boolean
  version?: number
  employee?: Person
}

export type DismissalStage =
  | 'cancelled'
  | 'corrected'
  | 'awaiting_director'
  | 'scheduled'
  | 'in_progress'
  | 'completed'

export type DismissalProgress = {
  powersTotal: number
  powersDone: number
  sealsTotal: number
  sealsDone: number
  equipmentTotal: number
  equipmentDone: number
  rpaTotal: number
  rpaDone: number
  counterpartyTotal: number
  counterpartyDone: number
  mailDone: boolean
  mailState?: string | null
  securityConfirmed: boolean
  percent: number
}

export type Dismissal = {
  id: string
  orgId?: string
  orgCode?: string | null
  orgTitle?: string | null
  person: string
  order: string
  effective: string
  pending: boolean
  mail: string | null
  reason: string
  cancelled: string | null
  cancelledBy: string | null
  cancelReason: string | null
  correctionStatus: 'pending' | 'approved' | 'rejected' | null
  correctionNo: string | null
  correctionReason: string | null
  correctionComment: string | null
  correctedAt: string | null
  replacementProfile: string | null
  counterpartyTotal?: number
  counterpartySent?: number
  counterpartyCriticalPending?: number
  counterpartyLastAt?: string | null
  rpaTaskId?: string | null
  rpaDone?: boolean | null
  securityConfirmedAt?: string | null
  securityConfirmedBy?: string | null
  directorApprovedAt?: string | null
  directorApprovedBy?: string | null
  directorRejectedAt?: string | null
  directorRejectedBy?: string | null
  directorRejectReason?: string | null
  stage?: DismissalStage
  progress?: DismissalProgress
  form_type?: string
  ack_status?: 'pending' | 'acknowledged' | 'refused' | 'impossible'
  ack_note?: string | null
  ack_at?: string | null
  order_scan_ref?: string | null
  original_location?: string | null
  paper_powers_returned?: boolean
  hasIssue?: boolean
}

export interface LeaveRequestItem {
  id: string
  orgId: string
  orgCode?: string | null
  orgTitle?: string | null
  person: string
  personName: string
  personNumber?: string | null
  personJob?: string | null
  personDept?: string | null
  kind: 'vacation' | 'maternity' | 'sick'
  startDate: string
  endDate: string
  comment?: string | null
  scanName?: string | null
  scanMime?: string | null
  scanSize?: number | null
  hasScan: boolean
  status: 'pending' | 'approved' | 'rejected'
  hrComment?: string | null
  reviewedBy?: string | null
  reviewedAt?: string | null
  createdAt: string
}
