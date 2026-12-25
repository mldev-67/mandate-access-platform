import {randomBytes,randomUUID,generateKeyPairSync} from "node:crypto"
import {execFileSync} from "node:child_process"
import {mkdirSync,writeFileSync,existsSync} from "node:fs"
process.umask(0o077)
const root='.local'
if(existsSync(root+'/env')) throw Error('Настройки уже существуют. Повторная генерация отключена.')
for(const path of ['server','profiles','tls','users']) mkdirSync(root+'/'+path,{recursive:true})
const save=(path,body)=>writeFileSync(root+'/'+path,body)
const secret=()=>randomBytes(24).toString('hex')
const wg=()=>{
 const pair=generateKeyPairSync('x25519').privateKey.export({format:'jwk'})
 return [pair.d,pair.x].map(key=>Buffer.from(key,'base64url').toString('base64'))
}
const [serverKey,serverPublic]=wg()
const endpoint=process.env.VPN_ENDPOINT||'127.0.0.1:51828'
save('server/private',serverKey+'\n')
save('server/public',serverPublic+'\n')
const users=[],profiles=[],passwords={},db=secret(),kc=secret(),gateway=secret()
const dataset=process.env.SEVER_DATASET||'demo'
const meridianAccounts=['pl_semenov','pl_melnikova','pl_volkova','pl_hr','pl_security','yr_kovalev','yr_vk_lawyer','pr_polyakova','ao_dir','up_dir','sv_dir','cf_dir','fn_dir','vk_dir','lg_dir']
const accounts=dataset==='meridian'
 ? meridianAccounts
 : ['irina','mikhail','denis','anna','maria','pavel','vera','olga','ilya','lidia','ivan','auditor','support','lawyer','lawyer2','lawyer3',...Array.from({length:12},(_,i)=>'staff'+(i+1))]
for(const username of accounts){
 const password=secret().slice(0,20)
 passwords[username]=password
 users.push({id:randomUUID(),username,enabled:true,emailVerified:true,requiredActions:['CONFIGURE_TOTP'],email:username+'@sever.net',firstName:username,lastName:dataset==='meridian'?'Меридиан':'Север',credentials:[{type:'password',value:password,temporary:false}]})
 const deviceNames=dataset==='meridian'
  ? [username,username+'-replacement']
  : [username,...(username==='anna'?['anna-phone']:[]),username+'-replacement']
 for(const profile of deviceNames){
  const [priv,pub]=wg(),ip='10.77.0.'+(profiles.length+2)
  profiles.push({ip,pub,profile,username})
  save('profiles/'+profile+'.conf',`[Interface]
PrivateKey = ${priv}
Address = ${ip}/32
DNS = 10.77.0.1

[Peer]
PublicKey = ${serverPublic}
AllowedIPs = 10.77.0.1/32
Endpoint = ${endpoint}
PersistentKeepalive = 25
`)
 }
}
save('users/profiles.json',JSON.stringify(profiles))
save('users/subjects.json',JSON.stringify(users.map(({id,username})=>({id,username}))))
save('passwords.json',JSON.stringify(passwords,null,2))
save('realm.json',JSON.stringify({realm:'sever',loginTheme:'sever',otpPolicyType:'totp',otpPolicyAlgorithm:'HmacSHA1',otpPolicyDigits:6,otpPolicyPeriod:30,enabled:true,displayName:'Север',internationalizationEnabled:true,supportedLocales:['ru'],defaultLocale:'ru',registrationAllowed:false,bruteForceProtected:true,sslRequired:'external',loginWithEmailAllowed:false,editUsernameAllowed:false,users,
clients:['portal','office'].map(clientId=>({clientId,publicClient:true,enabled:true,standardFlowEnabled:true,directAccessGrantsEnabled:false,redirectUris:['https://'+clientId+'.sever.net/auth/callback'],attributes:{'pkce.code.challenge.method':'S256','post.logout.redirect.uris':'https://'+clientId+'.sever.net/'}}))}))
import {chmodSync} from "node:fs"
chmodSync(root+"/users",0o755)
for(const f of ["subjects","profiles"]) chmodSync(root+"/users/"+f+".json",0o644)
chmodSync(root+"/realm.json",0o644)
const openssl=(...args)=>execFileSync('openssl',args,{stdio:'ignore',cwd:root+'/tls'})
openssl('req','-x509','-newkey','rsa:3072','-nodes','-keyout','ca.key','-out','ca.crt','-days','60','-subj','/CN=Sever lab CA','-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign')
openssl('req','-newkey','rsa:2048','-nodes','-keyout','server.key','-out','server.csr','-subj','/CN=portal.sever.net')
save('tls/ext','subjectAltName=DNS:portal.sever.net,DNS:login.sever.net,DNS:office.sever.net\nextendedKeyUsage=serverAuth\n')
openssl('x509','-req','-in','server.csr','-CA','ca.crt','-CAkey','ca.key','-CAcreateserial','-out','server.crt','-days','45','-extfile','ext')
save('env',`ROOT_PASS=${secret()}
DB_PASS=${db}
KC_PASS=${kc}
GW_TOKEN=${gateway}
VPN_BIND=127.0.0.1
`)
