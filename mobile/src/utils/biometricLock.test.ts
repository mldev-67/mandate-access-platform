import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
// @ts-expect-error Node native TS stripping requires explicit .ts extension while tsconfig omits allowImportingTsExtensions
import { authenticateBiometric, verifyCorporatePin } from './biometricLock.ts'

const globalAuthHost = globalThis as Record<string, unknown>
const originalLocalAuth = globalAuthHost.__SEVER_LOCAL_AUTH__

afterEach(() => {
  if (originalLocalAuth === undefined) {
    delete globalAuthHost.__SEVER_LOCAL_AUTH__
  } else {
    globalAuthHost.__SEVER_LOCAL_AUTH__ = originalLocalAuth
  }
})

describe('authenticateBiometric', () => {
  it('fails closed when native biometric module is absent', async () => {
    delete globalAuthHost.__SEVER_LOCAL_AUTH__
    const res = await authenticateBiometric()
    assert.equal(res.success, false)
    assert.equal(res.method, 'biometric')
    assert.equal(res.error, 'Биометрия недоступна на этом устройстве. Введите корпоративный PIN-код.')
  })

  it('fails closed when native biometric module throws', async () => {
    globalAuthHost.__SEVER_LOCAL_AUTH__ = {
      authenticateAsync: async () => {
        throw new Error('biometric hardware unavailable')
      },
    }
    const res = await authenticateBiometric()
    assert.equal(res.success, false)
    assert.equal(res.method, 'biometric')
    assert.equal(res.error, 'Биометрия недоступна на этом устройстве. Введите корпоративный PIN-код.')
  })

  it('respects native biometric { success: false }', async () => {
    globalAuthHost.__SEVER_LOCAL_AUTH__ = {
      authenticateAsync: async () => ({ success: false }),
    }
    const res = await authenticateBiometric()
    assert.equal(res.success, false)
    assert.equal(res.method, 'biometric')
    assert.ok(res.error)
  })

  it('respects native biometric { success: true }', async () => {
    globalAuthHost.__SEVER_LOCAL_AUTH__ = {
      authenticateAsync: async () => ({ success: true }),
    }
    const res = await authenticateBiometric()
    assert.equal(res.success, true)
    assert.equal(res.method, 'biometric')
    assert.equal(res.error, undefined)
  })
})

describe('verifyCorporatePin', () => {
  it('rejects arbitrary 4-6 digit PINs', () => {
    assert.equal(verifyCorporatePin('1234').success, false)
    assert.equal(verifyCorporatePin('999999').success, false)
    assert.equal(verifyCorporatePin('1234', { demoMode: true }).success, false)
    assert.equal(verifyCorporatePin('999999', { expectedPin: '4829' }).success, false)
  })

  it('accepts demo PIN 1408 only when demoMode is explicitly true', () => {
    assert.equal(verifyCorporatePin('1408').success, false)
    assert.equal(verifyCorporatePin('1408', { demoMode: false }).success, false)
    const ok = verifyCorporatePin('1408', { demoMode: true })
    assert.equal(ok.success, true)
    assert.equal(ok.method, 'pin')
  })

  it('fails closed when expectedPin is missing or empty in real mode', () => {
    const missing = verifyCorporatePin('1408', { demoMode: false })
    assert.equal(missing.success, false)
    assert.ok(missing.error)

    const empty = verifyCorporatePin('', { expectedPin: '' })
    assert.equal(empty.success, false)
    assert.ok(empty.error)

    const whitespace = verifyCorporatePin('1408', { expectedPin: '   ' })
    assert.equal(whitespace.success, false)
    assert.ok(whitespace.error)
  })

  it('accepts only exact matching expectedPin', () => {
    assert.equal(verifyCorporatePin('4829', { expectedPin: '4829' }).success, true)
    assert.equal(verifyCorporatePin(' 4829 ', { expectedPin: ' 4829 ' }).success, true)
    assert.equal(verifyCorporatePin('1408', { expectedPin: '4829', demoMode: true }).success, false)
    assert.equal(verifyCorporatePin('4828', { expectedPin: '4829' }).success, false)
  })
})
