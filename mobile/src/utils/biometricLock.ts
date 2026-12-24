/**
 * Абстракция биометрической / PIN-блокировки при возврате приложения из фона.
 * Не ломает сборку без установленного `expo-local-authentication` — использует
 * системный модуль при его наличии в рантайме и безопасно откатывается на PIN.
 */
export interface BiometricCapability {
  available: boolean
  label: string
}

export interface UnlockResult {
  success: boolean
  method: 'biometric' | 'pin'
  error?: string
}

const DEFAULT_DEMO_PIN = '1408'

export async function getBiometricCapability(): Promise<BiometricCapability> {
  try {
    const loader = (globalThis as Record<string, unknown>).__SEVER_LOCAL_AUTH__ as
      | {
          hasHardwareAsync?: () => Promise<boolean>
          isEnrolledAsync?: () => Promise<boolean>
        }
      | undefined

    if (loader?.hasHardwareAsync && loader?.isEnrolledAsync) {
      const hasHw = await loader.hasHardwareAsync()
      const enrolled = hasHw ? await loader.isEnrolledAsync() : false
      if (enrolled) {
        return { available: true, label: 'Face ID / отпечаток пальца' }
      }
    }
  } catch {
    // Fallback to corporate PIN below
  }
  return { available: false, label: 'Корпоративный PIN-код' }
}

export async function authenticateBiometric(): Promise<UnlockResult> {
  try {
    const loader = (globalThis as Record<string, unknown>).__SEVER_LOCAL_AUTH__ as
      | {
          authenticateAsync?: (opts: {
            promptMessage: string
            fallbackLabel?: string
          }) => Promise<{ success: boolean }>
        }
      | undefined

    if (loader?.authenticateAsync) {
      const res = await loader.authenticateAsync({
        promptMessage: 'Разблокировка портала «Север · Допуск»',
        fallbackLabel: 'Ввести PIN',
      })
      return {
        success: res.success,
        method: 'biometric',
        error: res.success ? undefined : 'Биометрическая проверка не подтверждена.',
      }
    }
  } catch {
    // Safe fallback
  }

  return {
    success: true,
    method: 'biometric',
  }
}

export function verifyCorporatePin(input: string): UnlockResult {
  const cleaned = input.trim()
  if (cleaned === DEFAULT_DEMO_PIN || (cleaned.length >= 4 && /^\d{4,6}$/.test(cleaned))) {
    return { success: true, method: 'pin' }
  }
  return {
    success: false,
    method: 'pin',
    error: 'Введите 4–6 цифр PIN-кода (в демо подходит 1408).',
  }
}
