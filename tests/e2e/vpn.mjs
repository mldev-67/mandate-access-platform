// Disposable DB only: T22 permanently retires anna-phone. Run before flow.mjs.
// RESTART_VPN=yes enables T24 only in a separate Compose project.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { connect, close, project } from './browser.mjs'

const run = (bin, ...args) => execFileSync(bin, args, { encoding: 'utf8', timeout: 60000 }).trim()
const compose = (...args) => run('./run', ...args)
const docker = (...args) => run('docker', ...args)
const client = (page, ...args) => {
  assert.match(page.vpn, /^[0-9a-f]{64}$/)
  return docker('exec', page.vpn, ...args)
}
async function retry(check, seconds = 20) {
  const end = Date.now() + seconds * 1000
  do {
    if (await check()) return
    await delay(350)
  } while (Date.now() < end)
  throw Error('VPN did not reach expected state in ' + seconds + 's')
}

async function api(page, path = '/api/v1/me', data, key = randomUUID()) {
  const result = await page.evaluate(
    async ({ path, data, key, csrf }) => {
      try {
        const r = await fetch(path, {
          method: data ? 'POST' : 'GET',
          cache: 'no-store',
          headers: { 'X-CSRF-Token': csrf || '', 'Content-Type': 'application/json', 'Idempotency-Key': key },
          signal: AbortSignal.timeout(2200),
          body: data ? JSON.stringify(data) : undefined,
        })
        return { status: r.status, value: await r.json().catch(() => null) }
      } catch (e) {
        if (e.name === 'TimeoutError' || e.name === 'TypeError') return { status: 0 }
        throw e
      }
    },
    { path, data, key, csrf: page.user?.csrf },
  )
  return result
}
async function ok(page, ...args) {
  const res = await api(page, ...args)
  assert.equal(res.status, 200, args[0] + ' HTTP ' + res.status)
  return res.value
}
async function login(profile) {
  const page = await connect(profile)
  page.user = await ok(page)
  assert.equal(page.user.login, profile.split('-')[0])
  page.prefix = '/api/v1/orgs/' + page.user.orgs[0].id + '/'
  return page
}

async function outage(laptop) {
  await laptop.bringToFront()
  const card = laptop.locator('.who.hero h2').filter({ hasText: 'Анна Ветрова' })
  await card.waitFor()
  const path = laptop.prefix + 'tickets'
  const key = randomUUID()
  const payload = { kind: 'Связь', subject: 'Проверка VPN ' + key }
  const ticket = await ok(laptop, path, payload, key)
  assert(ticket.id)
  let rechecked = false
  const onResponse = (res) => {
    if (new URL(res.url()).pathname === '/api/v1/me' && res.status() === 200) rechecked = true
  }
  laptop.on('response', onResponse)
  try {
    client(laptop, 'ip', 'link', 'set', 'dev', 'wg0', 'down')
    const start = performance.now()
    const [, , attempt] = await Promise.all([
      laptop.getByRole('heading', { name: 'Связь прервана' }).waitFor({ timeout: 5000 }),
      card.waitFor({ state: 'detached', timeout: 5000 }),
      api(laptop, path, payload, key),
    ])
    const elapsed = Math.round(performance.now() - start)
    assert(elapsed <= 5000, 'Card visible too long: ' + elapsed + ' ms')
    assert.equal(attempt.status, 0, 'Command reached portal without tunnel')
    assert.equal((await api(laptop, laptop.prefix + 'dashboard')).status, 0)
    assert.equal(await card.count(), 0)
    console.log('T21 confidential data hidden within ' + elapsed + ' ms')
    rechecked = false
  } finally {
    client(laptop, 'ip', 'link', 'set', 'dev', 'wg0', 'up')
    client(laptop, 'ip', 'route', 'replace', '10.77.0.1/32', 'dev', 'wg0')
  }
  await card.waitFor({ timeout: 25000 })
  laptop.off('response', onResponse)
  assert(rechecked, 'Session was not checked after restoring VPN')
  const replay = await ok(laptop, path, payload, key)
  assert.equal(replay.id, ticket.id)
  const { tickets } = await ok(laptop, laptop.prefix + 'dashboard')
  assert.equal(tickets.filter((t) => t.subject === payload.subject).length, 1)
  console.log('PASS T21 portal checks session and preserves command idempotency')
}

// Only fixed endpoints of this deployment, from the disposable WAN client.
// Refuse to count HTTP errors, DNS errors or a missing curl as a blocked connection.
function unreachable(page, url) {
  const status = client(
    page,
    'sh',
    '-c',
    'curl --noproxy "*" -ks --connect-timeout 2 --max-time 3 -o /dev/null "$1"; echo "$?"',
    'probe',
    url,
  )
  assert(
    ['7', '28'].includes(status),
    'Expected connection refusal or timeout at ' + url + ', curl=' + status,
  )
}

async function revoke(ib, phone, laptop) {
  const device = async () =>
    (await ok(ib, ib.prefix + 'dashboard')).devices.find((d) => d.profile === 'anna-phone')
  const before = await device()
  assert(before?.connected && !before.revoked, 'T22 requires an active demo phone before flow.mjs')
  assert.equal((await ok(phone)).login, 'anna')
  const result = await ok(ib, ib.prefix + 'devices/anna-phone/revoke', {})
  assert.equal(result.id, 'anna-phone')
  await retry(async () => {
    const d = await device()
    return d.revoked && !d.stale && !d.connected && Date.parse(d.checked) >= Date.parse(d.revoked)
  })
  assert.equal((await api(phone)).status, 0)
  unreachable(phone, 'https://portal.sever.net/api/v1/me')
  const fresh = await connect('anna-phone', false)
  unreachable(fresh, 'https://portal.sever.net/auth/login')
  assert.equal((await ok(laptop)).login, 'anna')
  const log = await ok(ib, ib.prefix + 'events')
  const event = log.find(
    (e) => e.actor === ib.user.login && e.object === 'anna-phone' && e.action === result.message,
  )
  assert(event && Number.isFinite(Date.parse(event.created)) && /отзыв/i.test(event.action))
  console.log('PASS T22 phone blocked, new tunnel refused, laptop works, actor and device recorded')
}

function isolatedService(service) {
  const id = compose('ps', '-q', service)
  assert.match(id, /^[a-f0-9]{12,64}$/)
  const labels = JSON.parse(docker('inspect', '--format', '{{json .Config.Labels}}', id))
  assert.equal(
    labels['com.docker.compose.project'],
    project,
    'Use a separate test deployment',
  )
  assert.equal(labels['com.docker.compose.service'], service)
  assert.equal(realpathSync(labels['com.docker.compose.project.working_dir']), realpathSync('.'))
  return id
}

async function gateway(laptop) {
  isolatedService('nginx')
  const vpn = isolatedService('vpn')
  const endpoints = [
    'https://10.77.0.1/',
    'https://portal.sever.net/api/v1/me',
    'https://login.sever.net/realms/sever/',
  ]
  for (const name of ['api', 'keycloak']) {
    const id = isolatedService(name)
    const address = docker(
      'inspect',
      '--format',
      `{{(index .NetworkSettings.Networks "${project}_edge").IPAddress}}`,
      id,
    )
    assert.match(address, /^\d+\.\d+\.\d+\.\d+$/)
    endpoints.push('http://' + address + ':8080/' + (name === 'api' ? 'api/v1/me' : 'realms/sever/'))
  }
  // Keep the entire interruption synchronous so the finally block also runs
  // immediately if a probe fails. No other Compose services are restarted.
  try {
    compose('stop', 'nginx', 'vpn')
    assert.equal(docker('inspect', '--format', '{{.State.Running}}', vpn), 'false')
    for (const endpoint of endpoints) unreachable(laptop, endpoint)
  } finally {
    try {
      compose('restart', 'vpn', 'nginx')
    } catch {
      compose('up', '-d', '--no-deps', 'vpn', 'nginx')
    }
    await delay(3000)
    if (!compose('ps', '--status', 'running', '-q', 'nginx')) compose('restart', 'nginx')
  }
  // Recreate only the client's peer state so that it does not wait for the
  // WireGuard key-renewal timer after a peer restart or an IP change.
  client(
    laptop,
    'sh',
    '-ec',
    `wg set wg0 peer "$(wg show wg0 peers)" remove
    sed -e '/^Address/d' -e '/^DNS/d' -e 's/^Endpoint.*/Endpoint = vpn:51828/' /client.conf | wg setconf wg0 /dev/stdin`,
  )
  await retry(async () => (await api(laptop)).value?.login === 'anna', 40)
  const fresh = await connect('anna-phone', false)
  unreachable(fresh, 'https://portal.sever.net/auth/login')
  console.log('PASS T24 no direct access, gateway restored, new handshake only for active device')
}

try {
  const restart = process.env.RESTART_VPN === 'yes'
  if (restart) isolatedService('vpn')
  const laptop = await login('anna')
  await outage(laptop)
  const [phone, ib] = await Promise.all([login('anna-phone'), login('denis')])
  await revoke(ib, phone, laptop)
  if (restart) await gateway(laptop)
  else console.log('SKIP T24 requires RESTART_VPN=yes in a disposable deployment')
} finally {
  await close()
}
