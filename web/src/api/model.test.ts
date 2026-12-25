import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  after,
  date,
  employeeStatusLabel,
  expiry,
  initials,
  requisitesLabel,
  state,
} from './model.ts'
import type { Person, Power } from './model.ts'

function makePerson(overrides: Partial<Person> = {}): Person {
  return {
    role: 'employee',
    id: 'emp-1',
    name: 'Иван Петров',
    job: 'Инженер',
    dept: 'ИТ',
    number: '1001',
    inn: '770123456789',
    snils: '123-456-789 01',
    cert: null,
    active: true,
    status: 'active',
    fired: null,
    canSign: false,
    canApprove: false,
    readyToSign: false,
    version: 1,
    ...overrides,
  }
}

function makePower(overrides: Partial<Power> = {}): Power {
  return {
    syncStatus: null,
    attempts: 0,
    nextAttempt: null,
    operationId: null,
    id: 'pow-1',
    person: 'emp-1',
    scope: 'Договоры поставки',
    until_date: after(60),
    status: 'active',
    receipt: null,
    version: 1,
    ...overrides,
  }
}

describe('expiry', () => {
  it('handles null, expired, today, <=7, <=30, and >30 day dates', () => {
    assert.equal(expiry(null), 'Нет')
    assert.equal(expiry(after(-1)), 'Срок истёк')
    assert.equal(expiry(after(0)), 'Истекает сегодня')
    assert.equal(expiry(after(1)), 'Истекает ≤ 7 дн.')
    assert.equal(expiry(after(7)), 'Истекает ≤ 7 дн.')
    assert.equal(expiry(after(8)), 'Истекает')
    assert.equal(expiry(after(30)), 'Истекает')
    assert.equal(expiry(after(31)), 'Действует')
  })
})

describe('employeeStatusLabel', () => {
  it('returns correct Russian labels for each employment state', () => {
    assert.equal(employeeStatusLabel(makePerson({ active: false, status: 'fired' })), 'Вне штата')
    assert.equal(
      employeeStatusLabel(makePerson({ active: true, status: 'suspended' })),
      'Приостановлен',
    )
    const futureFired = after(14)
    assert.equal(
      employeeStatusLabel(makePerson({ active: true, status: 'active', fired: futureFired })),
      `До ${date(futureFired)}`,
    )
    assert.equal(employeeStatusLabel(makePerson()), 'В штате')
  })
})

describe('state', () => {
  it('maps undefined, active, draft, revoking, and revoked powers', () => {
    assert.equal(state(undefined), 'Нет')
    assert.equal(state(makePower({ status: 'active', until_date: after(60) })), 'Действует')
    assert.equal(state(makePower({ status: 'active', until_date: after(3) })), 'Истекает ≤ 7 дн.')
    assert.equal(state(makePower({ status: 'active', until_date: after(-2) })), 'Срок истёк')
    assert.equal(state(makePower({ status: 'draft' })), 'На подпись')
    assert.equal(state(makePower({ status: 'revoking' })), 'Отзыв не подтверждён')
    assert.equal(state(makePower({ status: 'revoked' })), 'Отозвана')
  })
})

describe('requisitesLabel', () => {
  it('masks present inn and snils values', () => {
    const person = makePerson({ inn: '770123456789', snils: '123-456-789 01' })
    assert.equal(requisitesLabel(person, 'inn'), '•••• •••• 6789')
    assert.equal(requisitesLabel(person, 'snils'), '•••-•••-89 01')
  })

  it('handles missing_source, hidden_legal, and hidden states', () => {
    assert.equal(
      requisitesLabel(makePerson({ inn: null, requisitesStatus: 'missing_source' }), 'inn'),
      'Отсутствует в справочнике',
    )
    assert.equal(
      requisitesLabel(makePerson({ snils: null, requisitesStatus: 'hidden_legal' }), 'snils'),
      'Недоступен',
    )
    assert.equal(
      requisitesLabel(makePerson({ inn: null, requisitesStatus: 'present' }), 'inn'),
      'Скрыт',
    )
  })
})

describe('initials', () => {
  it('extracts up to two space-separated initials', () => {
    assert.equal(initials('Иван Петров'), 'ИП')
    assert.equal(initials('Иван Петрович Сидоров'), 'ИП')
    assert.equal(initials('Анна'), 'А')
  })
})
