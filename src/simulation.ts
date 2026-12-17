import {clamp, destIndex, mix, progressAt, type Journey, type Vehicle} from './lines.ts'
import type {Course,Platform} from './course.ts'

export type Phase='open'|'closing'|'closed'|'driving'|'stopped'|'opening'|'missed'|'end'
export type Mode='ride'|'drive'
export type EventName='close'|'lock'|'unlock'|'opened'|'depart'|'arrival'|'brake'|'miss'|'approach'|'change'
export type Result={name:string;error:number;corrected:boolean;time:number;maxSpeed:number;score:number;automatic:boolean}
export const notchLabel=(n:number)=>n===-9?'非常':n<0?'B'+(-n):n>0?'P'+n:'N'
export const smooth=(t:number)=>.5-.5*Math.cos(clamp(t,0,1)*Math.PI)
export const arrivalWindow=1.25

/** All integration is in SI units. Longitudinal position is the middle of the formation. */
export class Simulation {
  course:Course
  plan:Journey
  mode:Mode
  phase:Phase='open'
  position=0
  speed=0
  accel=0
  notch=0
  doors=1
  dwell=5
  elapsed=0
  stage=0
  current:Platform
  target:Platform
  calls:Platform[]
  final:Platform
  results:Result[]=[]
  events:(name:EventName)=>void=()=>{}
  /** Return true to keep the doors open after the close button, e.g. during the departure melody. */
  doorsHeld:()=>boolean=()=>false
  driverAssist=false
  autoBraking=false
  overLimit=false
  distanceTravelled=0
  lastError=0
  private announcer=false
  private legTime=0
  private maximum=0
  private sped=0
  private corrected=false
  private manual=true
  private followError=0
  private referenceHold=false
  following=false
  followEnabled=true
  referenceAge=0
  constructor(course:Course,plan:Journey,mode:Mode){
    this.course=course;this.plan=plan;this.mode=mode
    const stations=course.stations
    const train=plan.train
    const start=course.travelIndex(plan.start)
    const last=course.travelIndex(destIndex(plan))
    this.final=stations[last>start?last:stations.length-1]
    if(start>=this.final.index) throw new RangeError('Choose the other direction at the terminal')
    const indices=train?.stopIndices??[]
    this.calls=stations.filter(st=>st.index>=start&&st.index<=this.final.index&&
      (st.index===start||st.index===this.final.index||!indices.length||indices.includes(st.i)))
    this.current=this.calls[0];this.target=this.calls[1]
    this.position=this.current.d
    this.notch=mode==='ride'?-4:0
    this.manual=mode==='drive'
    if(train&&train.to!==null){
      const next=stations[course.travelIndex(train.to)]
      if(next&&next.d>this.position){
        this.position=mix(this.position,next.d,clamp(train.progress,0,.985))
        this.speed=Math.min(16,this.lineSpeed/3.6*.85,Math.sqrt(1.1*this.remaining),Math.sqrt(1.3*(this.position-this.current.d)))
        this.doors=0;this.phase='driving';this.notch=0
      }
    }
  }
  get velocity(){return this.speed*3.6}
  get lineSpeed(){return this.course.limit(this.position)}
  get remaining(){return this.target.d-this.position}
  get stopped(){return this.phase!=='driving'&&this.phase!=='missed'}
  get score(){return this.results.length?Math.round(this.results.reduce((a,b)=>a+b.score,0)/this.results.length):0}
  get destination(){return this.final.stop.name}
  get progress(){return clamp((this.position-this.current.d)/(this.target.d-this.current.d||1),0,1)}
  get brakingDistance(){return this.speed*this.speed/(2*this.course.line.brake/3.6)+this.speed*.45}
  get reference(){return Math.min(this.course.suggested(this.position),Math.sqrt(1.32*Math.max(0,this.remaining))*3.6)}
  get left(){return this.current.side===-1?this.doors:0}
  get right(){return this.current.side===1?this.doors:0}
  /** Adapt cruise and dwell only. No received observation may move the train
   * by itself, override a player's controls or advance to a different stop. */
  observe(vehicle:Vehicle|undefined,sourceTime:number,now:number,rate:number){
    this.following=false;this.referenceHold=false;this.followError=0
    if(!this.followEnabled||this.mode!=='ride'||rate!==1||!vehicle||vehicle.basis!=='live'||
       this.plan.train?.id!==vehicle.id||vehicle.dir!==this.course.dir||vehicle.line!==this.course.line.code||
       now-vehicle.updatedAt>120000||now-sourceTime>40000)return
    const c=this.course,a=c.stations[c.travelIndex(vehicle.from)]
    const b=vehicle.to===null?a:c.stations[c.travelIndex(vehicle.to)]
    if(!a||!b||b.index<a.index)return
    const pos=mix(a.d,b.d,progressAt(vehicle,(now-sourceTime)*.001))
    const error=pos-this.position
    if(Math.abs(error)>380)return
    this.following=true
    this.referenceAge=Math.max(0,Math.round((now-vehicle.updatedAt)/1000))
    this.followError=error
    this.referenceHold=(vehicle.to===null&&a.index===this.current.index)||pos<this.position-40
    if(this.phase==='open'&&b.index>this.current.index&&this.stage>3)this.dwell=Math.min(this.dwell,1.1)
  }
  private setStage(phase:Phase){this.phase=phase;this.stage=0}
  private nextStop(){
    return this.calls.find(s=>s.index>this.current.index)??this.final
  }
  private depart(){
    if(this.current.index>=this.final.index)return
    this.target=this.nextStop()
    this.setStage('driving');this.events('depart')
    this.corrected=false;this.sped=0;this.maximum=0
    this.announcer=false;this.legTime=this.elapsed;this.manual=this.mode==='drive'
  }
  switchMode(){
    this.mode=this.mode==='ride'?'drive':'ride'
    this.notch=0
    if(this.mode==='ride'){
      this.manual=false
      if(this.phase==='open')this.dwell=2.7
    }
    this.events('change')
  }
  setNotch(n:number){
    if(this.mode==='ride'||(this.phase!=='closed'&&this.phase!=='driving'))return
    this.notch=clamp(Math.round(n),-9,5)
    if(this.notch===-9)this.events('brake')
    if(this.phase==='closed'&&this.notch>0)this.depart()
  }
  useDoor(){
    if(this.speed>.01)return
    if(this.phase==='open'){
      this.notch=0;this.setStage('closing');this.events('close')
    }else if(this.phase==='closed'||this.phase==='stopped'){
      this.setStage('opening');this.events('unlock')
    }
  }
  recover(){
    if(this.phase==='missed'||(this.phase==='driving'&&this.speed<.025&&Math.abs(this.remaining)<20)){
      this.corrected=true
      this.arrive()
    }
  }
  private arrive(){
    this.lastError=this.position-this.target.d
    this.results.push({name:this.target.stop.name,error:this.lastError,corrected:this.corrected,
      time:this.elapsed-this.legTime,maxSpeed:this.maximum,automatic:!this.manual,
      score:this.corrected?0:Math.max(0,Math.round(100-35*Math.abs(this.lastError)-Math.min(40,this.sped*2)))})
    this.speed=0;this.accel=0;this.notch=0;this.position=this.target.d
    this.current=this.target;this.target=this.nextStop()
    this.autoBraking=false;this.overLimit=false
    this.setStage('stopped');this.events('arrival')
  }
  /** Pass fixed or variable dt in seconds. Substeps avoid frame-rate dependent braking. */
  step(dt:number){
    if(!Number.isFinite(dt)||dt<=0)return
    for(let i=0,n=Math.ceil(dt*60);i<n;i++)this.integrate(dt/n)
  }
  private integrate(dt:number){
    if(this.phase==='end')return
    this.elapsed+=dt;this.stage+=dt
    const auto=this.mode==='ride',t=this.stage
    switch(this.phase){
      case 'open':
        if(auto&&(this.dwell-=dt)<=0&&(!this.referenceHold||this.stage>=41))this.useDoor()
        return
      case 'closing':
        if(this.doorsHeld()){this.stage=0;return}
        this.doors=1-smooth((t-1.48)/1.9)
        if(t>=3.6){this.setStage('closed');this.events('lock')}
        return
      case 'closed':
        if(auto&&t>.9)this.depart()
        return
      case 'opening':
        this.doors=smooth((t-.15)/1.82)
        if(t>=2.1){
          this.dwell=8.5
          this.setStage(this.current.index===this.final.index?'end':'open')
          this.events('opened')
        }
        return
      case 'stopped':
        if(auto&&t>.65)this.useDoor()
        return
      case 'missed':
        if(auto&&t>1.2)this.recover()
        return
    }
    const v=this.speed, line=this.course.line, grade=this.course.grade(this.position)
    const maximum=this.reference/3.6, dist=this.remaining
    const target=this.following&&auto&&dist>v*v/1.24+30?
      clamp(maximum+this.followError/17,Math.min(4.4,maximum),maximum):maximum
    const power=line.accel/3.6*Math.min(1,11/(v||1))
    const service=line.brake/3.6
    const drag=.014+.000086*v*v
    const rolling=-drag-grade*9.806
    let a=this.notch>0?power*this.notch/5+rolling:this.notch===-9?-1.31+rolling:this.notch*service/8+rolling
    const approach=dist<Math.max(1.3,(v*v)/(2*.665)+v*.14)
    this.autoBraking=false
    this.overLimit=v*3.6>this.lineSpeed+1
    if(auto||this.driverAssist){
      const demand=(v*v)/(2*Math.max(.03,dist))
      const brake=approach&&v>0.07||dist<.6
      let command=brake?-demand:clamp((target-v)*1.28,-service,power-drag)
      if(!brake&&v<target-.35)command=Math.max(.09,command)
      if(auto || (a>command && (brake||v>=target-.12))){
        a=clamp(command,-1.29,power)
        this.autoBraking=a<-.05
        if(auto)this.notch=a<-.04?-clamp(Math.round(-a/service*8),1,8):a>.028?clamp(Math.round(a/power*5),1,5):0
      }
    }
    // Emergency braking for a missed stop, followed by an explicit re-spot.
    if(dist< -arrivalWindow){
      a=-1.36;this.notch=-9
    }
    if(this.overLimit)this.sped+=dt
    if(v>.5&&dist<Math.max(95,v*14)&&!this.announcer){
      this.announcer=true;this.events('approach')
    }
    const jerk=auto?2.3:this.notch===-9?6:2.9
    if((auto||this.driverAssist)&&approach&&dist<12) this.accel=a
    else this.accel+=clamp(a-this.accel,-jerk*dt,jerk*dt)
    if(v<.005&&this.notch<=0&&!auto&&this.accel<0)this.accel=0
    this.speed=clamp(v+this.accel*dt,0,(line.max+5)/3.6)
    if(!auto&&this.notch<=0&&v<.005)this.speed=0
    const dx=(v+this.speed)*.5*dt
    this.position+=dx;this.distanceTravelled+=dx
    this.maximum=Math.max(this.maximum,this.velocity)
    if(this.remaining<-arrivalWindow){
      if(this.speed<=.02||this.remaining<-Math.min(120,this.course.halfTrain+20)){
        this.speed=0;this.accel=0;this.setStage('missed');this.events('miss')
      }
    }else if((this.speed<.04&&this.remaining<=arrivalWindow)||
      ((auto||this.driverAssist)&&this.remaining<.06&&this.remaining>=-.2&&this.speed<.5)){
      this.arrive()
    }
  }
}
