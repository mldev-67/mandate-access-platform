import {connect,close} from './browser.mjs'
import {setTimeout as delay} from 'node:timers/promises'
import {mkdirSync} from 'node:fs'
const root='.local/qa/'
mkdirSync(root,{recursive:true})
try{
for(const role of process.argv.slice(2)){
 const p=await connect(role)
 await delay(700)
 console.log(role,(await p.locator('body').innerText()).slice(0,200))
 await p.screenshot({path:root+role+'.png'})
 if(role==='irina'){
 await p.getByText('Анна Ветрова',{exact:true}).first().click()
 await delay(600)
 await p.screenshot({path:root+'card.png'})
 }
 await p.setViewportSize({width:390,height:844})
 await delay(350)
 await p.screenshot({path:root+role+'-mobile.png'})
}
}finally{await close()}
