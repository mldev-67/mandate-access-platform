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
import { relativeRu, type PortalAlert } from '../types/models'
import { AppButton, EmptyState, OrgCodeBadge } from './ui'

export function NotificationsBellButton() {
  const { palette, unreadAlertsCount, setAlertsModalOpen } = useApp()
  const badgeText = unreadAlertsCount > 9 ? '9+' : String(unreadAlertsCount)

  return (
    <Pressable
      onPress={() => setAlertsModalOpen(true)}
      hitSlop={6}
      style={({ pressed }) => [
        styles.bellBtn,
        {
          backgroundColor: palette.surface,
          borderColor: palette.stroke,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
      accessibilityRole="button"
      accessibilityLabel={`Уведомления (${unreadAlertsCount})`}
    >
      <Ionicons name="notifications-outline" size={20} color={palette.text} />
      {unreadAlertsCount > 0 && (
        <View style={[styles.dot, { backgroundColor: palette.redSolid }]}>
          <Text style={styles.dotText}>{badgeText}</Text>
        </View>
      )}
    </Pressable>
  )
}

export function NotificationsModal() {
  const {
    palette,
    alertsModalOpen,
    setAlertsModalOpen,
    alerts,
    selectedOrg,
    isAllOrgsMode,
    unreadAlertsCount,
    markAllAlertsRead,
    markAlertRead,
    lastIdempotencyKey,
    setActiveTab,
  } = useApp()

  const visibleAlerts = alerts.filter(
    (a) => selectedOrg === 'all' || a.orgId === selectedOrg,
  )

  const handleOpenAlert = (item: PortalAlert) => {
    if (!item.read) markAlertRead(item.id)
    setAlertsModalOpen(false)
    if (item.linkTab) setActiveTab(item.linkTab)
  }

  return (
    <Modal
      visible={alertsModalOpen}
      transparent
      animationType="slide"
      onRequestClose={() => setAlertsModalOpen(false)}
    >
      <Pressable
        style={styles.backdrop}
        onPress={() => setAlertsModalOpen(false)}
        accessibilityRole="button"
        accessibilityLabel="Закрыть уведомления"
      >
        <Pressable
          accessible={false}
          style={[
            styles.sheet,
            { backgroundColor: palette.sheet, borderColor: palette.line },
          ]}
          onPress={() => {}}
        >
          <View style={[styles.header, { borderBottomColor: palette.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: palette.text }]}>
                Уведомления за 48 ч
              </Text>
              <Text style={[styles.subtitle, { color: palette.quiet }]}>
                Непрочитанных: {unreadAlertsCount}
                {isAllOrgsMode ? ' · все компании холдинга' : ''}
              </Text>
            </View>
            <Pressable
              onPress={() => setAlertsModalOpen(false)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Закрыть уведомления"
            >
              <Ionicons name="close" size={22} color={palette.subtle} />
            </Pressable>
          </View>

          <View style={[styles.actionsRow, { borderBottomColor: palette.line }]}>
            <AppButton
              label="Прочитать все"
              icon="checkmark-done-outline"
              variant="secondary"
              disabled={unreadAlertsCount === 0}
              onPress={markAllAlertsRead}
            />
            {lastIdempotencyKey && (
              <Text style={[styles.idemText, { color: palette.quiet }]} numberOfLines={1}>
                Idempotency-Key: {lastIdempotencyKey.slice(-14)}
              </Text>
            )}
          </View>

          <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={styles.list}>
            {visibleAlerts.length === 0 ? (
              <EmptyState
                icon="notifications-off-outline"
                title="Новых уведомлений за 2 суток нет"
                text="Как только появятся события по МЧД, ФНС или увольнениям, они отобразятся здесь."
              />
            ) : (
              visibleAlerts.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => handleOpenAlert(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.read ? '' : 'Непрочитанное уведомление: '}${item.title}`}
                  accessibilityState={{ selected: !item.read }}
                  style={[
                    styles.item,
                    {
                      backgroundColor: item.read ? palette.surface : palette.tint,
                      borderColor: item.read ? palette.line : palette.blueLine,
                    },
                  ]}
                >
                  <View style={styles.itemTop}>
                    <View
                      style={[
                        styles.unreadPip,
                        { backgroundColor: item.read ? 'transparent' : palette.link },
                      ]}
                    />
                    <Text
                      style={[styles.itemTitle, { color: palette.text }]}
                      numberOfLines={1}
                    >
                      {item.title}
                    </Text>
                    <Text style={[styles.itemTime, { color: palette.quiet }]}>
                      {relativeRu(item.createdAt)}
                    </Text>
                  </View>
                  <Text style={[styles.itemBody, { color: palette.subtle }]}>
                    {item.body}
                  </Text>
                  <View style={styles.itemFoot}>
                    {isAllOrgsMode && <OrgCodeBadge code={item.orgCode} />}
                    {item.linkTab && (
                      <Text style={[styles.linkText, { color: palette.link }]}>
                        Открыть раздел →
                      </Text>
                    )}
                  </View>
                </Pressable>
              ))
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const styles = StyleSheet.create({
  bellBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: '800',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 18, 30, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingBottom: 24,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: spacing.lg,
    borderBottomWidth: 1,
    gap: 10,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12.5,
    marginTop: 2,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  idemText: {
    fontSize: 11,
    flexShrink: 1,
  },
  list: {
    padding: spacing.md,
    gap: spacing.sm,
  },
  item: {
    borderRadius: radii.md,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  itemTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  unreadPip: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  itemTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '700',
  },
  itemTime: {
    fontSize: 11,
    fontWeight: '600',
  },
  itemBody: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  itemFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  linkText: {
    fontSize: 12,
    fontWeight: '700',
  },
})
