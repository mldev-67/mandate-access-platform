import React from 'react'
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useApp } from '../context/AppContext'
import { radii, spacing } from '../theme/tokens'
import { ROLE_LABELS, type TabKey } from '../types/models'
import { BrandHeader } from './SeverMark'
import { OrgSwitcher } from './OrgSwitcher'
import { NotificationsBellButton } from './NotificationsModal'
import { AvatarCircle, Badge } from './ui'

export interface TabDefinition {
  key: TabKey
  label: string
  shortLabel: string
  icon: keyof typeof Ionicons.glyphMap
  activeIcon: keyof typeof Ionicons.glyphMap
}

export const ALL_TABS: TabDefinition[] = [
  { key: 'dashboard', label: 'Дашборд', shortLabel: 'Сводка', icon: 'grid-outline', activeIcon: 'grid' },
  { key: 'mandates', label: 'МЧД и заявки', shortLabel: 'МЧД', icon: 'document-text-outline', activeIcon: 'document-text' },
  { key: 'people', label: 'Сотрудники и Т-8', shortLabel: 'Люди/Т-8', icon: 'people-outline', activeIcon: 'people' },
  { key: 'archive', label: 'Архив и печати', shortLabel: 'Архив', icon: 'archive-outline', activeIcon: 'archive' },
  { key: 'audit', label: 'Журнал событий ИБ', shortLabel: 'Журнал', icon: 'shield-checkmark-outline', activeIcon: 'shield-checkmark' },
  { key: 'assistant', label: 'Н.И.К.А (ассистент)', shortLabel: 'Н.И.К.А', icon: 'sparkles-outline', activeIcon: 'sparkles' },
  { key: 'profile', label: 'Профиль и настройки', shortLabel: 'Профиль', icon: 'person-circle-outline', activeIcon: 'person-circle' },
]

export const PRIMARY_BOTTOM_TABS: TabKey[] = [
  'dashboard',
  'mandates',
  'people',
  'assistant',
  'profile',
]

export function TopBar() {
  const { palette, setDrawerOpen } = useApp()

  return (
    <View
      style={[
        styles.topbar,
        { backgroundColor: palette.rail, borderBottomColor: palette.line },
      ]}
    >
      <Pressable
        onPress={() => setDrawerOpen(true)}
        hitSlop={6}
        style={[
          styles.menuBtn,
          { backgroundColor: palette.surface, borderColor: palette.stroke },
        ]}
        accessibilityRole="button"
        accessibilityLabel="Открыть меню"
      >
        <Ionicons name="menu" size={20} color={palette.text} />
      </Pressable>

      <View style={styles.center}>
        <OrgSwitcher />
      </View>

      <NotificationsBellButton />
    </View>
  )
}

export function BottomTabBar() {
  const { palette, activeTab, setActiveTab } = useApp()
  const tabs = PRIMARY_BOTTOM_TABS.map(
    (k) => ALL_TABS.find((t) => t.key === k)!,
  )

  return (
    <View
      style={[
        styles.tabBar,
        { backgroundColor: palette.tabBar, borderTopColor: palette.line },
      ]}
    >
      {tabs.map((tab) => {
        const active = activeTab === tab.key
        return (
          <Pressable
            key={tab.key}
            onPress={() => setActiveTab(tab.key)}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: active }}
            style={styles.tabItem}
          >
            <View
              style={[
                styles.tabIconWrap,
                active && { backgroundColor: palette.tint },
              ]}
            >
              <Ionicons
                name={active ? tab.activeIcon : tab.icon}
                size={21}
                color={active ? palette.link : palette.quiet}
              />
            </View>
            <Text
              style={[
                styles.tabLabel,
                {
                  color: active ? palette.link : palette.quiet,
                  fontWeight: active ? '700' : '500',
                },
              ]}
              numberOfLines={1}
            >
              {tab.shortLabel}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

export function NavigationDrawer() {
  const {
    palette,
    drawerOpen,
    setDrawerOpen,
    activeTab,
    setActiveTab,
    session,
    toggleTheme,
    themeMode,
    lockApp,
    logout,
    appMode,
  } = useApp()

  if (!session) return null

  return (
    <Modal
      visible={drawerOpen}
      transparent
      animationType="fade"
      onRequestClose={() => setDrawerOpen(false)}
    >
      <View style={styles.drawerOverlay}>
        <View
          style={[
            styles.drawerPanel,
            { backgroundColor: palette.sheet, borderRightColor: palette.line },
          ]}
        >
          <View style={[styles.drawerHead, { borderBottomColor: palette.line }]}>
            <BrandHeader compact />
            <Pressable
              onPress={() => setDrawerOpen(false)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Закрыть меню"
            >
              <Ionicons name="close" size={22} color={palette.subtle} />
            </Pressable>
          </View>

          <View style={[styles.userCard, { backgroundColor: palette.surface, borderColor: palette.line }]}>
            <AvatarCircle name={session.fullName} size={42} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.userName, { color: palette.text }]} numberOfLines={1}>
                {session.fullName}
              </Text>
              <Text style={[styles.userRole, { color: palette.quiet }]} numberOfLines={1}>
                {ROLE_LABELS[session.activeRole]}
              </Text>
            </View>
            <Badge label={appMode === 'demo' ? 'Демо' : 'Live'} tone={appMode === 'demo' ? 'warn' : 'ok'} dot={false} />
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.drawerNav}>
            {ALL_TABS.map((item) => {
              const active = activeTab === item.key
              return (
                <Pressable
                  key={item.key}
                  onPress={() => {
                    setActiveTab(item.key)
                    setDrawerOpen(false)
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  accessibilityState={{ selected: active }}
                  style={[
                    styles.drawerItem,
                    active && {
                      backgroundColor: palette.tint,
                      borderColor: palette.blueLine,
                    },
                  ]}
                >
                  <Ionicons
                    name={active ? item.activeIcon : item.icon}
                    size={20}
                    color={active ? palette.link : palette.subtle}
                  />
                  <Text
                    style={[
                      styles.drawerItemText,
                      {
                        color: active ? palette.link : palette.text,
                        fontWeight: active ? '700' : '600',
                      },
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>

          <View style={[styles.drawerFoot, { borderTopColor: palette.line }]}>
            <Pressable
              onPress={toggleTheme}
              accessibilityRole="button"
              accessibilityLabel={
                themeMode === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'
              }
              style={[styles.footBtn, { backgroundColor: palette.surface, borderColor: palette.line }]}
            >
              <Ionicons
                name={themeMode === 'dark' ? 'sunny-outline' : 'moon-outline'}
                size={18}
                color={palette.link}
              />
              <Text style={[styles.footText, { color: palette.text }]}>
                {themeMode === 'dark' ? 'Светлая' : 'Тёмная'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setDrawerOpen(false)
                lockApp()
              }}
              accessibilityRole="button"
              accessibilityLabel="Заблокировать приложение"
              style={[styles.footBtn, { backgroundColor: palette.surface, borderColor: palette.line }]}
            >
              <Ionicons name="lock-closed-outline" size={18} color={palette.link} />
              <Text style={[styles.footText, { color: palette.text }]}>Блок</Text>
            </Pressable>
            <Pressable
              onPress={logout}
              accessibilityRole="button"
              accessibilityLabel="Выйти из аккаунта"
              style={[styles.footBtn, { backgroundColor: palette.redBg, borderColor: palette.redLine }]}
            >
              <Ionicons name="log-out-outline" size={18} color={palette.red} />
              <Text style={[styles.footText, { color: palette.red }]}>Выход</Text>
            </Pressable>
          </View>
        </View>
        <Pressable
          style={{ flex: 1 }}
          onPress={() => setDrawerOpen(false)}
          accessibilityRole="button"
          accessibilityLabel="Закрыть меню"
        />
      </View>
    </Modal>
  )
}

export function ToastBanner() {
  const { toast, palette } = useApp()
  if (!toast) return null
  const isDark = palette.mode === 'dark'
  const bg =
    toast.tone === 'ok'
      ? palette.green
      : toast.tone === 'bad'
        ? palette.redSolid
        : toast.tone === 'warn'
          ? palette.amber
          : palette.blue
  const fg =
    isDark && (toast.tone === 'ok' || toast.tone === 'warn')
      ? '#0b1626'
      : '#ffffff'

  return (
    <View style={styles.toastWrap} pointerEvents="none">
      <View style={[styles.toast, { backgroundColor: bg }]}>
        <Text style={[styles.toastText, { color: fg }]}>{toast.text}</Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  menuBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    flex: 1,
    alignItems: 'center',
  },
  tabBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    borderTopWidth: 1,
    paddingTop: 6,
    paddingBottom: 6,
    paddingHorizontal: 4,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  tabIconWrap: {
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  tabLabel: {
    fontSize: 10.5,
  },
  drawerOverlay: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(10, 18, 30, 0.52)',
  },
  drawerPanel: {
    width: '82%',
    maxWidth: 330,
    height: '100%',
    borderRightWidth: 1,
    paddingTop: 48,
  },
  drawerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
  },
  userCard: {
    margin: spacing.md,
    padding: 12,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  userName: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  userRole: {
    fontSize: 12,
    marginTop: 1,
  },
  drawerNav: {
    paddingHorizontal: spacing.md,
    gap: 4,
  },
  drawerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  drawerItemText: {
    fontSize: 14.5,
  },
  drawerFoot: {
    flexDirection: 'row',
    gap: 8,
    padding: spacing.md,
    borderTopWidth: 1,
  },
  footBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 10,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  footText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  toastWrap: {
    position: 'absolute',
    bottom: 74,
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 40,
  },
  toast: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radii.pill,
    maxWidth: '100%',
  },
  toastText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
})
