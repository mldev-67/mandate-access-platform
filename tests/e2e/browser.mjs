import {chromium} from '../../web/node_modules/playwright/index.mjs'
import {execFileSync} from 'node:child_process'
import {TOTP,Secret} from '../../web/node_modules/otpauth/dist/otpauth.node.mjs'
import {readFileSync,existsSync,writeFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {resolve} from 'node:path'
import {realpathSync} from 'node:fs'
const docker=(...params)=>execFileSync('docker',params,{encoding:'utf8'}).trim()
// These tests enrol TOTP and change business data. Refuse the demonstration project.
const gateway=execFileSync('./run',['ps','-q','vpn'],{encoding:'utf8'}).trim()
const labels=JSON.parse(docker('inspect','--format','{{json .Config.Labels}}',gateway))
export const project=labels['com.docker.compose.project']
if(!/^sever-(core|qa-[0-9a-f]{16}|meridian-qa-[0-9a-f]{8})$/.test(project) ||
    realpathSync(labels['com.docker.compose.project.working_dir'])!==realpathSync('.'))
  throw Error('Для проверки используйте ./tests/accept в каталоге sever')
const ids=new Set()
const secrets=JSON.parse(readFileSync('.local/passwords.json'))
export const url='https://portal.sever.net'
const alt=process.env.HOME+'/Library/Caches/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const browser=await chromium.launch({executablePath:existsSync(alt)?alt:undefined})
export async function connect(profile,login=true){
 const id=docker('run','--rm','-d','--cap-add=NET_ADMIN','--network',project+'_wan','--entrypoint','sh','-p','127.0.0.1::8888','-v',resolve('.local/profiles/'+profile+'.conf')+':/client.conf:ro','-v',resolve('tests/checks/client.sh')+':/connect:ro',project+'-vpn','/connect')
 ids.add(id)
 const proxy=docker('port',id,'8888/tcp')
 const ctx=await browser.newContext({ignoreHTTPSErrors:true,proxy:{server:'http://'+proxy},viewport:{width:1440,height:940}})
 const p=await ctx.newPage()
 p.setDefaultTimeout(9000)
 p.on('pageerror',err=>console.log('client error',err.message))
 await delay(350)
 p.vpn=id
 if(login){
 await p.goto(url+'/auth/login')
 if(await p.locator('#username').count()===0)throw Error('login page: '+(await p.locator('body').innerText()).slice(0,200))
 const username=profile.split('-')[0]
 if(process.env.LOGIN_SHOT)await p.screenshot({path:'.local/login.png'})
 await p.fill('#username',username)
 await p.fill('#password',secrets[username])
 await p.click('#kc-login')
 await p.waitForLoadState('domcontentloaded')
 const file='.local/test-only-'+username
 if(await p.locator('#totp').count()){
 const secret=await p.locator('input[name="totpSecret"]').inputValue()
 writeFileSync(file,secret,{mode:0o600})
 writeFileSync(file+'.counter',String(Math.floor(Date.now()/30000)),{mode:0o600})
 await p.fill('#totp',new TOTP({secret:Secret.fromUTF8(secret)}).generate())
 if(await p.locator('#userLabel').count())await p.fill('#userLabel','Тест')
 await p.locator('#saveTOTPBtn, button[type=submit], input[type=submit]').first().click()
 }else if(await p.locator('#otp').count()){
 const secret=readFileSync(file,'utf8')
 const last=file+'.counter'
 if(existsSync(last)&&Number(readFileSync(last,'utf8'))===Math.floor(Date.now()/30000))await delay(30100-Date.now()%30000)
 writeFileSync(last,String(Math.floor(Date.now()/30000)),{mode:0o600})
 await p.fill('#otp',new TOTP({secret:Secret.fromUTF8(secret)}).generate())
 await p.click('#kc-login')
 }else{throw Error('Second factor is mandatory')}
 if(!p.url().startsWith(url+'/')||p.url().includes('callback'))throw Error('callback: '+await p.title())
 }
 return p
}
export async function close(){
 await browser.close()
 if(ids.size)docker('rm','-f',...ids)
 ids.clear()
}
process.on('exit',()=>{if(ids.size)docker('rm','-f',...ids)})
