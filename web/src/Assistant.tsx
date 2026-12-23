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
type Answer = { topic: Topic; engine: string; reason: string }
export function Assistant({ d, self, confirm, org, csrf }: Props) {
  const [text, setText] = useState('')
  const [answer, setAnswer] = useState<Answer>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function ask() {
    setBusy(true)
    setError('')
    setAnswer(undefined)
    try {
      const res = await fetch(api + 'orgs/' + org + '/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ text: text.trim() }),
        signal: AbortSignal.timeout(10500),
      })
      if (!res.ok) throw Error()
      setAnswer({ ...(await res.json()), reason: text.trim() })
    } catch {
      setError('Не удалось разобрать запрос. Выберите задачу из списка.')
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
            void ask()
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
              {busy ? 'Проверяем…' : 'Проверить полномочия'}
            </button>
          </div>
          <small>
            Запрос обрабатывается внутри стенда. Помощник только готовит черновики. Вы проверяете их перед
            отправкой.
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
        <Panel title={options[answer.topic]}>
          <small>
            {answer.engine} · {self.name} · {self.dept}
          </small>
          {task === 'unknown' ? (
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
