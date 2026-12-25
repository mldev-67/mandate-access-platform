import { useEffect, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faArrowRight,
  faExternalLinkAlt,
  faPaperPlane,
  faRotateLeft,
  faShieldHalved,
} from '@fortawesome/free-solid-svg-icons'
import { after, api, date, expiry, status, type Data, type Form, type Person } from './model'
import { Badge, Item } from './ui'

const STARTER_GREETING =
  'Привет! Я Н.И.К.А — ваш персональный ИИ-помощник. Чем могу помочь?'

const options = {
  contract: 'Подписать договор поставки',
  receipt: 'Получить товар по накладной',
  journal: 'Открыть складской журнал',
  approval: 'Согласовать закупку',
  upd: 'Подписание УПД',
  unknown: 'Уточните задачу',
}
type Topic = keyof typeof options

type SourceLink = {
  title?: string
  url?: string
}

type RagSource = {
  id?: string
  title?: string
  section?: string
  url?: string
  links?: SourceLink[]
}

type DedupSource = {
  key: string
  title: string
  section?: string
  url?: string
}

type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  mode: 'greeting' | 'qa' | 'topic' | 'error'
  text: string
  showMandates?: boolean
  topic?: Topic
  reason?: string
  sources?: RagSource[]
  time: string
}

type Props = {
  d: Data
  self: Person
  confirm: (form: Form) => void
  org: string
  csrf: string
  onOpenTab?: (tab: string) => void
}

type AssistantResponse = {
  topic?: Topic
  query_type?: string
  status?: string
  context_topic?: 'rights' | 'dismissal' | 'seals' | 'mchd' | null
  guidance?: { nextStep?: string; route?: string; hasMatchingPower?: boolean }
  answer?: string
  sources?: RagSource[]
}

function wantsMandates(query: string) {
  const q = query.toLowerCase().replace(/ё/g, 'е')
  if (/(?:не хочу|не нужно|не надо|не открыв|не оформ|отзыв|отозв|аннулир|отмен|увол)/u.test(q)) return false
  return (
    /(?:оформ|подат|подач|созда|запроси|получи|откры|перей|где найти).{0,55}(?:мчд|доверенност)/u.test(q) ||
    /(?:мчд|доверенност).{0,35}(?:как оформить|как получить|подать заявку)/u.test(q) ||
    /подпис[а-я]*\s+упд(?:\s|[.?!,]|$)/u.test(q)
  )
}

const UPD_QA_PROMPT = 'Хочу подписывать УПД. Что мне делать?'

const QUICK_CHIPS: Array<{ label: string; kind: 'qa' | 'topic'; topic?: Exclude<Topic, 'unknown'> }> = [
  { label: UPD_QA_PROMPT, kind: 'qa' },
  { label: options.contract, kind: 'topic', topic: 'contract' },
  { label: options.receipt, kind: 'topic', topic: 'receipt' },
  { label: options.journal, kind: 'topic', topic: 'journal' },
  { label: options.approval, kind: 'topic', topic: 'approval' },
]

function nowLabel() {
  return new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
}

function stripTechIds(raw?: string | null): string {
  if (!raw) return ''
  return raw
    .replace(/\s*\[\s*(?:KB|LAW)-[A-Za-z0-9_-]+(?:\s*[,;]\s*(?:KB|LAW)-[A-Za-z0-9_-]+)*\s*\]/gi, '')
    .replace(/\s*\(\s*(?:KB|LAW)-[A-Za-z0-9_-]+(?:\s*[,;]\s*(?:KB|LAW)-[A-Za-z0-9_-]+)*\s*\)/gi, '')
    .replace(/\b(?:KB|LAW)-[A-Za-z0-9_-]+\b/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.;:!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function safeHttpUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed
    }
  } catch {
    return undefined
  }
  return undefined
}

function collectSources(sources?: RagSource[]): DedupSource[] {
  if (!Array.isArray(sources) || sources.length === 0) return []
  const seenUrls = new Set<string>()
  const seenText = new Set<string>()
  const result: DedupSource[] = []

  const pushLinked = (titleRaw: string | undefined, sectionRaw: string | undefined, urlRaw: string | undefined) => {
    const url = safeHttpUrl(urlRaw)
    if (!url) return false
    const norm = url.trim()
    if (seenUrls.has(norm)) return true
    seenUrls.add(norm)
    const cleanTitle = stripTechIds(titleRaw)
    const cleanSection = stripTechIds(sectionRaw)
    const displayTitle = cleanTitle || cleanSection || norm
    result.push({
      key: 'u:' + norm,
      title: displayTitle,
      section: cleanSection && cleanSection !== displayTitle ? cleanSection : undefined,
      url: norm,
    })
    return true
  }

  for (const s of sources) {
    if (!s || typeof s !== 'object') continue
    let addedLink = false

    if (Array.isArray(s.links)) {
      for (const ln of s.links) {
        if (!ln || typeof ln !== 'object') continue
        if (pushLinked(ln.title || s.title, s.section, ln.url)) {
          addedLink = true
        }
      }
    }

    if (s.url && pushLinked(s.title, s.section, s.url)) {
      addedLink = true
    }

    if (!addedLink) {
      const cleanTitle = stripTechIds(s.title) || stripTechIds(s.section)
      const cleanSection = stripTechIds(s.section)
      if (!cleanTitle) continue
      const textKey = `${cleanTitle.toLowerCase()}||${cleanSection.toLowerCase()}`
      if (seenText.has(textKey)) continue
      seenText.add(textKey)
      result.push({
        key: 't:' + textKey,
        title: cleanTitle,
        section: cleanSection && cleanSection !== cleanTitle ? cleanSection : undefined,
      })
    }
  }

  return result
}

function initialMessages(): ChatMessage[] {
  return [
    {
      id: 'starter',
      role: 'assistant',
      mode: 'greeting',
      text: STARTER_GREETING,
      time: nowLabel(),
    },
  ]
}

export function Assistant({ d, self, confirm, org, csrf, onOpenTab }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => initialMessages())
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const topicRef = useRef<AssistantResponse['context_topic']>(null)
  const pendingRef = useRef<AbortController | null>(null)
  const seqRef = useRef(1)
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const nextId = () => `m-${seqRef.current++}`

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, busy])

  useEffect(() => () => {
    pendingRef.current?.abort()
    pendingRef.current = null
  }, [])

  function resetChat() {
    pendingRef.current?.abort()
    pendingRef.current = null
    topicRef.current = null
    setText('')
    setBusy(false)
    setMessages(initialMessages())
  }

  async function sendMessage(rawText: string, mode: 'qa' | 'topic' = 'qa') {
    const query = rawText.trim()
    if (!query || pendingRef.current || (mode === 'topic' && (query.length < 3 || query.length > 220))) return
    const controller = new AbortController()
    pendingRef.current = controller
    const timeout = setTimeout(() => controller.abort(), 40000)
    const previous = mode === 'qa' ? topicRef.current : null
    topicRef.current = null
    setText('')

    const userMsg: ChatMessage = {
      id: nextId(),
      role: 'user',
      mode,
      text: query,
      time: nowLabel(),
    }
    setMessages((prev) => [...prev, userMsg])
    setBusy(true)

    try {
      const res = await fetch(api + 'orgs/' + encodeURIComponent(org) + '/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ text: query, mode, context_topic: previous ?? undefined }),
        signal: controller.signal,
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string }
        throw Error(body.message || '')
      }
      const payload = (await res.json()) as AssistantResponse
      if (pendingRef.current !== controller || controller.signal.aborted) return
      const isCheck = mode === 'topic'
      const answer = stripTechIds(payload.answer)
      if (!isCheck && !answer) throw Error('Н.И.К.А вернула пустой ответ. Повторите запрос.')
      const ok = payload.status === 'ok'
      const reference = !isCheck && ok && payload.query_type === 'knowledge'
      const mixed = !isCheck && payload.status === 'partial' && payload.query_type === 'combined'
      topicRef.current = reference ? payload.context_topic ?? null : null
      const topic = payload.topic && Object.hasOwn(options, payload.topic) ? payload.topic : 'unknown'
      const upd = isCheck && topic === 'upd' ? payload.guidance : undefined
      const sources = reference || mixed ? payload.sources : undefined
      const botMsg: ChatMessage = {
        id: nextId(),
        role: 'assistant',
        mode: isCheck ? 'topic' : 'qa',
        text: isCheck
          ? [upd?.nextStep, upd?.route && 'Маршрут согласования — ' + upd.route].filter(Boolean).join('\n')
          : answer,
        topic: isCheck ? topic : undefined,
        reason: query,
        showMandates: isCheck
          ? !!upd && upd.hasMatchingPower === false
          : reference && !!sources?.length && wantsMandates(query),
        sources,
        time: nowLabel(),
      }
      setMessages((prev) => [...prev, botMsg])
    } catch (e) {
      if (pendingRef.current !== controller) return
      const errMsg = controller.signal.aborted
        ? 'Н.И.К.А не успела ответить. Попробуйте ещё раз.'
        : (e instanceof Error && stripTechIds(e.message)) || 'Не удалось получить ответ. Повторите запрос.'
      const failure: ChatMessage = {
        id: nextId(), role: 'assistant', mode: 'error', text: errMsg, time: nowLabel(),
      }
      setMessages((prev) => [...prev, failure])
    } finally {
      clearTimeout(timeout)
      if (pendingRef.current === controller) {
        pendingRef.current = null
        setBusy(false)
        inputRef.current?.focus()
      }
    }
  }

  function handleQuickChip(chip: (typeof QUICK_CHIPS)[number]) {
    if (busy || pendingRef.current) return
    if (chip.kind === 'qa') {
      void sendMessage(chip.label, 'qa')
      return
    }
    const topic = chip.topic || 'unknown'
    topicRef.current = null
    setMessages((prev) => [
      ...prev,
      {
        id: nextId(),
        role: 'user',
        mode: 'topic',
        text: chip.label,
        time: nowLabel(),
      },
      {
        id: nextId(),
        role: 'assistant',
        mode: 'topic',
        text: options[topic],
        topic,
        reason: chip.label,
        time: nowLabel(),
      },
    ])
  }

  function renderTopicCard(task: Topic, reason: string) {
    const contract = task === 'contract'
    const scope = contract ? 'Договоры поставки' : 'Получение товара по накладной'
    const resource = contract ? 'contract' : 'journal'
    const office = !!d.hasContract
    const access = contract ? self.canSign : self.role === 'warehouse'
    const pending = d.requests.find(
      (r) =>
        r.person === self.id &&
        r.resource === resource &&
        r.until_date >= after(0) &&
        ['director', 'security', 'manager', 'granted'].includes(r.status),
    )
    const valid = access || pending?.status === 'granted'
    const cert = !!self.cert && self.cert >= after(0)
    const power = d.powers.find(
      (p) =>
        p.person === self.id &&
        p.scope === scope &&
        p.status === 'active' &&
        p.until_date >= after(0) &&
        !!p.receipt,
    )
    const draft = d.mandates.find(
      (m) =>
        m.person === self.id &&
        m.scope === scope &&
        ['returned', 'legal', 'draft', 'registering', 'revoking'].includes(m.status),
    )

    if (task === 'unknown') {
      return (
        <p style={{ margin: 0, color: 'var(--subtle)' }}>
          Пока я могу проверить полномочия по четырём задачам из кнопок выше. Выберите подходящую
          или уточните вопрос в чате.
        </p>
      )
    }
    if (task === 'approval') {
      return (
        <p style={{ margin: 0, color: 'var(--text)' }}>
          {self.canApprove
            ? d.approvalDone
              ? 'Заявка уже согласована.'
              : 'Откройте заявку № 81 в документах. Вы назначены согласующим.'
            : 'Вы не назначены согласующим по заявке № 81.'}
        </p>
      )
    }
    if (contract && !office) {
      return (
        <p style={{ margin: 0, color: 'var(--text)' }}>
          Договор № 18 относится к управляющей компании. Выберите её в меню, если у вас там есть
          назначение.
        </p>
      )
    }

    return (
      <div style={{ display: 'grid', gap: 8 }}>
        {(contract || task === 'receipt') && (
          <>
            <Item
              title="Личная электронная подпись"
              text={
                cert
                  ? 'Сертификат действует по ' + date(self.cert)
                  : 'Уточните у кадров срок действия сертификата.'
              }
            >
              <Badge>{expiry(self.cert)}</Badge>
            </Item>
            <Item
              title={scope}
              text={
                power
                  ? power.id + ' · по ' + date(power.until_date)
                  : draft
                    ? 'Проверьте раздел «Заявка на МЧД»'
                    : 'Нужна доверенность с этим полномочием.'
              }
            >
              <Badge>
                {power ? 'Действует' : draft ? status[draft.status] || draft.status : 'Нет МЧД'}
              </Badge>
              {!power && !draft && (
                <button
                  type="button"
                  onClick={() =>
                    confirm({
                      title: 'Черновик заявки на МЧД',
                      path: 'mandates',
                      fields: [
                        ['scope', 'Полномочие', 'textarea', scope],
                        ['reason', 'Основание', 'textarea', reason],
                        ['until', 'Действует по', 'date', after(30)],
                      ],
                      submit: 'Отправить юристу',
                    })
                  }
                >
                  Подготовить заявку на МЧД
                </button>
              )}
              {draft && onOpenTab && (
                <button type="button" onClick={() => onOpenTab('mandates')}>
                  Открыть заявки на МЧД
                  <FontAwesomeIcon icon={faArrowRight} />
                </button>
              )}
            </Item>
          </>
        )}
        {(contract || task === 'journal') && (
          <Item title={contract ? 'Право подписи в документах' : 'Чтение складского журнала'}>
            <Badge>
              {valid
                ? 'Доступ есть'
                : pending
                  ? status[pending.status] || pending.status
                  : 'Нет доступа'}
            </Badge>
            {!valid && !pending && (
              <button
                type="button"
                onClick={() =>
                  confirm({
                    title: 'Черновик запроса доступа',
                    path: 'requests',
                    fields: [
                      ['resource', 'Ресурс', 'resource', resource],
                      ['reason', 'Основание', 'textarea', reason],
                      ['until', 'Доступ по', 'date', after(30)],
                    ],
                    submit: 'Отправить на согласование',
                  })
                }
              >
                Запросить доступ
              </button>
            )}
          </Item>
        )}
        {contract && (
          <small style={{ color: 'var(--subtle)' }}>
            {d.shipment.stage > 0
              ? 'Договор № 18 уже подписан.'
              : d.fnsMode !== 'online'
                ? 'Подписание заблокировано до подтверждения статуса ФНС.'
                : self.readyToSign
                  ? 'Можно перейти к договору № 18 в документах.'
                  : 'Пока подписать договор нельзя. Проверьте условия выше.'}
          </small>
        )}
        {task === 'receipt' && (
          <small style={{ color: 'var(--subtle)' }}>
            Проверьте точную формулировку и укажите номер накладной. Окончательный текст проверяет
            юрист.
          </small>
        )}
      </div>
    )
  }

  return (
    <section
      className="panel"
      style={{
        display: 'grid',
        gridTemplateRows: 'auto minmax(340px, 56vh) auto auto',
        gap: 0,
        padding: 0,
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '14px var(--pad)',
          borderBottom: '1px solid var(--line)',
          background: 'var(--glass)',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <h2 style={{ fontSize: 18, margin: 0, color: 'var(--text)' }}>Н.И.К.А</h2>
          <small style={{ color: 'var(--subtle)' }}>
            Нейросетевой Интеллектуальный Корпоративный Ассистент
          </small>
        </div>
        <button
          type="button"
          disabled={messages.length <= 1 && !text}
          onClick={resetChat}
          style={{ minHeight: 34, padding: '6px 12px', fontSize: 13 }}
        >
          <FontAwesomeIcon icon={faRotateLeft} />
          Новый диалог
        </button>
      </div>

      {/* Scrollable Message List */}
      <div
        role="log"
        aria-live="polite"
        aria-label="Переписка с ассистентом Н.И.К.А"
        style={{
          overflowY: 'auto',
          padding: '18px var(--pad)',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          background: 'var(--sheet)',
        }}
      >
        {messages.map((m) => {
          const isUser = m.role === 'user'
          const dedupSources = !isUser ? collectSources(m.sources) : []

          return (
            <div
              key={m.id}
              style={{
                display: 'flex',
                justifyContent: isUser ? 'flex-end' : 'flex-start',
                width: '100%',
              }}
            >
              <div
                style={{
                  maxWidth: m.mode === 'topic' ? '92%' : 'min(760px, 88%)',
                  minWidth: 0,
                  padding: '12px 15px',
                  borderRadius: isUser ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
                  background: isUser
                    ? 'var(--blue)'
                    : m.mode === 'error'
                      ? 'var(--red-bg)'
                      : 'var(--surface)',
                  color: isUser ? '#fff' : m.mode === 'error' ? 'var(--red)' : 'var(--text)',
                  border: isUser
                    ? '1px solid transparent'
                    : m.mode === 'error'
                      ? '1px solid color-mix(in srgb, var(--red), transparent 72%)'
                      : '1px solid var(--line)',
                  boxShadow: 'var(--shadow-card)',
                  display: 'grid',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    fontSize: 12,
                    color: isUser ? 'rgba(255,255,255,0.92)' : 'var(--quiet)',
                  }}
                >
                  <strong
                    style={{
                      fontSize: 12,
                      color: isUser ? '#fff' : 'var(--link)',
                      fontWeight: 700,
                    }}
                  >
                    {isUser ? 'Вы' : m.mode === 'topic' ? 'Проверка полномочий' : 'Н.И.К.А'}
                  </strong>
                  <span>{m.time}</span>
                </div>

                {m.mode === 'topic' && m.topic ? (
                  <>
                    <strong style={{ fontSize: 15, color: 'var(--text)' }}>
                      {options[m.topic]}
                    </strong>
                    <div
                      style={{
                        borderTop: '1px solid var(--line)',
                        paddingTop: 8,
                      }}
                    >
                      {m.topic === 'upd' ? (
                        <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                          {m.text || 'Не удалось проверить полномочия на подписание УПД.'}
                        </p>
                      ) : renderTopicCard(m.topic, m.reason || m.text)}
                    </div>
                  </>
                ) : (
                  <p
                    style={{
                      whiteSpace: 'pre-wrap',
                      margin: 0,
                      color: isUser ? '#fff' : m.mode === 'error' ? 'var(--red)' : 'var(--text)',
                      lineHeight: 1.55,
                    }}
                  >
                    {m.text}
                  </p>
                )}

                {m.showMandates && onOpenTab && (
                  <div className="actions" style={{ marginTop: 2 }}>
                    <button
                      type="button"
                      onClick={() => onOpenTab('mandates')}
                      style={{ minHeight: 34, padding: '6px 12px', fontSize: 13 }}
                    >
                      Перейти к заявкам на МЧД
                      <FontAwesomeIcon icon={faArrowRight} />
                    </button>
                  </div>
                )}

                {dedupSources.length > 0 && (
                  <div
                    style={{
                      borderTop: '1px solid var(--line)',
                      paddingTop: 9,
                      display: 'grid',
                      gap: 6,
                    }}
                  >
                    <small style={{ color: 'var(--quiet)', fontWeight: 650 }}>Источники:</small>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {dedupSources.map((src) =>
                        src.url ? (
                          <a
                            key={src.key}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              padding: '5px 10px',
                              borderRadius: 999,
                              fontSize: 12.5,
                              fontWeight: 650,
                              background: 'var(--tint)',
                              color: 'var(--link)',
                              border: '1px solid var(--blue-line)',
                              textDecoration: 'none',
                              maxWidth: '100%',
                              overflowWrap: 'anywhere',
                            }}
                          >
                            <span>
                              {src.title}
                              {src.section ? ` · ${src.section}` : ''}
                            </span>
                            <FontAwesomeIcon icon={faExternalLinkAlt} style={{ fontSize: 10 }} />
                          </a>
                        ) : (
                          <span
                            key={src.key}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '5px 10px',
                              borderRadius: 999,
                              fontSize: 12.5,
                              fontWeight: 600,
                              background: 'var(--neutral-bg)',
                              color: 'var(--subtle)',
                              border: '1px solid var(--line)',
                              maxWidth: '100%',
                              overflowWrap: 'anywhere',
                            }}
                          >
                            {src.title}
                            {src.section ? ` · ${src.section}` : ''}
                          </span>
                        ),
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )
        })}

        {busy && (
          <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
            <div
              style={{
                padding: '10px 14px',
                borderRadius: '16px 16px 16px 4px',
                background: 'var(--surface)',
                border: '1px solid var(--line)',
                color: 'var(--subtle)',
                fontSize: 13.5,
              }}
            >
              Н.И.К.А печатает ответ…
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Quick Starter Chips */}
      <div
        style={{
          padding: '10px var(--pad) 0',
          borderTop: '1px solid var(--line)',
          background: 'var(--glass)',
          display: 'flex',
          flexWrap: 'wrap',
          gap: 7,
        }}
      >
        {QUICK_CHIPS.map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={busy}
            onClick={() => handleQuickChip(chip)}
            style={{
              minHeight: 31,
              padding: '4px 11px',
              borderRadius: 999,
              fontSize: 12.5,
              fontWeight: 650,
              background: chip.kind === 'qa' ? 'var(--tint)' : 'var(--surface)',
              borderColor: chip.kind === 'qa' ? 'var(--blue-line)' : 'var(--stroke)',
              color: chip.kind === 'qa' ? 'var(--link)' : 'var(--subtle)',
            }}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void sendMessage(text, 'qa')
        }}
        style={{
          padding: '12px var(--pad) 14px',
          background: 'var(--glass)',
          display: 'grid',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 9, flexWrap: 'wrap' }}>
          <textarea
            ref={inputRef}
            aria-label="Сообщение для ассистента Н.И.К.А"
            rows={1}
            maxLength={2000}
            value={text}
            disabled={busy}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void sendMessage(text, 'qa')
              }
            }}
            placeholder="Напишите вопрос без ФИО, ИНН и СНИЛС… (Enter — отправить)"
            style={{
              flex: '1 1 260px',
              minHeight: 44,
              maxHeight: 132,
              resize: 'vertical',
              background: 'var(--surface)',
              color: 'var(--text)',
              borderColor: 'var(--stroke)',
            }}
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={busy || text.trim().length < 3 || text.trim().length > 220}
              onClick={() => void sendMessage(text, 'topic')}
              style={{ minHeight: 44, fontSize: 13.5 }}
            >
              <FontAwesomeIcon icon={faShieldHalved} />
              Проверить полномочия
            </button>
            <button
              type="submit"
              className="primary"
              disabled={busy || !text.trim()}
              style={{ minHeight: 44, paddingInline: 18 }}
            >
              <FontAwesomeIcon icon={faPaperPlane} />
              Отправить
            </button>
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <small style={{ color: 'var(--quiet)', fontSize: 12 }}>
            Не вводите ФИО, ИНН, СНИЛС и пароли. Для проверки своих данных нажмите «Проверить полномочия».
          </small>
        </div>
      </form>
    </section>
  )
}
