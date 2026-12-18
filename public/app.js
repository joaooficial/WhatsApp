const $=q=>document.querySelector(q)
let state,tab=0,timer
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const money=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const date=s=>s.split('-').reverse().join('/')
const labels={open:'Em aberto',paid:'Paga',paused:'Pausada',cancelled:'Cancelada'}
const status=b=>b.status==='open'&&b.due<=state.today?(b.due===state.today?'Vence hoje':'Vencida'):labels[b.status]
function notice(msg){
 if($('dialog').open){$('#bill p').textContent=msg;return}
 $('#notice').textContent=msg;$('#notice').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('#notice').hidden=true,5500)
}
async function api(path,data){
 const res=await fetch('/api/'+path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})
 const result=await res.json()
 if(res.status===401||res.status===503){$('main').hidden=true;$('#login').hidden=false;$('#logout').hidden=true;$('dialog').close()}
 if(!res.ok)throw Error(result.error)
 return result
}
function run(fn){Promise.resolve().then(fn).catch(err=>notice(err.message))}
async function refresh(){
 state=await api('dashboard')
 $('#login').hidden=true;$('main').hidden=false;$('#logout').hidden=false
 $('#today').textContent='VISÃO GERAL  /  '+date(state.today)
 $('#tag').textContent=state.active?'● Automação ativa':'Automação desligada'
 $('#metrics').innerHTML=[['A receber',b=>['paused','open'].includes(b.status)],['Vencido',b=>['paused','open'].includes(b.status)&&b.due<state.today],['Recebido',b=>b.status==='paid']].map(([title,test])=>{
 const arr=state.bills.filter(test)
 return '<div class="card">'+title+'<b>'+money(arr.reduce((n,b)=>n+b.amount,0))+'</b><span>'+arr.length+' fatura'+(arr.length===1?'':'s')+'</span></div>'
 }).join('')
 $('#config').textContent=state.ready?'Credenciais cadastradas. Confira o webhook e a aprovação do modelo na Meta antes de ativar.':'Configure os segredos da Meta na Cloudflare para liberar os envios.'
 $('#toggle').disabled=!state.ready;$('#toggle').textContent=state.active?'Desligar automação':'Ativar automação'
 $('#messages').innerHTML=state.inbox.map((m,i)=>'<div><b>'+esc(m.name)+'</b> · '+esc(m.phone)+' · '+new Date(m.stamp*1000).toLocaleString('pt-BR')+'<p>'+esc(m.body)+'</p>'+(m.done?'Concluída':'<button data-index="'+i+'">Concluir</button>')+'</div>').join('')||'<p class="empty">Nenhuma mensagem recebida.</p>'
 document.querySelectorAll('nav button')[1].textContent='Mensagens ('+state.inbox.filter(m=>!m.done).length+')'
 list();show(tab)
}
function list(){
 const q=$('#search').value.toLowerCase(),filter=$('#filter').value
 $('#list').innerHTML=state.bills.filter(b=>(b.name+' '+b.phone).toLowerCase().includes(q)&&(!filter||status(b)===filter)).map(b=>
 '<div class="row"><div><b>'+esc(b.name)+'</b><span class="sub">+'+esc(b.phone)+(b.blocked?' · Bloqueado':'')+'</span></div><div>'+money(b.amount)+'<a class="sub" target="_blank" rel="noreferrer" href="'+esc(b.link)+'">Abrir fatura ↗</a></div><div>'+date(b.due)+'<span class="sub">Vencimento</span></div><div><span class="pill '+(status(b)==='Vencida'?'late':b.status)+'">'+status(b)+'</span><span class="sub">'+esc(b.last||'Sem envio')+'</span></div><select aria-label="Mudar situação" data-id="'+b.id+'">'+Object.entries(labels).map(([k,v])=>'<option value="'+k+'" '+(k===b.status?'selected':'')+'>'+v+'</option>').join('')+'</select></div>'
 ).join('')||'<p class="empty">'+(state.bills.length?'Nenhuma fatura encontrada.':'Cadastre sua primeira fatura para acompanhar os recebimentos.')+'</p>'
}
function show(i){
 tab=i
 document.querySelectorAll('article').forEach((a,j)=>a.hidden=i!==j)
 document.querySelectorAll('nav button').forEach((b,j)=>b.classList.toggle('on',i===j))
}
document.querySelectorAll('nav button').forEach((b,i)=>b.onclick=()=>show(i))
$('#search').oninput=$('#filter').onchange=list
$('#login').onsubmit=ev=>{ev.preventDefault();run(async()=>{await api('login',{password:$('#login').password.value});$('#login').reset();$('#notice').hidden=true;await refresh()})}
$('#logout').onclick=()=>run(async()=>{await api('logout',{});location.reload()})
$('#refresh').onclick=()=>run(refresh)
$('#new').onclick=()=>{$('#bill p').textContent='';$('dialog').showModal()}
$('#close').onclick=()=>$('dialog').close()
$('#bill').onsubmit=ev=>{ev.preventDefault();run(async()=>{
 const d=Object.fromEntries(new FormData($('#bill')))
 await api('bill',{...d,amount:Math.round(Number(d.amount.replace(',','.'))*100),consent:d.consent==='on'})
 $('dialog').close();$('#bill').reset();$('#search').value=$('#filter').value='';tab=0;await refresh();notice('Fatura cadastrada')
})}
$('#list').onchange=({target:t})=>run(async()=>{
 try{if(confirm('Alterar a fatura para “'+labels[t.value]+'”?'))await api('status',{id:Number(t.dataset.id),status:t.value})}finally{list();await refresh()}
})
$('#messages').onclick=({target:t})=>{if(t.dataset.index)run(async()=>{await api('done',{mid:state.inbox[t.dataset.index].mid});await refresh()})}
$('#toggle').onclick=()=>run(async()=>{if(state.active||confirm('Ativar mensagens reais para os clientes autorizados?')){await api('toggle',{active:!state.active});await refresh()}})
run(async()=>{try{await refresh()}catch(e){if(e.message!=='Entre novamente')throw e}})
