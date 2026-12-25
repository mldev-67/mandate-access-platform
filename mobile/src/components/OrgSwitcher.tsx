import React, { useState } from 'react'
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
import { Badge, OrgCodeBadge } from './ui'

export function OrgSwitcher() {
  const {
    palette,
    session,
    selectedOrg,
    setSelectedOrg,
    availableOrgs,
    isAllOrgsMode,
    activeOrgLabel,
  } = useApp()
  const [open, setOpen] = useState(false)

  if (!session) return null
  const isSecurity = session.activeRole === 'security'
  const canSwitch = isSecurity || availableOrgs.length > 1

  return (
    <>
      <Pressable
        disabled={!canSwitch}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Выбрать организацию: ${activeOrgLabel}`}
        accessibilityState={{ disabled: !canSwitch, expanded: open }}
        style={({ pressed }) => [
          styles.trigger,
          {
            backgroundColor: palette.surface,
            borderColor: palette.stroke,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <Ionicons
          name={isAllOrgsMode ? 'layers-outline' : 'business-outline'}
          size={16}
          color={palette.link}
        />
        <Text style={[styles.triggerText, { color: palette.text }]} numberOfLines={1}>
          {activeOrgLabel}
        </Text>
        {canSwitch && (
          <Ionicons name="chevron-down" size={15} color={palette.quiet} />
        )}
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setOpen(false)}
          accessibilityRole="button"
          accessibilityLabel="Закрыть выбор компании"
        >
          <Pressable
            accessible={false}
            style={[
              styles.sheet,
              { backgroundColor: palette.sheet, borderColor: palette.line },
            ]}
            onPress={() => {}}
          >
            <View style={[styles.sheetHeader, { borderBottomColor: palette.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.sheetTitle, { color: palette.text }]}>
                  Выбор компании холдинга
                </Text>
                <Text style={[styles.sheetSub, { color: palette.quiet }]}>
                  {isSecurity
                    ? 'Единый отдел ИБ: переключение без повторной авторизации'
                    : 'Доступные юрлица по вашим назначениям'}
                </Text>
              </View>
              <Pressable
                onPress={() => setOpen(false)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Закрыть выбор компании"
              >
                <Ionicons name="close" size={22} color={palette.subtle} />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={styles.list}>
              {isSecurity && (
                <Pressable
                  onPress={() => {
                    setSelectedOrg('all')
                    setOpen(false)
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Все компании холдинга"
                  accessibilityState={{ selected: selectedOrg === 'all' }}
                  style={[
                    styles.row,
                    {
                      backgroundColor: selectedOrg === 'all' ? palette.tint : palette.surface,
                      borderColor: selectedOrg === 'all' ? palette.blueLine : palette.line,
                    },
                  ]}
                >
                  <Ionicons name="layers" size={20} color={palette.link} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTitle, { color: palette.text }]}>
                      Все компании
                    </Text>
                    <Text style={[styles.rowSub, { color: palette.quiet }]}>
                      Сводный режим по всем 10 юрлицам холдинга
                    </Text>
                  </View>
                  {selectedOrg === 'all' && <Badge label="Активно" tone="ok" />}
                </Pressable>
              )}

              {availableOrgs.map((org) => {
                const active = selectedOrg === org.id
                return (
                  <Pressable
                    key={org.id}
                    onPress={() => {
                      setSelectedOrg(org.id)
                      setOpen(false)
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Выбрать компанию ${org.title}`}
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.row,
                      {
                        backgroundColor: active ? palette.tint : palette.surface,
                        borderColor: active ? palette.blueLine : palette.line,
                      },
                    ]}
                  >
                    <OrgCodeBadge code={org.code} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.rowTitle, { color: palette.text }]} numberOfLines={1}>
                        {org.title}
                      </Text>
                      <Text style={[styles.rowSub, { color: palette.quiet }]}>
                        {org.city}
                        {org.hq ? ` · ${org.hq}` : ''}
                      </Text>
                    </View>
                    {active && (
                      <Ionicons name="checkmark-circle" size={20} color={palette.link} />
                    )}
                  </Pressable>
                )
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radii.md,
    borderWidth: 1,
    minHeight: 36,
    maxWidth: 230,
  },
  triggerText: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 18, 30, 0.55)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  sheet: {
    borderRadius: radii.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: spacing.lg,
    borderBottomWidth: 1,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  sheetSub: {
    fontSize: 12.5,
    marginTop: 2,
  },
  list: {
    padding: spacing.md,
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 12,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  rowSub: {
    fontSize: 12,
    marginTop: 2,
  },
})
