import type {Network,Journey,Vehicle} from './lines.ts'
import type {Mode} from './simulation.ts'
export interface Host {
  back:()=>void
  chart:(line:Journey['line'],d:number,dir:Journey['dir'])=>void
  restart:(mode:Mode,plan:Journey)=>void
  help:()=>void
  ranking:()=>void
  pad:()=>void
  score:(entry:Submit)=>Promise<Placed|null>
  settings:()=>void
  message:(text:string)=>void
  full:()=>void
  sound:()=>void
  vehicles:()=>{vehicles:Vehicle[];now:number}
}
export type CameraType='cab'|'passenger'|'window'|'exterior'|'front'

import {loadTracks,Course} from './course.ts'
import {Simulation} from './simulation.ts'
import {loadLegTimes} from './legtimes.ts'
import type {Placed,Submit} from './ranking.ts'
import type {PadCommand,PadState} from './remote.ts'
import {RailWorld} from './scene/world.ts'
import {RailAudio} from './audio.ts'
import {Cues} from './cues.ts'
import {Hud,views} from './hud.ts'
import {$,prefs,toast,savePrefs} from './ui.ts'
import {tr,stationName} from './i18n.ts'
import './hud.css'

/** Own one local copy of a service. A later live observation must never
 * teleport a player or silently change their braking distance. */
export class Game {
  audioContext?:AudioContext
  private audio:RailAudio
  private cues:Cues
  private net:Network
  private plan:Journey
  private mode:Mode
  private host:Host
  private game:HTMLElement
  private sim!:Simulation
  private world!:RailWorld
  private hud!:Hud
  private stage:'loading'|'on'|'pause'|'route'|'chart'|'finish'|'off'='loading'
  private keys=new Set<string>()
  private abort=new AbortController()
  private raf=0
  private last=0
  private rate=1
  private lastUiTime=0
  private lastObservation=-500
  private lastCamera=0
  private block=0
  private hold=0
  private quality=prefs.quality
  private light=prefs.light
  constructor(net:Network,plan:Journey,mode:Mode,audio:AudioContext|undefined,host:Host){
    this.net=net;this.plan={...plan};this.mode=mode;this.host=host
    this.audioContext=audio;this.audio=new RailAudio(audio,plan.line);this.cues=new Cues(audio,plan.line.code)
    this.game=$('#game')
  }
  async open(){
    this.host.message(tr('線路を読み込み中','Loading tracks'))
    const initAudio=this.audio.init()
    const [tracks]=await Promise.all([loadTracks(),loadLegTimes()])
    if(this.abort.signal.aborted)return
    this.sim=new Simulation(new Course(this.plan.line,this.plan.dir,tracks),this.plan,this.mode)
    this.sim.driverAssist=prefs.assist
    this.cues.preload(this.sim)
    this.sim.events=name=>{
      this.audio.event(name,this.sim)
      this.cues.event(name,this.sim)
      if(name==='arrival'){this.hud.arrival();this.report()}
    }
    this.sim.doorsHeld=()=>this.cues.busy
    this.hud=new Hud(this.game,this.sim,Date.now())
    this.world=new RailWorld($<HTMLCanvasElement>('#view'),this.sim,this.net,this.mode==='ride'?'passenger':'cab',this.host.vehicles())
    this.hud.view(this.world.mode)
    this.world.onDrag=()=>{if(this.stage==='pause')this.world.render()}
    this.install()
    await Promise.all([this.world.open(this.host.message),initAudio])
  }
  /** Posts a stop the player drove themselves to the leaderboard, if they joined it. */
  private report(){
    const s=this.sim,r=s.results.at(-1)
    if(!r||r.automatic||r.corrected||s.mode==='ride'||r.score<1)return
    void this.host.score({line:s.course.line.code,stop:s.current.i,dir:s.course.dir,score:r.score,error:r.error})
      .then(placed=>{if(placed&&this.sim===s)this.hud.showRank(placed)})
  }
  begin(){
    if(this.abort.signal.aborted)return
    this.stage='on';this.last=performance.now()
    this.hud.update(this.rate)
    this.frame(this.last)
    if(!this.audioContext||!this.audio.ready)toast(tr('音声を開始できませんでした。サウンド設定をご確認ください。','Audio couldn’t start. Check your sound settings.'))
  }
  private frame=(t:number)=>{
    if(this.stage==='off')return
    this.raf=requestAnimationFrame(this.frame)
    const dt=Math.max(0,(t-this.last)/1000)
    this.last=Math.max(t,this.last)
    if(this.stage!=='on')return
    // The integrator already substeps at 60 Hz. Consume the entire visible
    // frame interval, including a loading hitch. A long OS suspension is
    // a real pause, never an unseen drive past a station.
    if(dt>2){this.autoPause();return}
    const s=this.sim
    if(s.plan.train?.basis==='live'&&t-this.lastObservation>=300){
      const data=this.host.vehicles()
      s.observe(data.vehicles.find(v=>v.id===s.plan.train?.id),data.now,Date.now(),this.rate)
      this.lastObservation=t
    }
    if(this.keys.size){
      const n=(k:string)=>Number(this.keys.has(k))
      this.world.walk((n('KeyS')-n('KeyW'))*dt*1.57,(n('KeyD')-n('KeyA'))*dt)
    }
    this.cues.tick(dt)
    s.step(dt*this.rate)
    this.world.render(t)
    if(t-this.lastUiTime>40||dt===0){
      this.hud.update(this.rate);this.lastUiTime=t
      this.playAudio()
    }
    if(s.phase==='end')this.pause(true)
  }
  private playAudio(){
    if(this.sim&&this.world)this.audio.update(this.sim,this.world.mode,this.stage!=='on',prefs.muted?0:prefs.volume,this.rate,this.world.listenerCar,this.world.traffic?.distance)
  }
  private install(){
    const signal=this.abort.signal
    const resize=()=>{this.world.resize();if(this.stage!=='loading')this.world.render()}
    window.addEventListener('resize',resize,{signal})
    window.addEventListener('keyup',e=>{this.keys.delete(e.code);if(e.code==='KeyE')this.cues.horn(false)},{signal})
    window.addEventListener('blur',()=>this.cues.horn(false),{signal})
    this.game.addEventListener('pointerdown',e=>{if((e.target as HTMLElement).closest('[data-horn]')&&this.stage==='on'){e.preventDefault();this.cues.horn(true)}},{signal})
    for(const type of ['pointerup','pointercancel'])window.addEventListener(type,()=>this.cues.horn(false),{signal})
    window.addEventListener('blur',()=>{this.keys.clear();this.clearRepeat()},{signal})
    window.addEventListener('pointerup',this.clearRepeat,{signal})
    window.addEventListener('pointercancel',this.clearRepeat,{signal})
    this.game.addEventListener('click',e=>{
      const button=(e.target as HTMLElement).closest<HTMLButtonElement>('button')
      if(!button||button.disabled)return
      button.blur()
      const {act,view}=button.dataset
      if(view)this.view(view as CameraType)
      if(act&&(!this.block||performance.now()-this.block>260||!['brake','power'].includes(act)))this.action(act)
    },{signal})
    this.game.addEventListener('pointerdown',e=>{
      const btn=(e.target as HTMLElement).closest<HTMLButtonElement>('button')
      const act=btn?.dataset.act
      if(btn?.disabled||!act||!['brake','power'].includes(act))return
      this.clearRepeat()
      this.hold=window.setTimeout(()=>{
        const repeat=()=>{
          this.block=performance.now();this.action(act)
          this.hold=window.setTimeout(repeat,135)
        }
        repeat()
      },305)
    },{signal})
    this.game.addEventListener('contextmenu',e=>e.preventDefault(),{signal})
    $('#view').addEventListener('webglcontextlost',e=>{
      e.preventDefault();this.autoPause()
      toast(tr('3D 描画を中断しました。再開できない場合は、設定を軽量にしてやり直してください。','3D rendering stopped. If you can’t resume, lower the graphics quality in Settings and restart your trip.'),7000)
    },{signal})
  }
  private clearRepeat=()=>{window.clearTimeout(this.hold);this.hold=0}
  private view(mode:CameraType){
    this.world.switchTo(mode);this.hud.view(mode,this.world.car);this.keys.clear();this.playAudio()
  }
  private speed(){this.rate=this.rate===1?2:this.rate===2?4:1;this.hud.update(this.rate)}
  private swap(){
    const s=this.sim
    s.switchMode();this.hud.mode();this.view(s.mode==='ride'?'passenger':'cab')
    this.hud.update(this.rate)
  }
  private action(k:string){
    const s=this.sim
    if(this.stage==='loading'||this.stage==='off')return
    switch(k){
      case 'pause':case 'resume':this.togglePause();return
      case 'exit':this.host.back();return
      case 'chart':
        if(this.stage==='on'){
          this.stage='chart';this.keys.clear();this.clearRepeat();this.cues.pause();this.playAudio()
          this.host.chart(s.course.line,s.course.chainage(s.position),s.course.dir)
        }
        return
      case 'line':this.route();return
      case 'route-close':this.resume();return
      case 'restart':this.host.restart(s.mode,this.plan);return
      case 'turn':this.host.restart(s.mode,{line:this.plan.line,start:s.final.i,dir:this.plan.dir===1?-1:1});return
      case 'settings':this.host.settings();return
      case 'help':this.host.help();return
      case 'ranking':this.host.ranking();return
      case 'pad':this.host.pad();return
      case 'full':this.host.full();return
      case 'sound':this.host.sound();return
    }
    if(this.stage!=='on')return
    switch(k){
      case 'hide':this.hud.toggle();break
      case 'prev-car':case 'next-car':case 'seat':{
        const car=this.world.car+(k==='prev-car'?-1:k==='next-car'?1:0)
        this.world.passengerChoice(car,k==='seat'?!this.world.sitting:this.world.sitting)
        this.hud.view(this.world.mode,this.world.car,this.world.sitting)
        break
      }
      case 'speed':this.speed();break
      case 'follow':
        s.followEnabled=!s.followEnabled
        if(s.followEnabled)this.rate=1
        this.lastObservation=-500
        break
      case 'swap':this.swap();break
      case 'assist':
        prefs.assist=!prefs.assist;s.driverAssist=prefs.assist;savePrefs()
        toast(prefs.assist?tr('ブレーキ補助をオンにしました','Brake assist on'):tr('ブレーキ補助をオフにしました','Brake assist off'),1800);break
      case 'power':s.setNotch(s.notch+1);break
      case 'brake':s.setNotch(s.notch-1);break
      case 'neutral':s.setNotch(0);break
      case 'emergency':s.setNotch(-9);break
      case 'door':
        if(s.mode==='ride')return
        if(s.phase==='missed'||s.phase==='driving')s.recover()
        else s.useDoor()
        break
    }
    this.hud.update(this.rate)
  }
  /** A command from the phone controller. Only a manual drive that is running accepts it. */
  remote(cmd:PadCommand){
    const s=this.sim
    if(!s||this.stage!=='on'||s.mode==='ride')return
    if(cmd.t==='horn')this.cues.horn(cmd.on)
    else if(cmd.t==='notch'){s.setNotch(cmd.v);this.hud.update(this.rate)}
    else this.action('door')
  }
  padState():PadState{
    const s=this.sim
    if(!s||this.stage==='loading'||this.stage==='off')return {g:'idle'}
    const g=this.stage==='on'?'on':this.stage==='pause'?'pause':'other'
    const nearTerminus=s.current.index===s.final.index
    return {g,m:s.mode,v:Math.round(s.velocity),lim:Math.round(s.lineSpeed),n:s.notch,ph:s.phase,
      d:Math.round(s.remaining),st:stationName(nearTerminus||s.stopped?s.current.stop:s.target.stop)}
  }
  key(ev:KeyboardEvent){
    if(this.stage==='off'||this.stage==='loading')return
    const code=ev.code
    if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Tab'].includes(code)&&code!=='Tab')ev.preventDefault()
    if(code==='Escape'||code==='KeyP'){
      if(!ev.repeat)this.togglePause()
      return
    }
    if(this.stage!=='on')return
    if(code==='KeyE'){if(!ev.repeat)this.cues.horn(true);return}
    if(this.sim.mode==='ride'&&['KeyW','KeyS','KeyA','KeyD'].includes(code)){
      this.keys.add(code);return
    }
    if(ev.repeat&&!['KeyW','KeyS','ArrowUp','ArrowDown'].includes(code))return
    if(ev.repeat&&performance.now()-this.lastCamera<105)return
    if(ev.repeat)this.lastCamera=performance.now()
    const mapping:Record<string,string>={
      ArrowUp:'power',KeyW:'power',ArrowDown:'brake',KeyS:'brake',
      KeyN:'neutral',Space:'door',KeyB:'emergency',KeyC:'swap',KeyH:'hide',KeyT:'speed',KeyL:'line',KeyG:'chart'
    }
    if(mapping[code])return this.action(mapping[code])
    if(code==='KeyV')return this.view(views[(views.findIndex(v=>v[0]===this.world.mode)+1)%views.length][0])
    if(/^Digit[1-5]$/.test(code))return this.view(views[Number(code.slice(-1))-1][0])
    if(code==='KeyR')this.world.reset()
  }
  private pause(end=false){
    if(this.hud.hidden)this.hud.toggle()
    this.stage=end?'finish':'pause'
    this.keys.clear();this.clearRepeat();this.cues.pause();this.playAudio()
    this.hud.pause(end)
  }
  autoPause(){
    if(this.stage==='on')this.pause()
  }
  get onMap(){return this.stage==='chart'}
  refreshLanguage(){
    if(!this.hud||!this.world||this.stage==='off')return
    this.hud.refreshLanguage()
    this.world.refreshLanguage()
    this.hud.view(this.world.mode,this.world.car,this.world.sitting)
    this.hud.update(this.rate)
    if(this.stage==='pause'||this.stage==='finish')this.hud.pause(this.stage==='finish')
    if(this.stage==='route')this.hud.route()
  }
  fromMap(){
    if(!this.onMap)return
    this.world.resize()
    this.resume()
  }
  private togglePause(){
    if(this.stage==='on')this.pause()
    else if(this.stage==='pause'||this.stage==='route')this.resume()
  }
  private route(){
    this.stage='route';this.keys.clear();this.clearRepeat();this.cues.pause();this.hud.route();this.playAudio()
  }
  private resume(){
    $('#route-layer').hidden=true;$('#pause-layer').hidden=true
    this.stage='on';this.last=performance.now()
    if(this.audioContext?.state==='suspended')void this.audioContext.resume().catch(()=>{})
    this.cues.resume()
    this.playAudio()
  }
  applySettings(){
    if(!this.world||!this.sim)return
    if(this.quality!==prefs.quality||this.light!==prefs.light){
      this.world.updateSettings()
      this.quality=prefs.quality;this.light=prefs.light
      if(this.stage!=='loading')this.world.render()
    }
    this.sim.driverAssist=prefs.assist
    if(this.stage==='pause'||this.stage==='finish')this.hud.pause(this.stage==='finish')
    this.playAudio()
  }
  dispose(reuseAudio=false){
    this.stage='off';this.abort.abort();cancelAnimationFrame(this.raf);this.clearRepeat()
    this.audio.dispose();this.cues.stop()
    if(!reuseAudio)void this.audioContext?.close().catch(()=>{})
    this.world?.dispose();this.game.replaceChildren()
  }
}
