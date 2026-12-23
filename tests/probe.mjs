import {connect,close} from './browser.mjs'
try{
const p=await connect('irina')
console.log(await p.evaluate(async()=>{
const r=await fetch('/api/v1/me').then(x=>x.json())
if(!r.orgs)return r.message
const d=await fetch('/api/v1/orgs/'+r.orgs[0].id+'/dashboard').then(x=>x.json())
return [r.login,r.orgs.length,d.employees?.length,d.message]
}))
}finally{await close()}
