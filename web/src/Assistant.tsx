import { useState } from 'react'
import { after, api, date, expiry, status, type Data, type Form, type Person } from './model'
import { Panel, Item, Badge } from './ui'

const options = {
  contract: 'Подписать договор поставки',
  receipt: 'Получить товар по накладной',
  journal: 'Открыть складской журнал',
  approval: 'Согласовать закупку',
  unknown: 'Уточните задачу',
}
type Topic = keyof typeof options
type Props = { d: Data; self: Person; confirm: (form: Form) => void; org: string; csrf: string }
type RagSource = { id?: string; title?: string; section?: string }
type Answer = { topic: Topic; engine: string; reason: string; answer?: string; sources?: RagSource[] }
export function Assistant({ d, self, confirm, org, csrf }: Props) {
  const [text, setText] = useState('')
  const [answer, setAnswer] = useState<Answer>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function ask(mode: 'topic' | 'qa' = 'topic') {
    if (text.trim().length < 3) return
    setBusy(true)
    setError('')
    setAnswer(undefined)
    try {
      const res = await fetch(api + 'orgs/' + org + '/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ text: text.trim(), mode }),
        signal: AbortSignal.timeout(22000),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string }
        throw Error(body.message || '')
      }
      setAnswer({ ...(await res.json()), reason: text.trim() })
    } catch (e) {
      setError(
        e instanceof Error && e.message
          ? e.message
          : 'Не удалось разобрать запрос. Выберите задачу из списка.',
      )
    } finally {
      setBusy(false)
    }
  }
  const task = answer?.topic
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
  const reason = answer?.reason || ''
  return (
    <>
      <Panel title="Какая задача у вас сейчас?">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void ask('qa')
          }}
        >
          <label>
            Опишите задачу без персональных данных
            <input
              required
              minLength={3}
              maxLength={220}
              value={text}
              disabled={busy}
              onChange={(e) => {
                setText(e.target.value)
                setAnswer(undefined)
              }}
              placeholder="Например, нужно подписать договор с поставщиком"
            />
          </label>
          <div className="actions">
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Думаем…' : 'Спросить Qwen'}
            </button>
            <button type="button" disabled={busy || text.trim().length < 3} onClick={() => void ask('topic')}>
              Проверить полномочия
            </button>
          </div>
          <small>
            В модель Qwen передаётся только текст вопроса — без ФИО, ИНН, СНИЛС, ролей и доступов.
            Помощник только подсказывает и готовит черновики.
          </small>
          {error && <p role="alert">{error}</p>}
        </form>
        <div className="actions">
          {(['contract', 'journal', 'receipt', 'approval'] as const).map((topic) => (
            <button
              key={topic}
              disabled={busy}
              onClick={() => {
                setError('')
                setText(options[topic])
                setAnswer({ topic, reason: options[topic], engine: 'Ваш выбор' })
              }}
            >
              {options[topic]}
            </button>
          ))}
        </div>
      </Panel>
      {answer && (
        <Panel title={answer.answer ? 'Ответ Qwen' : options[answer.topic]}>
          <small>
            {answer.engine} · {self.name} · {self.dept}
          </small>
          {answer.answer ? (
            <>
              <p style={{ whiteSpace: 'pre-wrap' }}>{answer.answer}</p>
              {answer.sources && answer.sources.length > 0 && (
                <div className="detail-section">
                  <small>Источники:</small>
                  {answer.sources.map((s, idx) => (
                    <Item
                      key={s.id || String(idx)}
                      title={s.title || s.id || 'Источник'}
                      text={s.section}
                    />
                  ))}
                </div>
              )}
            </>
          ) : task === 'unknown' ? (
            <p>Пока я могу проверить четыре задачи из списка. Выберите подходящую или уточните запрос.</p>
          ) : task === 'approval' ? (
            <p>
              {self.canApprove
                ? d.approvalDone
                  ? 'Заявка уже согласована.'
                  : 'Откройте заявку № 81 в документах. Вы назначены согласующим.'
                : 'Вы не назначены согласующим по заявке № 81.'}
            </p>
          ) : contract && !office ? (
            <p>
              Договор № 18 относится к управляющей компании. Выберите её в меню, если у вас там есть
              назначение.
            </p>
          ) : (
            <>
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
                <p>
                  {d.shipment.stage > 0
                    ? 'Договор № 18 уже подписан.'
                    : d.fnsMode !== 'online'
                      ? 'Подписание заблокировано до подтверждения статуса ФНС.'
                      : self.readyToSign
                        ? 'Можно перейти к договору № 18 в документах.'
                        : 'Пока подписать договор нельзя. Проверьте условия выше.'}
                </p>
              )}
              {task === 'receipt' && (
                <p>
                  Проверьте точную формулировку и укажите номер накладной. Окончательный текст проверяет
                  юрист.
                </p>
              )}
            </>
          )}
        </Panel>
      )}
    </>
  )
}
