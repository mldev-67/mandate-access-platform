// Run on a disposable stand after flow.mjs. Creates one new hire and revokes their VPN.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { connect, close } from './browser.mjs'

async function actor(login, role) {
  const page = await connect(login)
  const me = await page.evaluate(() => fetch('/api/v1/me').then((r) => r.json()))
  assert.equal(me.login, login)
  assert.equal(me.orgs[0].role, role)
  const api = async (path, data, expected = 200, org = me.orgs[0].id) => {
    const { status, result } = await page.evaluate(
      async ({ path, data, org, key, csrf }) => {
        const r = await fetch('/api/v1/orgs/' + org + '/' + path, {
          method: data ? 'POST' : 'GET',
          headers: { 'X-CSRF-Token': csrf, 'Idempotency-Key': key, 'Content-Type': 'application/json' },
          body: data ? JSON.stringify(data) : undefined,
        })
        return { status: r.status, result: await r.json() }
      },
      { path, data, org, key: randomUUID(), csrf: me.csrf },
    )
    assert.equal(status, expected, [login, path, status, result.message].join(' '))
    return result
  }
  return Object.assign(api, { me })
}

try {
  const [sys, dba, manager, hr, director, ib] = await Promise.all([
    actor('staff10', 'sysadmin'),
    actor('staff11', 'dba'),
    actor('staff12', 'manager'),
    actor('irina', 'hr'),
    actor('mikhail', 'director'),
    actor('denis', 'security'),
  ])
  const other = hr.me.orgs[1].id
  for (const person of [sys, dba, manager]) {
    await person('events', null, 403)
    await person('dashboard', null, 404, other)
    await person('employees', { role: 'director' }, 403)
    await person('units', { name: 'Чужой отдел' }, 403)
    await person('mandates', {}, 403)
  }
  const database = (await dba('dashboard')).admin.database
  assert(database.bytes > 0 && database.connections > 0 && database.tables > 0)
  assert(database.transactions >= database.rollbacks)
  assert(Array.isArray(database.backups))
  for (const b of database.backups) assert(typeof b.verified === 'boolean' && b.created && b.bytes >= 0)
  const inventory = await sys('dashboard')
  assert(!inventory.admin.database)
  assert(inventory.admin.accounts.find((a) => a.login === 'staff10').manageable === false)
  assert(inventory.admin.accounts.find((a) => a.login === 'irina').manageable === false)
  assert(!inventory.devices.some((d) => d.profile === 'pavel' || d.profile === 'staff10-replacement'))
  assert.equal((await dba('dashboard')).admin.accounts.length, 0)
  assert.equal((await manager('dashboard')).devices.length, 0)
  await sys('accounts/staff10/logout', {}, 403)
  await sys('accounts/irina1/logout', {}, 403)
  await sys('accounts/pavel2/logout', {}, 404)
  await sys('devices/staff10/revoke', {}, 403)
  await sys('devices/irina/revoke', {}, 403)
  await sys('devices/pavel/revoke', {}, 403)
  await dba('accounts/anna1/logout', {}, 403)
  await dba('devices/anna/revoke', {}, 403)
  console.log('PASS isolated sysadmin, database health and no audit or role administration')

  const { units } = (await hr('dashboard')).admin
  const procurement = units.find((u) => u.name === 'Закупки')
  const target = units.find((u) => u.name === 'Снабжение')
  assert.equal(procurement.manager, 'staff12')
  const suffix = randomUUID().slice(0, 8)
  const unit = { name: 'Контроль закупок ' + suffix, parent: procurement.id }
  const { id: child } = await hr('units', unit)
  await hr('units/' + procurement.id + '/edit', { ...procurement, parent: child }, 409)
  await hr('units/' + child + '/edit', { ...unit, manager: 'anna1' }, 422)
  await hr('units/' + child + '/edit', { ...unit, manager: 'pavel2' }, 422)
  const newHire = {
    name: 'Проверка Перевода',
    number: 'П-' + suffix,
    job: 'Помощник',
    dept: unit.name,
    inn: '700000000995',
    snils: '00000000995',
  }
  await hr('employees', { ...newHire, role: 'manager' }, 403)
  const hired = await hr('employees', newHire)
  assert((await manager('dashboard')).admin.team.some((e) => e.id === hired.id))
  await delay(4000)
  const employee = await actor(hired.login, 'employee')
  const access = {
    resource: 'journal',
    reason: 'Проверка поставки',
    until: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  }
  const { id } = await employee('requests', access)
  assert.equal((await employee('requests', access)).id, id)
  const step = 'requests/' + id + '/decisions'
  const state = async () => (await employee('dashboard')).requests.find((r) => r.id === id).status
  assert.equal(await state(), 'manager')
  assert((await manager('dashboard')).requests.some((r) => r.id === id))
  const yes = { approve: true }
  await employee(step, yes, 403)
  await director(step, yes, 403)
  await manager(step, { approve: false }, 422)
  await manager(step, yes)
  assert.equal(await state(), 'director')
  await ib(step, yes, 403)
  await director(step, yes)
  assert.equal(await state(), 'security')
  await ib(step, yes)
  assert.equal(await state(), 'granted')
  console.log('PASS department hierarchy and manager → director → security')

  const transfer = { unit: target.id, job: 'Контролёр', reason: 'Приказ № ' + suffix }
  await manager('employees/' + hired.id + '/transfer', transfer, 403)
  await hr('employees/' + hired.id + '/transfer', transfer)
  assert.equal(await state(), 'closed')
  assert(!(await manager('dashboard')).admin.team.some((e) => e.id === hired.id))
  const { id: next } = await employee('requests', access)
  assert.notEqual(id, next)
  assert(!(await manager('dashboard')).requests.some((r) => r.id === next))
  await manager('requests/' + next + '/decisions', yes, 403)
  const account = async () => (await sys('dashboard')).admin.accounts.find((e) => e.id === hired.id)
  assert((await account()).sessions > 0)
  await sys('accounts/' + hired.id + '/logout', {})
  assert.equal((await account()).sessions, 0)
  await employee('dashboard', null, 401)
  await sys('devices/' + hired.login + '/revoke', {})
  assert((await sys('dashboard')).devices.find((d) => d.profile === hired.login).revoked)
  console.log('PASS transfer closes prior access, logout invalidates sessions and VPN can be revoked')
} finally {
  await close()
}
