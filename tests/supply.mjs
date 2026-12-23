// Fresh disposable stand. This test grants journal access and closes ПОСТ-001.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { connect, close } from './browser.mjs'

const wait = { timeout: 24000 }
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const section = (actor, name) =>
  actor.page.locator('.sidebar').getByRole('link', { name, exact: true }).click(wait)
const dialog = (actor) => actor.page.locator('dialog[open]')

async function actor(login, city) {
  const page = await connect(login)
  const me = await page.evaluate(() => fetch('/api/v1/me').then((r) => r.json()))
  assert.equal(me.login, login)
  const org = me.orgs.find((o) => o.city === city)
  assert(org, login + ' missing ' + city)
  const prefix = '/api/v1/orgs/' + org.id + '/'
  const call = async (path, data, expected = 200, key = randomUUID(), tenant = org.id) => {
    const { status, result } = await page.evaluate(
      async ({ url, data, csrf, key }) => {
        const response = await fetch(
          url,
          data
            ? {
                method: 'POST',
                headers: { 'X-CSRF-Token': csrf, 'Idempotency-Key': key, 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
              }
            : { cache: 'no-store' },
        )
        return { status: response.status, result: await response.json() }
      },
      { url: '/api/v1/orgs/' + tenant + '/' + path, data, csrf: me.csrf, key },
    )
    assert.equal(status, expected, [login, path, status, result.message].join(' '))
    return result
  }
  if (me.orgs[0].id !== org.id) await page.locator('.company select').selectOption(org.id)
  return { page, call, prefix, org }
}

async function submit(actor, path, label, scope = actor.page) {
  const [response] = await Promise.all([
    actor.page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === actor.prefix + path,
      wait,
    ),
    button(scope, label).click(wait),
  ])
  const result = await response.json()
  assert.equal(response.status(), 200, path + ' ' + result.message)
  await dialog(actor).waitFor({ state: 'hidden', ...wait })
  return { result, key: response.request().headers()['idempotency-key'] }
}

const shipment = async (actor, stage, stock) => {
  const row = (await actor.call('dashboard')).shipment
  assert.equal(row.stage, stage, 'unexpected stage of ПОСТ-001')
  assert.equal(row.stock, stock, 'unexpected stock at stage ' + stage)
  return row
}

try {
  const [maria, boss, ib, anna] = await Promise.all(
    ['maria', 'mikhail', 'denis', 'anna'].map((login) => actor(login, 'Томск')),
  )
  await shipment(anna, 0, 64)
  const journal = 'resources/journal'
  const contract = 'resources/contract'
  const reason = 'Сверка приёмки № 81 по поставке ПОСТ-001'
  await maria.call(journal, null, 403)
  await section(maria, 'Документы')
  await button(maria.page, 'Запросить доступ').click(wait)
  const form = dialog(maria)
  assert.equal(await form.locator('[name=resource]').inputValue(), 'journal')
  await form.locator('[name=reason]').fill(reason)
  await form.locator('[name=until]').fill(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10))
  const {
    result: { id },
  } = await submit(maria, 'requests', 'Отправить на согласование', form)
  const decision = 'requests/' + id + '/decisions'
  const status = async () => (await maria.call('dashboard')).requests.find((r) => r.id === id).status
  const queue = (actor) => actor.page.locator('.item').filter({ hasText: reason })
  assert.equal(await status(), 'director')
  await maria.call(decision, { approve: true }, 403)
  await maria.call(journal, null, 403)
  await section(boss, 'Доступы')
  await submit(boss, decision, 'Согласовать', queue(boss))
  assert.equal(await status(), 'security')
  await maria.call(journal, null, 403)
  await section(ib, 'Доступы')
  await submit(ib, decision, 'Выдать доступ', queue(ib))
  assert.equal(await status(), 'granted')
  await ib.call(decision, { approve: true }, 409)
  const record = await maria.call(journal)
  assert.match(record.text, /32 палеты/)
  await button(maria.page, 'Открыть запись').click(wait)
  await dialog(maria).getByText(record.text, { exact: true }).waitFor(wait)
  await button(dialog(maria), 'Закрыть').click(wait)
  console.log('PASS T03 journal requires both approvals, no self-approval or duplicate decision')

  const [pavel, vera, lidia, ilya] = await Promise.all([
    actor('pavel', 'Новосибирск'),
    actor('vera', 'Кемерово'),
    actor('lidia', 'Кемерово'),
    actor('ilya', 'Кемерово'),
  ])
  const office = (await ib.call('dashboard')).offices.find((o) => o.id === pavel.org.id)
  assert.equal(office.online, true)
  const switchOffice = () => ib.call('network/toggle', {}, 200, randomUUID(), office.id)
  await switchOffice()
  try {
    await maria.call(journal, null, 503)
    await anna.call(journal, null, 403)
    assert((await anna.call(contract)).text)
    await shipment(vera, 0, 64)
  } finally {
    await switchOffice()
  }
  assert.deepEqual(await pavel.call(journal), record)
  assert.deepEqual(await maria.call(journal), record)
  console.log('PASS T12 offline office 503 vs 403, Tomsk contract and Kemerovo available, journal restored')

  await section(anna, 'Документы')
  await button(anna.page, 'Открыть договор').click(wait)
  await submit(anna, contract + '/sign', 'Подписать договор', dialog(anna))
  await shipment(pavel, 1, 64)
  await section(pavel, 'Поставка')
  const send = 'shipment/ship'
  const { key, result } = await submit(pavel, send, 'Отгрузить 32 палеты')
  assert(key)
  await shipment(pavel, 2, 32)
  assert.deepEqual(await pavel.call(send, {}, 200, key), result)
  await pavel.call(send, {}, 403)
  await shipment(pavel, 2, 32)

  await section(vera, 'Поставка')
  await button(vera.page, 'Принять поставку').click(wait)
  await dialog(vera).locator('[name=quantity]').fill('31')
  await dialog(vera).locator('[name=act]').fill('ПР-31')
  await submit(vera, 'shipment/accept', 'Подтвердить приёмку', dialog(vera))
  const receipt = await shipment(lidia, 3, 32)
  assert.equal(receipt.received, 31)
  assert.equal(receipt.act, 'ПР-31')
  await section(lidia, 'Поставка')
  await lidia.page.getByText('Расхождение', { exact: true }).waitFor(wait)
  assert.equal(await button(lidia.page, 'Подтвердить сверку').count(), 0)
  await lidia.call('shipment/check', {}, 403)
  await ilya.call('shipment/finish', {}, 403)
  await shipment(lidia, 3, 32)
  await button(pavel.page, 'Оформить корректировку').click(wait)
  await dialog(pavel).locator('[name=act]').fill('КОР-01')
  await submit(pavel, 'shipment/adjust', 'Согласовать', dialog(pavel))
  const adjusted = await shipment(lidia, 4, 32)
  assert.equal(adjusted.act, 'ПР-31 / КОР-01')
  await submit(lidia, 'shipment/check', 'Подтвердить сверку')
  await shipment(ilya, 5, 32)
  await boss.call('shipment/finish', {}, 403)
  await section(ilya, 'Поставка')
  await submit(ilya, 'shipment/finish', 'Закрыть поставку')
  const final = await shipment(ilya, 6, 32)
  assert.equal(final.received, 31)
  assert.equal(final.checked_by, lidia.org.person)
  await ilya.page.getByText('Закрыта', { exact: true }).waitFor(wait)
  console.log(
    'PASS T14 one shipment of 32, receipt 31, discrepancy blocked reconciliation until adjustment, closed',
  )
} finally {
  await close()
}
