import qrcode from 'qrcode-generator'
import {$,escape,icon} from './ui.ts'
import {modal} from './dialogs.ts'
import {tr} from './i18n.ts'

/** What a phone may ask the game to do. Anything else is ignored. */
export type PadCommand={t:'notch';v:number}|{t:'door'}|{t:'horn';on:boolean}
/** What the game tells the phone, about five times a second. */
export type PadState={
  g:'idle'|'on'|'pause'|'other'
  m?:'ride'|'drive'
  v?:number    // km/h
  lim?:number  // km/h
  n?:number    // notch, -9 (emergency) … 5
  ph?:string   // simulation phase
  d?:number    // metres to the stopping mark
  st?:string   // station name
}
export type PadLink='off'|'connecting'|'ready'|'error'|'replaced'

const KEY='ts:pad-code'
let code=''
let socket:WebSocket|undefined
let timer=0,keep=0,failures=0,wanted=false,opened=false
let link:PadLink='off'
let phones=0
const watchers=new Set<()=>void>()
const notify=()=>watchers.forEach(f=>f())

export const remote={
  /** Set by main.ts: forwards a phone command to the running game. */
  onCommand:(_cmd:PadCommand)=>{},
  get link(){return link},
  get phones(){return phones},
  watch(f:()=>void){watchers.add(f);return()=>void watchers.delete(f)},
  send(state:PadState&{t:'state'}){if(socket?.readyState===1&&phones>0)socket.send(JSON.stringify(state))},
}

export function padCode(){
  if(/^\d{6}$/.test(code))return code
  try{const saved=sessionStorage.getItem(KEY);if(saved&&/^\d{6}$/.test(saved))return code=saved}catch{}
  code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1_000_000).padStart(6,'0')
  try{sessionStorage.setItem(KEY,code)}catch{}
  return code
}
export const padUrl=()=>location.origin+'/pad?c='+padCode()

function parse(data:unknown):PadCommand|null{
  if(typeof data!=='string'||data.length>200)return null
  let m:any
  try{m=JSON.parse(data)}catch{return null}
  if(m?.t==='notch'&&Number.isFinite(m.v))return {t:'notch',v:Math.max(-9,Math.min(5,Math.round(m.v)))}
  if(m?.t==='door')return {t:'door'}
  if(m?.t==='horn')return {t:'horn',on:m.on===true}
  return null
}

function set(next:PadLink){link=next;notify()}

export function connectPad(){
  wanted=true
  if(socket&&socket.readyState<=1)return
  window.clearTimeout(timer)
  if(link==='error'||link==='replaced')failures=0
  set('connecting')
  const ws=new WebSocket((location.protocol==='https:'?'wss':'ws')+'://'+location.host+'/api/pad/'+padCode()+'?role=host')
  socket=ws
  ws.onopen=()=>{opened=true;failures=0;set('ready');window.clearInterval(keep);keep=window.setInterval(()=>{if(ws.readyState===1)ws.send('{"t":"ping"}')},25000)}
  ws.onmessage=ev=>{
    if(typeof ev.data==='string'&&ev.data.startsWith('{"t":"presence"')){
      try{phones=Number(JSON.parse(ev.data).pads)||0}catch{}
      if(!phones)remote.onCommand({t:'horn',on:false})
      notify();return
    }
    const cmd=parse(ev.data)
    if(cmd)remote.onCommand(cmd)
  }
  ws.onclose=ev=>{
    window.clearInterval(keep)
    if(socket!==ws)return
    socket=undefined;phones=0
    if(ev.reason==='replaced'){wanted=false;set('replaced');return}
    if(!wanted)return set('off')
    failures++
    if(!opened&&failures>=3){set('error');return}
    set('connecting')
    timer=window.setTimeout(connectPad,Math.min(10000,1000*failures))
  }
  ws.onerror=()=>{}
}
export function disconnectPad(){
  wanted=false;window.clearTimeout(timer);window.clearInterval(keep)
  const ws=socket;socket=undefined;phones=0
  ws?.close(1000);set('off')
}
/** Pairing survives a reload of this tab, so reconnect when a code was already issued. */
export function resumePad(){
  try{if(sessionStorage.getItem(KEY))connectPad()}catch{}
}

function qr(url:string){
  const q=qrcode(0,'M');q.addData(url);q.make()
  return q.createSvgTag({cellSize:4,margin:2,scalable:true})
}

export function padDialog(){
  connectPad()
  const url=padUrl(),c=padCode()
  modal(tr('スマホをコントローラーにする','Use your phone as the controller'),`<div class="pad-pair">
    <div class="pad-qr" role="img" aria-label="${tr('スマホ用のQRコード','QR code for your phone')}">${qr(url)}</div>
    <div class="pad-steps">
      <ol>
        <li>${tr('スマホのカメラでQRコードを読み取る','Scan the QR code with your phone camera')}</li>
        <li>${tr('横向きにすると、大きなマスコンが出ます','Turn the phone sideways for a big master controller')}</li>
        <li>${tr('運転モードで出発してスマホで操作','Start a trip in Drive mode and use the phone')}</li>
      </ol>
      <div class="pad-code"><small>${tr('コード','Code')}</small><b>${c.slice(0,3)} ${c.slice(3)}</b></div>
      <p class="pad-status" id="pad-status"></p>
      <small>${tr('QRが読めないときは、スマホで','If scanning fails, open ')}<code>${escape(location.host)}/pad</code>${tr(' を開いてコードを入力します。同じWi-Fiでなくても使えます。',' on your phone and enter the code. Same Wi-Fi is not required.')}</small>
      <small>${tr('コードを知っている人は列車を操作できます。QRとコードは人に見せないでください。','Anyone with the code can drive your train. Keep the QR and code private.')}</small>
    </div>
  </div>`,'pad',false)
  const paint=()=>{
    const el=document.querySelector('#pad-status')
    if(!el)return stop()
    el.className='pad-status '+link+(phones>0?' on':'')
    el.innerHTML=link==='error'?tr('サーバーに接続できません。この環境ではスマホ操作は使えません。','Cannot reach the server. Phone control is not available here.')
      :link==='replaced'?tr('別のタブで開かれました。ここをもう一度開くと切り替わります。','Opened in another tab. Open this dialog again to take over.')
      :phones>0?icon('Smartphone',16,2)+tr(`スマホ接続中：${phones}台`,`Phone connected: ${phones}`)
      :link==='ready'?tr('スマホの接続を待っています…','Waiting for your phone…')
      :tr('接続中…','Connecting…')
  }
  const stop=remote.watch(paint)
  paint()
  $<HTMLDialogElement>('#modal').addEventListener('close',stop,{once:true})
}
