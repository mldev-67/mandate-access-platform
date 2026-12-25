import { connect, close } from './browser.mjs'
import { randomUUID } from 'node:crypto'

const wait = { timeout: 20000 }
const tag = randomUUID().slice(0, 8)
let step = 'подключение через VPN'
function check(value, msg) {
  if (!value) throw new Error('Проверка · ' + msg)
}
async function profile(name) {
  const page = await connect(name)
  const user = await page.evaluate(() => fetch('/api/v1/me').then((r) => r.json()))
  check(user.login === name, 'ошибка авторизации')
  const [org, other] = user.orgs
  const person = org.person
  async function request(path, data, expected = 200, tenant = org.id) {
    const res = await page.evaluate(
      async ({ path, csrf, data }) => {
        const r = await fetch(path, {
          method: data ? 'POST' : 'GET',
          cache: 'no-store',
          headers: {
            'X-CSRF-Token': csrf,
            'Idempotency-Key': crypto.randomUUID(),
            'Content-Type': 'application/json',
          },
          body: data ? JSON.stringify(data) : undefined,
        })
        const type = r.headers.get('content-type')
        const downloaded = type?.includes('octet-stream')
        return {
          status: r.status,
          downloaded,
          attachment: r.headers.get('content-disposition'),
          data: downloaded ? await r.text() : await r.json().catch(() => null),
        }
      },
      { path: '/api/v1/orgs/' + tenant + '/' + path, csrf: user.csrf, data },
    )
    check(res.status === expected, name + ' · ' + path + ' · HTTP ' + res.status + ', ожидался ' + expected)
    if (res.downloaded)
      check(res.attachment?.startsWith('attachment;'), 'файл передан как открываемый документ')
    return res.data
  }
  const api = (path, ...args) => request('workspace/' + path, ...args)
  const view = async (tenant = org.id) => (await request('dashboard', null, 200, tenant)).workspace
  const open = async () => {
    await page.bringToFront()
    await page.locator('.sidebar a[href$="/workspace"]').click(wait)
    await page.locator('.work-nav').waitFor(wait)
  }
  const button = (name) => page.locator('.work').getByRole('button', { name, exact: true })
  return { page, api, person, org, other, view, open, button }
}

try {
  const [sender, recipient, admin] = await Promise.all(['irina', 'mikhail', 'support'].map(profile))
  check(
    recipient.org.id === sender.org.id && admin.org.id === sender.org.id,
    'проверка требует общую компанию',
  )
  const other = sender.other
  const person = recipient.person
  const subject = 'План поставки ' + tag
  const body = 'Сводка заказов ' + tag + '\n<strong>Срочно</strong>'
  step = 'отправка письма в интерфейсе'
  await sender.open()
  await sender.button('Написать письмо').click(wait)
  await sender.page.locator('.work select[name=person]').selectOption(person)
  await sender.page.locator('.work input[name=subject]').fill(subject)
  await sender.page.locator('.work textarea[name=body]').fill(body)
  await sender.button('Отправить').click(wait)
  await sender.page.locator('.work-letter').filter({ hasText: subject }).waitFor(wait)
  const letter = (await sender.view()).mail.find((m) => m.subject === subject)
  check(letter && !letter.opened && !('body' in letter), 'письмо отсутствует или тело попало в список')
  const path = 'mail/' + letter.id
  check((await sender.api(path)).body === body, 'искажено содержимое отправленного письма')
  await admin.api(path, null, 404)
  await sender.api(path, null, 404, other.id)
  await admin.api(path + '/read', {}, 403)
  await sender.api('mail', { person: other.person, subject, body }, 403)
  check(!(await admin.view()).mail.some((m) => m.id === letter.id), 'чужое письмо доступно техподдержке')

  step = 'чтение входящих и отметка прочтения'
  await recipient.open()
  const row = recipient.page.locator('.work-letter').filter({ hasText: subject })
  await row.filter({ hasText: 'Новое' }).click(wait)
  const modal = recipient.page.getByRole('dialog', { name: subject, exact: true })
  await modal.locator('.work-body').waitFor(wait)
  check(
    (await modal.locator('.work-body').textContent()) === body &&
      (await modal.locator('.work-body strong').count()) === 0,
    'письмо отображается как HTML',
  )
  await modal.getByRole('button', { name: 'Закрыть' }).click(wait)
  await row.filter({ hasText: 'Новое' }).waitFor({ ...wait, state: 'detached' })
  check(
    (await sender.view()).mail.find((m) => m.id === letter.id)?.opened,
    'не появилась отметка о прочтении',
  )
  console.log('PASS Почта · отправка, чтение, защита от разметки и изоляция')

  step = 'загрузка и выдача доступа'
  const filename = 'План № ' + tag + '.txt'
  const content = Buffer.from(body).toString('base64')
  for (const name of ['bad.html', '../report.txt', 'bad.pdf'])
    await sender.api('files', { filename: name, content }, 422)
  await sender.api('files', { filename, content: Buffer.alloc(524289, 65).toString('base64') }, 422)
  await sender.page.bringToFront()
  await sender.button('Файлы').click(wait)
  await sender.page
    .locator('.work input[type=file]')
    .setInputFiles({ name: filename, mimeType: 'text/plain', buffer: Buffer.from(body) })
  await sender.button('Загрузить').click(wait)
  const fileBlock = sender.page.locator('.work .block').filter({ hasText: filename })
  await fileBlock.waitFor(wait)
  const file = (await sender.view()).files.find((f) => f.filename === filename)
  check(file && file.bytes === Buffer.byteLength(body) && !('content' in file), 'ошибка карточки файла')
  const filePath = 'files/' + file.id
  await recipient.api(filePath, null, 404)
  await sender.api(filePath, null, 404, other.id)
  await sender.api(filePath + '/share', { person: other.person }, 403)
  await fileBlock.locator('summary').click(wait)
  await fileBlock.locator('select').selectOption(person)
  await fileBlock.getByRole('button', { name: 'Открыть доступ' }).click(wait)
  const revoke = fileBlock.getByRole('button', { name: 'Отозвать доступ' })
  await revoke.waitFor(wait)
  check((await recipient.api(filePath)) === body, 'ошибка загрузки файла получателем')
  await admin.api(filePath, null, 404)
  await recipient.api(filePath + '/share', { person: admin.person }, 403)
  await recipient.api(filePath + '/remove', {}, 403)
  step = 'отзыв доступа и удаление'
  await revoke.click(wait)
  await revoke.waitFor({ ...wait, state: 'detached' })
  await recipient.api(filePath, null, 404)
  check(!(await recipient.view()).files.some((f) => f.id === file.id), 'отозванный файл в списке')
  await sender.api(filePath + '/remove', {})
  await sender.api(filePath, null, 404)
  console.log('PASS Файлы · формат, лимит, выдача, чтение, отзыв и удаление')

  step = 'встреча двух сотрудников'
  const invite = {
    title: 'Планёрка ' + tag,
    location: 'Зал 1',
    person,
    starts: new Date(Date.now() + 3600000).toISOString(),
    minutes: 30,
  }
  const meeting = 'meetings/' + (await sender.api('meetings', invite)).id
  const status = async (p) => (await p.view()).meetings.find((m) => m.title === invite.title)?.status
  check((await status(recipient)) === 'invited' && !(await status(admin)), 'проверка адресата встречи')
  await admin.api(meeting + '/reply', { accept: true }, 403)
  await recipient.api(meeting + '/cancel', {}, 403)
  await recipient.api(meeting + '/reply', { accept: true })
  check((await status(sender)) === 'accepted', 'организатор не получил подтверждение')
  await sender.api(meeting + '/cancel', {})
  await recipient.api(meeting + '/reply', { accept: false }, 403)
  check((await status(recipient)) === 'cancelled', 'не пришла отмена')
  console.log('PASS Календарь · приглашение, принятие и отмена')

  step = 'чаты отдела и компании'
  const privatePost = await sender.api('chat', { channel: 'department', body: 'Отдел ' + tag })
  const companyPost = await sender.api('chat', { channel: 'company', body: 'Компания ' + tag })
  const contains = (view, id) => view.chat.some((p) => p.id === id)
  const [own, third, second] = await Promise.all([sender.view(), admin.view(), sender.view(other.id)])
  check(contains(own, privatePost.id) && contains(own, companyPost.id), 'сообщения не видны автору')
  check(
    own.dept !== third.dept && !contains(third, privatePost.id) && contains(third, companyPost.id),
    'изоляция отдела',
  )
  check(!contains(second, privatePost.id) && !contains(second, companyPost.id), 'изоляция компании')
  console.log('PASS Чат · изоляция отдела и компании')
} catch (e) {
  const reason = e.message?.startsWith('Проверка · ')
    ? e.message
    : e.name === 'TimeoutError'
      ? 'превышено время ожидания'
      : 'проверьте стенд и тестовые профили'
  console.error('FAIL Общение и файлы · ' + step + ' · ' + reason)
  process.exitCode = 1
} finally {
  await close()
}
