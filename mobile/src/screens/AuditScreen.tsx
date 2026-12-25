import React, { useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useApp } from '../context/AppContext'
import { radii, spacing, typography } from '../theme/tokens'
import {
  AUDIT_CATEGORY_LABELS,
  formatTimeRu,
  type AuditCategory,
} from '../types/models'
import {
  Badge,
  Banner,
  Card,
  EmptyState,
  FormInput,
  OrgCodeBadge,
  SearchField,
} from '../components/ui'

const CATEGORIES: AuditCategory[] = [
  'all',
  'security',
  'fns',
  'mandate',
  'dismissal',
  'seal',
  'auth',
  'pd',
]

export function AuditScreen() {
  const { palette, audit, selectedOrg, isAllOrgsMode } = useApp()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<AuditCategory>('all')
  const [actorFilter, setActorFilter] = useState('')
  const [dateFilter, setDateFilter] = useState('')

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const act = actorFilter.trim().toLowerCase()
    const dt = dateFilter.trim()

    return audit.filter((ev) => {
      if (selectedOrg !== 'all' && ev.orgId !== selectedOrg) return false
      if (category !== 'all' && ev.category !== category) return false
      if (act && !ev.actor.toLowerCase().includes(act) && !ev.actorRole.toLowerCase().includes(act)) {
        return false
      }
      if (dt && !ev.timestamp.slice(0, 10).includes(dt)) return false
      if (!q) return true
      return [ev.id, ev.action, ev.target, ev.details, ev.actor, ev.orgCode].some((v) =>
        v.toLowerCase().includes(q),
      )
    })
  }, [actorFilter, audit, category, dateFilter, query, selectedOrg])

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.scroll}>
      <Text style={[styles.h1, { color: palette.text }]}>Журнал событий ИБ</Text>
      <Text style={[styles.sub, { color: palette.subtle }]}>
        Неизменяемый поток аудита по {isAllOrgsMode ? 'всем 10 компаниям' : 'выбранному юрлицу'}
      </Text>

      <Banner
        tone="info"
        icon="lock-closed-outline"
        title="Режим append-only (HTTP 405)"
        text="Изменение и удаление записей журнала запрещено на уровне API. Любые попытки PUT/PATCH/DELETE отклоняются с кодом 405 Method Not Allowed."
      />

      <SearchField
        value={query}
        onChangeText={setQuery}
        placeholder="Поиск по действию, объекту, описанию…"
      />

      <View style={styles.filtersRow}>
        <View style={{ flex: 1 }}>
          <FormInput
            label="Актёр"
            value={actorFilter}
            onChangeText={setActorFilter}
            placeholder="a.morozov"
            autoCapitalize="none"
          />
        </View>
        <View style={{ flex: 1 }}>
          <FormInput
            label="Дата (ГГГГ-ММ-ДД)"
            value={dateFilter}
            onChangeText={setDateFilter}
            placeholder="2026-12-24"
          />
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsRow}
      >
        {CATEGORIES.map((cat) => {
          const active = category === cat
          return (
            <Pressable
              key={cat}
              onPress={() => setCategory(cat)}
              accessibilityRole="button"
              accessibilityLabel={`Фильтр журнала: ${AUDIT_CATEGORY_LABELS[cat]}`}
              accessibilityState={{ selected: active }}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? palette.tint : palette.surface,
                  borderColor: active ? palette.blueLine : palette.stroke,
                },
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  { color: active ? palette.link : palette.subtle },
                ]}
              >
                {AUDIT_CATEGORY_LABELS[cat]}
              </Text>
            </Pressable>
          )
        })}
      </ScrollView>

      {filtered.length === 0 ? (
        <EmptyState
          icon="shield-outline"
          title="События не найдены"
          text="Сбросьте часть фильтров, чтобы увидеть записи журнала."
        />
      ) : (
        filtered.map((ev) => (
          <Card key={ev.id}>
            <View style={styles.topRow}>
              <View style={styles.inlineMeta}>
                {isAllOrgsMode && <OrgCodeBadge code={ev.orgCode} />}
                <Badge
                  label={AUDIT_CATEGORY_LABELS[ev.category]}
                  tone={
                    ev.severity === 'bad'
                      ? 'bad'
                      : ev.severity === 'warn'
                        ? 'warn'
                        : 'info'
                  }
                />
              </View>
              <Text style={[styles.time, { color: palette.quiet }]}>
                {formatTimeRu(ev.timestamp)}
              </Text>
            </View>

            <Text style={[styles.action, { color: palette.text }]}>
              {ev.action}
            </Text>
            <Text style={[styles.details, { color: palette.subtle }]}>
              {ev.details}
            </Text>
            <Text style={[styles.meta, { color: palette.quiet }]}>
              Актёр: {ev.actor} ({ev.actorRole}) · объект: {ev.target} · {ev.id}
            </Text>
          </Card>
        ))
      )}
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
  sub: {
    fontSize: 13,
  },
  filtersRow: {
    flexDirection: 'row',
    gap: 10,
  },
  chipsRow: {
    gap: 8,
    paddingVertical: 2,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.pill,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  inlineMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  time: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  action: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  details: {
    fontSize: 13,
    lineHeight: 18,
  },
  meta: {
    fontSize: 11.5,
    fontWeight: '500',
  },
})
