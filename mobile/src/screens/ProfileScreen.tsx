import React from 'react'
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import { useApp } from '../context/AppContext'
import { spacing, typography } from '../theme/tokens'
import { ROLE_LABELS } from '../types/models'
import {
  AppButton,
  AvatarCircle,
  Badge,
  Card,
  SectionTitle,
} from '../components/ui'

export function ProfileScreen() {
  const {
    palette,
    session,
    themeMode,
    toggleTheme,
    activeOrgLabel,
    isAllOrgsMode,
    appMode,
    vpnStatus,
    biometricEnabled,
    setBiometricEnabled,
    lockApp,
    logout,
    setActiveTab,
  } = useApp()

  if (!session) return null

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.scroll}>
      <Text style={[styles.h1, { color: palette.text }]}>
        Профиль и настройки
      </Text>

      <Card>
        <View style={styles.profileHead}>
          <AvatarCircle name={session.fullName} size={56} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={[styles.name, { color: palette.text }]}>
              {session.fullName}
            </Text>
            <Text style={[styles.sub, { color: palette.subtle }]}>
              Логин: {session.login}
            </Text>
            <Badge label={ROLE_LABELS[session.activeRole]} tone="info" />
          </View>
        </View>
      </Card>

      <Card>
        <SectionTitle title="Рабочий контур" />
        <View style={[styles.row, { borderTopColor: palette.line }]}>
          <Text style={[styles.rowLabel, { color: palette.subtle }]}>Компания</Text>
          <Text style={[styles.rowVal, { color: palette.text }]} numberOfLines={1}>
            {activeOrgLabel}
          </Text>
        </View>
        {isAllOrgsMode && (
          <View style={[styles.row, { borderTopColor: palette.line }]}>
            <Text style={[styles.rowLabel, { color: palette.subtle }]}>Режим ИБ</Text>
            <Badge label="Все 10 юрлиц" tone="ok" />
          </View>
        )}
        <View style={[styles.row, { borderTopColor: palette.line }]}>
          <Text style={[styles.rowLabel, { color: palette.subtle }]}>Источник данных</Text>
          <Badge
            label={appMode === 'demo' ? 'Демо-стенд' : 'Live API (portal.sever.net)'}
            tone={appMode === 'demo' ? 'warn' : 'ok'}
          />
        </View>
        <View style={[styles.row, { borderTopColor: palette.line }]}>
          <Text style={[styles.rowLabel, { color: palette.subtle }]}>WireGuard VPN</Text>
          <Badge
            label={vpnStatus === 'connected' ? 'Активен' : 'Не подключён'}
            tone={vpnStatus === 'connected' ? 'ok' : 'bad'}
          />
        </View>
      </Card>

      <Card>
        <SectionTitle title="Безопасность и 2FA" />
        <View style={[styles.row, { borderTopColor: palette.line }]}>
          <Text style={[styles.rowLabel, { color: palette.subtle }]}>TOTP-аутентификатор</Text>
          <Badge label={session.totpEnabled ? 'Включён' : 'Отключён'} tone={session.totpEnabled ? 'ok' : 'bad'} />
        </View>
        <View style={[styles.row, { borderTopColor: palette.line }]}>
          <Text style={[styles.rowLabel, { color: palette.subtle }]}>Аппаратный ключ FIDO2</Text>
          <Badge
            label={session.hardwareKeyRegistered ? 'Привязан' : 'Не привязан'}
            tone={session.hardwareKeyRegistered ? 'ok' : 'neutral'}
          />
        </View>
        <View style={[styles.row, { borderTopColor: palette.line }]}>
          <Text style={[styles.rowLabel, { color: palette.subtle }]}>Email-OTP</Text>
          <Badge label="Отключён политикой ИБ" tone="neutral" />
        </View>
        <View style={[styles.row, { borderTopColor: palette.line }]}>
          <Text style={[styles.rowLabel, { color: palette.subtle }]}>
            Биометрия / PIN после фона
          </Text>
          <Switch
            value={biometricEnabled}
            onValueChange={setBiometricEnabled}
            trackColor={{ false: palette.line, true: palette.blue }}
          />
        </View>
      </Card>

      <Card>
        <SectionTitle title="Оформление" />
        <View style={[styles.row, { borderTopColor: palette.line }]}>
          <Text style={[styles.rowLabel, { color: palette.subtle }]}>
            Тёмная тема
          </Text>
          <Switch
            value={themeMode === 'dark'}
            onValueChange={toggleTheme}
            trackColor={{ false: palette.line, true: palette.blue }}
          />
        </View>
      </Card>

      <View style={styles.actions}>
        <AppButton
          label="Открыть журнал событий ИБ"
          icon="shield-checkmark-outline"
          onPress={() => setActiveTab('audit')}
        />
        <AppButton
          label="Заблокировать экран сейчас"
          icon="lock-closed-outline"
          onPress={lockApp}
        />
        <AppButton
          label="Выйти из портала"
          icon="log-out-outline"
          variant="danger"
          onPress={logout}
        />
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: 28,
  },
  h1: {
    ...typography.h1,
  },
  profileHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  name: {
    fontSize: 17,
    fontWeight: '700',
  },
  sub: {
    fontSize: 13,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 10,
    marginTop: 2,
    borderTopWidth: 1,
  },
  rowLabel: {
    fontSize: 13.5,
    fontWeight: '500',
    flex: 1,
  },
  rowVal: {
    fontSize: 13.5,
    fontWeight: '700',
    maxWidth: '58%',
    textAlign: 'right',
  },
  actions: {
    gap: 10,
    marginTop: 4,
  },
})
