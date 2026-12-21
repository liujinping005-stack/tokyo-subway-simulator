import {$,all,badge,escape,icon,toast} from './ui.ts'
import {modal} from './dialogs.ts'
import {tr,stationName,lineName} from './i18n.ts'
import {lines,type Network} from './lines.ts'

export type Submit={line:string;stop:number;dir:1|-1;score:number;error:number}
export type Placed={name:string;best:number;improved:boolean;rank:number;total:number;avg:number;stops:number;assignment?:{done:number;total:number;complete:boolean;leg:number|null;pass:number}}
export type Assignment={day:string;pass:number;legs:{from:number;to:number;dir:1|-1}[];done:number[];complete:boolean}
type Row={name:string;avg:number;stops:number;best:number;ranked:boolean;assignment:boolean}
type Detail={name:string;avg:number;stops:number;min:number;assignment?:Assignment;today:{seconds:number;windows:{from:number;to:number}[]}|null;scores:{line:string;stop:number;dir:number;score:number;error:number;at:number}[]}

const NAME='ts:player',TOKEN='ts:token',SKIP='ts:skip-login'
const read=(k:string,s:Storage=localStorage)=>{try{return s.getItem(k)}catch{return null}}
const write=(k:string,v:string|null,s:Storage=localStorage)=>{try{v===null?s.removeItem(k):s.setItem(k,v)}catch{}}
export const cleanName=(value:string)=>
  [...value.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>]/g,'').replace(/\s+/g,' ').trim()].slice(0,12).join('')

/** The signed-in player, or null. */
export const playerName=():string|null=>read(TOKEN)?read(NAME)||null:null
export const signedIn=()=>playerName()!==null
/** True once the person chose to play without an account in this browser session. */
export const skippedLogin=()=>read(SKIP,sessionStorage)==='1'
const forget=()=>{write(NAME,null);write(TOKEN,null)}

async function call<T>(url:string,init?:RequestInit):Promise<{status:number;data:T|null}>{
  try{
    const res=await fetch(url,{...init,cache:'no-store',signal:AbortSignal.timeout(8000)})
    let data:T|null=null
    try{data=await res.json() as T}catch{}
    return {status:res.status,data}
  }catch{return {status:0,data:null}}
}
const auth=():Record<string,string>=>{const t=read(TOKEN);return t?{Authorization:'Bearer '+t}:{}}

export async function submitScore(entry:Submit):Promise<Placed|null>{
  if(!signedIn())return null
  const res=await call<Placed>('/api/scores',{method:'POST',headers:{'Content-Type':'application/json',...auth()},body:JSON.stringify(entry)})
  if(res.status===401)forget()
  return res.status===200?res.data:null
}
const fetchDaily=(name:string|null)=>call<Assignment>('/api/daily'+(name?'?player='+encodeURIComponent(name):''))
const fetchBoard=(line='')=>call<{players:Row[];min:number}>('/api/scores?limit=100'+(line?'&line='+encodeURIComponent(line):''))
const midnight=()=>Math.floor(new Date().setHours(0,0,0,0)/1000)
const fetchPlayer=(name:string)=>call<Detail>('/api/scores?player='+encodeURIComponent(name)+'&since='+midnight())

/** While signed in and actually playing, tell the server every 20 seconds so it can add up today's play time. */
export function trackPlayTime(playing:()=>boolean){
  let was=false,last=0
  setInterval(()=>{
    const on=signedIn()&&!document.hidden&&playing()
    const t=Date.now()
    if(on&&(!was||t-last>=20000)){
      last=t
      void fetch('/api/play',{method:'POST',headers:auth(),keepalive:true}).then(r=>{if(r.status===401)forget()},()=>{})
    }
    was=on
  },4000)
}

type Entered={ok:true;name:string;created:boolean}|{ok:false;error:string;retry?:number;left?:number}
export async function signIn(name:string,password:string):Promise<Entered>{
  const res=await call<{name:string;token:string;created:boolean;error?:string;retry?:number;left?:number}>('/api/account',
    {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,password})})
  const d=res.data
  if(res.status===200&&d?.token){write(NAME,d.name);write(TOKEN,d.token);write(SKIP,null,sessionStorage);return {ok:true,name:d.name,created:d.created}}
  return {ok:false,error:res.status===0?'offline':res.status===503?'unavailable':d?.error??'unavailable',retry:d?.retry,left:d?.left}
}
export async function signOut(){
  const headers=auth()
  forget()
  await call('/api/account',{method:'DELETE',headers})
}

/** Rename the signed-in account. Scores, play time and the assignment move with it. */
export async function renameAccount(name:string):Promise<{ok:true;name:string}|{ok:false;error:string}>{
  const res=await call<{name?:string;error?:string}>('/api/account',{method:'PATCH',headers:{'Content-Type':'application/json',...auth()},body:JSON.stringify({name})})
  if(res.status===200&&res.data?.name){write(NAME,res.data.name);return {ok:true,name:res.data.name}}
  if(res.status===401)forget()
  return {ok:false,error:res.status===0?'offline':res.data?.error??'unavailable'}
}
const renameError=(e:string)=>
  e==='taken'?tr('その名前はすでに使われています','That name is already taken')
  :e==='reserved'?tr('その名前は使えません','That name can’t be used')
  :e==='name'?tr('名前を入力してください','Enter a name')
  :e==='login_required'?tr('ログインし直してください','Please sign in again')
  :e==='offline'?tr('通信できません。ネットワークを確認してください','No connection. Check your network')
  :tr('ランキングサーバーに接続できません','The leaderboard server is not available')

export function renameDialog(done:()=>void=()=>{}){
  modal(tr('名前を変更','Change your name'),`<form class="rank-form" id="rename-form">
    <p>${tr('好きな名前に変えられます。これまでの成績・遊んだ時間・今日の課題もそのまま引き継がれます。パスワード（生年月日）は変わりません。','Pick any name you like. Your scores, play time and today’s assignment come with you. Your password stays the same.')}</p>
    <label>${tr('新しい名前（12文字まで）','New name (up to 12 characters)')}
      <input id="rename-name" maxlength="24" spellcheck="false" autocomplete="off"></label>
    <p class="rank-error" id="rename-error" role="alert" hidden></p>
    <button class="btn amber" type="submit">${icon('Gauge',18,2.1)}${tr('変更する','Change name')}</button>
  </form>`,'',false)
  const form=$<HTMLFormElement>('#rename-form'),input=$<HTMLInputElement>('#rename-name'),error=$('#rename-error')
  input.value=playerName()??''
  input.focus({preventScroll:true});input.select()
  let busy=false
  form.addEventListener('submit',async e=>{
    e.preventDefault()
    if(busy)return
    const n=cleanName(input.value)
    if(!n){input.focus();return}
    busy=true;$('button[type=submit]',form).setAttribute('disabled','')
    const r=await renameAccount(n)
    busy=false;$('button[type=submit]',form)?.removeAttribute('disabled')
    if(!$('#rename-error'))return
    if(!r.ok){error.textContent=renameError(r.error);error.hidden=false;return}
    $<HTMLDialogElement>('#modal').close()
    toast(tr(`名前を「${r.name}」に変えました`,`Your name is now “${r.name}”`),2600)
    done()
  })
}

const minutes=(s:number)=>Math.max(1,Math.ceil(s/60))
const errorText=(r:Extract<Entered,{ok:false}>)=>
  r.error==='wrong'?tr(`生年月日が違います（あと${r.left}回でロック）`,`Wrong number (${r.left} tries left before a lock)`)
  :r.error==='locked'?tr(`間違いが続いたため、約${minutes(r.retry??900)}分ロックされています`,`Too many wrong tries. Locked for about ${minutes(r.retry??900)} min`)
  :r.error==='name'?tr('名前を入力してください','Enter a name')
  :r.error==='password'?tr('生年月日を8桁の数字で入力してください（例：19900131）','Enter your birthday as 8 digits (e.g. 19900131)')
  :r.error==='offline'?tr('通信できません。ネットワークを確認してください','No connection. Check your network')
  :tr('ランキングサーバーに接続できません','The leaderboard server is not available')

/**
 * Name and birthday in one form: an unknown name becomes a new account.
 * `done` runs inside the submit/skip click so audio can still unlock.
 */
export function loginDialog(done:(name:string|null)=>void=()=>{}){
  modal(tr('ログイン / 新規登録','Sign in / Create account'),`<form class="rank-form" id="login-form">
    <p>${tr('名前と生年月日を入力するだけ。初めての名前なら、そのままアカウントが作られます。','Just enter a name and your birthday. A name that is new creates an account right away.')}</p>
    <label>${tr('名前（12文字まで）','Name (up to 12 characters)')}
      <input id="login-name" name="username" maxlength="24" autocomplete="username" spellcheck="false" placeholder="${tr('ニックネーム','Nickname')}"></label>
    <label>${tr('生年月日（8桁・パスワード）','Birthday (8 digits, your password)')}
      <input id="login-pass" name="password" type="password" inputmode="numeric" maxlength="8" autocomplete="current-password" placeholder="19900131"></label>
    <p class="rank-error" id="login-error" role="alert" hidden></p>
    <button class="btn amber" type="submit">${icon('Gauge',18,2.1)}${tr('ログイン / 新規登録','Sign in / Create account')}</button>
    <button class="btn light" type="button" data-skip>${tr('ログインせずに遊ぶ','Play without signing in')}</button>
    <small>${tr('名前はランキングに公開されます。生年月日は他の人に推測されやすいので、本当の誕生日でなくても、覚えやすい8桁の数字で構いません。同じ名前には同じ数字でしか入れません。','Names appear on the leaderboard. Birthdays are easy to guess, so any 8 digits you can remember work too. The same name always needs the same number.')}</small>
  </form>`,'',false)
  const form=$<HTMLFormElement>('#login-form'),name=$<HTMLInputElement>('#login-name'),pass=$<HTMLInputElement>('#login-pass')
  const error=$('#login-error')
  name.value=read(NAME)??''
  ;(name.value?pass:name).focus({preventScroll:true})
  pass.addEventListener('input',()=>{pass.value=pass.value.replace(/\D/g,'')})
  const close=()=>$<HTMLDialogElement>('#modal').close()
  let busy=false
  form.addEventListener('submit',async e=>{
    e.preventDefault()
    if(busy)return
    const n=cleanName(name.value)
    if(!n){name.focus();return}
    busy=true;$('button[type=submit]',form).setAttribute('disabled','')
    const r=await signIn(n,pass.value)
    busy=false;$('button[type=submit]',form)?.removeAttribute('disabled')
    if(!$('#login-error'))return
    if(!r.ok){error.textContent=errorText(r);error.hidden=false;return}
    close()
    toast(r.created?tr(`アカウント「${r.name}」を作りました`,`Account “${r.name}” created`):tr(`${r.name} としてログインしました`,`Signed in as ${r.name}`),2600)
    done(r.name)
  })
  $('[data-skip]',form).addEventListener('click',()=>{write(SKIP,'1',sessionStorage);close();done(null)})
}

const clock=(s:number)=>new Date(s*1000).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false})
const span=(s:number)=>{const m=Math.round(s/60);return m<1?tr('1分未満','< 1 min'):m<60?tr(m+'分',m+' min'):tr(Math.floor(m/60)+'時間'+(m%60?m%60+'分':''),Math.floor(m/60)+' h'+(m%60?' '+m%60+' min':''))}
const day=(s:number)=>{const d=new Date(s*1000);return (d.getMonth()+1)+'/'+d.getDate()}
const points=(n:number)=>`${n}<small>${tr('点','pts')}</small>`

const legText=(net:Network,l:{from:number;to:number;dir:1|-1})=>{
  const stops=net.C?.stops
  if(!stops?.[l.from]||!stops[l.to])return ''
  const toward=stops[l.dir===1?stops.length-1:0]
  return {from:stationName(stops[l.from]),to:stationName(stops[l.to]),toward:stationName(toward)}
}
/** Today's assignment: a few Chiyoda Line legs, ticked off as the signed-in player drives them. */
async function dailyBlock(net:Network,box:HTMLElement){
  const res=await fetchDaily(playerName())
  const a=res.data
  if(!box.isConnected)return
  if(!a||!a.legs?.length||!net.C){box.hidden=true;return}
  const mine=playerName()!==null,done=new Set(a.done)
  box.hidden=false
  box.classList.toggle('complete',a.complete)
  box.innerHTML=`<div class="head"><h3>${icon('Trophy',16)}${tr('今日の課題','Today’s assignment')}</h3>
      <b class="state">${a.complete?tr('完了！','Complete!'):mine?`${a.done.length} / ${a.legs.length}`:tr(a.legs.length+'区間',a.legs.length+' legs')}</b></div>
    <ol>${a.legs.map((l,i)=>{
      const t=legText(net,l)
      if(!t)return ''
      return `<li class="${done.has(i)?'done':''}"><i>${done.has(i)?icon('CircleCheck',14,2.6):''}</i>
        <span>${escape(t.from)} → ${escape(t.to)}</span><small>${escape(tr(t.toward+'方面',t.toward+'-bound'))}</small></li>`
    }).join('')}</ol>
    <small>${tr(`千代田線を運転して、各区間の次の駅に${a.pass}点以上で停車すると達成。毎日0時（日本時間）に新しい課題になります。全員同じ課題です。`,`Drive the Chiyoda Line and stop at the end of each leg with ${a.pass} points or more. A new assignment appears every day at 0:00 (Japan time), the same for everyone.`)}${mine?'':tr('　ログインすると記録されます。','  Sign in to track it.')}</small>`
}

function accountBar(rerender:()=>void){
  const me=playerName()
  $('#rank-account').innerHTML=me
    ?`<span>${tr('ログイン中：','Signed in: ')}<b>${escape(me)}</b></span><button class="btn light" type="button" data-rename>${tr('名前を変更','Rename')}</button><button class="btn light" type="button" data-out>${tr('ログアウト','Sign out')}</button>`
    :`<span>${tr('ログインすると、運転の成績が記録されます。','Sign in to record your driving scores.')}</span><button class="btn amber" type="button" data-in>${tr('ログイン','Sign in')}</button>`
  $('[data-out]')?.addEventListener('click',async()=>{await signOut();rerender()})
  $('[data-in]')?.addEventListener('click',()=>loginDialog(()=>rerender()))
  $('[data-rename]')?.addEventListener('click',()=>renameDialog(rerender))
}

export function rankingDialog(net:Network,line=''){
  const options=lines.map(k=>`<option value="${k}" ${k===line?'selected':''}>${escape(lineName(k))}</option>`).join('')
  modal(tr('ランキング','Leaderboard'),`<div class="rank">
    <div class="rank-me" id="rank-account"></div>
    <section class="daily" id="rank-daily"></section>
    <label class="rank-filter">${tr('路線','Line')}<select id="rank-line"><option value="">${tr('すべての路線','All lines')}</option>${options}</select></label>
    <ol class="rank-list" id="rank-list"><li class="rank-empty">${tr('読み込み中…','Loading…')}</li></ol>
    <small>${tr('各駅の自己ベストの平均点で順位が決まります。3駅以上で順位がつきます。名前を押すと駅ごとの成績が見られます。運転モードで自分で止めた停車だけが対象です。','Ranked by the average of each player’s best score per station, from 3 stations up. Tap a name for the station-by-station record. Only stops you drive yourself count.')}</small>
  </div>`,'',false)
  const again=()=>rankingDialog(net,$<HTMLSelectElement>('#rank-line')?.value??line)
  accountBar(again)
  void dailyBlock(net,$('#rank-daily'))
  const render=async()=>{
    const list=$('#rank-list')
    const code=$<HTMLSelectElement>('#rank-line').value
    list.innerHTML=`<li class="rank-empty">${tr('読み込み中…','Loading…')}</li>`
    const res=await fetchBoard(code)
    if(!$('#rank-list')||code!==$<HTMLSelectElement>('#rank-line').value)return
    const rows=res.data?.players
    if(!rows){list.innerHTML=`<li class="rank-empty">${tr('ランキングに接続できません。','The leaderboard is not available right now.')}</li>`;return}
    if(!rows.length){list.innerHTML=`<li class="rank-empty">${tr('まだ記録がありません。運転モードで停車すると載ります。','No scores yet. Drive and stop at a station to post one.')}</li>`;return}
    const mine=playerName()?.toLowerCase()
    let place=0
    list.innerHTML=rows.map(p=>`<li><button type="button" class="rank-row ${p.name.toLowerCase()===mine?'me':''} ${p.ranked?'':'tentative'}" data-player="${escape(p.name)}">
      <b class="pos">${p.ranked?++place:'–'}</b><span class="who">${escape(p.name)}${p.assignment?`<em class="chip" title="${tr('今日の課題 完了','Today’s assignment complete')}">${icon('CircleCheck',12,3)}${tr('今日の課題 完了','Assignment done')}</em>`:''}</span>
      <span class="count">${tr(p.stops+'駅',p.stops+(p.stops===1?' stop':' stops'))}${p.ranked?'':tr('（暫定）',' · unranked')}</span>
      <strong>${points(p.avg)}</strong><i class="go">${icon('ChevronRight',16)}</i></button></li>`).join('')
    all('[data-player]',list).forEach(b=>b.addEventListener('click',()=>void playerDialog(net,b.dataset.player!,$<HTMLSelectElement>('#rank-line').value)))
  }
  $('#rank-line').addEventListener('change',()=>void render())
  void render()
}

async function playerDialog(net:Network,name:string,line:string){
  modal(name,`<div class="rank"><button class="btn light rank-back" type="button" id="rank-back">${icon('ChevronLeft',16)}${tr('ランキングに戻る','Back to leaderboard')}</button>
    <div id="rank-detail"><p class="rank-empty">${tr('読み込み中…','Loading…')}</p></div></div>`,'',false)
  $('#rank-back').addEventListener('click',()=>rankingDialog(net,line))
  const res=await fetchPlayer(name)
  const box=document.querySelector('#rank-detail')
  if(!box)return
  const d=res.data
  if(!d){box.innerHTML=`<p class="rank-empty">${tr('読み込めませんでした。','Could not load this record.')}</p>`;return}
  const rows=d.scores.filter(e=>net[e.line]?.stops[e.stop])
  box.innerHTML=`<div class="rank-sum"><div><small>${tr('平均点','Average')}</small><strong>${points(d.avg)}</strong></div>
      <div><small>${tr('記録した駅','Stations')}</small><strong>${d.stops}</strong></div>
      <div><small>${tr('最高点','Best')}</small><strong>${points(rows[0]?.score??0)}</strong></div></div>
    ${d.today?`<div class="rank-today"><div class="head"><small>${tr('今日の遊んだ時間','Played today')}</small><strong>${d.today.seconds>=15?span(d.today.seconds):tr('まだありません','None yet')}</strong></div>
      ${d.today.windows.length?`<ul>${d.today.windows.map(w=>`<li><time>${clock(w.from)}–${clock(w.to)}</time><span>${span(w.to-w.from)}</span></li>`).join('')}</ul>`:''}</div>`:''}
    ${d.assignment?`<p class="rank-note ${d.assignment.complete?'ok':''}">${d.assignment.complete?tr('今日の課題 完了','Today’s assignment complete'):tr(`今日の課題 ${d.assignment.done.length} / ${d.assignment.legs.length}`,`Today’s assignment ${d.assignment.done.length} / ${d.assignment.legs.length}`)}</p>`:''}
    ${d.stops<d.min?`<p class="rank-note">${tr(`あと${d.min-d.stops}駅で順位がつきます。`,`${d.min-d.stops} more station(s) to get a rank.`)}</p>`:''}
    <ol class="rank-list rank-detail-list">${rows.map(e=>`<li class="rank-row static">
      <span class="where">${badge(net[e.line])}<em>${escape(stationName(net[e.line].stops[e.stop]))}</em></span>
      <span class="count">${(e.error>=0?'+':'')+e.error.toFixed(2)} m</span><strong>${points(e.score)}</strong><time>${day(e.at)}</time></li>`).join('')}</ol>`
}
