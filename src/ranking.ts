import {$,all,badge,escape,icon} from './ui.ts'
import {modal} from './dialogs.ts'
import {tr,stationName,lineName} from './i18n.ts'
import {lines,type Network} from './lines.ts'

export type Entry={name:string;line:string;stop:number;dir:number;score:number;error:number;at:number}
export type Submit={line:string;stop:number;dir:1|-1;score:number;error:number}
export type Placed={name:string;best:number;improved:boolean;rank:number;total:number}

const KEY='ts:player'
/** null: never asked. Empty string: chose not to take part. */
export const playerName=():string|null=>{try{return localStorage.getItem(KEY)}catch{return null}}
const remember=(name:string)=>{try{localStorage.setItem(KEY,name)}catch{}}
export const cleanName=(value:string)=>
  [...value.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>]/g,'').replace(/\s+/g,' ').trim()].slice(0,12).join('')

async function call<T>(url:string,init?:RequestInit):Promise<T|null>{
  try{
    const res=await fetch(url,{...init,cache:'no-store',signal:AbortSignal.timeout(8000)})
    return res.ok?await res.json() as T:null
  }catch{return null}
}
export function submitScore(entry:Submit){
  const name=playerName()
  if(!name)return Promise.resolve(null)
  return call<Placed>('/api/scores',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,...entry})})
}
export const fetchBoard=(line='')=>call<{scores:Entry[]}>('/api/scores?limit=50'+(line?'&line='+encodeURIComponent(line):''))

const nameField=(value:string)=>`<input id="player-name" name="name" maxlength="24" autocomplete="nickname" spellcheck="false"
  placeholder="${tr('ニックネーム（12文字まで）','Nickname (up to 12 characters)')}" value="${escape(value)}">`

/** Asks for a name before the first drive. `start` runs inside the click so audio can still unlock. */
export function namePrompt(start:()=>void){
  modal(tr('ランキングに参加','Join the leaderboard'),`<form class="rank-form" id="name-form">
    <p>${tr('名前を入力すると、運転での停車スコアがランキングに載ります。駅ごとの自己ベストだけが記録されます。','Enter a name and your stopping scores go on the leaderboard. Only your best score at each station is kept.')}</p>
    ${nameField('')}
    <button class="btn amber" type="submit">${icon('Gauge',18,2.1)}${tr('参加して運転する','Join and drive')}</button>
    <button class="btn light" type="button" data-skip>${tr('参加せずに運転する','Drive without joining')}</button>
    <small>${tr('名前は全員に公開されます。本名や個人情報は入れないでください。','Names are public. Do not use your real name or personal details.')}</small>
  </form>`,'',false)
  const form=$<HTMLFormElement>('#name-form')
  $<HTMLInputElement>('#player-name').focus({preventScroll:true})
  form.addEventListener('submit',e=>{
    e.preventDefault()
    const name=cleanName($<HTMLInputElement>('#player-name').value)
    if(!name){$('#player-name').focus();return}
    remember(name);$<HTMLDialogElement>('#modal').close();start()
  })
  $('[data-skip]',form).addEventListener('click',()=>{remember('');$<HTMLDialogElement>('#modal').close();start()})
}

const day=(s:number)=>{const d=new Date(s*1000);return (d.getMonth()+1)+'/'+d.getDate()}

export function rankingDialog(net:Network,line=''){
  const me=playerName()
  const options=lines.map(k=>`<option value="${k}" ${k===line?'selected':''}>${escape(lineName(k))}</option>`).join('')
  modal(tr('ランキング','Leaderboard'),`<div class="rank">
    <form id="rank-name" class="rank-me">${nameField(me??'')}
      <button class="btn light" type="submit">${tr('名前を保存','Save name')}</button></form>
    <p class="rank-state" id="rank-state">${me?tr('参加中：'+escape(me),'Playing as '+escape(me)):tr('名前を入れると、運転の停車スコアが載ります。空欄で保存すると参加をやめます。','Enter a name to post your driving scores. Save it empty to leave.')}</p>
    <label class="rank-filter">${tr('路線','Line')}<select id="rank-line"><option value="">${tr('すべての路線','All lines')}</option>${options}</select></label>
    <ol class="rank-list" id="rank-list"><li class="rank-empty">${tr('読み込み中…','Loading…')}</li></ol>
    <small>${tr('各駅の自己ベストのみ。運転モードで自分で止めた停車だけが対象です。','Best score per station. Only stops you drive yourself count.')}</small>
  </div>`,'',false)
  const render=async()=>{
    const list=$('#rank-list')
    const code=$<HTMLSelectElement>('#rank-line').value
    list.innerHTML=`<li class="rank-empty">${tr('読み込み中…','Loading…')}</li>`
    const data=await fetchBoard(code)
    if(!$('#rank-list')||code!==$<HTMLSelectElement>('#rank-line').value)return
    const rows=data?.scores.filter(e=>net[e.line]?.stops[e.stop])
    if(!rows){list.innerHTML=`<li class="rank-empty">${tr('ランキングに接続できません。','The leaderboard is not available right now.')}</li>`;return}
    if(!rows.length){list.innerHTML=`<li class="rank-empty">${tr('まだ記録がありません。運転モードで停車すると載ります。','No scores yet. Drive and stop at a station to post one.')}</li>`;return}
    const mine=playerName()?.toLowerCase()
    list.innerHTML=rows.map((e,i)=>`<li class="rank-row ${e.name.toLowerCase()===mine?'me':''}">
      <b class="pos">${i+1}</b><span class="who">${escape(e.name)}</span>
      <span class="where">${badge(net[e.line])}<em>${escape(stationName(net[e.line].stops[e.stop]))}</em></span>
      <strong>${e.score}<small>${tr('点','pts')}</small></strong><time>${day(e.at)}</time></li>`).join('')
  }
  $('#rank-line').addEventListener('change',()=>void render())
  $('#rank-name').addEventListener('submit',e=>{
    e.preventDefault()
    const name=cleanName($<HTMLInputElement>('#player-name').value)
    remember(name)
    $('#rank-state').textContent=name?tr('参加中：'+name,'Playing as '+name):tr('ランキングへの参加をやめました。','You left the leaderboard.')
    all('.rank-row').forEach(r=>r.classList.toggle('me',$('.who',r).textContent?.toLowerCase()===name.toLowerCase()))
  })
  void render()
}
