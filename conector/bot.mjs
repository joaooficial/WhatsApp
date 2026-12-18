import {makeWASocket,useSqliteAuthState,jidDecode,normalizeMessageContent,DisconnectReason} from '@whiskeysockets/baileys'
import qr from 'qrcode-terminal'
import {randomBytes} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'

const url='https://whatsapp.joaobatistabragajunior234.workers.dev/bridge'
export function command(text){
  const value=text.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[.!?]+$/,'')
  if(/^(SAIR|PARAR|STOP|CANCELAR|REMOVER|NAO QUERO)\b/.test(value))return 'SAIR'
  if(/^(JA )?PAGUEI$/.test(value))return 'PAGUEI'
  if(['FATURA','ATENDENTE'].includes(value))return value
}
export function phoneOf(key){
  if(key.fromMe||!/@(lid|s\.whatsapp\.net)$/.test(key.remoteJid))return
  const jid=key.remoteJid.endsWith('@lid')?key.remoteJidAlt:key.remoteJid
  if(jid?.endsWith('@s.whatsapp.net'))return jidDecode(jid)?.user
}
async function start(){
  process.umask(0o077)
  const dir=join(process.env.LOCALAPPDATA||homedir(),'.fatura-whatsapp')
  mkdirSync(dir,{recursive:true,mode:0o700})
  const file=join(dir,'vinculo')
  if(!existsSync(file)||process.argv.includes('--novo'))writeFileSync(file,'wa_'+randomBytes(24).toString('hex'),{mode:0o600})
  const code=readFileSync(file,'utf8').trim()
  let account
  async function call(action,params={}){
    const r=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+code},body:JSON.stringify({action,account,...params})})
    if(!r.ok)throw Object.assign(Error('Falha de conexão'),{status:r.status})
    return r.json()
  }
  let waiting=false
  for(;;){
    try{await call('check');break}catch(err){
      if(err.status===403&&!waiting){
        console.log('No painel, abra Conector e cole este código privado. Não compartilhe.\n'+code)
        waiting=true
      }else if(err.status!==403)console.log('Painel indisponível. Tentando novamente…')
      await sleep(8000)
    }
  }
  console.clear()
  const auth=await useSqliteAuthState({dbPath:join(dir,'session.sqlite'),driver:'node:sqlite'})
  let current,serial=Promise.resolve(),last
  const pending=[]
  async function flush(sock){
    while(pending.length&&current===sock){
      const item=pending[0]
      const {reply}=await call('command',item)
      pending.shift()
      if(reply&&current===sock)await sock.sendMessage(item.phone+'@s.whatsapp.net',{text:reply,linkPreview:null})
    }
  }
  function queue(fn){
    serial=serial.then(fn).catch(err=>{
      if(err.status===403){console.log('Conector revogado ou número alterado.');process.exit(1)}
      console.log('Falha de conexão. Confira o painel e o WhatsApp.')
    })
  }
  async function poll(sock){
    while(current===sock){
      queue(async()=>{
        if(current!==sock)return
        await flush(sock)
        const {job,enabled}=await call('poll')
        if(last!==enabled){console.log(enabled?'Automação ativa':'Pausado. Confira o número e ative no painel.');last=enabled}
        if(!job||current!==sock)return
        let ok=false
        try{
          const [record]=await sock.onWhatsApp(job.phone+'@s.whatsapp.net')||[]
          if(record?.exists&&jidDecode(record.jid)?.user===job.phone&&current===sock){
            ok=!!(await sock.sendMessage(record.jid,{text:job.text,linkPreview:null}))?.key?.id
          }
        }finally{await call('ack',{mid:job.mid,ok})}
      })
      await serial
      await sleep(30000)
    }
  }
  function connect(){
    const sock=makeWASocket({auth:auth.state,markOnlineOnConnect:false,syncFullHistory:false,
      shouldSyncHistoryMessage:()=>false,shouldIgnoreJid:jid=>jid.endsWith('@g.us')||jid.endsWith('@broadcast')})
    sock.ev.on('creds.update',auth.saveCreds)
    sock.ev.on('connection.update',({connection,qr:payload,lastDisconnect})=>{
      if(payload){console.clear();console.log('WhatsApp > Aparelhos conectados > Conectar aparelho. Nunca compartilhe o QR.');qr.generate(payload,{small:true})}
      if(connection==='open'){
        console.clear()
        current=sock;account=jidDecode(sock.user.id).user;last=null
        console.log('WhatsApp conectado. Mantenha esta janela aberta.')
        poll(sock)
      }
      if(connection==='close'){
        current=null
        const status=lastDisconnect?.error?.output?.statusCode
        if([DisconnectReason.loggedOut,DisconnectReason.connectionReplaced,DisconnectReason.badSession,DisconnectReason.forbidden].includes(status)){
          console.log('Sessão encerrada. Confira Aparelhos conectados no celular e o guia no GitHub.')
          process.exit(1)
        }
        setTimeout(connect,status===DisconnectReason.restartRequired?1000:10000)
      }
    })
    sock.ev.on('messages.upsert',({messages,type})=>{
      if(type!=='notify')return
      for(const m of messages){
        const phone=phoneOf(m.key)
        if(!/^55\d{10,11}$/.test(phone)||!m.key.id)continue
        const body=normalizeMessageContent(m.message)
        const cmd=command(body?.conversation||body?.extendedTextMessage?.text||'')
        if(!cmd)continue
        pending.push({phone,id:m.key.id,stamp:Number(m.messageTimestamp),command:cmd})
        queue(()=>flush(sock))
      }
    })
  }
  connect()
}
if(import.meta.main)start().catch(()=>{console.error('Falha ao iniciar. Use Node 24 atualizado e confira a pasta da sessão.');process.exitCode=1})
