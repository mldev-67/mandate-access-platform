import type {
  AppMode,
  ArchiveRecord,
  AuditEvent,
  DismissalCase,
  FnsMode,
  Mandate,
  PdChangeRequest,
  Person,
  PortalAlert,
  Power,
  RagSource,
  RoleKey,
  Seal,
  UserSession,
} from '../types/models'

export const DEFAULT_API_BASE_URL = 'https://portal.sever.net/api/v1/'

export type ApiErrorCode = 'NETWORK' | 'UNAUTHORIZED' | 'METHOD_NOT_ALLOWED' | 'SERVER'

export class ApiError extends Error {
  status: number
  code: ApiErrorCode

  constructor(message: string, status: number, code: ApiErrorCode) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export interface ApiClientOptions {
  baseUrl?: string
  mode: AppMode
  getCsrf?: () => string | undefined
  timeoutMs?: number
}

export interface LoginRequest {
  login: string
  password: string
  secondFactorType: 'totp' | 'hardware_key'
  totpCode?: string
  hardwareAssertion?: string
}

export interface ReadAlertsRequest {
  ids?: number[]
  all?: boolean
  idempotencyKey?: string
}

export interface AssistantQueryResponse {
  answer: string
  engine: string
  status?: string
  query_type?: string
  context_topic?: 'rights' | 'dismissal' | 'seals' | 'mchd' | null
  sources?: RagSource[]
}

export interface PortalSnapshot {
  fnsMode: FnsMode
  people: Person[]
  powers: Power[]
  mandates: Mandate[]
  seals: Seal[]
  archive: ArchiveRecord[]
  dismissals: DismissalCase[]
  pdChanges: PdChangeRequest[]
  audit: AuditEvent[]
  alerts: PortalAlert[]
}

let fallbackIdempotencyCounter = 0

export function createIdempotencyKey(prefix = 'mob'): string {
  const cryptoApi = globalThis.crypto
  if (typeof cryptoApi?.randomUUID === 'function') {
    return `${prefix}-${cryptoApi.randomUUID()}`
  }
  if (typeof cryptoApi?.getRandomValues === 'function') {
    const bytes = new Uint8Array(8)
    cryptoApi.getRandomValues(bytes)
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    return `${prefix}-${Date.now()}-${hex}`
  }
  // Last-resort counter fallback only when Web Crypto CSPRNG is completely absent
  fallbackIdempotencyCounter = (fallbackIdempotencyCounter + 1) % 0x100000000
  return `${prefix}-${Date.now()}-${fallbackIdempotencyCounter.toString(16).padStart(8, '0')}`
}

export class SeverApiClient {
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private mode: AppMode
  private readonly getCsrf?: () => string | undefined

  constructor(options: ApiClientOptions) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_API_BASE_URL).replace(/\/+$/, '/')
    this.mode = options.mode
    this.getCsrf = options.getCsrf
    this.timeoutMs = options.timeoutMs ?? 8000
  }

  setMode(mode: AppMode) {
    this.mode = mode
  }

  getMode(): AppMode {
    return this.mode
  }

  getBaseUrl(): string {
    return this.baseUrl
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    extraHeaders?: Record<string, string>,
    timeoutMs = this.timeoutMs,
  ): Promise<T> {
    if (this.mode === 'demo') {
      throw new ApiError('Демо-режим работает локально без обращений к VPN.', 0, 'NETWORK')
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(this.getCsrf?.() ? { 'X-CSRF-Token': this.getCsrf()! } : {}),
      ...(extraHeaders ?? {}),
    }

    try {
      const response = await fetch(`${this.baseUrl}${path.replace(/^\/+/, '')}`, {
        ...init,
        headers,
        signal: controller.signal,
      })

      if (!response.ok) {
        let serverMessage: string | undefined
        try {
          const body = (await response.json()) as { message?: unknown }
          if (typeof body?.message === 'string' && body.message.trim()) {
            serverMessage = body.message.trim()
          }
        } catch {
          // Ignore non-JSON error body
        }
        if (response.status === 401) {
          throw new ApiError(
            serverMessage ?? 'Сессия истекла. Выполните повторный вход с 2FA.',
            401,
            'UNAUTHORIZED',
          )
        }
        if (response.status === 405) {
          throw new ApiError(
            serverMessage ?? 'Операция запрещена: журнал аудита доступен только для добавления (append-only).',
            405,
            'METHOD_NOT_ALLOWED',
          )
        }
        throw new ApiError(serverMessage ?? `Ошибка сервера (${response.status}).`, response.status, 'SERVER')
      }
      if (response.status === 204) {
        return undefined as T
      }
      return (await response.json()) as T
    } catch (err) {
      if (err instanceof ApiError) throw err
      if (controller.signal.aborted) {
        throw new ApiError('Истекло время ожидания ответа. Повторите запрос.', 0, 'NETWORK')
      }
      throw new ApiError(
        'Нет связи с portal.sever.net. Проверьте корпоративный WireGuard VPN.',
        0,
        'NETWORK',
      )
    } finally {
      clearTimeout(timer)
    }
  }

  async checkVpnHealth(): Promise<boolean> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3500)
    try {
      const res = await fetch(`${this.baseUrl}me`, {
        method: 'GET',
        signal: controller.signal,
      })
      return res.status === 200 || res.status === 401 || res.status === 403
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  async login(_payload: LoginRequest): Promise<UserSession> {
    throw new ApiError(
      'Боевой вход выполняется через браузер (Keycloak OIDC).',
      405,
      'METHOD_NOT_ALLOWED',
    )
  }

  async me(): Promise<UserSession> {
    return this.request<UserSession>('me', { method: 'GET' })
  }

  async getDashboard(orgId: string): Promise<PortalSnapshot> {
    return this.request<PortalSnapshot>(`orgs/${encodeURIComponent(orgId)}/dashboard`, {
      method: 'GET',
    })
  }

  async markAlertsRead(orgId: string, body: ReadAlertsRequest): Promise<{ unread: number }> {
    const idempotencyKey = body.idempotencyKey ?? createIdempotencyKey('alerts-read')
    return this.request<{ unread: number }>(
      `orgs/${encodeURIComponent(orgId)}/alerts/read`,
      {
        method: 'POST',
        body: JSON.stringify({ ids: body.ids, all: body.all }),
      },
      { 'Idempotency-Key': idempotencyKey },
    )
  }

  async createMandate(
    orgId: string,
    payload: { reason: string; scope: string; exclusions?: string; until_date: string },
  ): Promise<Mandate> {
    return this.request<Mandate>(
      `orgs/${encodeURIComponent(orgId)}/mandates`,
      { method: 'POST', body: JSON.stringify(payload) },
      { 'Idempotency-Key': createIdempotencyKey('mandate-new') },
    )
  }

  async approveMandateByManager(
    orgId: string,
    mandateId: string,
    managerNote: string,
  ): Promise<Mandate> {
    return this.request<Mandate>(
      `orgs/${encodeURIComponent(orgId)}/mandates/${encodeURIComponent(mandateId)}/approve`,
      { method: 'POST', body: JSON.stringify({ comment: managerNote }) },
      { 'Idempotency-Key': createIdempotencyKey('mandate-mgr') },
    )
  }

  async approveMandateByLegal(orgId: string, mandateId: string): Promise<Mandate> {
    return this.request<Mandate>(
      `orgs/${encodeURIComponent(orgId)}/mandates/${encodeURIComponent(mandateId)}/approve`,
      { method: 'POST', body: JSON.stringify({}) },
      { 'Idempotency-Key': createIdempotencyKey('mandate-leg') },
    )
  }

  async returnMandateToEmployee(orgId: string, mandateId: string, note: string): Promise<Mandate> {
    return this.request<Mandate>(
      `orgs/${encodeURIComponent(orgId)}/mandates/${encodeURIComponent(mandateId)}/return`,
      { method: 'POST', body: JSON.stringify({ comment: note }) },
      { 'Idempotency-Key': createIdempotencyKey('mandate-ret') },
    )
  }

  async signMandateByDirector(orgId: string, powerId: string): Promise<Mandate> {
    return this.request<Mandate>(
      `orgs/${encodeURIComponent(orgId)}/powers/${encodeURIComponent(powerId)}/sign`,
      { method: 'POST', body: JSON.stringify({}) },
      { 'Idempotency-Key': createIdempotencyKey('mandate-sign') },
    )
  }

  async setFnsMode(orgId: string, mode: FnsMode): Promise<{ fnsMode: FnsMode }> {
    return this.request<{ fnsMode: FnsMode }>(
      `orgs/${encodeURIComponent(orgId)}/fns`,
      { method: 'POST', body: JSON.stringify({ mode }) },
      { 'Idempotency-Key': createIdempotencyKey('fns-mode') },
    )
  }

  async confirmDismissalSecurity(orgId: string, caseId: string): Promise<DismissalCase> {
    return this.request<DismissalCase>(
      `orgs/${encodeURIComponent(orgId)}/cases/${encodeURIComponent(caseId)}/confirm-security`,
      { method: 'POST', body: JSON.stringify({}) },
      { 'Idempotency-Key': createIdempotencyKey('dis-sec') },
    )
  }

  async askAssistant(
    orgId: string, text: string, topic?: AssistantQueryResponse['context_topic'],
  ): Promise<AssistantQueryResponse> {
    return this.request<AssistantQueryResponse>(
      `orgs/${encodeURIComponent(orgId)}/assistant`,
      {
        method: 'POST',
        body: JSON.stringify({ text, mode: 'qa', context_topic: topic ?? undefined }),
      },
      undefined,
      Math.max(this.timeoutMs, 40000),
    )
  }

  async tryMutateAuditDenied(orgId: string): Promise<never> {
    return this.request<never>(`orgs/${encodeURIComponent(orgId)}/audit/0`, {
      method: 'DELETE',
    })
  }

  static defaultRoleOrgSelection(role: RoleKey, orgs: { id: string }[]): string {
    if (role === 'security') return 'all'
    return orgs[0]?.id ?? 'all'
  }
}
