import React, { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useApp } from '../context/AppContext'
import { radii, spacing, typography } from '../theme/tokens'
import {
  ARCHIVE_CATEGORY_LABELS,
  SEAL_CUSTODY_LABELS,
  formatDateRu,
  type ArchiveCategory,
  type SealCustodyStatus,
} from '../types/models'
import {
  AppButton,
  Badge,
  Card,
  EmptyState,
  OrgCodeBadge,
  SearchField,
} from '../components/ui'

const ARCHIVE_CATS: ArchiveCategory[] = [
  'all',
  'powers',
  'requests',
  'dismissals',
  'orders',
  'other',
]

function sealTone(status: SealCustodyStatus): 'ok' | 'info' | 'warn' | 'bad' {
  if (status === 'legal') return 'ok'
  if (status === 'issued') return 'info'
  if (status === 'returned_hr') return 'warn'
  return 'bad'
}

export function ArchiveAndSealsScreen() {
  const {
    palette,
    archive,
    seals,
    selectedOrg,
    isAllOrgsMode,
    updateSealCustody,
  } = useApp()

  const [section, setSection] = useState<'archive' | 'seals'>('archive')
  const [category, setCategory] = useState<ArchiveCategory>('all')
  const [query, setQuery] = useState('')

  const filteredArchive = archive.filter((item) => {
    if (selectedOrg !== 'all' && item.orgId !== selectedOrg) return false
    if (category !== 'all' && item.category !== category) return false
    const q = query.trim().toLowerCase()
    if (!q) return true
    return [
      item.title,
      item.personName,
      item.docNumber,
      item.storageLocation,
      item.orgCode,
      item.note ?? '',
    ].some((v) => v.toLowerCase().includes(q))
  })

  const filteredSeals = seals.filter((s) => {
    if (selectedOrg !== 'all' && s.orgId !== selectedOrg) return false
    const q = query.trim().toLowerCase()
    if (!q) return true
    return [
      s.id,
      s.label,
      s.serial_no,
      s.seal_type,
      s.personName ?? '',
      s.orgCode,
    ].some((v) => v.toLowerCase().includes(q))
  })

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.scroll}>
      <Text style={[styles.h1, { color: palette.text }]}>Архив и печати</Text>
      <Text style={[styles.sub, { color: palette.subtle }]}>
        5 категорий документов и 4-этапный учёт физических печатей
      </Text>

      <View
        style={[
          styles.segmented,
          { backgroundColor: palette.neutralBg, borderColor: palette.line },
        ]}
      >
        <Pressable
          onPress={() => setSection('archive')}
          accessibilityRole="tab"
          accessibilityLabel={`Архив (${filteredArchive.length})`}
          accessibilityState={{ selected: section === 'archive' }}
          style={[
            styles.segBtn,
            section === 'archive' && {
              backgroundColor: palette.surface,
              borderColor: palette.blueLine,
            },
          ]}
        >
          <Text
            style={[
              styles.segText,
              { color: section === 'archive' ? palette.link : palette.subtle },
            ]}
          >
            Архив ({filteredArchive.length})
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setSection('seals')}
          accessibilityRole="tab"
          accessibilityLabel={`Печати (${filteredSeals.length})`}
          accessibilityState={{ selected: section === 'seals' }}
          style={[
            styles.segBtn,
            section === 'seals' && {
              backgroundColor: palette.surface,
              borderColor: palette.blueLine,
            },
          ]}
        >
          <Text
            style={[
              styles.segText,
              { color: section === 'seals' ? palette.link : palette.subtle },
            ]}
          >
            Печати ({filteredSeals.length})
          </Text>
        </Pressable>
      </View>

      <SearchField
        value={query}
        onChangeText={setQuery}
        placeholder={
          section === 'archive'
            ? 'Поиск по номеру, ФИО, хранению…'
            : 'Поиск по ID, серийному номеру, держателю…'
        }
      />

      {section === 'archive' ? (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsRow}
          >
            {ARCHIVE_CATS.map((cat) => {
              const active = category === cat
              return (
                <Pressable
                  key={cat}
                  onPress={() => setCategory(cat)}
                  accessibilityRole="button"
                  accessibilityLabel={`Категория архива: ${ARCHIVE_CATEGORY_LABELS[cat]}`}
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
                    {ARCHIVE_CATEGORY_LABELS[cat]}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>

          {filteredArchive.length === 0 ? (
            <EmptyState
              icon="archive-outline"
              title="Документы не найдены"
              text="Выберите другую категорию или измените поисковый запрос."
            />
          ) : (
            filteredArchive.map((item) => (
              <Card key={item.id}>
                <View style={styles.cardTop}>
                  <View style={styles.inlineMeta}>
                    {isAllOrgsMode && <OrgCodeBadge code={item.orgCode} />}
                    <Badge
                      label={ARCHIVE_CATEGORY_LABELS[item.category]}
                      tone="neutral"
                      dot={false}
                    />
                  </View>
                  <Badge
                    label={item.statusLabel}
                    tone={
                      item.status === 'active' || item.status === 'approved'
                        ? 'ok'
                        : item.status === 'revoked'
                          ? 'bad'
                          : 'warn'
                    }
                  />
                </View>
                <Text style={[styles.itemTitle, { color: palette.text }]}>
                  {item.title}
                </Text>
                <Text style={[styles.meta, { color: palette.subtle }]}>
                  {item.personName} · № {item.docNumber} · {formatDateRu(item.docDate)}
                </Text>
                <Text style={[styles.meta, { color: palette.quiet }]}>
                  Хранение: {item.storageLocation}
                </Text>
                {item.t8Form && (
                  <Text style={[styles.meta, { color: palette.link }]}>
                    Форма: {item.t8Form}
                  </Text>
                )}
                {item.note && (
                  <Text style={[styles.meta, { color: palette.subtle }]}>{item.note}</Text>
                )}
              </Card>
            ))
          )}
        </>
      ) : (
        <>
          <View style={styles.legendRow}>
            {(['legal', 'issued', 'returned_hr', 'missing'] as SealCustodyStatus[]).map(
              (st) => (
                <Badge key={st} label={SEAL_CUSTODY_LABELS[st]} tone={sealTone(st)} />
              ),
            )}
          </View>

          {filteredSeals.length === 0 ? (
            <EmptyState icon="ribbon-outline" title="Печати не найдены" />
          ) : (
            filteredSeals.map((seal) => (
              <Card key={seal.id}>
                <View style={styles.cardTop}>
                  <View style={styles.inlineMeta}>
                    {isAllOrgsMode && <OrgCodeBadge code={seal.orgCode} />}
                    <Text style={[styles.sealId, { color: palette.text }]}>
                      {seal.id}
                    </Text>
                  </View>
                  <Badge
                    label={SEAL_CUSTODY_LABELS[seal.custody_status]}
                    tone={sealTone(seal.custody_status)}
                  />
                </View>
                <Text style={[styles.itemTitle, { color: palette.text }]}>
                  {seal.label}
                </Text>
                <Text style={[styles.meta, { color: palette.subtle }]}>
                  {seal.seal_type} · сер. {seal.serial_no}
                </Text>
                <Text style={[styles.meta, { color: palette.quiet }]}>
                  {seal.personName
                    ? `Держатель: ${seal.personName}`
                    : 'Находится на хранении в юротделе'}
                </Text>
                {seal.discrepancy_note && (
                  <Text style={[styles.discrepancy, { color: palette.red }]}>
                    {seal.discrepancy_note}
                  </Text>
                )}

                <View style={styles.actionsRow}>
                  {seal.custody_status === 'legal' && (
                    <AppButton
                      label="Выдать"
                      variant="primary"
                      onPress={() => updateSealCustody(seal.id, 'issued')}
                    />
                  )}
                  {seal.custody_status === 'issued' && (
                    <>
                      <AppButton
                        label="Принята кадрами"
                        variant="primary"
                        onPress={() => updateSealCustody(seal.id, 'returned_hr')}
                      />
                      <AppButton
                        label="Расхождение"
                        variant="danger"
                        onPress={() => updateSealCustody(seal.id, 'missing')}
                      />
                    </>
                  )}
                  {seal.custody_status === 'returned_hr' && (
                    <>
                      <AppButton
                        label="Принять в юротдел"
                        variant="primary"
                        onPress={() => updateSealCustody(seal.id, 'legal')}
                      />
                      <AppButton
                        label="Расхождение"
                        variant="danger"
                        onPress={() => updateSealCustody(seal.id, 'missing')}
                      />
                    </>
                  )}
                  {seal.custody_status === 'missing' && (
                    <AppButton
                      label="Закрыть в юротдел"
                      variant="secondary"
                      onPress={() => updateSealCustody(seal.id, 'legal')}
                    />
                  )}
                </View>
              </Card>
            ))
          )}
        </>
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
  segmented: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: radii.md,
    borderWidth: 1,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  segText: {
    fontSize: 13.5,
    fontWeight: '700',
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
  cardTop: {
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
  itemTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  sealId: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  meta: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  discrepancy: {
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 17,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
})
