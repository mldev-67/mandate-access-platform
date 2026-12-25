import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fetchJson, HttpError, parseErrorMessage } from './http.ts'

describe('parseErrorMessage', () => {
  it('returns message from error payload when non-empty string', () => {
    assert.equal(parseErrorMessage({ message: 'Недостаточно прав' }, 403), 'Недостаточно прав')
  })

  it('falls back to Russian status message when payload is missing or invalid', () => {
    assert.equal(parseErrorMessage(null, 502), 'Ошибка 502')
    assert.equal(parseErrorMessage({}, 404), 'Ошибка 404')
    assert.equal(parseErrorMessage({ message: '   ' }, 500), 'Ошибка 500')
    assert.equal(parseErrorMessage({ message: 123 }, 400), 'Ошибка 400')
  })
})

describe('fetchJson', () => {
  it('returns parsed JSON for OK responses and attaches default timeout signal', async () => {
    const originalFetch = globalThis.fetch
    let capturedUrl: string | URL | Request = ''
    let capturedInit: RequestInit | undefined

    globalThis.fetch = async (url, init) => {
      capturedUrl = url
      capturedInit = init
      return new Response(JSON.stringify({ ok: true, id: 7 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    try {
      const data = await fetchJson<{ ok: boolean; id: number }>('/api/v1/ping', {
        cache: 'no-store',
        headers: { 'X-CSRF-Token': 'tok' },
      })
      assert.deepEqual(data, { ok: true, id: 7 })
      assert.equal(capturedUrl, '/api/v1/ping')
      assert.equal(capturedInit?.cache, 'no-store')
      assert.deepEqual(capturedInit?.headers, { 'X-CSRF-Token': 'tok' })
      assert.ok(capturedInit?.signal instanceof AbortSignal)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('preserves caller-provided AbortSignal', async () => {
    const originalFetch = globalThis.fetch
    const controller = new AbortController()
    let capturedSignal: AbortSignal | null | undefined

    globalThis.fetch = async (_url, init) => {
      capturedSignal = init?.signal
      return new Response(JSON.stringify({ items: [] }), { status: 200 })
    }

    try {
      await fetchJson<{ items: unknown[] }>('/api/v1/items', { signal: controller.signal })
      assert.equal(capturedSignal, controller.signal)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('throws HttpError with server message on JSON error response', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ message: 'Доступ запрещён' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      })

    try {
      await assert.rejects(
        () => fetchJson('/api/v1/secret'),
        (err: unknown) => {
          assert.ok(err instanceof HttpError)
          assert.equal(err.status, 403)
          assert.equal(err.message, 'Доступ запрещён')
          return true
        },
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('throws HttpError with Russian fallback status on non-JSON error response', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => new Response('<html>Bad Gateway</html>', { status: 502 })

    try {
      await assert.rejects(
        () => fetchJson('/api/v1/broken'),
        (err: unknown) => {
          assert.ok(err instanceof HttpError)
          assert.equal(err.status, 502)
          assert.equal(err.message, 'Ошибка 502')
          return true
        },
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('returns undefined for 204 No Content responses', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => new Response(null, { status: 204 })

    try {
      const result = await fetchJson<undefined>('/api/v1/revoke', { method: 'POST' })
      assert.equal(result, undefined)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
