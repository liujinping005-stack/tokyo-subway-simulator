import {prefs} from './ui.ts'
import {isEnglish,stationName,tr} from './i18n.ts'
import {displayCode} from './identity.ts'
import type {Simulation,EventName} from './simulation.ts'

// Sounds that are not part of the recorded train mix: the horn, a short departure
// chime for the Chiyoda and Hibiya lines, and spoken station announcements.
// The chimes are original jingles written for this game. To use your own audio
// instead, put melody-<station>-fwd.mp3 / -back.mp3 (one per direction), melody-<station>.mp3
// or melody-<line>.mp3 in public/audio. The most specific file wins, then the jingle.
// Recorded announcements: drop the Chiyoda files (e19a.mp3, w02c.mp3 ...) into public/audio; the build renames them.

const note=(midi:number)=>440*2**((midi-69)/12)
// [midi note, length in eighth notes]. 0 is a rest.
const jingles:Record<string,[number,number][]>={
  C:[[76,1],[79,1],[81,2],[79,1],[76,1],[74,2],[76,1],[79,1],[84,3]],
  H:[[74,1],[81,1],[83,1],[86,2],[83,1],[81,1],[78,2],[81,1],[74,3]]
}
const eighth=.27

export class Cues{
  private horning?:{stop:()=>void}
  private timer=0
  private hornLimit=0
  private ctx:AudioContext|undefined
  private code:string
  constructor(ctx:AudioContext|undefined,code:string){this.ctx=ctx;this.code=code}

  private level(){return prefs.muted?0:prefs.volume}

  horn(on:boolean){
    const ctx=this.ctx
    if(!on){this.horning?.stop();this.horning=undefined;window.clearTimeout(this.hornLimit);return}
    if(this.horning||!ctx||ctx.state==='closed'||!this.level())return
    const out=ctx.createGain(),tone=ctx.createBiquadFilter()
    tone.type='lowpass';tone.frequency.value=1900;tone.Q.value=.7
    out.gain.value=0
    const oscs=[415,523.3,1046].map((f,i)=>{
      const o=ctx.createOscillator(),g=ctx.createGain()
      o.type=i<2?'sawtooth':'square';o.frequency.value=f;g.gain.value=i<2?1:.12
      o.connect(g).connect(tone);o.start();return o
    })
    tone.connect(out).connect(ctx.destination)
    const t=ctx.currentTime
    out.gain.setValueAtTime(0,t);out.gain.linearRampToValueAtTime(.2*this.level(),t+.06)
    const stop=()=>{
      const n=ctx.currentTime
      out.gain.cancelScheduledValues(n);out.gain.setValueAtTime(out.gain.value,n);out.gain.linearRampToValueAtTime(0,n+.16)
      oscs.forEach(o=>o.stop(n+.2));window.setTimeout(()=>out.disconnect(),400)
    }
    this.horning={stop}
    this.hornLimit=window.setTimeout(()=>this.horn(false),9000)   // a stuck key or finger should not hold it forever
  }

  /** Which departure melodies exist: public/audio/melodies.json is written by the build. */
  private static names?:Promise<Set<string>>
  private static buffers=new Map<string,Promise<AudioBuffer|null>>()
  private files(){
    return Cues.names??=fetch('/audio/melodies.json').then(r=>r.ok?r.json():[])
      .then((list:unknown)=>new Set<string>(Array.isArray(list)?list.filter((x):x is string=>typeof x==='string'):[]))
      .catch(()=>new Set<string>())
  }
  private load(name:string){
    const ctx=this.ctx
    let hit=Cues.buffers.get(name)
    if(!hit&&ctx)Cues.buffers.set(name,hit=this.files().then(async set=>{
      if(!set.has(name))return null
      const r=await fetch(name.startsWith('ann-')?'/audio/'+name+'.mp3':'/audio/melody-'+name+'.mp3')
      return r.ok?await ctx.decodeAudioData(await r.arrayBuffer()):null
    }).catch(()=>null))
    return hit??Promise.resolve(null)
  }
  /**
   * A recording for the platform the train leaves from, which in this game means the station and
   * direction (melody-C09-fwd.mp3 for trains toward the end of the line, -back for the other way),
   * else one for the station (melody-C09.mp3), else one for the whole line (melody-C.mp3).
   */
  private async pick(stationCode:string,dir:number){
    const side=dir>0?'fwd':'back'
    const set=await this.files()
    // Files named by platform number (melody-C09-1.mp3, -2, ...): odd platforms for trains going
    // back toward the start of the line, even ones toward the end. The lowest number wins.
    const nums=[...set].flatMap(n=>n.startsWith(stationCode+'-')&&/^\d{1,2}$/.test(n.slice(stationCode.length+1))?[Number(n.slice(stationCode.length+1))]:[]).sort((a,b)=>a-b)
    const mine=nums.filter(n=>(n%2===0)===(dir>0)),other=nums.filter(n=>(n%2===0)!==(dir>0))
    const order=[stationCode+'-'+side,...mine.map(n=>stationCode+'-'+n),stationCode,...other.map(n=>stationCode+'-'+n),this.code]
    for(const name of order){const hit=await this.load(name);if(hit)return hit}
    return null
  }
  /** Start fetching the recording while the train is still standing at the platform. */
  prepare(stationCode:string,dir:number){
    void this.pick(stationCode,dir)
    for(const kind of 'ac')void this.load(this.annName(stationCode,dir,kind))
  }
  /** Recorded announcements (public/audio, built into ann-<station>-<fwd|back>-<a|c|p>.mp3). */
  private annName(stationCode:string,dir:number,kind:string){return `ann-${stationCode}-${dir>0?'fwd':'back'}-${kind}`}
  private playing?:AudioBufferSourceNode
  /** Play a recorded announcement if there is one. Resolves to its length in seconds, 0 when there is none. */
  private async clip(stationCode:string,dir:number,kind:string,delay=0):Promise<number>{
    const ctx=this.ctx
    if(!ctx||ctx.state==='closed'||!prefs.announce||!this.level())return 0
    const buffer=await this.load(this.annName(stationCode,dir,kind))
    if(!buffer)return 0
    const src=ctx.createBufferSource(),g=ctx.createGain();src.buffer=buffer;g.gain.value=this.level()
    src.connect(g).connect(ctx.destination)
    try{this.playing?.stop()}catch{}
    this.playing=src
    src.start(ctx.currentTime+Math.max(0,delay))
    return buffer.duration
  }

  /** The departure chime, as the doors start to close. Returns its length in seconds. */
  private async chime(stationCode:string,dir:number):Promise<number>{
    const ctx=this.ctx,tune=jingles[this.code]
    if(!ctx||ctx.state==='closed'||!this.level())return 0
    const buffer=await this.pick(stationCode,dir)
    if(buffer){
      const src=ctx.createBufferSource(),g=ctx.createGain();src.buffer=buffer;g.gain.value=this.level()
      src.connect(g).connect(ctx.destination);src.start();return buffer.duration
    }
    if(!tune)return 0
    let at=ctx.currentTime+.05
    for(const [m,n] of tune){
      if(m){
        for(const [mult,vol,decay] of [[1,.5,1.1],[2,.12,.5],[3,.05,.3]] as const){
          const o=ctx.createOscillator(),g=ctx.createGain()
          o.type='sine';o.frequency.value=note(m)*mult
          g.gain.setValueAtTime(0,at);g.gain.linearRampToValueAtTime(vol*this.level()*.55,at+.012)
          g.gain.exponentialRampToValueAtTime(.0008,at+decay+n*eighth*.4)
          o.connect(g).connect(ctx.destination);o.start(at);o.stop(at+decay+n*eighth*.4+.05)
        }
      }
      at+=n*eighth
    }
    return tune.reduce((a,[,n])=>a+n,0)*eighth
  }

  speak(text:string,delay=0){
    const synth=window.speechSynthesis
    if(!prefs.announce||!this.level()||!synth)return
    window.clearTimeout(this.timer)
    const say=()=>{
      synth.cancel()
      const u=new SpeechSynthesisUtterance(text)
      u.lang=isEnglish()?'en-US':'ja-JP'
      const voice=synth.getVoices().find(v=>v.lang.replace('_','-').toLowerCase().startsWith(isEnglish()?'en':'ja'))
      if(voice)u.voice=voice
      u.rate=.95;u.volume=Math.min(1,this.level())
      synth.speak(u)
    }
    if(delay>0)this.timer=window.setTimeout(say,delay*1000);else say()
  }

  event(name:EventName,sim:Simulation){
    if(name==='approach'){
      const stop=sim.target.stop,last=sim.target.index===sim.final.index
      const n=stationName(stop)
      const say=()=>this.speak(isEnglish()?(last?`We will soon arrive at ${n}, the last stop.`:`The next station is ${n}.`)
        :last?`まもなく終点、${n}、${n}です。`:`まもなく、${n}、${n}です。`)
      void this.clip(stop.code?displayCode(stop.code):'',sim.course.dir,'p').then(len=>{if(!len)say()})
    }else if(name==='arrival'){
      const code=sim.current.stop.code?displayCode(sim.current.stop.code):'',dir=sim.course.dir
      this.prepare(code,dir)
      const n=stationName(sim.current.stop),last=sim.current.index===sim.final.index
      const say=()=>this.speak(isEnglish()?(last?`${n}. This train terminates here. Thank you for riding.`:`This is ${n}.`)
        :last?`${n}、終点です。ご乗車ありがとうございました。`:`${n}、${n}です。`)
      void this.clip(code,dir,'a').then(len=>{if(!len)say()})
    }else if(name==='close'){
      const code=sim.current.stop.code?displayCode(sim.current.stop.code):'',dir=sim.course.dir
      void this.chime(code,dir).then(async wait=>{
        // A recorded departure announcement replaces the spoken door warning.
        const len=await this.clip(code,dir,'c',wait?wait+.15:0)
        if(!len)this.speak(tr('ドアが閉まります。ご注意ください。','The doors are closing. Please stand clear of the doors.'),wait?wait+.15:0)
      })
    }
  }

  /** Silence everything: pause, leaving the ride, or a lost controller. */
  stop(){
    this.horn(false)
    window.clearTimeout(this.timer)
    try{this.playing?.stop()}catch{}
    try{window.speechSynthesis?.cancel()}catch{}
  }
}
