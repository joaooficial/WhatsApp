import { DatabaseSync } from 'node:sqlite'
import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import worker,{remind} from './worker.mjs'
const db=new DatabaseSync(':memory:')
export const env={ADMIN_PASSWORD:'senha-de-teste-local',WA_TOKEN:'test',PHONE_ID:'1',APP_SECRET:'secret',VERIFY_TOKEN:'verify',TEMPLATE:'lembrete_fatura',GRAPH_VERSION:'v25.0',
 DB:{batch:async items=>items.map(x=>x.run()), prepare(q){
 const stmt=()=>db.prepare(q)
 let args=[]
 return {bind(...a){args=a;return this},run:()=>({meta:stmt().run(...args)}),first:()=>stmt().get(...args),all:()=>({results:stmt().all(...args)})}
 }}}
if(import.meta.main){
 let cookie=''
 const api=(path,data)=>worker.fetch(new Request('https://local/api/'+path,{method:data?'POST':'GET',headers:{cookie,Origin:'https://local','Content-Type':'application/json'},body:JSON.stringify(data)}),env)
 assert.equal((await api('dashboard')).status,401)
 cookie=(await api('login',{password:env.ADMIN_PASSWORD})).headers.get('set-cookie').split(';')[0]
 const bill={name:'Teste',phone:'11999999999',amount:12345,link:'https://example.org/teste',due:'2026-12-20',consent:true}
 assert.equal((await api('bill',{...bill,consent:false})).status,400)
 assert.equal((await api('bill',bill)).status,200)
 assert.equal((await api('bill',bill)).status,400)
 const sends=[]
 global.fetch=async(url,opts)=>{sends.push(JSON.parse(opts.body));return Response.json({messages:[{id:String(sends.length)}]})}
 const cron=(d=18)=>remind(env,new Date('2026-12-'+d+'T15:00:00Z'))
 await cron();assert.equal(sends.length,0)
 assert.equal((await api('toggle',{active:true})).status,400)
 const today=(await (await api('dashboard')).json()).today
 await api('bill',{...bill,phone:'21988888888',due:today})
 const marker={id:2,day:today}
 assert.equal((await api('manual',marker)).status,200)
 assert.equal((await api('manual',marker)).status,400)
 await api('block',{phone:'5521988888888'})
 assert.equal(db.prepare('SELECT blocked FROM clients WHERE phone=?').get('5521988888888').blocked,1)
 db.exec('DELETE FROM sends; DELETE FROM bills WHERE id=2')
 env.ALLOW_PAID_API='yes'
 await api('toggle',{active:true})
 await Promise.all([cron(),cron()]);assert.equal(sends.length,1)
 assert.equal(sends[0].template.components[0].parameters[1].text,'123,45')
 await cron(19);assert.equal(sends.length,1)
 await cron(20);await cron(21);assert.equal(sends.length,2)
 const hook=(text,secret='secret')=>{
 const body=JSON.stringify({entry:[{changes:[{value:{metadata:{phone_number_id:'1'},messages:[{id:text,from:'55'+bill.phone,text:{body:text},timestamp:Math.floor(Date.now()/1000)}]}}]}]})
 return worker.fetch(new Request('https://local/webhook',{method:'POST',body,headers:{'X-Hub-Signature-256':'sha256='+createHmac('sha256',secret).update(body).digest('hex')}}),env)}
 assert.equal((await hook('SAIR','bad')).status,403)
 await hook('Já paguei');await hook('Já paguei')
 assert.equal(sends.length,3)
 const dash=async()=> (await api('dashboard')).json()
 assert.equal((await dash()).bills[0].status,'paused')
 await api('status',{id:1,status:'paid'})
 await api('bill',{...bill,due:'2026-12-22'})
 await hook('SAIR');await cron(22)
 assert.equal(sends.length,4)
 assert.equal((await dash()).bills[1].blocked,1)
 assert.equal((await api('bill',{...bill,amount:11})).status,400)
 console.log('OK')
}
