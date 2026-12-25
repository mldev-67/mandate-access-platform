// T15. Run after admin.mjs on a disposable stand. Consumes three employee accounts.
// Leave the HR-owned fixture in place to verify its bytes and empty ACL after a restore.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { connect, close } from './browser.mjs'

const filename = 'T15-backup.txt'
const contents = 'T15 backup recovery'
const journal = 'resources/journal'
const approved = { approve: true }
const suffix = randomUUID().slice(0, 8)

async function actor(login, role) {
  const page = await connect(login)
  const { csrf, login: actual, orgs } = await page.evaluate(() => fetch('/api/v1/me').then((r) => r.json()))
  assert.equal(actual, login)
  const org = orgs[0]
  assert.equal(org.role, role)
  const root = '/api/v1/orgs/' + org.id + '/'
  async function call(path, body, expected = 200) {
    const { status, result } = await page.evaluate(
      async ({ url, csrf, body }) => {
        const response = await fetch(url, {
          cache: 'no-store',
          method: body ? 'POST' : 'GET',
          signal: AbortSignal.timeout(10000),
          headers: {
            'X-CSRF-Token': csrf,
            'Idempotency-Key': crypto.randomUUID(),
            'Content-Type': 'application/json',
          },
          body: body ? JSON.stringify(body) : undefined,
        })
        const file = response.headers.get('content-type')?.includes('octet-stream')
        return { status: response.status, result: file ? await response.text() : await response.json() }
      },
      { url: root + path, csrf, body },
    )
    assert(
      [expected].flat().includes(status),
      role + ' · ' + path + ' · HTTP ' + status + ' · expected ' + expected,
    )
    return { status, result }
  }
  // Losing the last employment closes the session and disconnects the peer.
  // Either the gateway has already disconnected it, or the API must deny the request.
  async function blocked(path) {
    const status = await page.evaluate(async (url) => {
      try {
        return (await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(2200) })).status
      } catch {
        return 0
      }
    }, root + path)
    assert([0, 401, 403, 404].includes(status), 'T15 · ' + path + ' · unexpected HTTP ' + status)
  }
  return { org, call, blocked, view: async () => (await call('dashboard')).result }
}

try {
  const [hr, director, security] = await Promise.all([
    actor('irina', 'hr'),
    actor('mikhail', 'director'),
    actor('denis', 'security'),
  ])
  assert.equal(hr.org.id, director.org.id)
  assert.equal(hr.org.id, security.org.id)
  const initial = await hr.view()
  const dept = 'Снабжение'
  const unit = initial.admin.units.find((u) => u.name === dept)
  assert(unit && !unit.manager, 'T15 requires Снабжение with no manager')
  assert(!initial.workspace.files.some((f) => f.filename === filename), 'T15 requires a fresh backup fixture')
  const hires = []
  for (const [i, name] of ['Андрей Лукин', 'Полина Котова', 'Илья Мельников'].entries()) {
    const number = 'Т15-' + suffix + '-' + (i + 1)
    const { result } = await hr.call('employees', {
      name,
      number,
      dept,
      job: 'Специалист по снабжению',
      inn: '70000000098' + i,
      snils: '0000000098' + i,
    })
    hires.push({ ...result, number })
  }
  const { result: file } = await hr.call('workspace/files', {
    filename,
    content: Buffer.from(contents).toString('base64'),
  })
  const filePath = 'workspace/files/' + file.id
  const readers = (d) => d.workspace.files.find((f) => f.id === file.id).readers
  const checkReaders = (d, list) => assert.deepEqual([...readers(d)].sort(), list.map((h) => h.id).sort())
  const until = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
  // The VPN contact list is updated asynchronously after HR assigns accounts.
  await delay(4000)
  const employees = await Promise.all(hires.map((h) => actor(h.login, 'employee')))
  for (const [i, h] of hires.entries()) {
    const user = employees[i]
    assert.equal(user.org.person, h.id)
    assert.equal(user.org.id, hr.org.id)
    await user.call(filePath, null, 404)
    await hr.call(filePath + '/share', { person: h.id })
    assert.equal((await user.call(filePath)).result, contents)
    const { result: request } = await user.call('requests', {
      resource: 'journal',
      until,
      reason: 'Проверка поставки Т15 ' + suffix,
    })
    h.request = request.id
    h.step = 'requests/' + request.id + '/decisions'
    h.state = (d) =>
      d.requests.find((r) => r.id === h.request && r.person === h.id && r.resource === 'journal')?.status
    assert.equal(h.state(await hr.view()), 'director')
    await director.call(h.step, approved)
    assert.equal(h.state(await hr.view()), 'security')
    await user.call(journal, null, 403)
  }
  checkReaders(await hr.view(), hires)
  console.log('PASS T15 · три назначения, одобрение директора и чтение общего файла')

  const dismiss = (h) =>
    hr.call('employments/' + h.id + '/dismiss', {
      confirmNumber: h.number,
      orderNo: 'Приказ ' + h.number,
      reasonCode: 'Окончание срочного договора',
    })
  const verify = async (index) => {
    const d = await hr.view()
    for (const h of hires.slice(0, index + 1)) {
      const employee = d.employees.find((e) => e.id === h.id)
      assert(employee && !employee.active && employee.fired, 'T15 · карточка всё ещё активна')
      assert.equal(h.state(d), 'closed')
      assert(!d.requests.some((r) => r.person === h.id && r.resource === 'journal' && r.status === 'granted'))
    }
    checkReaders(d, hires.slice(index + 1))
    await hr.call(filePath + '/share', { person: hires[index].id }, 403)
  }
  const [first, second, third] = hires
  await dismiss(first)
  await security.call(first.step, approved, 409)
  await verify(0)
  console.log('PASS T15 · увольнение до выдачи, решение ИБ отклонено')

  await security.call(second.step, approved)
  assert.equal(second.state(await hr.view()), 'granted')
  assert((await employees[1].call(journal)).result.text)
  await dismiss(second)
  await verify(1)
  console.log('PASS T15 · выдача до увольнения, ранее доступный журнал закрыт')

  const [, decision] = await Promise.all([dismiss(third), security.call(third.step, approved, [200, 409])])
  await verify(2)
  await security.call(third.step, approved, 409)
  await Promise.all(employees.flatMap((u) => [u.blocked(filePath), u.blocked(journal)]))
  const final = await hr.view()
  checkReaders(final, [])
  for (const h of hires) assert.equal(h.state(final), 'closed')
  assert.equal((await hr.call(filePath)).result, contents)
  console.log(
    'PASS T15 · параллельное увольнение и выдача, ИБ HTTP ' +
      decision.status +
      ' · все доступы закрыты, ' +
      filename +
      ' сохранён',
  )
} finally {
  await close()
}
