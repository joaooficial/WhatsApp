const encoder = new TextEncoder()
const json = (data,status=200,headers={}) => Response.json(data,{status,headers:{'Cache-Control':'no-store',...headers}})
const fail = (msg,status=400) => { throw json({error:msg},status) }
async function mac(secret,data){
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(data))),x=>x.toString(16).padStart(2,'0')).join('')
}
function same(a,b){
  if(!a||!b||a.length!==b.length)return false
  let diff=0
  for(let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i)
  return diff===0
}
const day=(date,offset=0)=>new Date(+date-10800000+offset*86400000).toISOString().slice(0,10)
const ready=e=>e.ALLOW_PAID_API==="yes"&&!!(e.WA_TOKEN&&e.PHONE_ID&&e.APP_SECRET&&e.VERIFY_TOKEN&&e.TEMPLATE&&e.GRAPH_VERSION)
const sql=(e,q,...params)=>e.DB.prepare(q).bind(...params)
const rows=async(...args)=>(await sql(...args).all()).results
let schema
async function init(e){
  if(schema)return
  await e.DB.batch([
    'CREATE TABLE IF NOT EXISTS clients(phone TEXT PRIMARY KEY,name TEXT,consent TEXT,blocked INTEGER DEFAULT 0)',
    "CREATE TABLE IF NOT EXISTS bills(id INTEGER PRIMARY KEY,phone TEXT REFERENCES clients(phone),amount INTEGER,due TEXT,link TEXT,status TEXT DEFAULT 'open', UNIQUE(phone,amount,due,link))",
    'CREATE INDEX IF NOT EXISTS pending ON bills(status,due)',
    'CREATE TABLE IF NOT EXISTS sends(bill INTEGER,day TEXT,state TEXT,mid TEXT UNIQUE,PRIMARY KEY(bill,day))',
    'CREATE TABLE IF NOT EXISTS inbox(mid TEXT PRIMARY KEY,phone TEXT,body TEXT,stamp INTEGER,done INTEGER DEFAULT 0)',
    'CREATE TABLE IF NOT EXISTS bridge(id INTEGER PRIMARY KEY,token TEXT,enabled INTEGER DEFAULT 0,seen INTEGER DEFAULT 0,account TEXT)',
    'CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,active INTEGER DEFAULT 0)',
    'INSERT OR IGNORE INTO settings(id) VALUES(1)'
  ].map(q=>e.DB.prepare(q)))
  schema=true
}
const active=async e=>ready(e)&&!!(await sql(e,'SELECT active FROM settings WHERE id=1').first()).active
async function send(e,to,data){
  try{
    const res=await fetch('https://graph.facebook.com/'+e.GRAPH_VERSION+'/'+e.PHONE_ID+'/messages',{
      method:'POST',headers:{Authorization:'Bearer '+e.WA_TOKEN,'Content-Type':'application/json'},
      body:JSON.stringify({messaging_product:'whatsapp',to,...data}),signal:AbortSignal.timeout(10000)
    })
    const body=await res.json()
    return res.ok&&body.messages?.[0]?.id ? ['Aceita',body.messages[0].id] : ['Erro '+(Number(body.error?.code)||res.status),null]
  }catch{return ['Verificar envio',null]}
}
export async function remind(e,now=new Date()){
  if(!ready(e))return
  await init(e)
  if(!await active(e))return
  const today=day(now)
  const queue=await rows(e,`SELECT b.*,c.name FROM bills b JOIN clients c USING(phone)
    WHERE status='open' AND consent IS NOT NULL AND blocked=0 AND due IN (?,?)
    AND NOT EXISTS(SELECT 1 FROM sends WHERE bill=b.id AND day=?) ORDER BY due,id LIMIT 10`,today,day(now,2),today)
  for(const b of queue){
    const claim=await sql(e,`INSERT OR IGNORE INTO sends(bill,day,state)
      SELECT id,?,'Processando' FROM bills JOIN clients USING(phone) WHERE id=? AND status='open'
      AND blocked=0 AND consent IS NOT NULL AND (SELECT active FROM settings WHERE id=1)=1`,today,b.id).run()
    if(!claim.meta.changes)continue
    const values=[b.name,(b.amount/100).toFixed(2).replace('.',','),b.due.split('-').reverse().join('/'),b.link]
    const [state,mid]=await send(e,b.phone,{type:'template',template:{name:e.TEMPLATE,language:{code:'pt_BR'},
      components:[{type:'body',parameters:values.map(text=>({type:'text',text}))}]}})
    await sql(e,'UPDATE sends SET state=?,mid=? WHERE bill=? AND day=?',state,mid,b.id,today).run()
  }
}
async function webhook(req,e,url){
  if(req.method==='GET'){
    const p=url.searchParams
    if(p.get('hub.mode')==='subscribe'&&same(e.VERIFY_TOKEN,p.get('hub.verify_token')))return new Response(p.get('hub.challenge'))
    fail('Token inválido',403)
  }
  const raw=await req.text()
  if(!e.APP_SECRET||!same('sha256='+await mac(e.APP_SECRET,raw),req.headers.get('X-Hub-Signature-256')))fail('Assinatura inválida',403)
  await init(e)
  for(const entry of JSON.parse(raw).entry||[])for(const {value:v} of entry.changes||[]){
    if(!e.PHONE_ID||v.metadata?.phone_number_id!==e.PHONE_ID)continue
    for(const s of v.statuses||[]){
      const label={delivered:'Entregue',read:'Lida',failed:'Falhou'}[s.status]
      if(label)await sql(e,"UPDATE sends SET state=? WHERE mid=? AND state!='Lida'",label,s.id).run()
    }
    for(const m of v.messages||[]){
      const phone=m.from, body=(m.text?.body||m.button?.text||'[Mídia]').trim().slice(0,1000)
      const cmd=body.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[.!?]+$/,'')
      const stop=/^(SAIR|PARAR|STOP|CANCELAR|REMOVER|NAO QUERO)/.test(cmd)
      const stamp=Number(m.timestamp)
      const [insert]=await e.DB.batch([
        sql(e,'INSERT OR IGNORE INTO inbox(mid,phone,body,stamp) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM clients WHERE phone=?)',m.id,phone,body,stamp,phone),
        ...(stop?[sql(e,'UPDATE clients SET blocked=1,consent=NULL WHERE phone=?',phone)]:[])
      ])
      if(!insert.meta.changes||!await active(e)||Date.now()/1000-stamp>86000)continue
      const c=await sql(e,'SELECT blocked FROM clients WHERE phone=?',phone).first()
      if(!c||c.blocked&&!stop)continue
      let answer='Mensagem recebida. Nossa equipe pode ajudar por aqui. Digite FATURA para consultar o próximo vencimento ou SAIR para parar os lembretes.'
      if(stop)answer='Lembretes desativados para este número.'
      else if(cmd==='FATURA'||cmd==='2 VIA'){
        const b=await sql(e,"SELECT link FROM bills WHERE phone=? AND status='open' AND due>=? ORDER BY due,id LIMIT 1",phone,day(new Date())).first()
        answer=b?'Sua próxima fatura está disponível em '+b.link:'Nenhuma fatura a vencer. Para falar com a equipe, digite ATENDENTE.'
      }else if(cmd.includes('PAGUEI')||cmd==='ATENDENTE'){
        await sql(e,"UPDATE bills SET status='paused' WHERE phone=? AND status='open'",phone).run()
        answer='Pausamos os lembretes para a equipe conferir sua solicitação.'
      }
      await send(e,phone,{type:'text',text:{body:answer}})
    }
  }
  return new Response('OK')
}
export async function connector(req,e,now=new Date()){
  const code=req.headers.get('Authorization')?.slice(7)
  if(!e.ADMIN_PASSWORD||e.ADMIN_PASSWORD.length<16||e.ALLOW_PAID_API==='yes'||!/^wa_[a-f0-9]{48}$/.test(code))fail('Indisponível',403)
  await init(e)
  const token=await mac(e.ADMIN_PASSWORD,code)
  const device=await sql(e,'SELECT * FROM bridge WHERE id=1').first()
  if(!same(token,device?.token))fail('Conector não autorizado',403)
  const d=await req.json()
  if(d.action==='check')return json({})
  if(!/^\d{8,15}$/.test(d.account)||device.account&&device.account!==d.account)fail('Número diferente',403)
  if(d.action==='poll'){
    const heartbeat=await sql(e,'UPDATE bridge SET seen=?,account=? WHERE token=? AND (account IS NULL OR account=?)',+now,d.account,token,d.account).run()
    if(!heartbeat.meta.changes)fail('Revogado',403)
    const hour=new Date(+now-10800000).getUTCHours()
    if(!device.enabled||hour<9||hour>=18)return json({enabled:!!device.enabled})
    const today=day(now),future=day(now,2)
    const job=await sql(e,`INSERT OR IGNORE INTO sends(bill,day,state,mid)
      SELECT b.id,?,'Verificar envio',? FROM bills b JOIN clients USING(phone)
      WHERE status='open' AND blocked=0 AND consent IS NOT NULL AND due IN (?,?)
      AND NOT EXISTS(SELECT 1 FROM sends WHERE bill=b.id AND day=?)
      AND EXISTS(SELECT 1 FROM bridge WHERE enabled=1 AND token=? AND account=?)
      ORDER BY due,id LIMIT 1 RETURNING bill,mid`,today,crypto.randomUUID(),today,future,today,token,d.account).first()
    if(!job)return json({enabled:true})
    const b=await sql(e,`SELECT phone,name,amount,due,link FROM bills JOIN clients USING(phone)
      WHERE id=? AND status='open' AND blocked=0 AND consent IS NOT NULL`,job.bill).first()
    if(!b)return json({enabled:true})
    return json({enabled:true,job:{mid:job.mid,phone:b.phone,text:'Olá, '+b.name+'! Sua fatura de R$ '+(b.amount/100).toFixed(2).replace('.',',')+' vence em '+b.due.split('-').reverse().join('/')+'. Link de pagamento: '+b.link+' Se já pagou, responda JÁ PAGUEI. Para parar os avisos, responda SAIR.'}})
  }
  if(d.action==='ack'){
    await sql(e,"UPDATE sends SET state=? WHERE mid=? AND state='Verificar envio'",d.ok===true?'Enviado pelo PC':'Verificar envio',String(d.mid)).run()
    return json({})
  }
  if(d.action==='command'&&device.account===d.account&&/^55\d{10,11}$/.test(d.phone)&&
    ['SAIR','PAGUEI','ATENDENTE','FATURA'].includes(d.command)&&typeof d.id==='string'&&d.id.length<=120){
    const stamp=Math.floor(+now/1000)
    if(!Number.isInteger(d.stamp)||d.stamp>stamp+120)return json({})
    const stop=d.command==='SAIR',pause=['PAGUEI','ATENDENTE'].includes(d.command)
    if(!stop&&(!device.enabled||stamp-d.stamp>86400))return json({})
    const id='pc:'+d.phone+':'+d.id
    const [result]=await e.DB.batch([
      sql(e,`INSERT OR IGNORE INTO inbox(mid,phone,body,stamp) SELECT ?,phone,?,? FROM clients
        WHERE phone=? AND blocked=0 AND consent IS NOT NULL`,id,d.command,d.stamp,d.phone),
      ...(stop?[sql(e,'UPDATE clients SET blocked=1,consent=NULL WHERE phone=?',d.phone)]:[]),
      ...(pause?[sql(e,"UPDATE bills SET status='paused' WHERE changes()>0 AND phone=? AND status='open'",d.phone)]:[])
    ])
    if(!result.meta.changes||!device.enabled||stamp-d.stamp>86400)return json({})
    if(stop)return json({reply:'Avisos cancelados.'})
    if(pause)return json({reply:'Lembretes pausados. Nossa equipe vai conferir sua solicitação.'})
    const b=await sql(e,"SELECT link FROM bills WHERE phone=? AND status='open' AND due>=? ORDER BY due,id LIMIT 1",d.phone,day(now)).first()
    return json({reply:b?'Sua próxima fatura: '+b.link:'Nenhuma fatura a vencer.'})
  }
  fail('Ação inválida')
}
async function handle(req,e){
  const url=new URL(req.url), path=url.pathname
  if(path==='/bridge'&&req.method==='POST')return connector(req,e)
  if(path==='/webhook')return webhook(req,e,url)
  if(!path.startsWith('/api/'))fail('Não encontrado',404)
  const post=req.method==='POST'
  if(post&&(req.headers.get('Origin')!==url.origin||req.headers.get('Content-Type')!=='application/json'))fail('Origem inválida',403)
  if(!e.ADMIN_PASSWORD||e.ADMIN_PASSWORD.length<16)fail('Configure ADMIN_PASSWORD com pelo menos 16 caracteres na Cloudflare.',503)
  const data=post?await req.json():{}
  const cookie='; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age='
  if(post&&path==='/api/login'){
    if(typeof data.password!=='string'||!same(await mac(e.ADMIN_PASSWORD,data.password),await mac(e.ADMIN_PASSWORD,e.ADMIN_PASSWORD)))fail('Senha incorreta',401)
    const exp=String(Date.now()+28800000)
    return json({},200,{'Set-Cookie':'__Host-session='+exp+'.'+await mac(e.ADMIN_PASSWORD,'session'+exp)+cookie+'28800'})
  }
  if(post&&path==='/api/logout')return json({},200,{'Set-Cookie':'__Host-session='+cookie+'0'})
  const [,exp,sig]=req.headers.get('Cookie')?.match(/(?:^|; )__Host-session=(\d+)\.([a-f0-9]+)/)||[]
  if(!(Number(exp)>Date.now())||!same(sig,await mac(e.ADMIN_PASSWORD,'session'+exp)))fail('Entre novamente',401)
  await init(e)
  if(path==='/api/dashboard'){
    return json({bridge:await sql(e,"SELECT enabled,seen,account FROM bridge WHERE id=1").first(),today:day(new Date()),upcoming:day(new Date(),2),manual:e.ALLOW_PAID_API!=="yes",ready:ready(e),active:await active(e),
      bills:await rows(e,`SELECT b.*,name,blocked,(SELECT day||' · '||state FROM sends WHERE bill=b.id ORDER BY day DESC LIMIT 1) AS last FROM bills b JOIN clients USING(phone) ORDER BY due,id`),
      inbox:await rows(e,'SELECT i.*,name FROM inbox i JOIN clients USING(phone) ORDER BY done,stamp DESC LIMIT 100')})
  }
  if(!post)fail('Método inválido',405)
  if(path==='/api/pair'){
    if(e.ALLOW_PAID_API==='yes'||typeof data.code!=='string'||!/^wa_[a-f0-9]{48}$/.test(data.code))fail('Código inválido.')
    await sql(e,'INSERT OR REPLACE INTO bridge(id,token) VALUES(1,?)',await mac(e.ADMIN_PASSWORD,data.code)).run()
  }else if(path==='/api/revoke'){
    await sql(e,'DELETE FROM bridge').run()
  }else if(path==='/api/enable'){
    const changed=await sql(e,'UPDATE bridge SET enabled=? WHERE id=1 AND (?=0 OR (seen>? AND account=?))',data.on?1:0,data.on?1:0,Date.now()-90000,String(data.account)).run()
    if(!changed.meta.changes)fail('Confira o número e a conexão.')
  }else if(path==='/api/manual'){
    const now=new Date()
    if(data.day!==day(now))fail('Atualize a lista de hoje.')
    const marked=await sql(e,`INSERT OR IGNORE INTO sends(bill,day,state)
      SELECT id,?,'Envio manual' FROM bills JOIN clients USING(phone)
      WHERE id=? AND status='open' AND blocked=0 AND consent IS NOT NULL AND due IN (?,?)`,
      data.day,data.id,data.day,day(now,2)).run()
    if(!marked.meta.changes)fail('Lembrete já registrado ou indisponível.')
  }else if(path==='/api/block'){
    await sql(e,'UPDATE clients SET blocked=1,consent=NULL WHERE phone=?',data.phone).run()
  }else if(path==='/api/bill'){
    const name=String(data.name||'').trim(),due=String(data.due),amount=data.amount
    let phone=String(data.phone||'').replace(/\D/g,'')
    if(phone.length<=11)phone='55'+phone
    if(!/^55[1-9]\d9?\d{8}$/.test(phone)||!name||name.length>80||/[\r\n\t]/.test(name)||data.consent!==true)fail('Confira o nome, WhatsApp com DDD e autorização.')
    if(!Number.isSafeInteger(amount)||amount<1||amount>999999999||!/^\d{4}-\d\d-\d\d$/.test(due)||!Number.isFinite(Date.parse(due))||new Date(due).toISOString().slice(0,10)!==due)fail('Valor ou vencimento inválido.')
    if(!URL.canParse(data.link)||new URL(data.link).protocol!=='https:'||data.link.length>500||/\s/.test(data.link))fail('Use um link HTTPS válido.')
    const c=await sql(e,'SELECT * FROM clients WHERE phone=?',phone).first()
    if(c?.blocked)fail('Esse número cancelou os lembretes.')
    if(c&&c.name!==name)fail('Número já cadastrado para '+c.name)
    const [,result]=await e.DB.batch([
      sql(e,'INSERT OR IGNORE INTO clients(phone,name,consent) VALUES(?,?,?)',phone,name,new Date().toISOString()),
      sql(e,'INSERT OR IGNORE INTO bills(phone,amount,due,link) SELECT phone,?,?,? FROM clients WHERE phone=? AND blocked=0 AND name=?',amount,due,data.link,phone,name)])
    if(!result.meta.changes)fail('Fatura duplicada ou contato indisponível.')
  }else if(path==='/api/status'&&['open','paid','paused','cancelled'].includes(data.status)){
    await sql(e,'UPDATE bills SET status=? WHERE id=?',data.status,data.id).run()
  }else if(path==='/api/done')await sql(e,'UPDATE inbox SET done=1 WHERE mid=?',data.mid).run()
  else if(path==='/api/toggle'){
    if(data.active&&!ready(e))fail('Integração incompleta.')
    await sql(e,'UPDATE settings SET active=? WHERE id=1',data.active===true?1:0).run()
  }else fail('Ação inválida')
  return json({})
}
export default {
  async fetch(req,e){
    try{return await handle(req,e)}catch(err){return err instanceof Response?err:json({error:'Falha ao processar solicitação.'},500)}
  },
  scheduled(event,e,ctx){ctx.waitUntil(remind(e))}
}
