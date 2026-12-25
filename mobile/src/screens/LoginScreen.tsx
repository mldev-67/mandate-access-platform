import React, { useEffect, useState } from 'react'
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { useApp } from '../context/AppContext'
import { radii, spacing } from '../theme/tokens'
import { ROLE_LABELS, type RoleKey } from '../types/models'
import { BrandHeader } from '../components/SeverMark'
import { AppButton, Badge, Banner, Card, FormInput } from '../components/ui'

const DEMO_ROLES: { role: RoleKey; hint: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { role: 'security', hint: 'Все 10 компаний · ИБ без МЧД', icon: 'shield-checkmark-outline' },
  { role: 'director', hint: 'Подпись МЧД и увольнения', icon: 'ribbon-outline' },
  { role: 'legal', hint: 'holderInfo без ИНН/СНИЛС', icon: 'scale-outline' },
  { role: 'hr', hint: 'Т-8, печати и АДВ-2', icon: 'people-outline' },
  { role: 'manager', hint: 'Согласование отдела', icon: 'briefcase-outline' },
  { role: 'employee', hint: 'Заявки и Н.И.К.А', icon: 'person-outline' },
]

export function LoginScreen() {
  const {
    palette,
    themeMode,
    toggleTheme,
    appMode,
    setAppMode,
    vpnStatus,
    checkVpn,
    loginDemo,
    loginLive,
  } = useApp()

  const [login, setLogin] = useState('a.morozov')
  const [password, setPassword] = useState('')
  const [secondFactor, setSecondFactor] = useState<'totp' | 'hardware_key'>('totp')
  const [totpCode, setTotpCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void checkVpn()
  }, [checkVpn])

  const vpnLabel =
    vpnStatus === 'connected'
      ? 'WireGuard активен · portal.sever.net'
      : vpnStatus === 'connecting'
        ? 'Проверка туннеля portal.sever.net…'
        : 'VPN не обнаружен · portal.sever.net'
  const vpnTone =
    vpnStatus === 'connected' ? 'ok' : vpnStatus === 'connecting' ? 'warn' : 'bad'

  const handleLiveLogin = async () => {
    setError('')
    setBusy(true)
    try {
      await loginLive(login, password, secondFactor, totpCode)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка входа.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.canvas }]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.header}>
            <BrandHeader />
            <Pressable
              onPress={toggleTheme}
              style={[
                styles.themeBtn,
                { backgroundColor: palette.surface, borderColor: palette.stroke },
              ]}
              accessibilityRole="button"
              accessibilityLabel={
                themeMode === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'
              }
            >
              <Ionicons
                name={themeMode === 'dark' ? 'sunny-outline' : 'moon-outline'}
                size={20}
                color={palette.link}
              />
            </Pressable>
          </View>

          <Card>
            <View style={styles.vpnRow}>
              <Badge label={vpnLabel} tone={vpnTone} />
              <Pressable
                onPress={() => void checkVpn()}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Проверить подключение VPN"
              >
                <Ionicons name="refresh" size={18} color={palette.link} />
              </Pressable>
            </View>

            <View
              style={[
                styles.modeSwitch,
                { backgroundColor: palette.neutralBg, borderColor: palette.line },
              ]}
            >
              <Pressable
                onPress={() => setAppMode('demo')}
                accessibilityRole="tab"
                accessibilityLabel="Демо-режим"
                accessibilityState={{ selected: appMode === 'demo' }}
                style={[
                  styles.modeBtn,
                  appMode === 'demo' && {
                    backgroundColor: palette.surface,
                    borderColor: palette.blueLine,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.modeText,
                    { color: appMode === 'demo' ? palette.link : palette.subtle },
                  ]}
                >
                  Демо-режим
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setAppMode('live')}
                accessibilityRole="tab"
                accessibilityLabel="Реальный API"
                accessibilityState={{ selected: appMode === 'live' }}
                style={[
                  styles.modeBtn,
                  appMode === 'live' && {
                    backgroundColor: palette.surface,
                    borderColor: palette.blueLine,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.modeText,
                    { color: appMode === 'live' ? palette.link : palette.subtle },
                  ]}
                >
                  Реальный API
                </Text>
              </Pressable>
            </View>

            {appMode === 'live' && (
              <Text style={[styles.endpoint, { color: palette.quiet }]}>
                https://portal.sever.net/api/v1/
              </Text>
            )}
          </Card>

          {appMode === 'live' ? (
            <Card>
              <Text style={[styles.cardTitle, { color: palette.text }]}>
                Корпоративный вход (Север ID)
              </Text>
              <Text style={[styles.cardSub, { color: palette.subtle }]}>
                Доступен только второй фактор TOTP или аппаратный ключ FIDO2. Отправка кодов по e-mail отключена политикой ИБ.
              </Text>

              {error.length > 0 && <Banner title={error} tone="bad" />}

              <FormInput
                label="Корпоративный логин"
                value={login}
                onChangeText={setLogin}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="a.morozov"
              />
              <FormInput
                label="Пароль"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                placeholder="••••••••"
              />

              <Text style={[styles.factorLabel, { color: palette.subtle }]}>
                Второй фактор (без email-OTP)
              </Text>
              <View style={styles.factorRow}>
                <Pressable
                  onPress={() => setSecondFactor('totp')}
                  accessibilityRole="radio"
                  accessibilityLabel="Второй фактор: TOTP-код"
                  accessibilityState={{ checked: secondFactor === 'totp' }}
                  style={[
                    styles.factorBtn,
                    {
                      backgroundColor:
                        secondFactor === 'totp' ? palette.tint : palette.surface,
                      borderColor:
                        secondFactor === 'totp' ? palette.blueLine : palette.stroke,
                    },
                  ]}
                >
                  <Ionicons name="time-outline" size={16} color={palette.link} />
                  <Text style={[styles.factorText, { color: palette.text }]}>
                    TOTP-код
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setSecondFactor('hardware_key')}
                  accessibilityRole="radio"
                  accessibilityLabel="Второй фактор: аппаратный ключ"
                  accessibilityState={{ checked: secondFactor === 'hardware_key' }}
                  style={[
                    styles.factorBtn,
                    {
                      backgroundColor:
                        secondFactor === 'hardware_key' ? palette.tint : palette.surface,
                      borderColor:
                        secondFactor === 'hardware_key' ? palette.blueLine : palette.stroke,
                    },
                  ]}
                >
                  <Ionicons name="key-outline" size={16} color={palette.link} />
                  <Text style={[styles.factorText, { color: palette.text }]}>
                    Аппаратный ключ
                  </Text>
                </Pressable>
              </View>

              {secondFactor === 'totp' ? (
                <FormInput
                  label="6-значный код из приложения-аутентификатора"
                  value={totpCode}
                  onChangeText={setTotpCode}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="123456"
                />
              ) : (
                <Banner
                  title="Подключите ключ FIDO2 / WebAuthn"
                  text="Подтвердите касание на аппаратном токене после нажатия кнопки входа."
                  tone="info"
                  icon="key-outline"
                />
              )}

              <AppButton
                label="Войти через Север ID"
                icon="lock-closed-outline"
                variant="primary"
                loading={busy}
                onPress={() => void handleLiveLogin()}
              />
            </Card>
          ) : (
            <Card>
              <Text style={[styles.cardTitle, { color: palette.text }]}>
                Быстрый вход в демо-стенд
              </Text>
              <Text style={[styles.cardSub, { color: palette.subtle }]}>
                Просмотр всех экранов и 10 юрлиц холдинга «Северный меридиан» без активного WireGuard VPN.
              </Text>

              <View style={styles.rolesGrid}>
                {DEMO_ROLES.map((item) => (
                  <Pressable
                    key={item.role}
                    onPress={() => loginDemo(item.role)}
                    accessibilityRole="button"
                    accessibilityLabel={`Войти в демо как ${ROLE_LABELS[item.role]}`}
                    style={({ pressed }) => [
                      styles.roleTile,
                      {
                        backgroundColor: palette.surface,
                        borderColor: palette.line,
                        opacity: pressed ? 0.8 : 1,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.roleIcon,
                        { backgroundColor: palette.tint, borderColor: palette.blueLine },
                      ]}
                    >
                      <Ionicons name={item.icon} size={18} color={palette.link} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.roleName, { color: palette.text }]}>
                        {ROLE_LABELS[item.role]}
                      </Text>
                      <Text style={[styles.roleHint, { color: palette.quiet }]} numberOfLines={1}>
                        {item.hint}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={palette.quiet} />
                  </Pressable>
                ))}
              </View>
            </Card>
          )}

          <Text style={[styles.footNote, { color: palette.quiet }]}>
            Автоблокировка по биометрии или PIN активируется при возврате из фона.
            Приватные ключи WireGuard на устройстве не сохраняются.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  scroll: {
    padding: spacing.lg,
    gap: spacing.lg,
    paddingBottom: 40,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  themeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vpnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  modeSwitch: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: radii.md,
    borderWidth: 1,
    gap: 4,
    marginTop: 4,
  },
  modeBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  modeText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  endpoint: {
    fontSize: 11.5,
    textAlign: 'center',
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  cardSub: {
    fontSize: 13,
    lineHeight: 18,
  },
  factorLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 4,
  },
  factorRow: {
    flexDirection: 'row',
    gap: 10,
  },
  factorBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 10,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  factorText: {
    fontSize: 13,
    fontWeight: '700',
  },
  rolesGrid: {
    gap: 9,
    marginTop: 4,
  },
  roleTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 12,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  roleIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roleName: {
    fontSize: 14,
    fontWeight: '700',
  },
  roleHint: {
    fontSize: 12,
    marginTop: 1,
  },
  footNote: {
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
    paddingHorizontal: 8,
  },
})
