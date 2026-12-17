import './pad.css'
import {tr,applyDocumentLanguage} from './i18n.ts'
import type {PadState} from './remote.ts'

// Notch positions from the top of the lever: P5 … P1, N, B1 … B8, emergency.
const TOP=5,BOTTOM=-9,STEPS=TOP-BOTTOM
const label=(n:number)=>n===-9?tr('非常','EB'):n<0?'B'+(-n):n>0?'P'+n:'N'
const phaseText=(p?:string)=>({
  open:tr('停車中・ドア開','Doors open'),closing:tr('ドア閉扉中','Closing doors'),closed:tr('出発できます','Ready to depart'),
  stopped:tr('停車中','Stopped'),opening:tr('ドア開扉中','Opening doors'),missed:tr('行き過ぎ','Overran'),end:tr('終点','End of line')
} as Record<string,string>)[p??'']??''

export function start(){
  applyDocumentLanguage()
  document.documentElement.classList.add('pad-page')
  document.title=tr('マスコン｜東京の地下鉄シミュレーター','Controller | Tokyo Subway Simulator')
  const app=document.querySelector<HTMLElement>('#app')!
  const params=new URLSearchParams(location.search)
  let code=(params.get('c')??'').replace(/\D/g,'').slice(0,6)
  if(code.length===6)run(app,code)
  else ask(app,c=>{history.replaceState(null,'','/pad?c='+c);run(app,c)})
}

function ask(app:HTMLElement,done:(code:string)=>void){
  app.innerHTML=`<form class="pad-ask">
    <h1>${tr('パソコンのコードを入力','Enter the code from your computer')}</h1>
    <input id="code" inputmode="numeric" pattern="[0-9]*" maxlength="7" autocomplete="off" placeholder="000 000" aria-label="${tr('6桁のコード','6-digit code')}">
    <button type="submit">${tr('接続','Connect')}</button>
    <p>${tr('パソコン側のゲームで、画面上のスマホアイコン、または一時停止メニューの「スマホ操作」を開くとコードが出ます。','On the computer, open the phone icon at the top or “Phone controller” in the pause menu to see the code.')}</p>
  </form>`
  const form=app.querySelector('form')!,input=app.querySelector<HTMLInputElement>('#code')!
  form.addEventListener('submit',e=>{
    e.preventDefault()
    const c=input.value.replace(/\D/g,'')
    if(c.length===6)done(c);else input.focus()
  })
}

function run(app:HTMLElement,code:string){
  const ticks=Array.from({length:STEPS+1},(_,i)=>{
    const n=TOP-i
    return `<i class="${n===0?'zero':n===-9?'eb':n>0?'power':'brake'}" style="--i:${i}"><b>${label(n)}</b></i>`
  }).join('')
  app.innerHTML=`<div class="pad" data-state="connecting">
    <header class="pad-top"><span id="link"></span><span id="where"></span><button id="full" type="button" aria-label="${tr('全画面','Full screen')}" hidden>⤢</button></header>
    <section class="pad-lever"><div id="track" class="track" role="slider" aria-label="${tr('マスコン','Master controller')}" aria-valuemin="-9" aria-valuemax="5" aria-valuenow="0">
      <div class="ticks">${ticks}</div><div id="handle" class="handle"><span id="hn">N</span></div>
    </div></section>
    <section class="pad-mid">
      <div class="speed"><b id="v">0</b><small>km/h</small></div>
      <div class="limit"><small>${tr('制限','Limit')}</small><b id="lim">–</b></div>
      <div class="dist"><small id="st"></small><b id="d">–</b></div>
      <div class="phase" id="phase"></div>
    </section>
    <section class="pad-keys">
      <button id="door" type="button" class="door">${tr('ドア','Door')}</button>
      <button id="horn" type="button" class="horn">${tr('警笛','Horn')}<small>${tr('押している間','Hold')}</small></button>
      <button id="neutral" type="button">N<small>${tr('惰行','Coast')}</small></button>
      <button id="eb" type="button" class="eb">${tr('非常','EB')}<small>${tr('ブレーキ','Brake')}</small></button>
    </section>
    <div class="pad-note" id="note"></div>
  </div>`
  const $=<T extends HTMLElement>(s:string)=>app.querySelector<T>(s)!
  const root=$('.pad'),track=$('#track'),handle=$('#handle')

  let ws:WebSocket|undefined
  let notch=0,sent=0,touched=0,dragging=false,retry=0,hostHere=false,state:PadState={g:'idle'}
  const send=(m:object)=>{if(ws?.readyState===1)ws.send(JSON.stringify(m))}
  const buzz=(ms:number)=>{try{navigator.vibrate?.(ms)}catch{}}

  function place(n:number){
    notch=n
    root.style.setProperty('--at',String(TOP-n))
    $('#hn').textContent=label(n)
    track.setAttribute('aria-valuenow',String(n))
    handle.dataset.kind=n>0?'power':n<0?(n===-9?'eb':'brake'):'zero'
  }
  function command(n:number){
    touched=performance.now()
    if(n!==notch){place(n);buzz(n===0?18:8)}
    if(n!==sent){sent=n;send({t:'notch',v:n})}
  }
  const fromPointer=(ev:PointerEvent)=>{
    const r=track.getBoundingClientRect()
    const pad=r.height/(STEPS+1)/2          // keep the end detents reachable
    const f=Math.min(1,Math.max(0,(ev.clientY-r.top-pad)/(r.height-pad*2)))
    command(TOP-Math.round(f*STEPS))
  }
  track.addEventListener('pointerdown',ev=>{
    dragging=true;track.setPointerCapture(ev.pointerId);ev.preventDefault();fromPointer(ev);wake()
  })
  track.addEventListener('pointermove',ev=>{if(dragging)fromPointer(ev)})
  const up=(ev:PointerEvent)=>{dragging=false;touched=performance.now();try{track.releasePointerCapture(ev.pointerId)}catch{}}
  track.addEventListener('pointerup',up);track.addEventListener('pointercancel',up)
  track.addEventListener('contextmenu',e=>e.preventDefault())

  const press=(sel:string,fn:()=>void)=>$(sel).addEventListener('pointerdown',ev=>{ev.preventDefault();wake();buzz(14);fn()})
  const hornKey=$('#horn')
  const horn=(on:boolean)=>{send({t:'horn',on});hornKey.classList.toggle('held',on)}
  hornKey.addEventListener('pointerdown',ev=>{ev.preventDefault();hornKey.setPointerCapture(ev.pointerId);wake();buzz(14);horn(true)})
  for(const type of ['pointerup','pointercancel','lostpointercapture'])hornKey.addEventListener(type,()=>{if(hornKey.classList.contains('held'))horn(false)})
  press('#neutral',()=>command(0))
  press('#eb',()=>command(-9))
  press('#door',()=>send({t:'door'}))
  // Keyboard on a tablet with a keyboard, and for testing.
  addEventListener('keydown',e=>{
    if(e.key==='ArrowUp'||e.key==='w')command(Math.min(TOP,notch+1))
    else if(e.key==='ArrowDown'||e.key==='s')command(Math.max(BOTTOM,notch-1))
    else if(e.key==='n')command(0)
    else if(e.key===' ')send({t:'door'})
  })

  function paint(){
    const live=hostHere&&state.g==='on'&&state.m==='drive'
    root.classList.toggle('live',live)
    $('#v').textContent=String(state.v??0)
    $('#lim').textContent=state.lim?String(state.lim):'–'
    $('#st').textContent=state.st??''
    const d=state.d
    $('#d').textContent=d===undefined||state.g!=='on'?'–':Math.abs(d)>=1000?(d/1000).toFixed(2)+' km':Math.round(d)+' m'
    $('#phase').textContent=phaseText(state.ph)
    $('#door').textContent=state.ph==='open'?tr('ドアを閉める','Close doors'):state.ph==='missed'?tr('やり直す','Retry stop'):state.ph==='closed'||state.ph==='stopped'?tr('ドアを開ける','Open doors'):tr('ドア','Door')
    $('#where').textContent=''
    root.dataset.state=!ws||ws.readyState!==1?'connecting':!hostHere?'nohost':'ok'
    $('#link').textContent=root.dataset.state==='ok'?tr('パソコンに接続中','Connected'):root.dataset.state==='nohost'?tr('パソコンを待っています','Waiting for the computer'):tr('接続中…','Connecting…')
    $('#note').textContent=!hostHere?'':state.g==='idle'?tr('パソコンで運転モードを選んで出発してください','Start a trip in Drive mode on the computer')
      :state.m==='ride'?tr('乗車モードです。運転モードで出発してください','This is Ride mode. Start in Drive mode.')
      :state.g==='pause'?tr('パソコン側で一時停止中です','Paused on the computer')
      :state.g!=='on'?tr('パソコン側で別の画面を開いています','Another screen is open on the computer'):''
    // Follow the real notch unless the finger just moved it.
    if(!dragging&&state.n!==undefined&&performance.now()-touched>450&&state.n!==notch){place(state.n);sent=state.n}
  }

  function connect(){
    const sock=new WebSocket((location.protocol==='https:'?'wss':'ws')+'://'+location.host+'/api/pad/'+code+'?role=pad')
    ws=sock
    sock.onopen=()=>{retry=0;sent=notch;paint()}
    sock.onmessage=ev=>{
      let m:any
      try{m=JSON.parse(ev.data)}catch{return}
      if(m.t==='presence'){hostHere=!!m.host;if(!hostHere)state={g:'idle'}}
      else if(m.t==='state'){hostHere=true;state=m}
      paint()
    }
    sock.onclose=()=>{
      if(ws!==sock)return
      hostHere=false;state={g:'idle'};paint()
      window.setTimeout(connect,Math.min(5000,500*++retry))
    }
    sock.onerror=()=>{}
  }
  window.setInterval(()=>send({t:'ping'}),25000)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){wake();if(!ws||ws.readyState>1)connect()}})

  let lock:{release:()=>Promise<void>}|undefined
  async function wake(){
    try{
      const wl=(navigator as any).wakeLock
      if(wl&&(!lock||(lock as any).released))lock=await wl.request('screen')
    }catch{}
  }
  const full=$<HTMLButtonElement>('#full')
  if(document.documentElement.requestFullscreen){
    full.hidden=false
    full.addEventListener('click',()=>{document.fullscreenElement?void document.exitFullscreen():void document.documentElement.requestFullscreen().catch(()=>{})})
  }
  place(0);paint();connect()
}
