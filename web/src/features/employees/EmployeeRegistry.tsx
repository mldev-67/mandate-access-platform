import type { Dispatch, ReactNode, SetStateAction } from 'react'
import { FontAwesomeIcon as I } from '@fortawesome/react-fontawesome'
import {
  faSitemap,
  faChevronRight,
  faSort,
  faSortUp,
  faSortDown,
  faSliders,
  faPlus,
} from '@fortawesome/free-solid-svg-icons'
import { Avatar, Badge, Empty, Panel, SearchBar } from '../../components/ui'
import {
  type Data,
  type Dismissal,
  type Form,
  type Org,
  type Person,
  expiry,
  employeeStatusLabel,
} from '../../api/model'
import type { Tab } from '../../app/chrome'

export type EmployeeRegistryProps = {
  data: Data
  org: Org
  isHr: boolean
  isLarge: boolean
  empSubTab: 'active' | 'dismissing'
  setEmpSubTab: (tab: 'active' | 'dismissing') => void
  activeDismissals: Dismissal[]
  employees: Person[]
  totalEmployees: number
  totalPages: number
  columns: string[]
  values: (e: Person) => string[]
  page: number
  setPage: Dispatch<SetStateAction<number>>
  pageSize: number
  setPageSize: (size: number) => void
  sort: { i: number; dir: number }
  setSort: (sort: { i: number; dir: number }) => void
  filter: boolean
  setFilter: (open: boolean) => void
  search: string
  setSearch: (q: string) => void
  only: string
  setOnly: (val: string) => void
  deptFilter: string
  setDeptFilter: (val: string) => void
  cityFilter: string
  setCityFilter: (val: string) => void
  isLoading: boolean
  confirm: (f: Form) => void
  newEmployee: () => void
  dismissal: (c: Dismissal, defaultExpanded?: boolean) => ReactNode
  setAnchor: (rect?: DOMRect) => void
  go: (tab: Tab, id?: string) => void
}

export function EmployeeRegistry({
  data: d,
  org,
  isHr,
  isLarge,
  empSubTab,
  setEmpSubTab,
  activeDismissals,
  employees,
  totalEmployees,
  totalPages,
  columns,
  values,
  page,
  setPage,
  pageSize,
  setPageSize,
  sort,
  setSort,
  filter,
  setFilter,
  search,
  setSearch,
  only,
  setOnly,
  deptFilter,
  setDeptFilter,
  cityFilter,
  setCityFilter,
  isLoading,
  confirm,
  newEmployee,
  dismissal,
  setAnchor,
  go,
}: EmployeeRegistryProps) {
  const depts = d.facets?.depts ?? []
  const cities = d.facets?.cities ?? []
  const extraFilterCount = [only !== 'all' ? only : '', deptFilter, cityFilter].filter(Boolean).length
  const activeBaseCount = d.employees.filter((e) => !e.dismissalStage).length
  const filteredDismissing = activeDismissals.filter((c) => {
    const emp = d.employees.find((e) => e.id === c.person)
    const q = search.trim().toLowerCase()
    if (!q) return true
    return [c.id, c.order, c.reason, emp?.name, emp?.number, emp?.job, emp?.dept].some((p) =>
      (p ?? '').toLowerCase().includes(q),
    )
  })
  return (
    <>
      <div className="bar tools">
        <span>
          {isHr && empSubTab === 'dismissing'
            ? `На увольнении: ${filteredDismissing.length} из ${activeDismissals.length} · ${org.city}`
            : isLarge
              ? `Показано ${employees.length} из ${totalEmployees} · Штаб-квартира: ${org.hq || org.city}`
              : `${employees.length} из ${isHr ? activeBaseCount : d.employees.length} · ${org.city}`}
        </span>
        <div className="actions">
          {isHr && (
            <>
              <button
                onClick={() =>
                  confirm({
                    title: 'Новое подразделение',
                    path: 'units',
                    submit: 'Создать подразделение',
                    fields: [
                      ['name', 'Название'],
                      ['parent', 'Вышестоящее подразделение', 'parent', ''],
                      ['manager', 'Руководитель', 'manager', ''],
                    ],
                  })
                }
              >
                <I icon={faSitemap} />
                Создать подразделение
              </button>
              <button className="primary" onClick={newEmployee}>
                <I icon={faPlus} />
                Принять сотрудника
              </button>
            </>
          )}
        </div>
      </div>
      {isHr && (
        <div className="sub-tabs" role="tablist" aria-label="Раздел сотрудников">
          <button
            type="button"
            role="tab"
            aria-selected={empSubTab === 'active'}
            className={'sub-tab' + (empSubTab === 'active' ? ' active' : '')}
            onClick={() => setEmpSubTab('active')}
          >
            Все сотрудники
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={empSubTab === 'dismissing'}
            className={'sub-tab' + (empSubTab === 'dismissing' ? ' active' : '')}
            onClick={() => setEmpSubTab('dismissing')}
          >
            На увольнении
            <span className="sub-tab-count">{activeDismissals.length}</span>
          </button>
        </div>
      )}
      <div className="search-row">
        <SearchBar
          value={search}
          onChange={(val) => {
            setSearch(val)
            setPage(1)
          }}
          placeholder={
            isHr && empSubTab === 'dismissing'
              ? 'Поиск по ФИО, табельному номеру, № приказа…'
              : org.dataset === 'meridian'
                ? 'Поиск по ФИО, табельному номеру, должности…'
                : 'Поиск по ФИО, табельному номеру, должности или ИНН…'
          }
          ariaLabel={isHr && empSubTab === 'dismissing' ? 'Поиск сотрудников на увольнении' : 'Поиск сотрудников'}
        />
        {!(isHr && empSubTab === 'dismissing') && (
          <button aria-expanded={filter} onClick={() => setFilter(!filter)}>
            <I icon={faSliders} />
            Фильтры{extraFilterCount ? ' · ' + extraFilterCount : ''}
          </button>
        )}
      </div>
      {isHr && empSubTab === 'dismissing' ? (
        filteredDismissing.length ? (
          <div className="accordion-list">
            {filteredDismissing.map((c) => dismissal(c, true))}
          </div>
        ) : (
          <Panel>
            <Empty>
              {activeDismissals.length ? 'По запросу приказов не найдено' : 'Нет сотрудников на увольнении'}
            </Empty>
          </Panel>
        )
      ) : (
        <>
          {filter && (
            <div className="filters">
              {isLarge && depts.length > 0 && (
                <select
                  aria-label="Подразделение"
                  value={deptFilter}
                  onChange={(e) => {
                    setDeptFilter(e.target.value)
                    setPage(1)
                  }}
                >
                  <option value="">Все подразделения</option>
                  {depts.map((dept) => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>
              )}
              {isLarge && cities.length > 0 && (
                <select
                  aria-label="Город"
                  value={cityFilter}
                  onChange={(e) => {
                    setCityFilter(e.target.value)
                    setPage(1)
                  }}
                >
                  <option value="">Все города</option>
                  {cities.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}
              <select
                aria-label="Состояние"
                value={only}
                onChange={(e) => {
                  setOnly(e.target.value)
                  setPage(1)
                }}
              >
                <option value="all">Все статусы</option>
                <option value="active">В штате</option>
                <option value="suspended">Приостановлены</option>
                <option value="fired">Уволены</option>
              </select>
              <button
                onClick={() => {
                  setSearch('')
                  setOnly('all')
                  setDeptFilter('')
                  setCityFilter('')
                  setPage(1)
                }}
              >
                Сбросить
              </button>
            </div>
          )}
          <section className="panel registry">
            <div className="grid head">
              {columns.map((col, i) => (
                <button
                  key={col}
                  className={sort.i === i ? 'sorted' : ''}
                  aria-label={'Сортировка · ' + col}
                  onClick={() => {
                    setSort({ i, dir: sort.i === i ? -sort.dir : 1 })
                    setPage(1)
                  }}
                >
                  {col} <I icon={sort.i === i ? (sort.dir > 0 ? faSortUp : faSortDown) : faSort} />
                </button>
              ))}
            </div>
            {isLarge && isLoading && <Empty>Загружаем список…</Empty>}
            {employees.map((e) => (
              <button
                key={e.id}
                className={'grid row ' + (e.active ? '' : 'fired')}
                onClick={(event) => {
                  setAnchor(event.currentTarget.querySelector('.avatar')?.getBoundingClientRect())
                  go('employees', e.id)
                }}
              >
                <span className="who">
                  <Avatar name={e.name} />
                  <span>
                    <b>{e.name}</b>
                    <small>{e.active ? e.job : 'Вне штата'}</small>
                  </span>
                </span>
                <span>{e.number}</span>
                {isLarge ? (
                  <>
                    <span>{e.city || '—'}</span>
                    <span data-label="ЭП">
                      <Badge>{expiry(e.cert)}</Badge>
                    </span>
                    <span>
                      <Badge>{employeeStatusLabel(e)}</Badge>
                    </span>
                  </>
                ) : (
                  <>
                    <span data-label="ЭП">
                      <Badge>{expiry(e.cert)}</Badge>
                    </span>
                    <span data-label="МЧД">
                      <Badge>{values(e)[3]}</Badge>
                    </span>
                    <span>{values(e)[4]}</span>
                  </>
                )}
                <I icon={faChevronRight} />
              </button>
            ))}
            {!(isLarge && isLoading) && !employees.length && (
              <Empty>По заданным условиям сотрудников нет</Empty>
            )}
          </section>
          {isLarge && (
            <div className="bar tools">
              <span>
                Страница {page} из {totalPages} · Всего {totalEmployees}
              </span>
              <div className="actions">
                <select
                  aria-label="Записей на странице"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value))
                    setPage(1)
                  }}
                >
                  <option value={25}>25 на странице</option>
                  <option value={50}>50 на странице</option>
                  <option value={100}>100 на странице</option>
                </select>
                <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  Назад
                </button>
                <button
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Далее
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </>
  )
}
