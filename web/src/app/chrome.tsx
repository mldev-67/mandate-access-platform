import type { ReactNode } from 'react'
import {
  faDatabase,
  faUsersGear,
  faPeopleGroup,
  faSitemap,
  faEnvelope,
  faWandMagicSparkles,
  faKey,
  faUserGroup,
  faFileSignature,
  faStamp,
  faShieldHalved,
  faFolderOpen,
  faClockRotateLeft,
  faNetworkWired,
  faTruck,
  faHeadset,
  faFileLines,
  faSignature,
  faAddressBook,
  faChartPie,
  faBoxArchive,
} from '@fortawesome/free-solid-svg-icons'
import { after, type Field } from '../api/model'

export const tabs = {
  dashboard: ['Дашборд', faChartPie],
  structure: ['Структура компании', faSitemap],
  workspace: ['Общение и файлы', faEnvelope],
  assistant: ['Н.И.К.А', faWandMagicSparkles],
  team: ['Моя команда', faPeopleGroup],
  accounts: ['Учётные записи', faUsersGear],
  database: ['База данных', faDatabase],
  employees: ['Сотрудники', faUserGroup],
  sign: ['На подпись', faSignature],
  mandates: ['Заявки на МЧД', faFileSignature],
  powers: ['Доверенности', faFileLines],
  seals: ['Печати и штампы', faStamp],
  control: ['Контроль ИБ', faShieldHalved],
  cases: ['Увольнения', faFolderOpen],
  devices: ['Устройства и VPN', faNetworkWired],
  events: ['Журнал событий', faClockRotateLeft],
  archive: ['Архив', faBoxArchive],
  access: ['Доступы', faKey],
  me: ['Мои полномочия', faAddressBook],
  office: ['Документы', faFileLines],
  shipment: ['Поставка', faTruck],
  tickets: ['Поддержка', faHeadset],
} as const
export type Tab = keyof typeof tabs
export const basic: Tab[] = ['me', 'mandates', 'seals', 'access', 'office', 'tickets', 'assistant']
export const navigation: Record<string, Tab[]> = {
  sysadmin: ['accounts', 'devices', 'mandates'],
  dba: ['database', 'mandates'],
  manager: ['me', 'team', 'seals', 'access', 'office', 'powers', 'mandates'],
  hr: ['dashboard', 'employees', 'seals', 'cases', 'powers', 'mandates'],
  director: ['sign', 'powers', 'mandates', 'shipment'],
  security: ['control', 'me', 'access', 'devices', 'employees', 'powers', 'seals', 'cases', 'events', 'archive', 'mandates'],
  it: ['tickets', 'mandates'],
  legal: ['mandates', 'seals', 'archive'],
  employee: basic,
  warehouse: [...basic, 'shipment'],
  accountant: [...basic, 'shipment'],
  receiver: [...basic, 'shipment'],
  audit: ['events', 'powers', 'cases', 'seals', 'archive', 'mandates'],
}
export const rejection: Field = ['comment', 'Причина', 'textarea']
export const revisionNote: Field = ['comment', 'Что исправить', 'textarea']
export const scope: Field = ['scope', 'Формулировка полномочий', 'textarea']
export const until: Field = ['until', 'Действует по', 'date', after(90)]

export function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="screen">
      <div>
        <Brand />
        {children}
      </div>
    </div>
  )
}

export function SeverMark() {
  return (
    <svg
      className="sever-mark"
      viewBox="0 0 100 100"
      width="38"
      height="38"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M52 24.5 A32 32 0 1 0 75.5 60.5"
        stroke="currentColor"
        strokeWidth="11.5"
        strokeLinecap="butt"
      />
      <path
        d="M37 64 L57.5 30.5 L92 9 L66.5 45 Z"
        fill="currentColor"
      />
    </svg>
  )
}

export function Brand() {
  return (
    <div className="brand">
      <SeverMark />
      <span>Север</span>
    </div>
  )
}

export function Lost() {
  return (
    <Screen>
      <h1>Связь прервана</h1>
      <p>
        Данные скрыты. Проверьте корпоративный VPN. После восстановления связи мы проверим доступ заново. Если
        вы отправили запрос, проверьте его результат перед повтором.
      </p>
      <button className="primary" onClick={() => location.reload()}>
        Подключиться снова
      </button>
    </Screen>
  )
}
