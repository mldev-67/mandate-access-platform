import type { Data, Dismissal, Org, Person } from './model'
import { date } from './model'
import { Modal } from './ui'

const RU_MONTHS = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
]

function splitRuDate(iso?: string | null): { day: string; month: string; year2: string; full: string } {
  const raw = iso ? Date.parse(iso) : Date.now()
  if (!Number.isFinite(raw)) {
    return { day: '___', month: '__________', year2: '___', full: '—' }
  }
  const dt = new Date(raw)
  const dd = String(dt.getDate()).padStart(2, '0')
  const mm = RU_MONTHS[dt.getMonth()] ?? ''
  const yy = String(dt.getFullYear()).slice(-2)
  return { day: dd, month: mm, year2: yy, full: date(dt.toISOString()) }
}

export function DismissalOrderPdfModal({
  dismissal,
  employee,
  org,
  data,
  onClose,
}: {
  dismissal: Dismissal
  employee: Person
  org: Org
  data: Data
  onClose: () => void
}) {
  const empPowers = data.powers.filter((p) => p.person === employee.id)
  const empSeals = data.seals.filter((s) => s.person === employee.id)
  const empDevices = data.devices.filter(
    (d) => d.name === employee.name || d.profile.includes(employee.number),
  )

  const eff = splitRuDate(dismissal.effective)
  const orderDate = eff.full !== '—' ? eff.full : date(new Date().toISOString())
  const orgUpper = (employee.orgTitle || org.title).toUpperCase()
  const powersText = empPowers.length
    ? empPowers.map((p) => `${p.id} (до ${date(p.until_date)})`).join('; ')
    : ''
  const sealsText = empSeals.length
    ? empSeals.map((s) => `${s.id} (${s.label})`).join('; ')
    : ''
  const vpnText = empDevices.length
    ? `Блокировка персональных доступов в дату увольнения (${empDevices.map((d) => d.profile).join(', ')})`
    : 'Блокировка персональных доступов в дату увольнения'

  return (
    <Modal title={`Приказ об увольнении (Т-8) · № ${dismissal.order}`} close={onClose} wide>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="no-print callout" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>
            Унифицированная форма <b>№ Т-8</b> сформирована на <b>1 листе A4</b> с автозаполнением из карточки
            сотрудника. Подписи формировать не нужно.
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="primary" onClick={() => window.print()}>
              Сохранить / распечатать PDF
            </button>
            <button type="button" onClick={onClose}>
              Закрыть
            </button>
          </div>
        </div>

        {/* Exact Unified Form No. T-8 layout on ONE single A4 page */}
        <article className="t8-pdf-sheet">
          {/* Top-right statutory block */}
          <div className="t8-stamp">
            <div>Унифицированная форма № Т-8</div>
            <div>Утверждена постановлением Госкомстата России</div>
            <div>от 05.01.2004 № 1</div>
            <table className="t8-code-table">
              <tbody>
                <tr>
                  <td>Форма по ОКУД</td>
                  <td className="t8-code-box">0301006</td>
                </tr>
                <tr>
                  <td>по ОКПО</td>
                  <td className="t8-code-box">&nbsp;</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Organization name */}
          <div className="t8-org-wrap">
            <div className="t8-org-line">{orgUpper}</div>
            <div className="t8-caption">(наименование организации)</div>
          </div>

          {/* Document number & date table */}
          <table className="t8-num-table">
            <thead>
              <tr>
                <th>Номер документа</th>
                <th>Дата составления</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{dismissal.order}</td>
                <td>{orderDate}</td>
              </tr>
            </tbody>
          </table>

          {/* Centered Title */}
          <div className="t8-title">
            <div className="t8-title-main">ПРИКАЗ (распоряжение)</div>
            <div className="t8-title-sub">
              о прекращении (расторжении) трудового договора
              <br />с работником (увольнении)
            </div>
          </div>

          {/* Termination dates */}
          <div className="t8-line">
            Прекратить действие трудового договора от «<span className="t8-u t8-u-xs">&nbsp;</span>»{' '}
            <span className="t8-u t8-u-md">&nbsp;</span> 20<span className="t8-u t8-u-xs">&nbsp;</span> г. №{' '}
            <span className="t8-u t8-u-sm">&nbsp;</span>,
          </div>
          <div className="t8-line">
            уволить «<span className="t8-u t8-u-xs">{eff.day}</span>»{' '}
            <span className="t8-u t8-u-md">{eff.month}</span> 20
            <span className="t8-u t8-u-xs">{eff.year2}</span> г.
          </div>
          <div className="t8-caption t8-caption-center">(ненужное зачеркнуть)</div>

          {/* Employee full name + personnel number */}
          <div className="t8-fio-row">
            <div className="t8-fio-main">
              <div className="t8-field-line">{employee.name}</div>
              <div className="t8-caption t8-caption-left">(фамилия, имя, отчество)</div>
            </div>
            <div className="t8-tab-wrap">
              Табельный номер:{' '}
              <span className="t8-u t8-u-tab">{employee.number}</span>
            </div>
          </div>

          {/* Structural unit */}
          <div className="t8-block">
            <div className="t8-field-line">{employee.dept || ''}</div>
            <div className="t8-caption t8-caption-left">(структурное подразделение)</div>
          </div>

          {/* Position */}
          <div className="t8-block">
            <div className="t8-field-line">{employee.job || ''}</div>
            <div className="t8-caption t8-caption-left">
              (должность (специальность, профессия), разряд, класс (категория) квалификации)
            </div>
          </div>

          {/* Grounds */}
          <div className="t8-block">
            <div className="t8-field-line">{dismissal.reason || ''}</div>
            <div className="t8-field-line">&nbsp;</div>
            <div className="t8-caption t8-caption-center">
              (основание прекращения (расторжения) трудового договора (увольнения))
            </div>
          </div>

          {/* Supporting document */}
          <div className="t8-block">
            <div className="t8-line">
              Основание (документ, номер, дата):{' '}
              <span className="t8-u t8-u-grow">&nbsp;</span>
            </div>
            <div className="t8-field-line">&nbsp;</div>
            <div className="t8-caption t8-caption-center">
              (заявление работника, служебная записка, медицинское заключение и др.)
            </div>
          </div>

          {/* Signatures — intentionally BLANK (no generated signatures) */}
          <div className="t8-sig-row">
            <span className="t8-sig-label">Руководитель организации</span>
            <span className="t8-sig-col">
              <span className="t8-sig-line">&nbsp;</span>
              <span className="t8-caption">(должность)</span>
            </span>
            <span className="t8-sig-col t8-sig-col-sm">
              <span className="t8-sig-line">&nbsp;</span>
              <span className="t8-caption">(личная подпись)</span>
            </span>
            <span className="t8-sig-col">
              <span className="t8-sig-line">&nbsp;</span>
              <span className="t8-caption">(расшифровка подписи)</span>
            </span>
          </div>

          <div className="t8-sig-row t8-sig-row-emp">
            <span className="t8-sig-label">С приказом (распоряжением) работник ознакомлен</span>
            <span className="t8-sig-col t8-sig-col-sm">
              <span className="t8-sig-line">&nbsp;</span>
              <span className="t8-caption">(личная подпись)</span>
            </span>
            <span className="t8-sig-date">
              «<span className="t8-u t8-u-xs">&nbsp;</span>»{' '}
              <span className="t8-u t8-u-sm">&nbsp;</span> 20<span className="t8-u t8-u-xs">&nbsp;</span> г.
            </span>
          </div>

          {/* Trade union opinion */}
          <div className="t8-union">
            <div>Мотивированное мнение выборного профсоюзного органа в письменной форме</div>
            <div>
              (от «<span className="t8-u t8-u-xs">&nbsp;</span>»{' '}
              <span className="t8-u t8-u-md">&nbsp;</span> 20<span className="t8-u t8-u-xs">&nbsp;</span> г. №{' '}
              <span className="t8-u t8-u-sm">&nbsp;</span>) рассмотрено.
            </div>
          </div>

          {/* Service appendix strictly below on the SAME page */}
          <div className="t8-appendix">
            <div className="t8-app-head">
              СЛУЖЕБНОЕ ПРИЛОЖЕНИЕ К ПРИКАЗУ № <span className="t8-u t8-u-sm">{dismissal.order}</span>
            </div>
            <div className="t8-app-sub">
              Прекращение полномочий и доступов (вне унифицированной формы Т-8)
            </div>
            <table className="t8-app-table">
              <tbody>
                <tr>
                  <td className="t8-app-k">МЧД к отзыву</td>
                  <td>{powersText}</td>
                </tr>
                <tr>
                  <td className="t8-app-k">Печати и штампы</td>
                  <td>{sealsText}</td>
                </tr>
                <tr>
                  <td className="t8-app-k">VPN и ИТ-доступы</td>
                  <td>{vpnText}</td>
                </tr>
                <tr>
                  <td className="t8-app-k">Уведомления</td>
                  <td>
                    Уведомление сотрудника и связанных контрагентов юридическим отделом (ст. 189 ГК РФ)
                  </td>
                </tr>
              </tbody>
            </table>
            <div className="t8-foot">
              Проект: основание увольнения и недостающие реквизиты подлежат заполнению до подписания.
            </div>
          </div>
        </article>
      </div>
    </Modal>
  )
}
