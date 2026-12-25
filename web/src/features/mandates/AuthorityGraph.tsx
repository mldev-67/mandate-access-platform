import { useMemo, useState } from 'react'
import { FontAwesomeIcon as Icon } from '@fortawesome/react-fontawesome'
import {
  faBuilding,
  faFileContract,
  faKey,
  faLaptop,
  faRotateRight,
  faShieldHalved,
  faSignature,
  faStamp,
  faUser,
  faUserSlash,
} from '@fortawesome/free-solid-svg-icons'
import type { Data, Dismissal, Person } from '../../api/model'
import { date } from '../../api/model'
import { Badge, Modal } from '../../components/ui'

type NodeKind = 'power' | 'system' | 'seal' | 'cert' | 'vpn' | 'dismissal'
type NodeStatus = 'active' | 'warn' | 'expired' | 'revoked' | 'pending'

type GraphNode = {
  id: string
  kind: NodeKind
  title: string
  subtitle: string
  status: NodeStatus
  statusLabel: string
  details: Array<[string, string]>
  angle: number
  radius: number
  x: number
  y: number
}

const KIND_META: Record<NodeKind, { label: string; color: string; bg: string; icon: typeof faFileContract }> = {
  power: { label: 'МЧД / Документ', color: 'var(--graph-power)', bg: 'var(--tint)', icon: faFileContract },
  system: { label: 'Права / ИС', color: 'var(--graph-system)', bg: 'var(--green-bg)', icon: faKey },
  vpn: { label: 'VPN / Устройство', color: 'var(--graph-vpn)', bg: 'var(--tint)', icon: faLaptop },
  seal: { label: 'Печать / Штамп', color: 'var(--graph-seal)', bg: 'var(--amber-bg)', icon: faStamp },
  cert: { label: 'Личная ЭП', color: 'var(--graph-cert)', bg: 'var(--tint)', icon: faSignature },
  dismissal: { label: 'Приказ Т-8', color: 'var(--graph-dismissal)', bg: 'var(--red-bg)', icon: faUserSlash },
}

const FILTER_OPTIONS: Array<['all' | NodeKind, string]> = [
  ['all', 'Все связи'],
  ['power', 'МЧД и документы'],
  ['system', 'Права и ИС'],
  ['seal', 'Печати'],
  ['cert', 'Личная ЭП'],
]

function initials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return (parts[0]?.slice(0, 2) || 'СО').toUpperCase()
}

function daysUntil(iso?: string | null): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  return Math.ceil((t - Date.now()) / 86_400_000)
}

export function AuthorityGraphModal({
  employee,
  data,
  orgTitle,
  onClose,
  onOpenT8,
}: {
  employee: Person
  data: Data
  orgTitle: string
  onClose: () => void
  onOpenT8?: (c: Dismissal) => void
}) {
  const activeCase = useMemo(
    () =>
      data.cases.find(
        (c) => c.person === employee.id && !c.cancelled && !c.correctedAt,
      ) ?? null,
    [data.cases, employee.id],
  )
  const dismissalInProgress = !!activeCase && employee.active
  const fullyDismissed = !employee.active
  const [simulateDismissal, setSimulateDismissal] = useState(false)
  const [filter, setFilter] = useState<'all' | NodeKind>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  const W = 760
  const H = 560
  const CX = W / 2
  const CY = H / 2

  const nodes = useMemo<GraphNode[]>(() => {
    const raw: Array<Omit<GraphNode, 'angle' | 'radius' | 'x' | 'y'>> = []

    // 1. Личная ЭП
    const certDays = daysUntil(employee.cert)
    const certExpired = certDays !== null && certDays < 0
    const certRevoked = simulateDismissal || !employee.active || certExpired
    raw.push({
      id: 'cert-main',
      kind: 'cert',
      title: 'Личная КЭП',
      subtitle: employee.cert ? `до ${date(employee.cert)}` : 'Не выдана',
      status: !employee.cert
        ? 'revoked'
        : certRevoked
          ? 'revoked'
          : certDays !== null && certDays <= 30
            ? 'warn'
            : 'active',
      statusLabel: !employee.cert
        ? 'Отсутствует'
        : simulateDismissal
          ? 'Отключена (модель)'
          : !employee.active
            ? 'Не применяется (уволен)'
            : certExpired
              ? 'Истекла'
              : certDays !== null && certDays <= 30
                ? `Истекает (${certDays} дн.)`
                : 'Действует',
      details: [
        ['Владелец', employee.name],
        ['Срок действия', employee.cert ? date(employee.cert) : '—'],
        ['Примечание', 'Личная ЭП остаётся у физлица, но подписание от имени компании блокируется после подтверждения увольнения.'],
      ],
    })

    // 2. Права и ИС
    const signRevoked = simulateDismissal || !employee.active
    raw.push({
      id: 'sys-sign',
      kind: 'system',
      title: 'Подписание в ЭДО',
      subtitle: 'Договоры поставки',
      status: signRevoked ? 'revoked' : employee.canSign ? 'active' : 'pending',
      statusLabel: signRevoked
        ? 'Закрыто'
        : employee.canSign
          ? 'Разрешено'
          : 'Не выдано',
      details: [
        ['Система', 'Корпоративный ЭДО / «Север»'],
        ['Основание', employee.canSign ? 'Роль и право подписи в системе' : 'Требуется заявка на доступ'],
        ['Статус при увольнении', 'Автоматическая блокировка при подтверждении увольнения (Т-8)'],
      ],
    })

    if (employee.canApprove) {
      const approveRevoked = simulateDismissal || !employee.active
      raw.push({
        id: 'sys-approve',
        kind: 'system',
        title: 'Согласование заявок',
        subtitle: 'Закупки и МЧД отдела',
        status: approveRevoked ? 'revoked' : 'active',
        statusLabel: approveRevoked ? 'Отключено' : 'Активно',
        details: [
          ['Контур', employee.dept],
          ['Действие', 'Согласование заявок подчинённых сотрудников'],
          ['При увольнении', 'Новые согласования блокируются, очередь передаётся преемнику'],
        ],
      })
    }

    // Extra access requests
    for (const r of data.requests.filter((x) => x.person === employee.id).slice(0, 4)) {
      const revoked = simulateDismissal || r.status === 'closed' || r.status === 'rejected'
      raw.push({
        id: `req-${r.id}`,
        kind: 'system',
        title: r.resource.length > 26 ? r.resource.slice(0, 24) + '…' : r.resource,
        subtitle: r.status === 'granted' ? 'Доступ к ИС' : 'Заявка на доступ',
        status: revoked ? 'revoked' : r.status === 'granted' ? 'active' : 'pending',
        statusLabel: simulateDismissal
          ? 'Отозвано'
          : r.status === 'granted'
            ? 'Активен'
            : r.status === 'closed'
              ? 'Закрыт'
              : 'На согласовании',
        details: [
          ['Ресурс', r.resource],
          ['Основание', r.reason || '—'],
          ['Срок', r.until_date ? date(r.until_date) : '—'],
        ],
      })
    }

    // 3. МЧД / Документы
    for (const p of data.powers.filter((x) => x.person === employee.id).slice(0, 6)) {
      const pd = daysUntil(p.until_date)
      const isExpired =
        !simulateDismissal &&
        (p.status === 'expired' || (pd !== null && pd < 0 && p.status === 'active'))
      const isRevoked = simulateDismissal || p.status === 'revoked'
      const isPending = p.status === 'registering' || p.status === 'revoking'
      raw.push({
        id: `pwr-${p.id}`,
        kind: 'power',
        title: p.id,
        subtitle: p.scope.length > 26 ? p.scope.slice(0, 24) + '…' : p.scope,
        status: isRevoked
          ? 'revoked'
          : isExpired
            ? 'expired'
            : isPending || (pd !== null && pd <= 30)
              ? 'warn'
              : 'active',
        statusLabel: simulateDismissal && p.status === 'active'
          ? 'Отзыв (Т-8)'
          : isExpired
            ? 'Срок истёк'
            : p.status === 'active'
              ? pd !== null && pd <= 30
                ? `Истекает (${pd} дн.)`
                : 'Действует'
              : p.status === 'revoked'
                ? 'Отозвана'
                : p.status === 'revoking'
                  ? 'Отзывается в ФНС'
                  : p.status,
        details: [
          ['Номер МЧД', p.id],
          ['Полномочия', p.scope],
          ['Действует до', p.until_date ? date(p.until_date) : '—'],
          ['Квитанция ФНС', p.receipt || '—'],
          ['Юрлицо', p.orgTitle || orgTitle],
        ],
      })
    }

    // 4. Печати и штампы
    for (const s of data.seals.filter((x) => x.person === employee.id).slice(0, 4)) {
      const isLost = s.lost || s.custody_status === 'lost' || s.custody_status === 'missing'
      const isReturned = s.custody_status === 'returned_hr' || s.custody_status === 'legal'
      const hasReturnTask = data.tasks.some(
        (t) => t.kind === 'receive' && !t.closed && t.object === s.id,
      )
      const isRevoked = isLost || isReturned || simulateDismissal
      raw.push({
        id: `seal-${s.id}`,
        kind: 'seal',
        title: s.id,
        subtitle: s.label,
        status: isRevoked ? 'revoked' : hasReturnTask ? 'warn' : 'active',
        statusLabel: isLost
          ? 'Утрата / расхождение'
          : simulateDismissal && !isReturned
            ? 'К возврату (модель)'
            : isReturned
              ? s.custody_status === 'returned_hr'
                ? 'Возвращена в HR'
                : 'На хранении у юристов'
              : hasReturnTask
                ? 'Ожидает возврата'
                : 'На руках',
        details: [
          ['Код печати', s.id],
          ['Описание', s.label],
          ['Процесс возврата', 'HR принимает → сверяет → передаёт юристу → подтверждение'],
        ],
      })
    }

    // 5. Дело об увольнении (если есть или в симуляции)
    if (activeCase || simulateDismissal) {
      const caseStageLabel = !activeCase
        ? 'Режим моделирования'
        : activeCase.stage === 'awaiting_director'
          ? 'Ждёт подтверждения директора'
          : activeCase.stage === 'scheduled'
            ? 'Ожидает даты вступления'
            : activeCase.stage === 'completed'
              ? 'Дело закрыто'
              : activeCase.progress
                ? `В процессе · ${Math.round(activeCase.progress.percent)}%`
                : 'В процессе отзыва'
      raw.push({
        id: 'dismissal-t8',
        kind: 'dismissal',
        title: activeCase ? `Т-8 № ${activeCase.order}` : 'Модель увольнения Т-8',
        subtitle: activeCase ? caseStageLabel : 'Симуляция отзыва связей',
        status: !activeCase || activeCase.stage === 'completed' ? 'revoked' : 'warn',
        statusLabel: caseStageLabel,
        details: [
          ['Документ', activeCase ? `Приказ № ${activeCase.order}` : 'Предварительная модель'],
          ['Этап', caseStageLabel],
          ['Основание', activeCase ? activeCase.reason : 'Демонстрация отключения всех полномочий'],
          ['Ст. 189 ГК РФ', 'Уведомление сотрудника и связанных контрагентов'],
        ],
      })
    }

    const visible = filter === 'all' ? raw : raw.filter((n) => n.kind === filter || n.kind === 'dismissal')
    const count = Math.max(visible.length, 1)
    return visible.map((n, idx) => {
      const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / count
      const radiusX = count <= 4 ? 225 : count <= 8 ? 255 : 272
      const radiusY = count <= 4 ? 175 : count <= 8 ? 195 : 210
      const x = CX + Math.cos(angle) * radiusX
      const y = CY + Math.sin(angle) * radiusY
      return { ...n, angle, radius: radiusX, x, y }
    })
  }, [employee, data, orgTitle, simulateDismissal, activeCase, filter, CX, CY])

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedId) ?? nodes[0] ?? null,
    [nodes, selectedId],
  )

  const stats = useMemo(() => {
    const items = nodes.filter((n) => n.kind !== 'dismissal')
    const total = items.length
    const disabled = items.filter((n) => n.status === 'revoked').length
    const expired = items.filter((n) => n.status === 'expired').length
    const inProgress = items.filter((n) => n.status === 'warn').length
    return { total, active: total - disabled - expired - inProgress, inProgress, expired, disabled }
  }, [nodes])

  const centerTone: 'active' | 'warn' | 'revoked' =
    simulateDismissal || (fullyDismissed && stats.active === 0 && stats.inProgress === 0 && stats.expired === 0)
      ? 'revoked'
      : dismissalInProgress || fullyDismissed || stats.inProgress > 0 || stats.expired > 0
        ? 'warn'
        : 'active'
  const centerLabel = simulateDismissal
    ? 'МОДЕЛЬ'
    : activeCase?.stage === 'awaiting_director'
      ? 'НА ПОДПИСИ'
      : activeCase?.stage === 'in_progress' && activeCase.progress
        ? `ОТЗЫВ ${Math.round(activeCase.progress.percent)}%`
        : fullyDismissed
          ? stats.active > 0 || stats.inProgress > 0
            ? 'ОТЗЫВ ПРАВ'
            : 'УВОЛЕН'
          : 'АКТИВЕН'

  const edgeColor = (n: GraphNode) => {
    if (n.kind === 'dismissal') return 'var(--graph-dismissal)'
    if (n.status === 'revoked') return 'var(--red)'
    if (n.status === 'expired') return 'var(--graph-expired)'
    if (n.status === 'warn') return 'var(--amber)'
    if (n.status === 'pending') return 'var(--graph-pending)'
    return KIND_META[n.kind].color
  }

  return (
    <Modal
      title={`Интерактивный граф полномочий · ${employee.name}`}
      close={onClose}
      wide
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Toolbar */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {FILTER_OPTIONS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                style={{
                  minHeight: 32,
                  padding: '4px 11px',
                  fontSize: 12.5,
                  borderRadius: 999,
                  fontWeight: 650,
                  background: filter === key ? 'var(--link)' : 'var(--sheet)',
                  color: filter === key ? '#fff' : 'var(--text)',
                  borderColor: filter === key ? 'var(--link)' : 'var(--line)',
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Badge tone={centerTone === 'revoked' ? 'bad' : centerTone === 'warn' ? 'warn' : 'ok'}>
              {simulateDismissal
                ? `Модель: отключено ${stats.disabled} из ${stats.total}`
                : [
                    `Активно: ${stats.active}`,
                    stats.inProgress > 0 ? `В процессе: ${stats.inProgress}` : null,
                    stats.expired > 0 ? `Истёк: ${stats.expired}` : null,
                    `Закрыто: ${stats.disabled}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
            </Badge>
            <button
              type="button"
              onClick={() => setSimulateDismissal((v) => !v)}
              style={{
                minHeight: 32,
                padding: '4px 12px',
                fontSize: 12.5,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: simulateDismissal ? 'var(--red-bg)' : 'var(--sheet)',
                color: simulateDismissal ? 'var(--red)' : 'var(--text)',
                borderColor: simulateDismissal ? 'color-mix(in srgb, var(--red), transparent 52%)' : 'var(--line)',
              }}
            >
              <Icon icon={simulateDismissal ? faRotateRight : faUserSlash} />
              {simulateDismissal ? 'Показать реальный статус' : 'Смоделировать увольнение'}
            </button>
          </div>
        </div>

        {/* Main graph + inspector */}
        <div className="graph-layout">
          {/* Interactive SVG canvas */}
          <div
            style={{
              border: '1px solid var(--line)',
              borderRadius: 16,
              background: simulateDismissal
                ? 'radial-gradient(circle at 50% 50%, rgba(220,38,38,0.06), transparent 62%), var(--surface)'
                : 'radial-gradient(circle at 50% 50%, rgba(37,99,235,0.07), transparent 62%), var(--surface)',
              overflow: 'hidden',
              transition: 'background 0.25s ease',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: 420,
            }}
          >
            <svg
              viewBox={`0 0 ${W} ${H}`}
              style={{ width: '100%', height: 'auto', maxHeight: 500, display: 'block' }}
              role="img"
              aria-label={`Граф полномочий сотрудника ${employee.name}`}
            >
              {/* Concentric subtle rings */}
              <ellipse cx={CX} cy={CY} rx={262} ry={202} fill="none" stroke="var(--line)" strokeDasharray="4 6" strokeWidth={1} opacity={0.65} />
              <ellipse cx={CX} cy={CY} rx={145} ry={112} fill="none" stroke="var(--line)" strokeDasharray="2 6" strokeWidth={1} opacity={0.45} />

              {/* Edges */}
              {nodes.map((n) => {
                const active = selectedNode?.id === n.id || hoveredId === n.id
                const col = edgeColor(n)
                const isDashed =
                  n.status === 'revoked' ||
                  n.status === 'expired' ||
                  n.status === 'pending' ||
                  n.kind === 'dismissal'
                return (
                  <g key={`edge-${n.id}`}>
                    <line
                      x1={CX}
                      y1={CY}
                      x2={n.x}
                      y2={n.y}
                      stroke={col}
                      strokeWidth={active ? 3.2 : n.status === 'revoked' || n.status === 'expired' ? 1.8 : 2.1}
                      strokeDasharray={isDashed ? '7 5' : undefined}
                      opacity={n.status === 'revoked' || n.status === 'expired' ? (active ? 0.95 : 0.65) : active ? 1 : 0.78}
                      style={{ transition: 'all 0.28s ease' }}
                    />
                    {/* Mid-edge indicator dot */}
                    <circle
                      cx={(CX + n.x) / 2}
                      cy={(CY + n.y) / 2}
                      r={active ? 5 : 3.5}
                      fill={n.status === 'revoked' ? 'var(--red)' : col}
                      stroke="var(--surface)"
                      strokeWidth={1.5}
                    />
                  </g>
                )
              })}

              {/* Surrounding nodes */}
              {nodes.map((n) => {
                const meta = KIND_META[n.kind]
                const col = edgeColor(n)
                const isSelected = selectedNode?.id === n.id
                const isHover = hoveredId === n.id
                const isOff = n.status === 'revoked'
                const isExpired = n.status === 'expired'
                const nw = 152
                const nh = 56
                return (
                  <g
                    key={n.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`${n.title}: ${n.statusLabel}`}
                    transform={`translate(${n.x - nw / 2}, ${n.y - nh / 2})`}
                    onClick={() => setSelectedId(n.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelectedId(n.id)
                      }
                    }}
                    onMouseEnter={() => setHoveredId(n.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    style={{ cursor: 'pointer', transition: 'opacity 0.25s ease' }}
                    opacity={(isOff || isExpired) && !isSelected && !isHover ? 0.78 : 1}
                  >
                    <rect
                      width={nw}
                      height={nh}
                      rx={12}
                      fill="var(--sheet)"
                      stroke={
                        isSelected || isHover
                          ? col
                          : isOff
                            ? 'color-mix(in srgb, var(--red), transparent 45%)'
                            : isExpired
                              ? 'color-mix(in srgb, var(--graph-expired), transparent 45%)'
                              : 'var(--stroke)'
                      }
                      strokeWidth={isSelected ? 2.5 : isHover ? 2 : 1.2}
                      strokeDasharray={isOff || isExpired ? '5 3' : undefined}
                    />
                    <rect width={6} height={nh - 16} x={6} y={8} rx={3} fill={col} opacity={isOff || isExpired ? 0.8 : 1} />
                    <text
                      x={20}
                      y={24}
                      fontSize={12}
                      fontWeight={700}
                      fill={isOff || isExpired ? 'var(--subtle)' : 'var(--text)'}
                      textDecoration={isOff && n.kind !== 'dismissal' ? 'line-through' : undefined}
                    >
                      {n.title.length > 17 ? n.title.slice(0, 16) + '…' : n.title}
                    </text>
                    <text
                      x={20}
                      y={42}
                      fontSize={10.2}
                      fill={isOff ? 'var(--red)' : isExpired ? 'var(--graph-expired)' : 'var(--subtle)'}
                    >
                      {isOff && n.kind !== 'dismissal'
                        ? `✕ ${n.statusLabel}`
                        : isExpired
                          ? `◷ ${n.statusLabel}`
                          : meta.label === n.subtitle
                            ? n.statusLabel
                            : n.subtitle.length > 19
                              ? n.subtitle.slice(0, 18) + '…'
                              : n.subtitle}
                    </text>
                  </g>
                )
              })}

              {/* Center Employee Node */}
              <g transform={`translate(${CX}, ${CY})`}>
                <circle
                  r={66}
                  fill={
                    centerTone === 'revoked'
                      ? 'rgba(220,38,38,0.10)'
                      : centerTone === 'warn'
                        ? 'rgba(217,119,6,0.12)'
                        : 'rgba(37,99,235,0.10)'
                  }
                  stroke={
                    centerTone === 'revoked'
                      ? '#dc2626'
                      : centerTone === 'warn'
                        ? '#d97706'
                        : '#2563eb'
                  }
                  strokeWidth={2}
                  strokeDasharray={centerTone !== 'active' ? '6 4' : undefined}
                />
                <circle
                  r={54}
                  fill={
                    centerTone === 'revoked'
                      ? '#991b1b'
                      : centerTone === 'warn'
                        ? '#92400e'
                        : '#0f2b5c'
                  }
                  stroke="#ffffff"
                  strokeWidth={3}
                />
                <text y={-10} textAnchor="middle" fontSize={20} fontWeight={800} fill="#ffffff">
                  {initials(employee.name)}
                </text>
                <text y={11} textAnchor="middle" fontSize={10.2} fontWeight={700} fill="#e2e8f0">
                  {employee.number}
                </text>
                <text
                  y={26}
                  textAnchor="middle"
                  fontSize={9}
                  fill={
                    centerTone === 'revoked'
                      ? '#fecaca'
                      : centerTone === 'warn'
                        ? '#fde68a'
                        : '#93c5fd'
                  }
                >
                  {centerLabel}
                </text>
              </g>
            </svg>
          </div>

          {/* Right detail inspector */}
          <div
            style={{
              border: '1px solid var(--line)',
              borderRadius: 16,
              background: 'var(--sheet)',
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 10,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: simulateDismissal && selectedNode?.status === 'revoked' ? 'var(--red-bg)' : 'var(--hover)',
                    color: selectedNode ? edgeColor(selectedNode) : 'var(--link)',
                  }}
                >
                  <Icon icon={selectedNode ? KIND_META[selectedNode.kind].icon : faUser} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 11.5, color: 'var(--subtle)', fontWeight: 650 }}>
                    {selectedNode ? KIND_META[selectedNode.kind].label : 'Карточка объекта'}
                  </div>
                  <strong style={{ fontSize: 14.5, color: 'var(--text)' }}>
                    {selectedNode ? selectedNode.title : employee.name}
                  </strong>
                </div>
              </div>

              {selectedNode ? (
                <>
                  <div>
                    {selectedNode.status === 'expired' ? (
                      <span className="badge graph-expired-badge">{selectedNode.statusLabel}</span>
                    ) : (
                      <Badge
                        tone={
                          selectedNode.status === 'revoked'
                            ? 'bad'
                            : selectedNode.status === 'warn'
                              ? 'warn'
                              : selectedNode.status === 'active'
                                ? 'ok'
                                : 'neutral'
                        }
                      >
                        {selectedNode.statusLabel}
                      </Badge>
                    )}
                  </div>

                  <div style={{ display: 'grid', gap: 8, paddingTop: 6, borderTop: '1px solid var(--line)' }}>
                    {selectedNode.details.map(([k, v]) => (
                      <div key={k}>
                        <div style={{ fontSize: 11, color: 'var(--quiet)', fontWeight: 650 }}>{k}</div>
                        <div style={{ fontSize: 12.8, color: 'var(--text)', overflowWrap: 'anywhere', lineHeight: 1.38 }}>
                          {v}
                        </div>
                      </div>
                    ))}
                  </div>

                  {selectedNode.kind === 'dismissal' && activeCase && onOpenT8 && (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => onOpenT8(activeCase)}
                      style={{ marginTop: 6 }}
                    >
                      Открыть приказ Т-8 (PDF)
                    </button>
                  )}
                </>
              ) : (
                <p style={{ fontSize: 13, color: 'var(--subtle)' }}>
                  Нажмите на любой узел графа, чтобы посмотреть подробности, статус и основание.
                </p>
              )}
            </div>

            <div
              style={{
                borderTop: '1px solid var(--line)',
                paddingTop: 10,
                fontSize: 11.5,
                color: 'var(--subtle)',
                display: 'grid',
                gap: 4,
              }}
            >
              <div>
                <Icon icon={faBuilding} style={{ marginRight: 6 }} />
                {orgTitle} · {employee.dept}
              </div>
              <div>
                <Icon icon={faShieldHalved} style={{ marginRight: 6 }} />
                Цвет связи показывает состояние полномочий в реальном времени.
              </div>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}
