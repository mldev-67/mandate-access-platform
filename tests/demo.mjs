import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '../web/node_modules/playwright/index.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const [profile, flag, extra] = process.argv.slice(2)
const headless = flag === '--headless'
if (!profile || !/^[a-z][a-z0-9-]{0,40}$/.test(profile) || (flag && !headless) || extra) {
  console.error('Запуск из sever — node tests/demo.mjs irina [--headless]')
  process.exit(2)
}
const config = resolve(root, '.local/profiles', profile + '.conf')
const inventory = resolve(root, '.local/users/profiles.json')
const crt = resolve(root, '.local/tls/server.crt')
if (!existsSync(config) || !lstatSync(config).isFile() || !existsSync(crt) ||
    !existsSync(inventory) || !JSON.parse(readFileSync(inventory)).some(p => p.profile === profile)) {
  console.error('Нет профиля или сертификата. Проверьте запуск стенда и имя устройства.')
  process.exit(2)
}
const key = new X509Certificate(readFileSync(crt)).publicKey.export({ type: 'spki', format: 'der' })
const pin = createHash('sha256').update(key).digest('base64')
const docker = (...args) => execFileSync('docker',args,{
  stdio: ['ignore','pipe','pipe'], encoding: 'utf8', timeout: 20000,
}).trim()

// Some development Macs have the current headless shell and only the previous headed Chromium.
function macBrowser() {
  const preferred = chromium.executablePath()
  if (headless || process.platform !== 'darwin' || existsSync(preferred)) return
  const cache = dirname(preferred.split('/chrome-mac-')[0])
  if (!existsSync(cache)) return
  const suffix = preferred.slice(cache.length + 1).split('/').slice(1)
  return readdirSync(cache).filter(x=>/^chromium-\d+$/.test(x)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))
    .map(x=>join(cache,x,...suffix)).find(x=>existsSync(x))
}

let browser, container
let stopping = false
function release(){
  if(!container) return
  try { docker('rm','-f',container); container=undefined }
  catch { console.error('Проверьте остановку временного контейнера',container) }
}
async function stop() {
  if(stopping) return
  stopping=true
  release()
  await browser?.close().catch(()=>{})
}
process.once('exit',release)
for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.once(signal, () => {
  release()
  process.exit(0)
})

try {
  container=docker('run','-d','--rm','--network','sever-vpn_wan','--cap-add=NET_ADMIN',
    '--entrypoint','sh','-p','127.0.0.1::8888','-v',config+':/client.conf:ro',
    '-v',resolve(root,'tests/checks/client.sh')+':/connect:ro','sever-vpn-vpn','/connect')
  const endpoint=docker('port',container,'8888/tcp')
  if(!/^127\.0\.0\.1:\d+$/.test(endpoint)) throw Error('proxy')
  browser=await chromium.launch({
    headless, executablePath:macBrowser(), proxy:{server:'http://'+endpoint},
    args:['--ignore-certificate-errors-spki-list='+pin],
  })
  const context=await browser.newContext({viewport:null})
  const page=await context.newPage()
  const done=new Promise(resolve=>{
    browser.once('disconnected',resolve)
    context.on('page',p=>p.on('close',()=>{if(!context.pages().length) resolve()}))
    page.on('close',()=>{if(!context.pages().length) resolve()})
  })
  await delay(350)
  // Keycloak may still be importing the realm during the first Docker startup.
  for (let attempt=0;attempt<5;attempt++) {
    const response=await page.goto('https://portal.sever.net/auth/login',{timeout:15000})
    if(response?.ok()) break
    if(![502,503,504].includes(response?.status()) || attempt===4) throw Error('login')
    await delay(2500)
  }
  await page.locator('#username').waitFor({timeout:8000})
  console.log('Пароли тестовых пользователей — .local/passwords.json')
  if(!headless) await done
} catch (error) {
  if(!browser || browser.isConnected()){
    console.error(error.message?.includes("Executable doesn't exist")
      ? 'Установите Chromium командой cd web && npx playwright install chromium'
      : 'Не удалось открыть вход. Проверьте Docker, запуск стенда и доступ профиля к VPN.')
    process.exitCode=1
  }
} finally {
  await stop()
}
