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
import { radii, spacing, typography } from '../theme/tokens'
import {
  formatDateRu,
  maskRequisite,
  type Person,
} from '../types/models'
import {
  AppButton,
  AvatarCircle,
  Badge,
  Banner,
  Card,
  EmptyState,
  FormInput,
  OrgCodeBadge,
  SearchField,
  SectionTitle,
} from '../components/ui'

const PD_FIELD_OPTIONS = [
  'Фамилия / имя / отчество',
  'Адрес регистрации',
  'Контактный телефон',
  'Паспортные данные',
]

export function PeopleAndDismissalScreen() {
  const {
    palette,
    people,
    dismissals,
    pdChanges,
    selectedOrg,
    isAllOrgsMode,
    toggleDismissalCheck,
    notifyNextCounterparty,
    confirmDismissalBySecurity,
    submitPdChange,
    showToast,
  } = useApp()

  const [subTab, setSubTab] = useState<'active' | 'dismissing'>('active')
  const [query, setQuery] = useState('')
  const [pdPerson, setPdPerson] = useState<Person | null>(null)
  const [selectedFields, setSelectedFields] = useState<string[]>([PD_FIELD_OPTIONS[1]])
  const [pdNote, setPdNote] = useState('')

  const matchOrg = (orgId: string) => selectedOrg === 'all' || orgId === selectedOrg
  const q = query.trim().toLowerCase()

  const filteredPeople = people.filter((p) => {
    if (!matchOrg(p.orgId)) return false
    if (!q) return true
    return [p.name, p.job, p.dept, p.number, p.city, p.orgCode].some((v) =>
      v.toLowerCase().includes(q),
    )
  })

  const filteredDismissals = dismissals.filter((d) => {
    if (!matchOrg(d.orgId)) return false
    if (!q) return true
    return [d.personName, d.order, d.reason, d.personDept, d.orgCode].some((v) =>
      v.toLowerCase().includes(q),
    )
  })

  const filteredPd = pdChanges.filter((r) => matchOrg(r.orgId))

  const toggleField = (field: string) => {
    setSelectedFields((prev) =>
      prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field],
    )
  }

  const handleSubmitPd = () => {
    if (!pdPerson) return
    if (selectedFields.length === 0) {
      showToast('Выберите хотя бы одно изменяемое поле', 'warn')
      return
    }
    submitPdChange(pdPerson.id, selectedFields, pdNote)
    setPdPerson(null)
    setPdNote('')
  }

  const renderChecklistRow = (
    label: string,
    done: boolean,
    meta: string,
    onPress?: () => void,
    actionLabel?: string,
  ) => (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'checkbox' : 'text'}
      accessibilityLabel={`${label}. ${meta}`}
      accessibilityState={{ checked: done, disabled: !onPress }}
      style={[styles.checkRow, { borderTopColor: palette.line }]}
    >
      <Ionicons
        name={done ? 'checkmark-circle' : 'ellipse-outline'}
        size={20}
        color={done ? palette.green : palette.quiet}
      />
      <View style={{ flex: 1 }}>
        <Text style={[styles.checkTitle, { color: palette.text }]}>{label}</Text>
        <Text style={[styles.checkMeta, { color: palette.quiet }]}>{meta}</Text>
      </View>
      {actionLabel && onPress && (
        <Text style={[styles.checkAction, { color: palette.link }]}>{actionLabel}</Text>
      )}
    </Pressable>
  )

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.scroll}>
      <Text style={[styles.h1, { color: palette.text }]}>
        Сотрудники и увольнения Т-8
      </Text>
      <Text style={[styles.sub, { color: palette.subtle }]}>
        Штатный реестр, 2-этапный контроль Т-8 и форма смены ПДн (АДВ-2)
      </Text>

      <View
        style={[
          styles.segmented,
          { backgroundColor: palette.neutralBg, borderColor: palette.line },
        ]}
      >
        <Pressable
          onPress={() => setSubTab('active')}
          accessibilityRole="tab"
          accessibilityLabel={`В штате (${filteredPeople.length})`}
          accessibilityState={{ selected: subTab === 'active' }}
          style={[
            styles.segBtn,
            subTab === 'active' && {
              backgroundColor: palette.surface,
              borderColor: palette.blueLine,
            },
          ]}
        >
          <Text
            style={[
              styles.segText,
              { color: subTab === 'active' ? palette.link : palette.subtle },
            ]}
          >
            В штате ({filteredPeople.length})
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setSubTab('dismissing')}
          accessibilityRole="tab"
          accessibilityLabel={`На увольнении (${filteredDismissals.length})`}
          accessibilityState={{ selected: subTab === 'dismissing' }}
          style={[
            styles.segBtn,
            subTab === 'dismissing' && {
              backgroundColor: palette.surface,
              borderColor: palette.blueLine,
            },
          ]}
        >
          <Text
            style={[
              styles.segText,
              { color: subTab === 'dismissing' ? palette.link : palette.subtle },
            ]}
          >
            На увольнении ({filteredDismissals.length})
          </Text>
        </Pressable>
      </View>

      <SearchField
        value={query}
        onChangeText={setQuery}
        placeholder="Поиск по ФИО, табельному номеру, отделу, приказу…"
      />

      {subTab === 'active' ? (
        <>
          {filteredPeople.length === 0 ? (
            <EmptyState icon="people-outline" title="Сотрудники не найдены" />
          ) : (
            filteredPeople.map((p) => (
              <Card key={p.id}>
                <View style={styles.personTop}>
                  <AvatarCircle name={p.name} size={42} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={styles.inlineMeta}>
                      {isAllOrgsMode && <OrgCodeBadge code={p.orgCode} />}
                      <Text style={[styles.personName, { color: palette.text }]}>
                        {p.name}
                      </Text>
                    </View>
                    <Text style={[styles.meta, { color: palette.subtle }]}>
                      {p.job} · {p.dept}
                    </Text>
                    <Text style={[styles.meta, { color: palette.quiet }]}>
                      {p.number} · {p.city} · ЭП до {formatDateRu(p.cert)}
                    </Text>
                  </View>
                </View>

                <View style={styles.metaStrip}>
                  <Badge
                    label={
                      p.status === 'suspended'
                        ? 'Приостановлен'
                        : p.dismissalStage
                          ? 'На увольнении'
                          : 'В штате'
                    }
                    tone={
                      p.status === 'suspended'
                        ? 'warn'
                        : p.dismissalStage
                          ? 'bad'
                          : 'ok'
                    }
                  />
                  <Text style={[styles.reqText, { color: palette.quiet }]}>
                    СНИЛС: {maskRequisite(p.snils, 'snils')}
                  </Text>
                </View>

                <AppButton
                  label="Смена ПДн (форма АДВ-2)"
                  icon="create-outline"
                  onPress={() => {
                    setPdPerson(p)
                    setSelectedFields([PD_FIELD_OPTIONS[1]])
                    setPdNote('')
                  }}
                />
              </Card>
            ))
          )}

          {filteredPd.length > 0 && (
            <Card>
              <SectionTitle title="Заявки на смену ПДн (АДВ-2)" />
              {filteredPd.map((r) => (
                <View key={r.id} style={[styles.pdRow, { borderTopColor: palette.line }]}>
                  <View style={styles.inlineMeta}>
                    {isAllOrgsMode && <OrgCodeBadge code={r.orgCode} />}
                    <Text style={[styles.checkTitle, { color: palette.text }]}>
                      {r.id} · {r.personName}
                    </Text>
                  </View>
                  <Text style={[styles.checkMeta, { color: palette.subtle }]}>
                    {r.fieldsChanged.join(', ')} · СНИЛС неизменный
                  </Text>
                </View>
              ))}
            </Card>
          )}
        </>
      ) : filteredDismissals.length === 0 ? (
        <EmptyState icon="checkmark-circle-outline" title="Активных увольнений Т-8 нет" />
      ) : (
        filteredDismissals.map((c) => {
          const ch = c.checklist
          return (
            <Card key={c.id}>
              <View style={styles.cardHead}>
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={styles.inlineMeta}>
                    {isAllOrgsMode && <OrgCodeBadge code={c.orgCode} />}
                    <Text style={[styles.personName, { color: palette.text }]}>
                      {c.personName}
                    </Text>
                  </View>
                  <Text style={[styles.meta, { color: palette.subtle }]}>
                    {c.personJob} · {c.personDept}
                  </Text>
                  <Text style={[styles.meta, { color: palette.quiet }]}>
                    Форма {c.formType} · приказ {c.order} · дата {formatDateRu(c.effective)}
                  </Text>
                </View>
                <Badge
                  label={`${c.percent}%`}
                  tone={c.percent === 100 ? 'ok' : c.percent >= 50 ? 'warn' : 'bad'}
                />
              </View>

              {/* Прогресс-бар 2-этапного увольнения Т-8 */}
              <View style={[styles.progressTrack, { backgroundColor: palette.neutralBg }]}>
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${Math.max(4, Math.min(100, c.percent))}%`,
                      backgroundColor:
                        c.percent === 100 ? palette.green : palette.blue,
                    },
                  ]}
                />
              </View>

              <Text style={[styles.meta, { color: palette.subtle }]}>
                Основание: {c.reason}
              </Text>

              <View>
                {renderChecklistRow(
                  'Ознакомление сотрудника (Т-8)',
                  ch.acquainted,
                  ch.acquainted ? 'Подтверждено' : 'Ожидает подписи',
                  () => toggleDismissalCheck(c.id, 'acquainted'),
                  ch.acquainted ? 'Снять' : 'Отметить',
                )}
                {renderChecklistRow(
                  'Скан приказа Т-8',
                  ch.scanUploaded,
                  ch.scanRef ? `Файл: ${ch.scanRef}` : 'Скан ещё не прикреплён',
                  () => toggleDismissalCheck(c.id, 'scanUploaded'),
                  ch.scanUploaded ? 'Снять' : 'Загрузить',
                )}
                {renderChecklistRow(
                  'Оригинал документа',
                  ch.originalLocated,
                  ch.originalLocation ?? 'Местоположение не указано',
                  () => toggleDismissalCheck(c.id, 'originalLocated'),
                  ch.originalLocated ? 'Снять' : 'В сейф',
                )}
                {renderChecklistRow(
                  'Бумажные доверенности (МЧД)',
                  ch.paperPowersReturned,
                  ch.paperPowersReturned ? 'Возвращены в юротдел' : 'Не возвращены',
                  () => toggleDismissalCheck(c.id, 'paperPowersReturned'),
                  ch.paperPowersReturned ? 'Снять' : 'Приняты',
                )}
                {renderChecklistRow(
                  'Связанные контрагенты',
                  ch.counterpartiesNotified >= ch.counterpartiesTotal,
                  `Уведомлено: ${ch.counterpartiesNotified} из ${ch.counterpartiesTotal}`,
                  ch.counterpartiesNotified < ch.counterpartiesTotal
                    ? () => notifyNextCounterparty(c.id)
                    : undefined,
                  ch.counterpartiesNotified < ch.counterpartiesTotal
                    ? 'Уведомить +1'
                    : undefined,
                )}
                {renderChecklistRow(
                  'Подтверждение ИБ',
                  ch.securityConfirmed,
                  ch.securityConfirmed
                    ? `Закрыто (${ch.securityConfirmedBy ?? 'ИБ'})`
                    : 'Ожидает подтверждения единого отдела ИБ',
                )}
              </View>

              {!ch.securityConfirmed && (
                <AppButton
                  label="Подтвердить закрытие задачи ИБ"
                  icon="shield-checkmark-outline"
                  variant="primary"
                  onPress={() => confirmDismissalBySecurity(c.id)}
                />
              )}
            </Card>
          )
        })
      )}

      {/* Закрытая форма смены ПДн (АДВ-2 без изменения СНИЛС) */}
      <Modal
        visible={!!pdPerson}
        transparent
        animationType="slide"
        onRequestClose={() => setPdPerson(null)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setPdPerson(null)}
          accessibilityRole="button"
          accessibilityLabel="Закрыть форму смены ПДн"
        >
          <Pressable
            accessible={false}
            style={[
              styles.modalSheet,
              { backgroundColor: palette.sheet, borderColor: palette.line },
            ]}
            onPress={() => {}}
          >
            <View style={styles.modalHead}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                Смена ПДн · форма АДВ-2
              </Text>
              <Pressable
                onPress={() => setPdPerson(null)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Закрыть форму смены ПДн"
              >
                <Ionicons name="close" size={22} color={palette.subtle} />
              </Pressable>
            </View>

            <Text style={[styles.meta, { color: palette.subtle }]}>
              Сотрудник: <Text style={{ fontWeight: '700', color: palette.text }}>{pdPerson?.name}</Text>
            </Text>

            <Banner
              tone="info"
              icon="lock-closed-outline"
              title="Поле СНИЛС заблокировано"
              text={`Текущий СНИЛС: ${maskRequisite(pdPerson?.snils ?? null, 'snils')}. По форме АДВ-2 изменение СНИЛС невозможно.`}
            />

            <View style={{ gap: 7 }}>
              <Text style={[styles.label, { color: palette.subtle }]}>
                Изменяемые реквизиты
              </Text>
              {PD_FIELD_OPTIONS.map((opt) => {
                const checked = selectedFields.includes(opt)
                return (
                  <Pressable
                    key={opt}
                    onPress={() => toggleField(opt)}
                    accessibilityRole="checkbox"
                    accessibilityLabel={opt}
                    accessibilityState={{ checked }}
                    style={[
                      styles.optRow,
                      {
                        backgroundColor: checked ? palette.tint : palette.surface,
                        borderColor: checked ? palette.blueLine : palette.line,
                      },
                    ]}
                  >
                    <Ionicons
                      name={checked ? 'checkbox' : 'square-outline'}
                      size={20}
                      color={checked ? palette.link : palette.quiet}
                    />
                    <Text style={[styles.optText, { color: palette.text }]}>{opt}</Text>
                  </Pressable>
                )
              })}
            </View>

            <FormInput
              label="Основание (реквизиты подтверждающего документа)"
              value={pdNote}
              onChangeText={setPdNote}
              multiline
              placeholder="Серия, номер и дата документа…"
            />

            <AppButton
              label="Отправить заявку АДВ-2"
              icon="send-outline"
              variant="primary"
              onPress={handleSubmitPd}
            />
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
    fontSize: 13,
    fontWeight: '700',
  },
  personTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  inlineMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  personName: {
    fontSize: 15,
    fontWeight: '700',
  },
  meta: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  metaStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reqText: {
    fontSize: 12,
    fontWeight: '600',
  },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    borderTopWidth: 1,
  },
  checkTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  checkMeta: {
    fontSize: 12,
  },
  checkAction: {
    fontSize: 12,
    fontWeight: '700',
  },
  pdRow: {
    paddingTop: 9,
    marginTop: 4,
    borderTopWidth: 1,
    gap: 3,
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
  label: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  optRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    padding: 10,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  optText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
})
