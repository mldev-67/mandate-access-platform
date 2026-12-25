import { expect } from '../../web/node_modules/@playwright/test/index.mjs'
import { randomInt } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { connect, close } from './browser.mjs'

const dir = '.local/qa/'
mkdirSync(dir, { recursive: true })
const invoice = randomInt(10000, 100000)
const reason = 'Получение комплектующих по накладной № ' + invoice
const initial = 'Получить комплектующие по накладной № ' + invoice
const revised = 'Представлять интересы компании при получении комплектующих по накладной № ' + invoice
const comment = 'Укажите, в чьих интересах вы действуете.'
const wait = { timeout: 24000 }
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const block = page => page.locator('.block').filter({ hasText: reason })
const form = page => page.locator('dialog[open] form')
let step = 'вход в портал'

// Wait for the action itself before waiting for a different session to poll its own dashboard.
async function submit(page, scope, label) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/api/v1/orgs/'), wait),
    button(scope, label).click(wait),
  ])
  if (!response.ok()) throw new Error('HTTP ' + response.status())
  await form(page).waitFor({ state: 'hidden', ...wait })
}

async function shot(page, file) {
  await page.locator('.toast').waitFor({ state: 'hidden', ...wait })
  await page.evaluate(() => document.fonts.ready)
  if (/XML|хэш|хеш|<Power/i.test(await page.locator('body').innerText())) {
    throw new Error('На странице видны технические данные')
  }
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) {
    throw new Error('Страница не помещается по ширине')
  }
  await page.screenshot({ path: dir + file + '.png', fullPage: true, animations: 'disabled' })
}

try {
  const [staff, lawyer, boss] = await Promise.all(['maria', 'lawyer', 'mikhail'].map(p => connect(p)))
  const employee = block(staff)
  const review = block(lawyer)
  const decision = block(boss)

  step = 'создание заявки Марией'
  await staff.locator('.sidebar').getByRole('link', { name: 'Заявка на МЧД', exact: true }).click(wait)
  await button(staff, 'Подать заявку').click(wait)
  await form(staff).locator('textarea[name=scope]').fill(initial)
  await form(staff).locator('textarea[name=reason]').fill(reason)
  await submit(staff, form(staff), 'Отправить юристу')

  step = 'возврат заявки юристом'
  await lawyer.bringToFront()
  await button(review, 'Вернуть на доработку').click(wait)
  await form(lawyer).locator('textarea[name=comment]').fill(comment)
  await submit(lawyer, form(lawyer), 'Вернуть сотруднику')

  step = 'проверка комментария и повторная отправка'
  await staff.bringToFront()
  await employee.getByText(comment, { exact: false }).waitFor(wait)
  await button(employee, 'Исправить заявку').waitFor(wait)
  await shot(staff, 'feedback')
  await button(employee, 'Исправить заявку').click(wait)
  await form(staff).locator('textarea[name=scope]').fill(revised)
  await submit(staff, form(staff), 'Отправить юристу')

  step = 'проверка исправленной формулировки и одобрение'
  await lawyer.bringToFront()
  const approve = 'Одобрить и передать на подпись'
  await button(review, approve).waitFor(wait)
  await expect(review.locator('textarea[name=scope]')).toHaveValue(revised, wait)
  await shot(lawyer, 'lawyer')
  await submit(lawyer, review, approve)

  step = 'подпись директором'
  await boss.bringToFront()
  await button(decision, 'Подписать').waitFor(wait)
  await decision.getByText(revised, { exact: true }).waitFor(wait)
  await shot(boss, 'director')
  await boss.setViewportSize({ width: 390, height: 844 })
  await shot(boss, 'director-mobile')
  await submit(boss, decision, 'Подписать')

  step = 'подтверждение регистрации'
  await staff.bringToFront()
  await employee.getByText('Действует', { exact: true }).first().waitFor(wait)
  await employee.getByText(/Регистрация подтверждена ФНС/).waitFor(wait)
  await employee.getByRole('button', { name: /^МЧД-/ }).click(wait)
  await staff.getByText('Номер доверенности', { exact: true }).waitFor(wait)
  await employee.getByText(/Регистрация подтверждена ФНС/).waitFor(wait)
  await shot(staff, 'success')
  console.log('PASS МЧД · подача, возврат, исправление, одобрение юристом, подпись директора и регистрация')
} catch (error) {
  const detail = error.name === 'TimeoutError' ? 'превышено время ожидания'
    : /^(HTTP \d{3}|На странице видны технические данные|Страница не помещается по ширине)$/.test(error.message)
      ? error.message : 'проверьте доступ и состояние формы'
  console.error('FAIL МЧД · ' + step + ' · ' + detail)
  process.exitCode = 1
} finally {
  await close()
}
