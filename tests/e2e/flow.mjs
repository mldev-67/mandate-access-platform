import {connect,close} from './browser.mjs'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {randomUUID} from 'node:crypto'
async function profile(name){
 const page=await connect(name)
 const user=await page.evaluate(()=>fetch('/api/v1/me').then(x=>x.json()))
 assert.equal(user.login,name.split('-')[0])
 const org=user.orgs[0].id
 const call=async(path,data,expected=200,tenant=org,key=randomUUID())=>{
 const [status,result]=await page.evaluate(async({user,path,data,tenant,key})=>{
 const r=await fetch('/api/v1/orgs/'+tenant+'/'+path,{method:data?'POST':'GET',headers:{'X-CSRF-Token':user.csrf,'Content-Type':'application/json','Idempotency-Key':key},body:data?JSON.stringify(data):undefined})
 return [r.status,r.headers.get('content-type')?.includes('xml')?await r.text():await r.json()]
 },{user,path,data,tenant,key})
 assert.equal(status,expected,[name,path,result?.message,status].join(' '))
 return result
 }
 return Object.assign(call,{page,user,org})
}
try{
const [employee,support,legal,director,hr,ib,anna]=await Promise.all(['ivan','support','lawyer','mikhail','irina','denis','anna'].map(profile))
console.log('PASS 7 VPN profiles, Keycloak TOTP, authenticated Rust API')
assert.equal((await hr('dashboard')).employees.length,12)
assert.equal((await employee('employees')).length,1)
await director('dashboard',null,404,hr.user.orgs[1].id)
await employee('devices/irina/revoke',{},403)
await legal('employments/anna1/dismiss',{orderNo:'x',reasonCode:'test'},403)
console.log('PASS tenant and role boundaries')
const payload={reason:'Работа с актами',scope:'Приёмка & проверка <товара> '+randomUUID(),until:'2030-12-01'}
const key=randomUUID()
const {id}=await employee('mandates',payload,200,employee.org,key)
assert.equal((await employee('mandates',payload,200,employee.org,key)).id,id)
await employee('mandates',{...payload,scope:'Иное'},409,employee.org,key)
const path='mandates/'+id+'/'
await director(path+'generate',{revision:1},403)
await support(path+'forward',{revision:1},403)
await support(path+'approve',{revision:1,scope:payload.scope},403)
await legal(path+'return',{revision:1,comment:'Уточните объём прав'})
await employee(path+'resubmit',payload)
await legal(path+'approve',{revision:1,scope:payload.scope},409)
const power=await legal(path+'approve',{revision:3,scope:payload.scope})
assert((await director('dashboard')).powers.some(p=>p.id===power.id&&p.status==='draft'))
await director('powers/'+power.id+'/xml',null,403)
await legal('powers/'+power.id+'/xml',null,403)
const xml=await hr('powers/'+power.id+'/xml')
assert(xml.includes('&amp;')&&xml.includes('&lt;товара&gt;'))
await support('powers/'+power.id+'/sign',{},403)
await employee('fns',{mode:'offline'},403)
const mode=mode=>ib('fns',{mode})
await mode('offline')
await anna('resources/contract/sign',{},503)
await director('powers/'+power.id+'/sign',{},503)
assert(!(await anna('dashboard')).employees.find(e=>e.id==='anna1').readyToSign)
await mode('lost')
await anna('resources/contract/sign',{},503)
await mode('online')
assert((await anna('dashboard')).employees.find(e=>e.id==='anna1').readyToSign)
console.log('PASS automatic refusal of contract and issuance when FNS cannot be checked')
const op=await director('powers/'+power.id+'/sign',{},202)
console.log('PASS direct legal review, return, resubmission, XML escaping, version check, director signature')
const order={confirmNumber:'ДЕМО-0234',orderNo:'ТЕСТ-01',reasonCode:'Увольнение'}
await hr('employments/ivan1/dismiss',order)
await employee('dashboard',null,404)
await employee('dashboard',null,200,employee.user.orgs[1].id)
await delay(4500)
assert((await director('operations/'+op.operationId)).done)
assert((await director('tasks')).some(x=>x.object===power.id&&!x.closed))
const manual=(await hr('notifications')).find(n=>n.order==='ТЕСТ-01')
assert.equal(manual.state,'Нужно вручить лично')
const hand='notifications/'+manual.id+'/handed'
await ib(hand,{reference:'АКТ-11'},403)
await hr(hand,{reference:'АКТ-11'})
await hr(hand,{reference:'АКТ-11'},409)
assert((await hr('notifications')).some(n=>n.id===manual.id&&n.by==='irina'&&n.reference==='АКТ-11'))
console.log('PASS late registration, other employment retained, HR fallback when no private contact')
const future={orderNo:'ТЕСТ-03',reasonCode:'Проверка',confirmNumber:'ДЕМО-0148',effectiveAt:new Date(Date.now()+3600000).toISOString()}
await hr('employments/anna1/dismiss',{...future,confirmNumber:'ДЕМО-0152'},422)
await hr('employments/anna1/dismiss',future)
await hr('employments/anna1/cancel',future)
await anna('resources/approval')
await anna('resources/approval/approve',{})
await anna('resources/contract')
console.log('PASS mistaken number rejected, future order cancelled, ELMA approval separate from signature')
const res=await hr('employments/anna1/dismiss',{...order,confirmNumber:'ДЕМО-0148',orderNo:'ТЕСТ-02'})
assert.equal(res.pendingTaskIds.length,2)
assert.equal((await hr('employments/anna1/dismiss',{...order,confirmNumber:'ДЕМО-0148',orderNo:'ТЕСТ-02'})).id,res.id)
const fix='cases/'+res.id+'/'
const correction={confirmNumber:'ДЕМО-0148',correctionNo:'ИСП-01',reasonCode:'Ошибка выбора сотрудника'}
await hr(fix+'correct',correction)
await hr(fix+'review',{approve:true},403)
await ib(fix+'review',{approve:true},409)
await hr('seals/ПЧ-017/receive',{})
await mode('offline')
const actionKey=randomUUID()
const revoke='powers/МЧД-2048/revoke'
const x=await director(revoke,{},202,director.org,actionKey)
const check=async(sync)=>{
 for(let i=0;i<32;i++){
 const data=await ib('dashboard')
 const curr=data.powers.find(p=>p.id==='МЧД-2048')
 assert.equal(curr.operationId,x.operationId)
 if(curr.syncStatus===sync){
 if(sync!=='confirmed'){
 assert.equal(curr.status,'revoking')
 assert(data.tasks.some(t=>t.object==='МЧД-2048'&&!t.closed))
 assert(!data.employees.find(e=>e.id==='anna1').readyToSign)
 }
 return
 }
 await delay(500)
 }
 throw Error('Expected sync status '+sync)
}
await check('offline')
const againKey=await director(revoke,{},202,director.org,actionKey)
assert.equal(againKey.operationId,x.operationId)
await ib(fix+'review',{approve:true},409)
console.log('PASS revoke pending offline, old click returns same id, case and prohibition maintained')
await mode('online')
await check('confirmed')
await mode('lost')
const lost=await director('powers/'+power.id+'/revoke',{},202)
await delay(4700)
const verify=async()=>{const p=(await director('dashboard')).powers.find(p=>p.id===power.id);assert.equal(p.operationId,lost.operationId);return p}
assert.equal((await verify()).syncStatus,'lost')
assert.equal((await verify()).status,'revoking')
if(process.env.RESTART_TEST==='yes'){
 const {execFileSync}=await import('node:child_process')
 execFileSync('./run',['restart','-t','1','api'],{stdio:'pipe'})
 await delay(4100)
 assert.equal((await verify()).syncStatus,'lost')
 console.log('PASS operation persisted after restarting API')
}
await mode('online')
await delay(1500)
assert.equal((await verify()).status,'revoked')
console.log('PASS lost reply reconciled with original ID, one revocation')

const d=await ib('dashboard')
const devices=d.devices.filter(x=>x.name==='Анна Ветрова')
assert.equal(devices.length,2)
assert(devices.every(x=>x.revoked&&!x.connected&&!x.stale))
assert.equal(d.powers.find(x=>x.person==='anna1').status,'revoked')
const fired=d.cases.find(x=>x.person==='anna1'&&!x.cancelled)
assert(!fired.pending)
assert.equal(fired.mail,'Доставлено в Mailpit')
assert(d.employees.find(x=>x.id==='anna1').cert)
assert(await anna.page.evaluate(()=>fetch('/api/v1/me',{signal:AbortSignal.timeout(2500)}).then(()=>false).catch(()=>true)))
console.log('PASS dismissal, Mailpit, both VPN keys removed, seal act, FNS receipt, personal certificate kept')
const review=await ib(fix+'review',{approve:true,correctionNo:correction.correctionNo})
assert.equal(review.replacementProfile,'anna-replacement')
assert.equal(review.correctionStatus,'approved')
const restored=await ib('dashboard')
const a=restored.employees.find(x=>x.id==='anna1')
assert(a.active&&!a.canSign&&!a.canApprove&&!a.readyToSign)
assert.equal(restored.powers.find(x=>x.person==='anna1').status,'revoked')
await director('powers/МЧД-2051/reject',{comment:'Уточните тип договора'})
assert((await hr('dashboard')).mandates.some(m=>m.status==='returned'&&m.person==='maria1'&&m.note==='Уточните тип договора'))
console.log('PASS correction by HR and security, revoked mandate unchanged, director feedback')
await delay(4000)
const again=await profile('anna-replacement')
await again('resources/contract',null,403)
await again('resources/approval',null,403)
const fresh=await again('mandates',{scope:'Договоры поставки',reason:'Повторная выдача',until:'2030-01-01'})
assert(fresh.id)
assert(await anna.page.evaluate(()=>fetch('/api/v1/me',{signal:AbortSignal.timeout(2200)}).then(()=>false).catch(()=>true)))
console.log('PASS new VPN key, old key blocked, new request accepted, no automatic rights')
}finally{await close()}
