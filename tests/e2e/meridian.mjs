import { connect, close, url } from './browser.mjs'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'

const shotDir = process.env.SHOT_DIR || ''
if (shotDir) mkdirSync(shotDir, { recursive: true })

async function actor(login) {
  const page = await connect(login)
  const me = await page.evaluate(() => fetch('/api/v1/me').then((r) => r.json()))
  assert.equal(me.login, login)
  const home = me.orgs.find((o) => o.access === 'employment') || me.orgs[0]
  const call = async (path, data = null, expected = 200, orgId = home.id, key = randomUUID(), version = undefined) => {
    const [status, result, ms] = await page.evaluate(
      async ({ csrf, path, data, orgId, key, version }) => {
        const headers = {
          'X-CSRF-Token': csrf,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        }
        if (version !== undefined) headers['If-Match'] = String(version)
        const t0 = performance.now()
        const r = await fetch('/api/v1/orgs/' + orgId + '/' + path, {
          method: data ? 'POST' : 'GET',
          headers,
          body: data ? JSON.stringify(data) : undefined,
        })
        const elapsed = performance.now() - t0
        const body = r.headers.get('content-type')?.includes('xml')
          ? await r.text()
          : await r.json().catch(() => null)
        return [r.status, body, elapsed]
      },
      { csrf: me.csrf, path, data, orgId, key, version },
    )
    assert.equal(
      status,
      expected,
      `${login} ${path} org=${orgId}: got ${status}, expected ${expected}, body=${JSON.stringify(result)}`,
    )
    return { body: result, ms }
  }
  return Object.assign(call, { page, me, org: home.id, home })
}

try {
  const [semenov, melnikova, volkova, hr, sec, kovalev, vkLawyer, polyakova] = await Promise.all(
    [
      'pl_semenov',
      'pl_melnikova',
      'pl_volkova',
      'pl_hr',
      'pl_security',
      'yr_kovalev',
      'yr_vk_lawyer',
      'pr_polyakova',
    ].map(actor),
  )
  console.log('PASS 8 named Meridian VPN profiles + Keycloak TOTP + API')

  const pl = volkova.org
  const pr = polyakova.org
  const yr = kovalev.home.id
  assert.equal(volkova.home.code, 'ПЛ')
  assert.equal(polyakova.home.code, 'ПР')
  assert.equal(kovalev.home.code, 'ЮР')
  assert.notEqual(pl, pr)
  assert.notEqual(pl, yr)

  // Explicit legal link check in /api/v1/me
  const kovalevLink = kovalev.me.orgs.find((o) => o.id === pl && o.access === 'legal_client')
  assert(kovalevLink, 'yr_kovalev must have scoped legal_client link to ПЛ')
  assert.equal(kovalevLink.legalDept, 'Правовой отдел ПЛ')
  assert(!vkLawyer.me.orgs.some((o) => o.id === pl), 'yr_vk_lawyer must NOT have link to ПЛ')
  assert(!polyakova.me.orgs.some((o) => o.id === pl), 'pr_polyakova must NOT have access to ПЛ via ownership')

  // Large org dashboard must stay compact (not dumping 6,300 rows)
  const dash = await hr('dashboard')
  assert.equal(dash.body.isLargeOrg, true)
  assert.equal(dash.body.employeeTotal, 6300)
  assert(dash.body.employees.length <= 25, `Expected compact dashboard, got ${dash.body.employees.length} employees`)
  assert(dash.body.people.length <= 25, `Expected compact people list, got ${dash.body.people.length}`)
  assert.equal(dash.body.facets.depts.length, 18)
  assert.equal(dash.body.facets.cities.length, 8)
  console.log(`PASS compact dashboard for 6,300 staff in ${dash.ms.toFixed(1)} ms`)

  // Server-side pagination, sorting, and filtering
  const p1 = await hr('employees?paged=1&page=1&pageSize=25&sort=name&dir=asc')
  assert.equal(p1.body.total, 6300)
  assert.equal(p1.body.items.length, 25)
  const p2 = await hr('employees?paged=1&page=2&pageSize=25&sort=name&dir=asc')
  assert.equal(p2.body.items.length, 25)
  assert.notEqual(p1.body.items[0].id, p2.body.items[0].id)

  const nsk = await hr('employees?paged=1&city=' + encodeURIComponent('Новосибирск') + '&dept=' + encodeURIComponent('Площадка СФО') + '&q=' + encodeURIComponent('ПЛ-0955'))
  assert.equal(nsk.body.total, 1)
  assert.equal(nsk.body.items[0].id, 'ПЛ-0955')
  assert.equal(nsk.body.items[0].city, 'Новосибирск')
  assert.equal(nsk.body.items[0].requisitesStatus, 'missing_source')
  assert.equal(nsk.body.items[0].inn, null)
  console.log(`PASS server pagination/filter/sort (page1=${p1.ms.toFixed(1)}ms, filter=${nsk.ms.toFixed(1)}ms)`)

  // Card lookup with direct supervisor
  const card = await hr('employees/' + encodeURIComponent('ПЛ-0955'))
  assert.equal(card.body.name, 'Семёнов Виктор Кириллович')
  assert.equal(card.body.managerId, 'ПЛ-0954')
  assert.equal(card.body.managerName, 'Мельникова Валерия Алексеевна')
  assert.equal(card.body.city, 'Новосибирск')
  assert.equal(card.body.inn, null)
  assert.equal(card.body.requisitesStatus, 'missing_source')

  // Regular employee cannot open another employee's card
  await semenov('employees/' + encodeURIComponent('ПЛ-0001'), null, 403, pl)

  // People picker search endpoint
  const searchPeople = await semenov('people?q=' + encodeURIComponent('Мельникова') + '&limit=10', null, 200, pl)
  assert(searchPeople.body.items.some((x) => x.id === 'ПЛ-0954'))
  console.log(`PASS employee card, direct supervisor, and people search (${searchPeople.ms.toFixed(1)} ms)`)

  // Negative cross-company, ownership, and legal-link boundaries
  await polyakova('dashboard', null, 404, pl)
  await polyakova('mandates', null, 404, pl)
  await vkLawyer('dashboard', null, 404, pl)
  await vkLawyer('mandates', null, 404, pl)

  // kovalev (linked to ПЛ via Правовой отдел ПЛ) can see ONLY mandates of ПЛ
  const legalDash = await kovalev('dashboard', null, 200, pl)
  assert.equal(legalDash.body.isLegalClientView, true)
  assert.equal(legalDash.body.mandates.length, 1)
  assert.equal(legalDash.body.mandates[0].person, 'ПЛ-0955')
  assert.equal(legalDash.body.mandates[0].stage, 'legal')
  // Strictly forbidden HR/internal client endpoints
  for (const forbidden of [
    'employees',
    'employees/' + encodeURIComponent('ПЛ-0955'),
    'people',
    'cases',
    'seals',
    'acts',
    'requests',
    'tasks',
    'events',
    'powers',
    'workspace/files/fake-id',
  ]) {
    await kovalev(forbidden, null, 403, pl)
  }
  console.log('PASS legal link isolation, parent owner blocked, cross-client lawyer blocked')

  // Page 9 end-to-end mandate scenario: ПЛ-0955
  const reqId = legalDash.body.mandates[0].id
  const reqPath = 'mandates/' + reqId + '/'

  // Principal substitution MUST fail
  await kovalev(reqPath + 'approve', { revision: 1, scope: 'Подписать акт', org: pr }, 403, pl)
  await semenov('mandates', { scope: 'Тест', reason: 'Тест', until: '2027-01-31', principal: pr }, 403, pl)

  // Lawyer returns -> employee resubmits -> lawyer approves
  await kovalev(reqPath + 'return', { revision: 1, comment: 'Уточните номер заказа и исключения' }, 200, pl)
  await semenov(
    reqPath + 'resubmit',
    {
      scope: 'Подписать в ЭДО один акт монтажа по заказу ПЛ-24 к договору ПЛ-17',
      reason: 'Сервисный выезд в Новосибирске, заказ ПЛ-24 к договору ПЛ-17',
      until: '2027-01-31',
      exclusions: 'Без изменения цены, приёма оплаты и передоверия',
    },
    200,
    pl,
  )
  // Stale revision rejected
  await kovalev(reqPath + 'approve', { revision: 1, scope: 'Устаревший текст' }, 409, pl)
  // Fresh approval creates draft power under ПЛ
  const approved = await kovalev(
    reqPath + 'approve',
    { revision: 3, scope: 'Подписать в ЭДО один акт монтажа по заказу ПЛ-24 к договору ПЛ-17' },
    200,
    pl,
  )
  const powerId = approved.body.id
  const xml = (await hr('powers/' + encodeURIComponent(powerId) + '/xml', null, 200, pl)).body
  assert(xml.includes('ПЛ-0955') && xml.includes('Без изменения цены'))
  // Parent director cannot sign client's power
  await polyakova('powers/' + encodeURIComponent(powerId) + '/sign', {}, 404, pl)
  // Lawyer cannot sign
  await kovalev('powers/' + encodeURIComponent(powerId) + '/sign', {}, 403, pl)

  // Take screenshots before revoking
  if (shotDir) {
    await hr.page.goto(url + '/' + pl + '/employees')
    await hr.page.waitForSelector('.registry .row')
    await hr.page.getByRole('button', { name: /Фильтры/ }).click()
    await hr.page.getByLabel('Город', { exact: true }).selectOption('Новосибирск')
    await hr.page.getByLabel('Подразделение', { exact: true }).selectOption('Площадка СФО')
    await hr.page.waitForTimeout(400)
    await hr.page.screenshot({ path: shotDir + '/meridian-registry.png', fullPage: true })
    await hr.page.goto(url + '/' + pl + '/employees/' + encodeURIComponent('ПЛ-0955'))
    await hr.page.waitForSelector('dialog .facts')
    await hr.page.screenshot({ path: shotDir + '/meridian-card.png' })
    await kovalev.page.goto(url + '/' + pl + '/mandates')
    await kovalev.page.waitForSelector('.steps')
    await kovalev.page.screenshot({ path: shotDir + '/meridian-lawyer.png', fullPage: true })
    await volkova.page.goto(url + '/' + pl + '/sign')
    await volkova.page.waitForSelector('.block')
    await volkova.page.screenshot({ path: shotDir + '/meridian-director.png', fullPage: true })
  }

  // Director signs while FNS online
  const signOp = await volkova('powers/' + encodeURIComponent(powerId) + '/sign', {}, 202, pl)
  await delay(5000)
  const afterSign = (await volkova('powers/' + encodeURIComponent(powerId), null, 200, pl)).body
  assert.equal(afterSign.status, 'active', 'Power should be active after FNS online confirmation')
  assert(afterSign.receipt, 'Receipt expected after signing')
  console.log('PASS ПЛ-0955 mandate flow -> lawyer review -> director sign -> active power')

  // Simulate FNS failure (lost response), block new signing, accept async revocation
  await sec('fns', { mode: 'lost' }, 200, pl)
  // New request blocked during lost mode
  const blockTest = await semenov(
    'mandates',
    {
      scope: 'Получить товарно-транспортную накладную',
      reason: 'Проверка блокировки при сбое ФНС',
      until: '2027-01-31',
    },
    200,
    pl,
  )
  const blockPower = await kovalev(
    'mandates/' + blockTest.body.id + '/approve',
    { revision: 1, scope: 'Получить товарно-транспортную накладную' },
    200,
    pl,
  )
  await volkova('powers/' + encodeURIComponent(blockPower.body.id) + '/sign', {}, 503, pl)

  // Async revocation accepted with HTTP 202, internal block immediate
  const revokeOp = await volkova('powers/' + encodeURIComponent(powerId) + '/revoke', {}, 202, pl)
  const revoking = (await volkova('powers/' + encodeURIComponent(powerId), null, 200, pl)).body
  assert.equal(revoking.status, 'revoking')
  assert.equal(revoking.receipt, null)

  // Wait until the worker hits the lost-response simulator state
  let lostState = null
  for (let i = 0; i < 30; i++) {
    lostState = (await volkova('powers/' + encodeURIComponent(powerId), null, 200, pl)).body
    if (lostState.syncStatus === 'lost') break
    await delay(250)
  }
  assert.equal(lostState.syncStatus, 'lost', 'Revocation should enter lost state while FNS drops responses')
  assert.equal(lostState.status, 'revoking')
  assert.equal(lostState.receipt, null)

  // Restore FNS -> worker checks original operationId and confirms single receipt automatically
  await sec('fns', { mode: 'online' }, 200, pl)
  let revoked = null
  for (let i = 0; i < 20; i++) {
    revoked = (await volkova('powers/' + encodeURIComponent(powerId), null, 200, pl)).body
    if (revoked.status === 'revoked') break
    await delay(250)
  }
  assert.equal(revoked.status, 'revoked')
  assert(revoked.receipt && revoked.receipt.includes(revokeOp.body.operationId))
  console.log('PASS FNS failure blocks signing, async revoke returns 202 -> lost -> recovery yields single receipt')

  // Check manager supervisor resolution (ПЛ-0955 -> ПЛ-0954)
  const accessReq = await semenov(
    'requests',
    { resource: 'journal', reason: 'Проверка маршрута к прямому руководителю ПЛ-0954', until: '2027-01-15' },
    200,
    pl,
  )
  const managerDash = await melnikova('dashboard', null, 200, pl)
  assert(
    managerDash.body.requests.some((r) => r.id === accessReq.body.id && r.status === 'manager'),
    'Access request from ПЛ-0955 must route to direct manager ПЛ-0954',
  )
  console.log('PASS direct manager routing ПЛ-0955 -> ПЛ-0954')

  // P0-P2 checks: step-up status, mandate templates, leave/suspension, security dashboard & report
  assert.equal(volkova.me.stepUpFresh, true)
  assert(dash.body.mandateTemplates && dash.body.mandateTemplates.length >= 2)
  assert(dash.body.summary && typeof dash.body.summary.activePowers === 'number')

  // Security report (PDF payload + SHA-256) allowed for security, denied for employee/lawyer
  await semenov('security-report', null, 403, pl)
  await kovalev('security-report', null, 403, pl)
  const rep = await sec('security-report', null, 200, pl)
  assert(rep.body.sha256 && rep.body.sha256.length >= 32)
  assert.equal(rep.body.report.summary.employeesTotal, 6300)
  console.log('PASS security report API, SHA-256, and role restriction')

  // Maternity/leave suspension (without firing or revoking personal cert)
  const targetId = 'ПЛ-0956'
  await hr(
    'employees/' + encodeURIComponent(targetId) + '/suspend',
    { confirmNumber: targetId, reason: 'Декретный отпуск', until: '2028-06-01' },
    200,
    pl,
  )
  const suspList = await hr('employees?paged=1&state=suspended', null, 200, pl)
  assert(suspList.body.items.some((e) => e.id === targetId && e.status === 'suspended'))
  const secDash = await sec('dashboard', null, 200, pl)
  assert.equal(secDash.body.summary.suspendedStaff, 1)
  await hr('employees/' + encodeURIComponent(targetId) + '/resume', {}, 200, pl)
  const secDashAfter = await sec('dashboard', null, 200, pl)
  assert.equal(secDashAfter.body.summary.suspendedStaff, 0)
  console.log('PASS employee suspension (leave/maternity) and resume')

  // Screenshot of Security Dashboard
  if (shotDir) {
    await sec.page.goto(url + '/' + pl + '/control')
    await sec.page.waitForSelector('.metrics')
    await sec.page.screenshot({ path: shotDir + '/meridian-security.png', fullPage: true })
  }

  console.log('PASS MERIDIAN POLARIS E2E')
} finally {
  await close()
}
