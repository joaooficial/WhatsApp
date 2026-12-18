import assert from 'node:assert/strict'
import {useSqliteAuthState} from '@whiskeysockets/baileys'
import {command,phoneOf} from './bot.mjs'
import {env} from '../test.mjs'
import worker,{connector} from '../worker.mjs'
const auth=await useSqliteAuthState({dbPath:':memory:',driver:'node:sqlite'})
await auth.saveCreds()
auth.close()
assert.equal(command('Já paguei!'),'PAGUEI')
assert.equal(command('sair agora'),'SAIR')
assert.equal(command('Olá'),undefined)
const account='5511999999999'
assert.equal(phoneOf({remoteJid:'12@lid',remoteJidAlt:account+'@s.whatsapp.net'}),account)
assert.equal(phoneOf({remoteJid:'12@g.us'}),undefined)
assert.equal(phoneOf({remoteJid:account+'@s.whatsapp.net',fromMe:true}),undefined)
let cookie=''
const api=(path,data)=>worker.fetch(new Request('https://local/api/'+path,{method:'POST',headers:{cookie,Origin:'https://local','Content-Type':'application/json'},body:JSON.stringify(data)}),env)
cookie=(await api('login',{password:env.ADMIN_PASSWORD})).headers.get('set-cookie').split(';')[0]
const code='wa_'+'a'.repeat(48)
const now=new Date()
now.setUTCHours(15,0,0,0)
const due=now.toISOString().slice(0,10)
const req=(action,data={})=>new Request('https://local/bridge',{method:'POST',headers:{Authorization:'Bearer '+code},body:JSON.stringify({action,account,...data})})
const call=async(action,data,time=now)=>(await connector(req(action,data),env,time)).json()
assert.equal((await worker.fetch(req('check'),env)).status,403)
assert.equal((await api('pair',{code})).status,200)
assert.equal((await api('bill',{phone:account,name:'Cliente',due,amount:5000,link:'https://example.org',consent:true})).status,200)
assert.equal((await call('poll',{},new Date())).enabled,false)
assert.equal((await api('enable',{on:true,account})).status,200)
assert.equal((await call('poll',{},new Date(due+'T22:00Z'))).job,undefined)
const jobs=(await Promise.all([call('poll'),call('poll')])).filter(j=>j.job)
assert.equal(jobs.length,1)
assert.equal(jobs[0].job.phone,account)
await call('ack',{mid:jobs[0].job.mid,ok:true})
const cmd=command=>call('command',{command,id:command,phone:account,stamp:+now/1000})
assert.match((await cmd('FATURA')).reply,/example.org/)
assert.match((await cmd('PAGUEI')).reply,/pausados/)
assert.equal((await cmd('PAGUEI')).reply,undefined)
assert.match((await cmd('SAIR')).reply,/cancelados/)
assert.equal((await cmd('ATENDENTE')).reply,undefined)
await api('revoke',{})
assert.equal((await worker.fetch(req('poll'),env)).status,403)
console.log('OK · conector, sessão SQLite, fila, comandos e revogação')
