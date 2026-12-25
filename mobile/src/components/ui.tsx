import React from 'react'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useApp } from '../context/AppContext'
import { radii, spacing, typography } from '../theme/tokens'
import { initials } from '../types/models'

export type BadgeTone = 'info' | 'ok' | 'warn' | 'bad' | 'neutral'

export function Badge({
  label,
  tone = 'info',
  dot = true,
}: {
  label: string
  tone?: BadgeTone
  dot?: boolean
}) {
  const { palette } = useApp()
  const colors =
    tone === 'ok'
      ? { fg: palette.green, bg: palette.greenBg, br: palette.greenLine }
      : tone === 'warn'
        ? { fg: palette.amber, bg: palette.amberBg, br: palette.amberLine }
        : tone === 'bad'
          ? { fg: palette.red, bg: palette.redBg, br: palette.redLine }
          : tone === 'neutral'
            ? { fg: palette.neutral, bg: palette.neutralBg, br: palette.line }
            : { fg: palette.link, bg: palette.tint, br: palette.blueLine }

  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: colors.bg, borderColor: colors.br },
      ]}
    >
      {dot && <View style={[styles.badgeDot, { backgroundColor: colors.fg }]} />}
      <Text style={[styles.badgeText, { color: colors.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  )
}

export function OrgCodeBadge({ code }: { code: string }) {
  const { palette } = useApp()
  return (
    <View
      style={[
        styles.orgBadge,
        {
          backgroundColor: palette.mode === 'dark' ? 'rgba(130,186,255,0.16)' : '#e6f0ff',
          borderColor: palette.blueLine,
        },
      ]}
    >
      <Text style={[styles.orgBadgeText, { color: palette.link }]}>{code}</Text>
    </View>
  )
}

export function Card({
  children,
  style,
}: {
  children: React.ReactNode
  style?: ViewStyle
}) {
  const { palette } = useApp()
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: palette.glass,
          borderColor: palette.line,
          shadowColor: palette.shadow,
        },
        style,
      ]}
    >
      {children}
    </View>
  )
}

export function KpiCard({
  label,
  value,
  sub,
  tone = 'info',
  active = false,
  onPress,
}: {
  label: string
  value: number | string
  sub: string
  tone?: BadgeTone
  active?: boolean
  onPress?: () => void
}) {
  const { palette } = useApp()
  const accent =
    tone === 'ok'
      ? palette.green
      : tone === 'warn'
        ? palette.amber
        : tone === 'bad'
          ? palette.red
          : tone === 'neutral'
            ? palette.neutral
            : palette.link

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : 'summary'}
      accessibilityLabel={`${label}: ${value}. ${sub}`}
      accessibilityState={{ selected: active, disabled: !onPress }}
      style={({ pressed }) => [
        styles.kpiCard,
        {
          backgroundColor: active
            ? palette.tint
            : palette.glass,
          borderColor: active ? palette.blueLine : palette.line,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={styles.kpiTop}>
        <Text style={[styles.kpiLabel, { color: palette.subtle }]} numberOfLines={2}>
          {label}
        </Text>
        <View style={[styles.kpiDot, { backgroundColor: accent }]} />
      </View>
      <Text style={[styles.kpiValue, { color: palette.text }]}>{value}</Text>
      <Text style={[styles.kpiSub, { color: palette.quiet }]} numberOfLines={1}>
        {sub}
      </Text>
    </Pressable>
  )
}

export function AppButton({
  label,
  onPress,
  variant = 'secondary',
  icon,
  disabled,
  loading,
  style,
}: {
  label: string
  onPress: () => void
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
  icon?: keyof typeof Ionicons.glyphMap
  disabled?: boolean
  loading?: boolean
  style?: ViewStyle
}) {
  const { palette } = useApp()
  const bg =
    variant === 'primary'
      ? palette.blue
      : variant === 'danger'
        ? palette.redBg
        : variant === 'ghost'
          ? 'transparent'
          : palette.surface
  const border =
    variant === 'primary'
      ? palette.blue
      : variant === 'danger'
        ? palette.redLine
        : variant === 'ghost'
          ? 'transparent'
          : palette.stroke
  const fg =
    variant === 'primary'
      ? palette.white
      : variant === 'danger'
        ? palette.red
        : palette.link

  return (
    <Pressable
      disabled={disabled || loading}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: bg,
          borderColor: border,
          opacity: disabled ? 0.5 : pressed ? 0.82 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fg} />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={16} color={fg} />}
          <Text style={[styles.buttonText, { color: fg }]} numberOfLines={1}>
            {label}
          </Text>
        </>
      )}
    </Pressable>
  )
}

export function SearchField({
  value,
  onChangeText,
  placeholder = 'Поиск…',
}: {
  value: string
  onChangeText: (val: string) => void
  placeholder?: string
}) {
  const { palette } = useApp()
  return (
    <View
      style={[
        styles.searchWrap,
        { backgroundColor: palette.surface, borderColor: palette.stroke },
      ]}
    >
      <Ionicons name="search-outline" size={18} color={palette.quiet} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={palette.quiet}
        style={[styles.searchInput, { color: palette.text }]}
        clearButtonMode="while-editing"
      />
      {value.length > 0 && (
        <Pressable
          onPress={() => onChangeText('')}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Очистить поиск"
        >
          <Ionicons name="close-circle" size={18} color={palette.quiet} />
        </Pressable>
      )}
    </View>
  )
}

export function FormInput({
  label,
  style,
  ...props
}: TextInputProps & { label: string }) {
  const { palette } = useApp()
  return (
    <View style={styles.fieldGroup}>
      <Text style={[styles.fieldLabel, { color: palette.subtle }]}>{label}</Text>
      <TextInput
        placeholderTextColor={palette.quiet}
        style={[
          styles.input,
          {
            backgroundColor: palette.surface,
            borderColor: palette.stroke,
            color: palette.text,
          },
          props.multiline && styles.textarea,
          style,
        ]}
        {...props}
      />
    </View>
  )
}

export function AvatarCircle({ name, size = 40 }: { name: string; size?: number }) {
  const { palette } = useApp()
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: palette.tint,
        borderWidth: 1,
        borderColor: palette.blueLine,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: palette.link, fontWeight: '700', fontSize: Math.max(12, size * 0.34) }}>
        {initials(name)}
      </Text>
    </View>
  )
}

export function EmptyState({
  icon = 'folder-open-outline',
  title,
  text,
}: {
  icon?: keyof typeof Ionicons.glyphMap
  title: string
  text?: string
}) {
  const { palette } = useApp()
  return (
    <View style={styles.empty}>
      <Ionicons name={icon} size={32} color={palette.quiet} />
      <Text style={[styles.emptyTitle, { color: palette.text }]}>{title}</Text>
      {text && <Text style={[styles.emptyText, { color: palette.quiet }]}>{text}</Text>}
    </View>
  )
}

export function Banner({
  title,
  text,
  tone = 'warn',
  icon,
}: {
  title: string
  text?: string
  tone?: 'info' | 'warn' | 'bad' | 'ok'
  icon?: keyof typeof Ionicons.glyphMap
}) {
  const { palette } = useApp()
  const c =
    tone === 'bad'
      ? { bg: palette.redBg, br: palette.redLine, fg: palette.red, ic: 'warning-outline' as const }
      : tone === 'ok'
        ? { bg: palette.greenBg, br: palette.greenLine, fg: palette.green, ic: 'checkmark-circle-outline' as const }
        : tone === 'info'
          ? { bg: palette.tint, br: palette.blueLine, fg: palette.link, ic: 'information-circle-outline' as const }
          : { bg: palette.amberBg, br: palette.amberLine, fg: palette.amber, ic: 'alert-circle-outline' as const }

  return (
    <View style={[styles.banner, { backgroundColor: c.bg, borderColor: c.br }]}>
      <Ionicons name={icon ?? c.ic} size={18} color={c.fg} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.bannerTitle, { color: c.fg }]}>{title}</Text>
        {text && <Text style={[styles.bannerText, { color: palette.subtle }]}>{text}</Text>}
      </View>
    </View>
  )
}

export function SectionTitle({ title, right }: { title: string; right?: React.ReactNode }) {
  const { palette } = useApp()
  return (
    <View style={styles.sectionHeader}>
      <Text style={[styles.sectionTitle, { color: palette.text }]}>{title}</Text>
      {right}
    </View>
  )
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  badgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  badgeText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  orgBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 7,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  orgBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  card: {
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 2,
  },
  kpiCard: {
    flexBasis: '47.5%',
    flexGrow: 1,
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: 13,
    gap: 4,
  },
  kpiTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 6,
  },
  kpiLabel: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
    lineHeight: 16,
  },
  kpiDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginTop: 4,
  },
  kpiValue: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.6,
    marginTop: 2,
  },
  kpiSub: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  button: {
    minHeight: 40,
    borderRadius: radii.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  buttonText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    minHeight: 42,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
    paddingVertical: 8,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    fontSize: 14.5,
    fontWeight: '500',
  },
  textarea: {
    minHeight: 88,
    textAlignVertical: 'top',
  },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 28,
    paddingHorizontal: 16,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyText: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  bannerTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  bannerText: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    ...typography.h3,
  },
})
