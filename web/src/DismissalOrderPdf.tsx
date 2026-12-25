import type { Data, Dismissal, Org, Person } from './model'
import { date } from './model'
import { Modal } from './ui'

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
  const effectiveDate = dismissal.effective ? date(dismissal.effective) : date(new Date().toISOString())
  const orderDate = effectiveDate

  const handlePrint = () => {
    window.print()
  }

  return (
    <Modal title={`Приказ об увольнении (Т-8) · № ${dismissal.order}`} close={onClose} wide>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          className="no-print"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 14px',
            borderRadius: 12,
            border: '1px solid #bfdbfe',
            background: '#eff6ff',
            color: '#1e3a8a',
            fontSize: 13,
          }}
        >
          <span>
            <b>Документ сформирован автоматически</b> из карточки сотрудника и готов к сохранению в PDF.
            Для вступления в силу требуются подписи <b>обеих сторон</b> (подписи формировать не нужно).
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="primary" onClick={handlePrint}>
              Сохранить / распечатать PDF
            </button>
            <button type="button" onClick={onClose}>
              Закрыть
            </button>
          </div>
        </div>

        {/* Printable official A4 sheet (Unified Form No. T-8) */}
        <article
          className="t8-pdf-sheet"
          style={{
            background: '#ffffff',
            color: '#111827',
            border: '1px solid #cbd5e1',
            borderRadius: 8,
            padding: '28px 34px',
            fontFamily: '"Times New Roman", Georgia, serif',
            lineHeight: 1.4,
            fontSize: 13.5,
            boxShadow: '0 4px 20px rgba(15, 23, 42, 0.08)',
          }}
        >
          {/* Top-right official stamp */}
          <div style={{ textAlign: 'right', fontSize: 10.5, color: '#374151', marginBottom: 14 }}>
            <div>Унифицированная форма № Т-8</div>
            <div>Утверждена Постановлением Госкомстата России от 05.01.2004 № 1</div>
            <div style={{ marginTop: 4 }}>
              <b>Код по ОКУД:</b> 0301006
            </div>
          </div>

          {/* Organization header */}
          <div style={{ textAlign: 'center', marginBottom: 16, borderBottom: '1.5px solid #111827', paddingBottom: 10 }}>
            <div style={{ fontSize: 16, fontWeight: 700, textTransform: 'uppercase' }}>
              {employee.orgTitle || org.title}
            </div>
            <div style={{ fontSize: 11.5, color: '#374151', marginTop: 2 }}>
              {org.city || 'Российская Федерация'} · Автоматизированный кадровый контур «Север · Допуск»
            </div>
          </div>

          {/* Document Title & Number Box */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, marginBottom: 18 }}>
            <div>
              <div style={{ fontSize: 15.5, fontWeight: 700 }}>ПРИКАЗ (распоряжение)</div>
              <div style={{ fontSize: 13 }}>
                о прекращении (расторжении) трудового договора с работником (увольнении)
              </div>
            </div>
            <table style={{ borderCollapse: 'collapse', fontSize: 12, flexShrink: 0 }}>
              <thead>
                <tr>
                  <th style={{ border: '1px solid #111827', padding: '4px 10px', background: '#f3f4f6' }}>
                    Номер документа
                  </th>
                  <th style={{ border: '1px solid #111827', padding: '4px 10px', background: '#f3f4f6' }}>
                    Дата составления
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style={{ border: '1px solid #111827', padding: '5px 10px', textAlign: 'center', fontWeight: 700 }}>
                    {dismissal.order}
                  </td>
                  <td style={{ border: '1px solid #111827', padding: '5px 10px', textAlign: 'center' }}>
                    {orderDate}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Core T-8 fields pulled automatically from employee card */}
          <div style={{ marginBottom: 14 }}>
            Прекратить действие трудового договора и уволить{' '}
            <b style={{ borderBottom: '1px solid #111827', padding: '0 6px' }}>{effectiveDate}</b>
          </div>

          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, marginBottom: 16 }}>
            <tbody>
              <tr>
                <td style={{ border: '1px solid #374151', padding: '6px 10px', width: '38%', background: '#f9fafb', fontWeight: 700 }}>
                  Фамилия, имя, отчество работника
                </td>
                <td style={{ border: '1px solid #374151', padding: '6px 10px', fontWeight: 700 }}>
                  {employee.name}
                </td>
              </tr>
              <tr>
                <td style={{ border: '1px solid #374151', padding: '6px 10px', background: '#f9fafb', fontWeight: 700 }}>
                  Табельный номер
                </td>
                <td style={{ border: '1px solid #374151', padding: '6px 10px' }}>{employee.number}</td>
              </tr>
              <tr>
                <td style={{ border: '1px solid #374151', padding: '6px 10px', background: '#f9fafb', fontWeight: 700 }}>
                  Структурное подразделение
                </td>
                <td style={{ border: '1px solid #374151', padding: '6px 10px' }}>{employee.dept || '—'}</td>
              </tr>
              <tr>
                <td style={{ border: '1px solid #374151', padding: '6px 10px', background: '#f9fafb', fontWeight: 700 }}>
                  Должность (специальность, профессия)
                </td>
                <td style={{ border: '1px solid #374151', padding: '6px 10px' }}>{employee.job || '—'}</td>
              </tr>
              <tr>
                <td style={{ border: '1px solid #374151', padding: '6px 10px', background: '#f9fafb', fontWeight: 700 }}>
                  ИНН / СНИЛС (из карточки)
                </td>
                <td style={{ border: '1px solid #374151', padding: '6px 10px' }}>
                  ИНН: {employee.inn || '—'} · СНИЛС: {employee.snils || '—'}
                </td>
              </tr>
              <tr>
                <td style={{ border: '1px solid #374151', padding: '6px 10px', background: '#f9fafb', fontWeight: 700 }}>
                  Основание прекращения договора
                </td>
                <td style={{ border: '1px solid #374151', padding: '6px 10px' }}>
                  {dismissal.reason || 'Расторжение трудового договора (указывается статья ТК РФ)'}
                </td>
              </tr>
            </tbody>
          </table>

          {/* Related powers/assets pulled automatically from employee card */}
          <div style={{ marginBottom: 18 }}>
            <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 6 }}>
              Приложение (сведения из реестра полномочий на дату формирования приказа):
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
              <tbody>
                <tr>
                  <td style={{ border: '1px solid #9ca3af', padding: '5px 8px', width: '34%', background: '#f9fafb', fontWeight: 700 }}>
                    Доверенности / МЧД к отзыву
                  </td>
                  <td style={{ border: '1px solid #9ca3af', padding: '5px 8px' }}>
                    {empPowers.length
                      ? empPowers.map((p) => `${p.id} (до ${date(p.until_date)})`).join('; ')
                      : 'Действующих доверенностей в реестре нет'}
                  </td>
                </tr>
                <tr>
                  <td style={{ border: '1px solid #9ca3af', padding: '5px 8px', background: '#f9fafb', fontWeight: 700 }}>
                    Печати и штампы к возврату
                  </td>
                  <td style={{ border: '1px solid #9ca3af', padding: '5px 8px' }}>
                    {empSeals.length
                      ? empSeals.map((s) => `${s.id} (${s.label})`).join('; ')
                      : 'Закреплённых печатей и штампов нет'}
                  </td>
                </tr>
                <tr>
                  <td style={{ border: '1px solid #9ca3af', padding: '5px 8px', background: '#f9fafb', fontWeight: 700 }}>
                    VPN-профили и ИТ-доступы
                  </td>
                  <td style={{ border: '1px solid #9ca3af', padding: '5px 8px' }}>
                    {empDevices.length
                      ? empDevices.map((d) => `${d.profile} (${d.ip})`).join('; ')
                      : 'Персональные доступы блокируются в дату увольнения'}
                  </td>
                </tr>
                <tr>
                  <td style={{ border: '1px solid #9ca3af', padding: '5px 8px', background: '#f9fafb', fontWeight: 700 }}>
                    Уведомления (ст. 189 ГК РФ)
                  </td>
                  <td style={{ border: '1px solid #9ca3af', padding: '5px 8px' }}>
                    Авторассылка сотруднику + уведомление связанных контрагентов юридическим отделом
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* TWO EMPTY SIGNATURE BLOCKS (explicitly no signatures generated) */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 28, marginTop: 26, paddingTop: 12, borderTop: '1px dashed #6b7280' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 22 }}>
                Руководитель организации (уполномоченное лицо):
              </div>
              <div style={{ borderBottom: '1px solid #111827', height: 22 }} />
              <div style={{ fontSize: 10.5, color: '#4b5563', display: 'flex', justifyContent: 'space-between', marginTop: 3 }}>
                <span>(подпись)</span>
                <span>(расшифровка подписи)</span>
                <span>(дата)</span>
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 22 }}>
                С приказом (распоряжением) работник ознакомлен:
              </div>
              <div style={{ borderBottom: '1px solid #111827', height: 22 }} />
              <div style={{ fontSize: 10.5, color: '#4b5563', display: 'flex', justifyContent: 'space-between', marginTop: 3 }}>
                <span>(подпись)</span>
                <span>{employee.name}</span>
                <span>(дата)</span>
              </div>
            </div>
          </div>

          <div style={{ marginTop: 16, fontSize: 10, color: '#6b7280', textAlign: 'center' }}>
            Статус документа: ожидает подписания обеими сторонами · Файл: T8_{dismissal.order}_{employee.number}.pdf · Сформировано автоматически в «Север · Допуск»
          </div>
        </article>
      </div>
    </Modal>
  )
}
