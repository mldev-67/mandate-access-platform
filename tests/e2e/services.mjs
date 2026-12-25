import assert from 'node:assert/strict'
import { connect, close } from './browser.mjs'

async function request(p, path, body) {
  return p.evaluate(
    async ({ path, body }) => {
      const u = await fetch('/api/v1/me').then((r) => r.json())
      const r = await fetch(
        path.startsWith('/') ? path : '/api/v1/orgs/' + u.orgs[0].id + '/' + path,
        body
          ? {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': u.csrf,
                'Idempotency-Key': crypto.randomUUID(),
              },
              body: JSON.stringify(body),
            }
          : {},
      )
      return [r.status, await r.json().catch(() => null)]
    },
    { path, body },
  )
}
try {
  const [employee, dba] = await Promise.all(['maria', 'staff11'].map((name) => connect(name)))
  const monitor = '/monitor/api/dashboards/uid/sever'
  assert.equal((await request(employee, monitor))[0], 403)
  const [status, data] = await request(dba, monitor)
  assert.equal(status, 200)
  assert.equal(data.dashboard.panels.length, 12)
  // The first scrape after an API restart can be up to 10 seconds away.
  let ready = false
  for (let i = 0; i < 24; i++) {
    const [ds, metrics] = await request(
      dba,
      '/monitor/api/datasources/proxy/uid/sever-metrics/api/v1/query?query=sever_employees',
    )
    assert.equal(ds, 200)
    const db = (await request(dba, 'dashboard'))[1].admin.database
    if (Number(metrics.data.result[0]?.value[1]) >= 25 && db.backups.some((s) => s.verified && s.bytes > 0)) {
      ready = true
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  assert.ok(ready, 'No scrape or verified backup')
  console.log('PASS Grafana + Prometheus, backup report and denial for employee')
  assert.equal((await request(dba, 'assistant', { text: 'договор' }))[0], 403)
  assert.equal((await request(employee, 'notifications'))[0], 403)
  const [code, answer] = await request(employee, 'assistant', { text: 'Мне нужен складской журнал' })
  assert.equal(code, 200)
  assert.equal(answer.topic, 'journal')
  console.log('PASS intent', answer.engine, answer.topic)
  if (process.env.EXPECT_MODEL)
    assert.equal(answer.engine, process.env.EXPECT_MODEL === 'off' ? 'Правила' : 'Qwen')
  const before = (await request(employee, 'dashboard'))[1].requests.length
  await employee.getByRole('link', { name: 'Н.И.К.А' }).click()
  await employee.getByText('Привет! Я Н.И.К.А — ваш персональный ИИ-помощник. Чем могу помочь?', { exact: true }).waitFor()
  await employee.getByRole('textbox', { name: 'Сообщение для ассистента Н.И.К.А' }).fill('Мне нужен складской журнал')
  await employee.getByRole('button', { name: 'Проверить полномочия' }).click()
  await employee.getByRole('button', { name: 'Запросить доступ' }).click({ timeout: 15000 })
  await employee.getByRole('dialog').getByText('Черновик запроса доступа').waitFor()
  assert.equal(await employee.locator('select[name=resource]').inputValue(), 'journal')
  assert.equal((await request(employee, 'dashboard'))[1].requests.length, before)
  console.log('PASS assistant prepares a draft without sending anything')
} finally {
  await close()
}
