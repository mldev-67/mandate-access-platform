import { connect, close, url } from './browser.mjs'

const title = 'Журнал событий'
const wait = { timeout: 20000 }
let step = 'вход в четыре тестовых профиля'

function check(condition, message) {
  if (!condition) throw new Error('Проверка: ' + message)
}

async function login(username, role) {
  const page = await connect(username)
  await page.locator('.sidebar nav').waitFor(wait)
  const me = await page.evaluate(async () => {
    const { login, orgs } = await fetch('/api/v1/me').then(r => r.json())
    return { login, org: orgs[0] }
  })
  check(me.login === username && me.org.role === role, username + ' получил неверную роль')
  const org = me.org.id
  const link = page.locator('.sidebar').getByRole('link', { name: title, exact: true })
  const rows = page.locator('table.audit tbody tr')

  async function api(path, expected = 200, method = 'GET') {
    const result = await page.evaluate(async ({ path, method }) => {
      const r = await fetch(path, { method, cache: 'no-store' })
      return { status: r.status, data: await r.json().catch(() => null) }
    }, { path: '/api/v1/orgs/' + org + '/' + path, method })
    check(result.status === expected, username + ' · ' + method + ' ' + path + ' · HTTP ' + result.status)
    return result.data
  }
  return { page, org, username, link, rows, api }
}

async function denied({ page, org, username, link, rows, api }) {
  step = username + ' · запрет чтения'
  check(await link.count() === 0, 'лишний пункт журнала у ' + username)
  const dashboard = await api('dashboard')
  check(dashboard && !('events' in dashboard), 'журнал передан в dashboard для ' + username)
  for (const path of ['events', 'events?before=100']) {
    const body = await api(path, 403)
    check(!Array.isArray(body) && !body?.events, 'утечка журнала при отказе')
  }
  await page.goto(url + '/' + org + '/events')
  await page.locator('.sidebar nav').waitFor(wait)
  check(await rows.count() === 0 && await link.count() === 0, 'журнал открылся по прямой ссылке')
}

async function allowed({ page, username, link, rows, api }) {
  step = username + ' · чтение журнала'
  await page.bringToFront()
  await link.click(wait)
  await page.getByRole('heading', { name: title, exact: true }).first().waitFor(wait)
  const ownRows = rows.filter({ has: page.getByText(username, { exact: true }) })
  await ownRows.filter({ hasText: 'Вход в систему' }).first().waitFor(wait)
  await page.getByRole('button', { name: 'Обновить', exact: true }).click(wait)
  await ownRows.filter({ hasText: 'Просмотр журнала' }).first().waitFor(wait)
  check(await page.getByRole('button', { name: /удалить|очистить журнал/i }).count() === 0,
    'отображается кнопка удаления')
  const entries = await api('events')
  check(Array.isArray(entries) && entries.length > 1, 'журнал пуст')
  return entries
}

try {
  const [tech, auditor, security, hr] = await Promise.all([
    login('support', 'it'), login('auditor', 'audit'), login('denis', 'security'), login('irina', 'hr'),
  ])
  const users = [tech, auditor, security, hr]
  check(users.every(u => u.org === auditor.org), 'пользователи выбрали разные компании')
  await denied(tech)
  await denied(hr)
  await allowed(auditor)
  const events = await allowed(security)

  step = 'вход, просмотр и отказы в журнале'
  const recorded = (user, action, object) => events.some(e =>
    e.actor === user.username && e.action === action && e.object === object)
  for (const u of users) {
    check(recorded(u, 'Вход в систему', 'Портал'), 'нет входа ' + u.username)
    const action = u === tech || u === hr ? 'Отказ в доступе' : 'Просмотр журнала'
    check(recorded(u, action, title), 'нет события «' + action + '» для ' + u.username)
  }

  step = 'проверка границы страницы'
  check(events.every((e, i) => e.org === auditor.org && Number.isSafeInteger(e.id) &&
    (!i || e.id < events[i - 1].id)), 'нарушены порядок записей или изоляция компании')
  const cursor = events[0].id
  const previous = await auditor.api('events?before=' + cursor)
  check(previous[0]?.id === events[1].id && previous.every(e => e.id < cursor && e.org === auditor.org),
    'ошибка постраничной выборки')

  step = 'запрет удаления'
  const target = events.find(e => e.action === 'Просмотр журнала')
  for (const user of users) await user.api('events/' + target.id, 405, 'DELETE')
  for (const method of ['PATCH', 'PUT', 'POST']) await tech.api('events', 405, method)
  const attempts = await auditor.api('events')
  for (const u of users) {
    check(attempts.some(e => e.actor === u.username && e.action === 'Попытка удаления из журнала' &&
      e.object === String(target.id)), 'нет записи о попытке удаления для ' + u.username)
  }
  check(attempts.filter(e => e.actor === 'support' && e.action === 'Попытка изменения журнала' &&
    e.object === title).length >= 3, 'не все попытки изменения журнала зарегистрированы')
  const preserved = await security.api('events?before=' + (target.id + 1))
  check(['id', 'actor', 'action', 'org', 'object', 'created'].every(k => preserved[0]?.[k] === target[k]),
    'событие изменилось после запроса DELETE')
  console.log('PASS Журнал · вход, чтение ИБ и аудитором, запрет для ИТ и кадров, курсор и запрет удаления')
} catch (error) {
  const reason = error.message?.startsWith('Проверка: ') ? error.message.slice(10)
    : error.name === 'TimeoutError' ? 'превышено время ожидания' : 'проверьте стенд и тестовые профили'
  console.error('FAIL Журнал · ' + step + ' · ' + reason)
  process.exitCode = 1
} finally {
  await close()
}
