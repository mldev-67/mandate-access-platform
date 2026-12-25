import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { useApp } from '../context/AppContext'
import {
  authenticateBiometric,
  getBiometricCapability,
  verifyCorporatePin,
} from '../utils/biometricLock'
import { radii, spacing } from '../theme/tokens'
import { SeverMark } from './SeverMark'
import { AppButton, Banner, FormInput } from './ui'

export function LockScreen() {
  const { palette, session, appMode, unlockApp, logout } = useApp()
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [bioLabel, setBioLabel] = useState('Биометрия / PIN')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void getBiometricCapability().then((cap) => setBioLabel(cap.label))
  }, [])

  const handleBiometric = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await authenticateBiometric()
      if (res.success) {
        unlockApp()
      } else {
        setError(res.error ?? 'Не удалось подтвердить личность.')
      }
    } finally {
      setBusy(false)
    }
  }

  const handlePinUnlock = () => {
    setError('')
    const res = verifyCorporatePin(pin, { demoMode: appMode === 'demo' })
    if (res.success) {
      setPin('')
      unlockApp()
    } else {
      setError(res.error ?? 'Неверный PIN-код.')
    }
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: palette.canvas }]}>
      <View
        style={[
          styles.card,
          { backgroundColor: palette.glass, borderColor: palette.line },
        ]}
      >
        <View style={styles.top}>
          <SeverMark size={40} />
          <View style={[styles.lockBadge, { backgroundColor: palette.tint, borderColor: palette.blueLine }]}>
            <Ionicons name="lock-closed" size={16} color={palette.link} />
          </View>
        </View>
        <Text style={[styles.title, { color: palette.text }]}>
          Сессия заблокирована
        </Text>
        <Text style={[styles.sub, { color: palette.subtle }]}>
          Приложение вернулось из фона. Подтвердите доступ для{' '}
          <Text style={{ fontWeight: '700', color: palette.text }}>
            {session?.fullName ?? session?.login}
          </Text>
          .
        </Text>

        {error.length > 0 && <Banner title={error} tone="bad" />}

        <AppButton
          label={`Разблокировать (${bioLabel})`}
          icon="finger-print-outline"
          variant="primary"
          loading={busy}
          onPress={() => void handleBiometric()}
        />

        <View style={styles.dividerRow}>
          <View style={[styles.line, { backgroundColor: palette.line }]} />
          <Text style={[styles.orText, { color: palette.quiet }]}>или PIN-код</Text>
          <View style={[styles.line, { backgroundColor: palette.line }]} />
        </View>

        <FormInput
          label={appMode === 'demo' ? 'Корпоративный PIN (демо: 1408)' : 'Корпоративный PIN'}
          value={pin}
          onChangeText={setPin}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={6}
          placeholder="••••"
        />

        <View style={styles.btnRow}>
          <AppButton
            label="Войти по PIN"
            icon="keypad-outline"
            variant="secondary"
            onPress={handlePinUnlock}
            style={{ flex: 1 }}
          />
          <AppButton
            label="Выйти"
            icon="log-out-outline"
            variant="danger"
            onPress={logout}
          />
        </View>
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.xl,
  },
  card: {
    borderRadius: radii.xl,
    borderWidth: 1,
    padding: spacing.xl,
    gap: 14,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  lockBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  sub: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 2,
  },
  line: {
    flex: 1,
    height: 1,
  },
  orText: {
    fontSize: 12,
    fontWeight: '600',
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
  },
})
