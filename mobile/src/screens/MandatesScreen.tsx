import React, { useState } from 'react'
import {
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useApp } from '../context/AppContext'
import { radii, spacing, typography } from '../theme/tokens'
import {
  MANDATE_STAGE_LABELS,
  afterDays,
  formatDateRu,
  type Mandate,
  type MandateStage,
} from '../types/models'
import {
  AppButton,
  Badge,
  Banner,
  Card,
  EmptyState,
  FormInput,
  OrgCodeBadge,
  SearchField,
  SectionTitle,
} from '../components/ui'

const ROUTE_STEPS: MandateStage[] = [
  'employee',
  'manager',
  'legal',
  'director',
  'fns',
  'archive',
]

function stageIndex(stage: MandateStage): number {
  if (stage === 'returned') return 0
  return ROUTE_STEPS.indexOf(stage)
}

function stageTone(status: Mandate['status']): 'info' | 'ok' | 'warn' | 'bad' | 'neutral' {
  if (status === 'active') return 'ok'
  if (status === 'returned' || status === 'rejected') return 'bad'
  if (status === 'manager' || status === 'legal' || status === 'draft') return 'warn'
  if (status === 'registering') return 'info'
  return 'neutral'
}

export function MandatesScreen() {
  const {
    palette,
    session,
    mandates,
    selectedOrg,
    isAllOrgsMode,
    createMandate,
    approveMandateByManager,
    approveMandateByLegal,
    returnMandateToEmployee,
    signMandateByDirector,
    showToast,
  } = useApp()

  const [query, setQuery] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [newReason, setNewReason] = useState('')
  const [newScope, setNewScope] = useState('Подписание УПД и актов выполненных работ')
  const [newExclusions, setNewExclusions] = useState('Без права передоверия')
  const [newUntil, setNewUntil] = useState(afterDays(365))

  const [returnTarget, setReturnTarget] = useState<Mandate | null>(null)
  const [returnNote, setReturnNote] = useState('')
  const [managerTarget, setManagerTarget] = useState<Mandate | null>(null)
  const [managerNote, setManagerNote] = useState('')

  const visible = mandates.filter((m) => {
    if (selectedOrg !== 'all' && m.orgId !== selectedOrg) return false
    const q = query.trim().toLowerCase()
    if (!q) return true
    return [m.id, m.personName, m.scope, m.reason, m.orgCode, m.power ?? ''].some((v) =>
      v.toLowerCase().includes(q),
    )
  })

  const handleContact = (m: Mandate) => {
    const email = m.holderInfo.workEmail
    const url = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`Заявка ${m.id}`)}`
    Linking.openURL(url).catch(() => {
      showToast(`Контакт: ${email} · ${m.holderInfo.workPhone}`, 'info')
    })
  }

  const submitNewMandate = () => {
    if (!newReason.trim() || !newScope.trim()) {
      showToast('Заполните основание и формулировку полномочий', 'warn')
      return
    }
    createMandate({
      reason: newReason,
      scope: newScope,
      exclusions: newExclusions,
      untilDate: newUntil,
    })
    setCreateOpen(false)
    setNewReason('')
  }

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.scroll}>
      <View style={styles.topRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.h1, { color: palette.text }]}>МЧД и заявки</Text>
          <Text style={[styles.sub, { color: palette.subtle }]}>
            Маршрут: Сотрудник → Руководитель → Юрист → Директор → ФНС → Архив
          </Text>
        </View>
        <AppButton
          label="Новая"
          icon="add"
          variant="primary"
          onPress={() => setCreateOpen(true)}
        />
      </View>

      <Banner
        tone="info"
        icon="shield-outline"
        title="Перевыпуск действующей МЧД запрещён"
        text="Кнопка «Перевыпустить» исключена из интерфейса. Для новых полномочий оформите новую заявку; ИБ в маршруте МЧД не участвует."
      />

      <SearchField
        value={query}
        onChangeText={setQuery}
        placeholder="Поиск по номеру, ФИО, полномочиям, компании…"
      />

      {visible.length === 0 ? (
        <EmptyState
          icon="document-text-outline"
          title="Заявки не найдены"
          text="Измените фильтр поиска или создайте новую заявку на МЧД."
        />
      ) : (
        visible.map((m) => {
          const idx = stageIndex(m.stage)
          const isActivePower = m.status === 'active'
          const showHolderCard =
            session?.activeRole === 'legal' || m.stage === 'legal'

          return (
            <Card key={m.id}>
              <View style={styles.cardHead}>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.inlineMeta}>
                    {isAllOrgsMode && <OrgCodeBadge code={m.orgCode} />}
                    <Text style={[styles.idText, { color: palette.text }]}>{m.id}</Text>
                    {m.power && (
                      <Text style={[styles.powerText, { color: palette.quiet }]}>
                        · {m.power}
                      </Text>
                    )}
                  </View>
                  <Text style={[styles.personName, { color: palette.text }]}>
                    {m.personName}
                  </Text>
                </View>
                <Badge
                  label={MANDATE_STAGE_LABELS[m.stage]}
                  tone={stageTone(m.status)}
                />
              </View>

              {/* Пошаговый маршрут */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.routeStrip}>
                {ROUTE_STEPS.map((step, i) => {
                  const done = m.stage !== 'returned' && i < idx
                  const current = m.stage === step
                  return (
                    <View key={step} style={styles.routeStep}>
                      <View
                        style={[
                          styles.routePill,
                          {
                            backgroundColor: current
                              ? palette.tint
                              : done
                                ? palette.greenBg
                                : palette.neutralBg,
                            borderColor: current
                              ? palette.blueLine
                              : done
                                ? palette.greenLine
                                : palette.line,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.routeText,
                            {
                              color: current
                                ? palette.link
                                : done
                                  ? palette.green
                                  : palette.quiet,
                            },
                          ]}
                        >
                          {MANDATE_STAGE_LABELS[step]}
                        </Text>
                      </View>
                      {i < ROUTE_STEPS.length - 1 && (
                        <Text style={{ color: palette.quiet, fontSize: 11 }}>→</Text>
                      )}
                    </View>
                  )
                })}
              </ScrollView>

              <Text style={[styles.scope, { color: palette.text }]}>{m.scope}</Text>
              <Text style={[styles.metaLine, { color: palette.subtle }]}>
                Основание: {m.reason} · действует до {formatDateRu(m.until_date)}
              </Text>
              {m.exclusions && (
                <Text style={[styles.metaLine, { color: palette.quiet }]}>
                  Исключения: {m.exclusions}
                </Text>
              )}

              {m.managerNote && (
                <View
                  style={[
                    styles.noteBox,
                    { backgroundColor: palette.neutralBg, borderColor: palette.line },
                  ]}
                >
                  <Text style={[styles.noteTitle, { color: palette.subtle }]}>
                    Комментарий руководителя (managerNote)
                  </Text>
                  <Text style={[styles.noteBody, { color: palette.text }]}>
                    {m.managerNote}
                  </Text>
                </View>
              )}

              {/* Карточка проверки holderInfo для юриста (строго без ИНН/СНИЛС) */}
              {showHolderCard && (
                <View
                  style={[
                    styles.holderCard,
                    { backgroundColor: palette.sheet, borderColor: palette.blueLine },
                  ]}
                >
                  <SectionTitle
                    title="Проверка держателя (holderInfo)"
                    right={<Badge label="Без ИНН/СНИЛС" tone="ok" />}
                  />
                  <Text style={[styles.holderLine, { color: palette.text }]}>
                    {m.holderInfo.name} · {m.holderInfo.job}
                  </Text>
                  <Text style={[styles.holderLine, { color: palette.subtle }]}>
                    {m.holderInfo.orgTitle} ({m.holderInfo.orgCode}) · {m.holderInfo.dept}
                  </Text>
                  <Text style={[styles.holderLine, { color: palette.quiet }]}>
                    Руководитель: {m.holderInfo.managerName ?? '—'} · ЭП до {formatDateRu(m.holderInfo.certUntil)}
                  </Text>
                  <Text style={[styles.holderLine, { color: palette.quiet }]}>
                    Действующих МЧД: {m.holderInfo.activePowersCount} · Отозванных: {m.holderInfo.revokedPowersCount}
                  </Text>
                  <Text style={[styles.holderLine, { color: palette.link }]}>
                    {m.holderInfo.workEmail} · {m.holderInfo.workPhone}
                  </Text>
                  <AppButton
                    label="Связаться"
                    icon="mail-outline"
                    onPress={() => handleContact(m)}
                  />
                </View>
              )}

              {/* Действия по ролям и стадиям (кнопка «Перевыпустить» отсутствует) */}
              <View style={styles.actionsRow}>
                {m.stage === 'manager' && (
                  <AppButton
                    label="Согласовать"
                    icon="checkmark-outline"
                    variant="primary"
                    onPress={() => {
                      setManagerTarget(m)
                      setManagerNote(m.managerNote ?? '')
                    }}
                  />
                )}

                {m.stage === 'legal' && (
                  <>
                    <AppButton
                      label="Передать директору"
                      icon="checkmark-done-outline"
                      variant="primary"
                      onPress={() => approveMandateByLegal(m.id)}
                    />
                    <AppButton
                      label="Вернуть сотруднику"
                      icon="return-up-back-outline"
                      variant="danger"
                      onPress={() => {
                        setReturnTarget(m)
                        setReturnNote('')
                      }}
                    />
                  </>
                )}

                {m.stage === 'director' && (
                  <>
                    <AppButton
                      label="Подписать"
                      icon="create-outline"
                      variant="primary"
                      onPress={() => signMandateByDirector(m.id)}
                    />
                    <AppButton
                      label="Вернуть сотруднику"
                      icon="return-up-back-outline"
                      variant="danger"
                      onPress={() => {
                        setReturnTarget(m)
                        setReturnNote('')
                      }}
                    />
                  </>
                )}

                {isActivePower && (
                  <Badge label="Действует · перевыпуск запрещён" tone="ok" />
                )}
              </View>
            </Card>
          )
        })
      )}

      {/* Создание новой заявки */}
      <Modal
        visible={createOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setCreateOpen(false)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setCreateOpen(false)}
          accessibilityRole="button"
          accessibilityLabel="Закрыть форму новой заявки"
        >
          <Pressable
            accessible={false}
            style={[styles.modalSheet, { backgroundColor: palette.sheet, borderColor: palette.line }]}
            onPress={() => {}}
          >
            <View style={styles.modalHead}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                Новая заявка на МЧД
              </Text>
              <Pressable
                onPress={() => setCreateOpen(false)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Закрыть форму новой заявки"
              >
                <Ionicons name="close" size={22} color={palette.subtle} />
              </Pressable>
            </View>
            <FormInput
              label="Основание (зачем нужна доверенность)"
              value={newReason}
              onChangeText={setNewReason}
              placeholder="Например: подписание УПД с клиентами"
            />
            <FormInput
              label="Формулировка полномочий"
              value={newScope}
              onChangeText={setNewScope}
              multiline
            />
            <FormInput
              label="Исключения и ограничения"
              value={newExclusions}
              onChangeText={setNewExclusions}
            />
            <FormInput
              label="Действует по (ГГГГ-ММ-ДД)"
              value={newUntil}
              onChangeText={setNewUntil}
            />
            <AppButton
              label="Отправить руководителю отдела"
              icon="send-outline"
              variant="primary"
              onPress={submitNewMandate}
            />
          </Pressable>
        </Pressable>
      </Modal>

      {/* Согласование руководителем */}
      <Modal
        visible={!!managerTarget}
        transparent
        animationType="fade"
        onRequestClose={() => setManagerTarget(null)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setManagerTarget(null)}
          accessibilityRole="button"
          accessibilityLabel="Закрыть окно согласования"
        >
          <Pressable
            accessible={false}
            style={[styles.modalSheet, { backgroundColor: palette.sheet, borderColor: palette.line }]}
            onPress={() => {}}
          >
            <Text style={[styles.modalTitle, { color: palette.text }]}>
              Согласование · {managerTarget?.id}
            </Text>
            <FormInput
              label="Комментарий руководителя (managerNote)"
              value={managerNote}
              onChangeText={setManagerNote}
              multiline
              placeholder="Подтвердите служебную необходимость…"
            />
            <View style={styles.actionsRow}>
              <AppButton
                label="Отмена"
                onPress={() => setManagerTarget(null)}
                style={{ flex: 1 }}
              />
              <AppButton
                label="Передать юристу"
                variant="primary"
                style={{ flex: 1 }}
                onPress={() => {
                  if (managerTarget) approveMandateByManager(managerTarget.id, managerNote)
                  setManagerTarget(null)
                }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Возврат напрямую сотруднику */}
      <Modal
        visible={!!returnTarget}
        transparent
        animationType="fade"
        onRequestClose={() => setReturnTarget(null)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setReturnTarget(null)}
          accessibilityRole="button"
          accessibilityLabel="Закрыть окно возврата заявки"
        >
          <Pressable
            accessible={false}
            style={[styles.modalSheet, { backgroundColor: palette.sheet, borderColor: palette.line }]}
            onPress={() => {}}
          >
            <Text style={[styles.modalTitle, { color: palette.text }]}>
              Возврат сотруднику · {returnTarget?.id}
            </Text>
            <Text style={[styles.metaLine, { color: palette.subtle }]}>
              Заявка вернётся напрямую сотруднику для исправления без промежуточных кругов.
            </Text>
            <FormInput
              label="Что исправить"
              value={returnNote}
              onChangeText={setReturnNote}
              multiline
              placeholder="Уточните лимит суммы или перечень документов…"
            />
            <View style={styles.actionsRow}>
              <AppButton
                label="Отмена"
                onPress={() => setReturnTarget(null)}
                style={{ flex: 1 }}
              />
              <AppButton
                label="Вернуть"
                variant="danger"
                style={{ flex: 1 }}
                onPress={() => {
                  if (returnTarget) returnMandateToEmployee(returnTarget.id, returnNote)
                  setReturnTarget(null)
                }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: 28,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  h1: {
    ...typography.h1,
  },
  sub: {
    fontSize: 12,
    marginTop: 2,
  },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  inlineMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  idText: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  powerText: {
    fontSize: 12,
    fontWeight: '600',
  },
  personName: {
    fontSize: 15,
    fontWeight: '700',
  },
  routeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
  },
  routeStep: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  routePill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  routeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  scope: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  metaLine: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  noteBox: {
    padding: 10,
    borderRadius: radii.md,
    borderWidth: 1,
    gap: 3,
  },
  noteTitle: {
    fontSize: 11,
    fontWeight: '700',
  },
  noteBody: {
    fontSize: 13,
  },
  holderCard: {
    padding: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    gap: 6,
  },
  holderLine: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 18, 30, 0.55)',
    justifyContent: 'flex-end',
    padding: spacing.md,
  },
  modalSheet: {
    borderRadius: radii.xl,
    borderWidth: 1,
    padding: spacing.lg,
    gap: 12,
  },
  modalHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
})
