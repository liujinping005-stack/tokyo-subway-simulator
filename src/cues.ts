import {prefs} from './ui.ts'
import {isEnglish,stationName,tr} from './i18n.ts'
import type {Simulation,EventName} from './simulation.ts'

// Sounds that are not part of the recorded train mix: the horn, a short departure
// chime for the Chiyoda and Hibiya lines, and spoken station announcements.
// The chimes are original jingles written for this game. To use your own audio
// instead, put files in public/audio. The first one that exists is used:
//   melody-C04-1.mp3  station C04, towards the lower station numbers
//   melody-C04-2.mp3  station C04, towards the higher station numbers
//   melody-C.mp3      every station on the line (same for H)

const note=(midi:number)=>440*2**((midi-69)/12)
// [midi note, length in eighth notes]. 0 is a rest.
const jingles:Record<string,[number,number][]>={
  C:[[76,1],[79,1],[81,2],[79,1],[76,1],[74,2],[76,1],[79,1],[84,3]],
  H:[[74,1],[81,1],[83,1],[86,2],[83,1],[81,1],[78,2],[81,1],[74,3]]
}
const eighth=.27
const fileFor=new Map<string,Promise<AudioBuffer|null>>()

export class Cues{
  private horning?:{stop:()=>void}
  private timer=0
  private hornLimit=0
  private ctx:AudioContext|undefined
  private code:string
  constructor(ctx:AudioContext|undefined,code:string){this.ctx=ctx;this.code=code}

  private level(){return prefs.muted?0:prefs.volume}

  private load(url:string){
    const ctx=this.ctx!,key=url+ctx.sampleRate
    let file=fileFor.get(key)
    if(!file){
      file=fetch(url).then(async r=>{
        if(!r.ok||!/audio|mpeg|octet/i.test(r.headers.get('content-type')??''))return null
        return await ctx.decodeAudioData(await r.arrayBuffer())
      }).catch(()=>null)
      fileFor.set(key,file)
    }
    return file
  }

  /** Fetch the recording for a station ahead of time, so it is ready when the doors close. */
  preload(sim:Simulation,at=sim.current){
    if(!this.ctx||!jingles[this.code])return
    const id=at.stop.code+'-'+((sim.course?.dir??1)<0?1:2)
    if(this.recordings.has(id))return
    this.recordings.set(id,null)
    void this.load('/audio/melody-'+id+'.mp3')
      .then(own=>own??this.load('/audio/melody-'+this.code+'.mp3'))
      .then(buffer=>{this.recordings.set(id,buffer)})
  }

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

  /** The departure chime, as the doors start to close. Returns its length in seconds. */
  private chime(sim:Simulation):number{
    const ctx=this.ctx,tune=jingles[this.code]
    if(!ctx||!tune||ctx.state==='closed'||!this.level())return 0
    const length=tune.reduce((a,[,n])=>a+n,0)*eighth
    this.preload(sim)
    const buffer=this.recordings.get(sim.current.stop.code+'-'+((sim.course?.dir??1)<0?1:2))
    if(buffer){
      this.melody=buffer
      this.play(0)
      return buffer.duration
    }
    // No recording for this station (or not loaded yet): the synthesized chime.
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
    return length
  }
  private recordings=new Map<string,AudioBuffer|null>()
  private playing?:AudioBufferSourceNode
  private melody?:AudioBuffer
  private left=0                 // seconds of departure melody still to play
  private afterMelody?:()=>void

  /** True until the departure melody has finished. The doors wait for this. */
  get busy(){return this.left>0}

  /** Count down in real time, so a faster simulation speed does not cut the melody short. */
  tick(dt:number){
    if(!this.busy)return
    this.left-=dt
    if(this.busy)return
    const next=this.afterMelody
    this.afterMelody=this.melody=this.playing=undefined
    next?.()
  }

  private play(from:number){
    const ctx=this.ctx!,src=ctx.createBufferSource(),g=ctx.createGain()
    src.buffer=this.melody!;g.gain.value=this.level()
    src.connect(g).connect(ctx.destination);src.start(0,from)
    this.playing=src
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
    if(name==='depart')this.preload(sim,sim.target)
    if(name==='approach'){
      const stop=sim.target.stop,last=sim.target.index===sim.final.index
      const n=stationName(stop)
      this.speak(isEnglish()?(last?`We will soon arrive at ${n}, the last stop.`:`The next station is ${n}.`)
        :last?`まもなく終点、${n}、${n}です。`:`まもなく、${n}、${n}です。`)
    }else if(name==='arrival'){
      const n=stationName(sim.current.stop),last=sim.current.index===sim.final.index
      this.speak(isEnglish()?(last?`${n}. This train terminates here. Thank you for riding.`:`This is ${n}.`)
        :last?`${n}、終点です。ご乗車ありがとうございました。`:`${n}、${n}です。`)
    }else if(name==='close'){
      const announce=()=>this.speak(tr('ドアが閉まります。ご注意ください。','The doors are closing. Please stand clear of the doors.'))
      this.left=this.chime(sim)
      if(this.busy)this.afterMelody=announce;else announce()
    }
  }

  /** Go quiet but remember where the melody was, for resume(). */
  pause(){
    this.horn(false)
    this.playing?.stop();this.playing=undefined
    window.clearTimeout(this.timer)
    try{window.speechSynthesis?.cancel()}catch{}
  }

  resume(){
    if(this.busy&&this.melody&&!this.playing)this.play(Math.max(0,this.melody.duration-this.left))
  }

  /** Silence everything for good: leaving the ride. */
  stop(){
    this.pause()
    this.left=0;this.afterMelody=this.melody=undefined
  }
}
