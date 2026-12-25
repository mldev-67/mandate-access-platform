import React, { useEffect, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useApp } from '../context/AppContext'
import { radii, spacing, typography } from '../theme/tokens'
import {
  FNS_MODE_LABELS,
  ROLE_LABELS,
  afterDays,
  formatDateRu,
  type FnsMode,
} from '../types/models'
import {
  AppButton,
  Badge,
  Banner,
  Card,
  EmptyState,
  KpiCard,
  OrgCodeBadge,
  SectionTitle,
} from '../components/ui'

function formatSlaTimer(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function DashboardScreen() {
  const {
    palette,
    session,
    selectedOrg,
    isAllOrgsMode,
    fnsMode,
    setFnsMode,
    powers,
    mandates,
    dismissals,
    seals,
    people,
    vpnDevices,
    confirmDismissalBySecurity,
    signMandateByDirector,
    setActiveTab,
  } = useApp()

  const [slaSeconds, setSlaSeconds] = useState(11 * 60 + 42)
  const [directorFilter, setDirectorFilter] = useState<'sign' | 'dismissals' | 'fns' | 'expiring' | 'active'>('sign')

  useEffect(() => {
    const t = setInterval(() => {
      setSlaSeconds((prev) => (prev > 0 ? prev - 1 : 0))
    }, 1000)
    return () => clearInterval(t)
  }, [])

  if (!session) return null
  const role = session.activeRole
  const matchOrg = (orgId: string) => selectedOrg === 'all' || orgId === selectedOrg

  const fPowers = powers.filter((p) => matchOrg(p.orgId))
  const fMandates = mandates.filter((m) => matchOrg(m.orgId))
  const fDismissals = dismissals.filter((d) => matchOrg(d.orgId) && !d.cancelled)
  const fSeals = seals.filter((s) => matchOrg(s.orgId))
  const fPeople = people.filter((p) => matchOrg(p.orgId))
  const fVpn = vpnDevices.filter((v) => matchOrg(v.orgId))

  const draftPowers = fPowers.filter((p) => p.status === 'draft')
  const fnsFailPowers = fPowers.filter(
    (p) => p.status === 'registering' || p.status === 'revoking',
  )
  const expiringPowers = fPowers.filter(
    (p) => p.status === 'active' && p.until_date <= afterDays(30),
  )
  const activePowers = fPowers.filter((p) => p.status === 'active')
  const pendingDismissals = fDismissals.filter((d) => !d.checklist.securityConfirmed)
  const directorDismissals = fDismissals.filter((d) => d.stage === 'awaiting_director')
  const staleVpn = fVpn.filter((v) => v.stale || (v.revoked && v.connected))
  const expiringCerts = fPeople.filter((p) => p.cert && p.cert <= afterDays(30))
  const managerPending = fMandates.filter((m) => m.stage === 'manager')
  const legalPending = fMandates.filter((m) => m.stage === 'legal')

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={styles.scroll}
    >
      <View style={styles.heading}>
        <Text style={[styles.h1, { color: palette.text }]}>
          {ROLE_LABELS[role]}
        </Text>
        <Text style={[styles.sub, { color: palette.subtle }]}>
          {isAllOrgsMode
            ? 'Сводный контур · все 10 юрлиц холдинга'
            : session.fullName}
        </Text>
      </View>

      {fnsMode !== 'online' && (
        <Banner
          tone="bad"
          title={`Шлюз ФНС: ${FNS_MODE_LABELS[fnsMode]}`}
          text="Операции регистрации и отзыва МЧД ставятся в очередь с контролем SLA. Подписание новых доверенностей временно ограничено."
        />
      )}

      {role === 'security' && (
        <>
          <View style={styles.kpiGrid}>
            <KpiCard
              label="Режим ФНС"
              value={FNS_MODE_LABELS[fnsMode]}
              sub={`SLA таймер: ${formatSlaTimer(slaSeconds)}`}
              tone={fnsMode === 'online' ? 'ok' : 'bad'}
            />
            <KpiCard
              label="Задачи увольнения"
              value={pendingDismissals.length}
              sub={`Всего дел: ${fDismissals.length}`}
              tone={pendingDismissals.length > 0 ? 'warn' : 'ok'}
              onPress={() => setActiveTab('people')}
            />
            <KpiCard
              label="VPN-аномалии"
              value={staleVpn.length}
              sub="0 приватных ключей"
              tone={staleVpn.length > 0 ? 'bad' : 'ok'}
            />
            <KpiCard
              label="Участие ИБ в МЧД"
              value="0"
              sub="Исключено регламентом"
              tone="neutral"
            />
          </View>

          <Card>
            <SectionTitle
              title="Управление шлюзом ФНС"
              right={
                <Badge
                  label={`SLA ${formatSlaTimer(slaSeconds)}`}
                  tone={fnsMode === 'online' ? 'ok' : 'warn'}
                />
              }
            />
            <Text style={[styles.note, { color: palette.subtle }]}>
              Единый отдел ИБ контролирует стабильность канала ФНС и закрытие задач увольнения Т-8 без участия в маршруте согласования МЧД.
            </Text>
            <View style={styles.fnsSwitchRow}>
              {(['online', 'offline', 'lost'] as FnsMode[]).map((mode) => {
                const active = fnsMode === mode
                return (
                  <Pressable
                    key={mode}
                    onPress={() => setFnsMode(mode)}
                    accessibilityRole="button"
                    accessibilityLabel={`Режим шлюза ФНС: ${FNS_MODE_LABELS[mode]}`}
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.fnsBtn,
                      {
                        backgroundColor: active ? palette.tint : palette.surface,
                        borderColor: active ? palette.blueLine : palette.stroke,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.fnsBtnText,
                        { color: active ? palette.link : palette.subtle },
                      ]}
                      numberOfLines={1}
                    >
                      {FNS_MODE_LABELS[mode]}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
          </Card>

          <Card>
            <SectionTitle
              title="WireGuard VPN · политика zero-key"
              right={<Badge label="0 приватных ключей" tone="ok" />}
            />
            <Text style={[styles.note, { color: palette.subtle }]}>
              На сервере и в мобильном приложении хранятся только статусы рукопожатий и публичные метаданные профилей.
            </Text>
            {fVpn.map((dev) => (
              <View
                key={dev.profile}
                style={[styles.listRow, { borderTopColor: palette.line }]}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={styles.inlineMeta}>
                    {isAllOrgsMode && <OrgCodeBadge code={dev.orgCode} />}
                    <Text style={[styles.rowTitle, { color: palette.text }]}>
                      {dev.ownerName}
                    </Text>
                  </View>
                  <Text style={[styles.rowSub, { color: palette.quiet }]}>
                    {dev.profile} · {dev.ip}
                  </Text>
                </View>
                <Badge
                  label={
                    dev.revoked && dev.connected
                      ? 'Отозван / в сети'
                      : dev.stale
                        ? 'Нет отклика'
                        : 'Норма'
                  }
                  tone={dev.revoked && dev.connected ? 'bad' : dev.stale ? 'warn' : 'ok'}
                />
              </View>
            ))}
          </Card>

          <Card>
            <SectionTitle
              title="Закрытие задач увольнения Т-8"
              right={<Badge label={`${pendingDismissals.length} откр.`} tone={pendingDismissals.length ? 'warn' : 'ok'} />}
            />
            {pendingDismissals.length === 0 ? (
              <EmptyState title="Все задачи ИБ по увольнениям закрыты" />
            ) : (
              pendingDismissals.map((c) => (
                <View key={c.id} style={[styles.listRow, { borderTopColor: palette.line }]}>
                  <View style={{ flex: 1, gap: 3 }}>
                    <View style={styles.inlineMeta}>
                      {isAllOrgsMode && <OrgCodeBadge code={c.orgCode} />}
                      <Text style={[styles.rowTitle, { color: palette.text }]}>
                        {c.personName}
                      </Text>
                    </View>
                    <Text style={[styles.rowSub, { color: palette.quiet }]}>
                      Приказ {c.order} · дата {formatDateRu(c.effective)}
                    </Text>
                  </View>
                  <AppButton
                    label="Подтвердить ИБ"
                    variant="primary"
                    onPress={() => confirmDismissalBySecurity(c.id)}
                  />
                </View>
              ))
            )}
          </Card>
        </>
      )}

      {role === 'director' && (
        <>
          <View style={styles.kpiGrid}>
            <KpiCard
              label="На подпись"
              value={draftPowers.length}
              sub="Проверены юристом"
              tone={draftPowers.length > 0 ? 'warn' : 'ok'}
              active={directorFilter === 'sign'}
              onPress={() => setDirectorFilter('sign')}
            />
            <KpiCard
              label="Увольнения"
              value={directorDismissals.length}
              sub="Ждут утверждения"
              tone={directorDismissals.length > 0 ? 'bad' : 'ok'}
              active={directorFilter === 'dismissals'}
              onPress={() => setDirectorFilter('dismissals')}
            />
            <KpiCard
              label="Сбой ФНС"
              value={fnsFailPowers.length}
              sub="Регистрация / отзыв"
              tone={fnsFailPowers.length > 0 ? 'bad' : 'neutral'}
              active={directorFilter === 'fns'}
              onPress={() => setDirectorFilter('fns')}
            />
            <KpiCard
              label="Истекающие"
              value={expiringPowers.length}
              sub="Срок ≤ 30 дней"
              tone={expiringPowers.length > 0 ? 'warn' : 'ok'}
              active={directorFilter === 'expiring'}
              onPress={() => setDirectorFilter('expiring')}
            />
            <KpiCard
              label="Действующие"
              value={activePowers.length}
              sub="Подтверждены ФНС"
              tone="ok"
              active={directorFilter === 'active'}
              onPress={() => setDirectorFilter('active')}
            />
          </View>

          <Card>
            <SectionTitle
              title={
                directorFilter === 'sign'
                  ? 'Ожидают подписи директора'
                  : directorFilter === 'dismissals'
                    ? 'Приказы об увольнении Т-8'
                    : directorFilter === 'fns'
                      ? 'Сбои и очередь ФНС'
                      : directorFilter === 'expiring'
                        ? 'Истекают в течение 30 дней'
                        : 'Действующие МЧД'
              }
            />
            {directorFilter === 'dismissals' ? (
              directorDismissals.length === 0 ? (
                <EmptyState title="Нет увольнений на утверждение" />
              ) : (
                directorDismissals.map((c) => (
                  <View key={c.id} style={[styles.listRow, { borderTopColor: palette.line }]}>
                    <View style={{ flex: 1, gap: 3 }}>
                      <View style={styles.inlineMeta}>
                        {isAllOrgsMode && <OrgCodeBadge code={c.orgCode} />}
                        <Text style={[styles.rowTitle, { color: palette.text }]}>{c.personName}</Text>
                      </View>
                      <Text style={[styles.rowSub, { color: palette.quiet }]}>
                        {c.order} · {c.reason}
                      </Text>
                    </View>
                    <AppButton
                      label="Открыть"
                      onPress={() => setActiveTab('people')}
                    />
                  </View>
                ))
              )
            ) : (
              (() => {
                const list =
                  directorFilter === 'sign'
                    ? draftPowers
                    : directorFilter === 'fns'
                      ? fnsFailPowers
                      : directorFilter === 'expiring'
                        ? expiringPowers
                        : activePowers
                if (list.length === 0) return <EmptyState title="Список пуст" />
                return list.map((p) => (
                  <View key={p.id} style={[styles.listRow, { borderTopColor: palette.line }]}>
                    <View style={{ flex: 1, gap: 3 }}>
                      <View style={styles.inlineMeta}>
                        {isAllOrgsMode && <OrgCodeBadge code={p.orgCode} />}
                        <Text style={[styles.rowTitle, { color: palette.text }]}>{p.id}</Text>
                      </View>
                      <Text style={[styles.rowSub, { color: palette.subtle }]}>{p.personName}</Text>
                      <Text style={[styles.rowSub, { color: palette.quiet }]} numberOfLines={2}>
                        {p.scope} · до {formatDateRu(p.until_date)}
                      </Text>
                    </View>
                    {p.status === 'draft' ? (
                      <AppButton
                        label="Подписать"
                        variant="primary"
                        onPress={() => {
                          const linked = mandates.find((m) => m.power === p.id)
                          if (linked) signMandateByDirector(linked.id)
                          else setActiveTab('mandates')
                        }}
                      />
                    ) : (
                      <Badge
                        label={p.status === 'active' ? 'Действует' : 'ФНС'}
                        tone={p.status === 'active' ? 'ok' : 'bad'}
                      />
                    )}
                  </View>
                ))
              })()
            )}
          </Card>
        </>
      )}

      {role === 'hr' && (
        <View style={styles.kpiGrid}>
          <KpiCard
            label="Увольнения Т-8"
            value={fDismissals.length}
            sub={`В процессе: ${pendingDismissals.length}`}
            tone={pendingDismissals.length ? 'warn' : 'ok'}
            onPress={() => setActiveTab('people')}
          />
          <KpiCard
            label="Печати выданы"
            value={fSeals.filter((s) => s.custody_status === 'issued').length}
            sub={`Ждут юриста: ${fSeals.filter((s) => s.custody_status === 'returned_hr').length}`}
            tone="info"
            onPress={() => setActiveTab('archive')}
          />
          <KpiCard
            label="Расхождения"
            value={fSeals.filter((s) => s.custody_status === 'missing').length}
            sub="Печати и штампы"
            tone={fSeals.some((s) => s.custody_status === 'missing') ? 'bad' : 'ok'}
            onPress={() => setActiveTab('archive')}
          />
          <KpiCard
            label="ЭП ≤ 30 дн."
            value={expiringCerts.length}
            sub="Контроль сертификатов"
            tone={expiringCerts.length ? 'warn' : 'ok'}
            onPress={() => setActiveTab('people')}
          />
        </View>
      )}

      {role === 'manager' && (
        <>
          <View style={styles.kpiGrid}>
            <KpiCard
              label="Сотрудники отдела"
              value={fPeople.length}
              sub="В вашем подразделении"
              tone="info"
              onPress={() => setActiveTab('people')}
            />
            <KpiCard
              label="Ждут согласования"
              value={managerPending.length}
              sub="Заявки на МЧД"
              tone={managerPending.length ? 'warn' : 'ok'}
              onPress={() => setActiveTab('mandates')}
            />
            <KpiCard
              label="Действующие МЧД"
              value={activePowers.length}
              sub="По подразделению"
              tone="ok"
              onPress={() => setActiveTab('mandates')}
            />
            <KpiCard
              label="Увольнения"
              value={fDismissals.length}
              sub="На контроле Т-8"
              tone={fDismissals.length ? 'warn' : 'ok'}
              onPress={() => setActiveTab('people')}
            />
          </View>
          <Card>
            <SectionTitle title="Подразделение" />
            <Text style={[styles.note, { color: palette.subtle }]}>
              Укажите обоснование (`managerNote`) при согласовании заявки на МЧД — юрист увидит его в карточке проверки.
            </Text>
            <AppButton
              label="Перейти к заявкам на МЧД"
              icon="arrow-forward-outline"
              variant="primary"
              onPress={() => setActiveTab('mandates')}
            />
          </Card>
        </>
      )}

      {(role === 'legal' || role === 'employee' || role === 'audit') && (
        <View style={styles.kpiGrid}>
          <KpiCard
            label={role === 'legal' ? 'На проверке юриста' : 'Заявки на МЧД'}
            value={role === 'legal' ? legalPending.length : fMandates.length}
            sub="Актуальный маршрут"
            tone={legalPending.length ? 'warn' : 'info'}
            onPress={() => setActiveTab('mandates')}
          />
          <KpiCard
            label="Действующие МЧД"
            value={activePowers.length}
            sub="Без перевыпуска"
            tone="ok"
            onPress={() => setActiveTab('mandates')}
          />
          <KpiCard
            label="Печати"
            value={fSeals.length}
            sub={`Расхождений: ${fSeals.filter((s) => s.custody_status === 'missing').length}`}
            tone={fSeals.some((s) => s.custody_status === 'missing') ? 'bad' : 'ok'}
            onPress={() => setActiveTab('archive')}
          />
          <KpiCard
            label="Н.И.К.А"
            value="24/7"
            sub="Консультации по УПД"
            tone="info"
            onPress={() => setActiveTab('assistant')}
          />
        </View>
      )}

      <Card>
        <SectionTitle title="Быстрые переходы" />
        <View style={styles.quickGrid}>
          <AppButton label="МЧД и заявки" icon="document-text-outline" onPress={() => setActiveTab('mandates')} style={styles.quickBtn} />
          <AppButton label="Архив и печати" icon="archive-outline" onPress={() => setActiveTab('archive')} style={styles.quickBtn} />
          <AppButton label="Люди и Т-8" icon="people-outline" onPress={() => setActiveTab('people')} style={styles.quickBtn} />
          <AppButton label="Журнал ИБ" icon="shield-checkmark-outline" onPress={() => setActiveTab('audit')} style={styles.quickBtn} />
        </View>
      </Card>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: 28,
  },
  heading: {
    gap: 2,
    marginBottom: 2,
  },
  h1: {
    ...typography.h1,
  },
  sub: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  note: {
    fontSize: 13,
    lineHeight: 18,
  },
  fnsSwitchRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  fnsBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: radii.md,
    borderWidth: 1,
    alignItems: 'center',
  },
  fnsBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 11,
    marginTop: 4,
    borderTopWidth: 1,
  },
  inlineMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexWrap: 'wrap',
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  rowSub: {
    fontSize: 12,
  },
  quickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  quickBtn: {
    flexBasis: '48%',
    flexGrow: 1,
  },
})
