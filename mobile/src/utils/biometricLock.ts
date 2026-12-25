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

interface LocalAuthModule {
  hasHardwareAsync?: () => Promise<boolean>
  isEnrolledAsync?: () => Promise<boolean>
  authenticateAsync?: (opts: {
    promptMessage: string
    fallbackLabel?: string
  }) => Promise<{ success: boolean }>
}

async function resolveLocalAuthModule(): Promise<LocalAuthModule | undefined> {
  const injected = (globalThis as Record<string, unknown>).__SEVER_LOCAL_AUTH__ as
    | LocalAuthModule
    | undefined
  if (injected) return injected

  try {
    const mod = (await import('expo-local-authentication')) as LocalAuthModule & {
      default?: LocalAuthModule
    }
    return mod?.authenticateAsync || mod?.hasHardwareAsync ? mod : mod?.default
  } catch {
    return undefined
  }
}

export async function getBiometricCapability(): Promise<BiometricCapability> {
  try {
    const loader = await resolveLocalAuthModule()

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
    const loader = await resolveLocalAuthModule()

    if (loader?.authenticateAsync) {
      const res = await loader.authenticateAsync({
        promptMessage: 'Разблокировка портала «Север»',
        fallbackLabel: 'Ввести PIN',
      })
      return {
        success: res.success,
        method: 'biometric',
        error: res.success ? undefined : 'Биометрическая проверка не подтверждена.',
      }
    }
  } catch {
    // Fail closed below when native biometric module throws
  }

  return {
    success: false,
    method: 'biometric',
    error: 'Биометрия недоступна на этом устройстве. Введите корпоративный PIN-код.',
  }
}

export interface VerifyPinOptions {
  expectedPin?: string
  demoMode?: boolean
}

export function verifyCorporatePin(input: string, options?: VerifyPinOptions): UnlockResult {
  const cleaned = input.trim()

  if (options?.expectedPin !== undefined) {
    const expected = options.expectedPin.trim()
    if (!expected) {
      return {
        success: false,
        method: 'pin',
        error: 'Корпоративный PIN не настроен. Выполните повторный вход.',
      }
    }
    if (cleaned === expected) {
      return { success: true, method: 'pin' }
    }
    return {
      success: false,
      method: 'pin',
      error: 'Неверный корпоративный PIN-код.',
    }
  }

  if (options?.demoMode === true) {
    if (cleaned === DEFAULT_DEMO_PIN) {
      return { success: true, method: 'pin' }
    }
    return {
      success: false,
      method: 'pin',
      error: 'Неверный демо PIN-код (в демо используется 1408).',
    }
  }

  return {
    success: false,
    method: 'pin',
    error: 'Корпоративный PIN не настроен. Выполните повторный вход.',
  }
}
