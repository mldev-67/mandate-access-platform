export class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

export function parseErrorMessage(payload: unknown, status: number): string {
  if (
    payload &&
    typeof payload === 'object' &&
    'message' in payload &&
    typeof payload.message === 'string' &&
    payload.message.trim()
  ) {
    return payload.message
  }
  return `Ошибка ${status}`
}

export async function fetchJson<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 15000,
): Promise<T> {
  const signal = init?.signal ?? AbortSignal.timeout(timeoutMs)
  const res = await fetch(url, { ...init, signal })
  if (!res.ok) {
    const payload: unknown = await res.json().catch(() => null)
    throw new HttpError(res.status, parseErrorMessage(payload, res.status))
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}
