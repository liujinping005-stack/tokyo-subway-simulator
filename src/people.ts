import * as T from 'three'
import {prefs} from './ui.ts'
import {carSpace} from './train/shell'
import {getTrainSpec,type Train,type TrainSpec} from './train/index.ts'
import type {Course} from './course.ts'
import type {Simulation} from './simulation.ts'
import {mirror,nearestDoor,occupancy,pickClips,random,seatSpots,shuffle,standSpots,
  type ClipNames,type Crowd,type Spot} from './people-core.ts'

/**
 * Passengers: rigged character models from public/models/people/*.glb (the build lists them in
 * index.json). They sit and stand in the coach you are in, wait on the platform, and get on and off
 * while the doors are open. With no models in that folder nothing is created and nothing changes.
 */
interface Config{height?:number;sitDrop?:number;yaw?:number;clips?:ClipNames;perFile?:Record<string,Partial<Config>>}
interface Kind{
  scene:T.Object3D;clips:Map<string,T.AnimationClip>;names:ClipNames
  scale:number;lift:number;sitDrop:number;yaw:number
}
type Frame='car'|'world'
interface Step{frame:Frame;p:T.Vector3}
type Role='rider'|'alight'|'board'|'wait'|'vanish'
interface Slot extends Spot{seat:boolean;user?:Person}

const SPEED=1.45,AISLE=.32,WINDOW=7.2
let loaded:Promise<Kind[]>|undefined

/** Load every model once per page. Resolves to an empty list when there are none. */
export function loadPeople():Promise<Kind[]>{
  return loaded??=(async()=>{
    let index:{files?:string[];config?:Config}
    try{
      const r=await fetch('/models/people/index.json')
      if(!r.ok)return []
      index=await r.json()
    }catch{return []}
    const files=(index.files??[]).filter(f=>typeof f==='string'&&/\.glb$/i.test(f))
    if(!files.length)return []
    const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js')
    const loader=new GLTFLoader()
    const kinds:Kind[]=[]
    for(const file of files){
      try{
        const gltf=await loader.loadAsync('/models/people/'+encodeURIComponent(file))
        const cfg={...index.config,...index.config?.perFile?.[file]}
        gltf.scene.updateMatrixWorld(true)
        const box=new T.Box3().setFromObject(gltf.scene)
        const height=box.max.y-box.min.y
        if(!(height>.05))continue
        const scale=(cfg.height??1.66)/height
        const clips=new Map(gltf.animations.map(a=>[a.name,a]))
        kinds.push({scene:gltf.scene,clips,names:pickClips([...clips.keys()],cfg.clips),
          scale,lift:-box.min.y*scale,sitDrop:cfg.sitDrop??0,yaw:cfg.yaw??0})
      }catch(error){console.warn('passenger model',file,error)}
    }
    return kinds
  })()
}

class Person{
  root=new T.Group()
  model:T.Object3D
  mixer:T.AnimationMixer
  actions:{idle?:T.AnimationAction;walk?:T.AnimationAction;sit?:T.AnimationAction}={}
  pose?:'idle'|'walk'|'sit'
  path:Step[]=[]
  delay=0
  speed=SPEED*(.85+Math.random()*.35)
  role:Role='rider'
  frame:Frame='world'
  slot?:Slot
  aim?:Slot
  car=0
  shrink=-1
  grow=1
  far=false
  constructor(public kind:Kind,clone:(o:T.Object3D)=>T.Object3D,phase:number){
    this.model=clone(kind.scene)
    this.model.scale.setScalar(kind.scale*(.96+phase*.08))
    this.model.position.y=kind.lift*(.96+phase*.08)
    this.model.rotation.y=kind.yaw
    this.root.add(this.model)
    this.mixer=new T.AnimationMixer(this.model)
    for(const key of ['idle','walk','sit'] as const){
      const name=kind.names[key],clip=name?kind.clips.get(name):undefined
      if(clip)this.actions[key]=this.mixer.clipAction(clip)
    }
    this.actions.walk?.setEffectiveTimeScale(.9+phase*.3)
  }
  play(pose:'idle'|'walk'|'sit',phase=0){
    if(this.pose===pose)return
    const next=this.actions[pose]??this.actions.idle
    const prev=this.pose?this.actions[this.pose]??this.actions.idle:undefined
    this.pose=pose
    // The model sinks a little when seated, because sitting clips keep the hips high.
    this.model.position.y=this.kind.lift*this.model.scale.y/this.kind.scale-(pose==='sit'?this.kind.sitDrop:0)
    if(!next||next===prev)return
    next.reset().setEffectiveWeight(1).play()
    next.time=phase*(next.getClip().duration||1)
    if(prev)prev.crossFadeTo(next,.22,false)
  }
}

export class People{
  private readonly spec:TrainSpec
  private readonly clone:(o:T.Object3D)=>T.Object3D
  private readonly people=new Set<Person>()
  private level:Crowd='normal'
  private car=-1
  private slots:{seats:Slot[];stands:Slot[]}={seats:[],stands:[]}
  private lastElapsed=0
  private clock=0
  private spawned=-1
  private flowStop=-1
  private leaveAt=-1
  private stopSide=1
  private cap=70
  private rnd=random(7)
  private carsRef:T.Group[]=[]

  static async create(scene:T.Scene,train:Train,course:Course,sim:Simulation){
    const kinds=await loadPeople()
    if(!kinds.length)return null
    const {clone}=await import('three/addons/utils/SkeletonUtils.js')
    return new People(scene,train,course,sim,kinds,clone as (o:T.Object3D)=>T.Object3D)
  }
  private constructor(private scene:T.Scene,private train:Train,private course:Course,private sim:Simulation,
    private kinds:Kind[],clone:(o:T.Object3D)=>T.Object3D){
    this.spec=getTrainSpec(course.line.code)
    this.clone=clone
    this.carsRef=train.cars
    this.lastElapsed=sim.elapsed
    this.setCrowd(prefs.crowd)
  }
  /** Everything the scene should treat as part of the train, e.g. for reflection probes. */
  roots(){return [...this.people].map(p=>p.root)}

  setCrowd(level:Crowd){
    this.level=level
    this.cap=prefs.quality==='low'?36:prefs.quality==='high'?110:70
    this.clear()
    if(this.car>=0)this.populate()
  }
  /** The coach whose interior is visible. Its passengers are the ones that matter. */
  setCar(index:number){
    if(index===this.car)return
    this.car=index
    this.clear()
    this.layout()
    this.populate()
    if(this.sim.stopped&&this.level!=='off')this.spawnWaiters(this.sim.current)
  }
  /** After the train was rebuilt (language change). */
  rebind(train:Train){
    this.clear()
    this.train=train;this.carsRef=train.cars
    this.layout();this.populate()
  }
  dispose(){
    this.clear()
    for(const k of this.kinds)k.scene.traverse(o=>{
      if(o instanceof T.Mesh){
        o.geometry.dispose()
        for(const m of Array.isArray(o.material)?o.material:[o.material]){
          for(const v of Object.values(m))if(v instanceof T.Texture)v.dispose()
          m.dispose()
        }
      }
    })
    loaded=undefined
  }

  private clear(){
    for(const p of this.people)this.remove(p,false)
    this.people.clear()
    this.spawned=-1;this.flowStop=-1;this.leaveAt=-1
  }
  private remove(p:Person,forget=true){
    p.mixer.stopAllAction()
    p.root.removeFromParent()
    if(p.slot?.user===p)p.slot.user=undefined
    if(p.aim?.user===p)p.aim.user=undefined
    if(forget)this.people.delete(p)
  }

  // ---------- the coach you are in -------------------------------------------------------------
  private reversed(i=this.car){return i===this.carsRef.length-1&&i>0}
  private isCab(i=this.car){return i===0||i===this.carsRef.length-1}
  private layout(){
    const i=this.car
    if(i<0||i>=this.carsRef.length){this.slots={seats:[],stands:[]};return}
    const f=this.spec,cab=this.isCab(i),g=carSpace(f,cab)
    const m=(s:Spot,seat:boolean):Slot=>({...mirror(s,this.reversed(i)),seat})
    this.slots={seats:seatSpots(f,g,cab).map(s=>m(s,true)),stands:standSpots(f,g,cab).map(s=>m(s,false))}
  }
  private create(frame:Frame,seed=this.rnd()){
    const kind=this.kinds[Math.floor(seed*this.kinds.length)%this.kinds.length]
    const p=new Person(kind,this.clone,this.rnd())
    p.frame=frame
    return p
  }
  private put(p:Person,frame:Frame,pos:T.Vector3,yaw:number){
    const parent=frame==='car'?this.carsRef[this.car]:this.scene
    if(!parent)return
    p.frame=frame
    parent.add(p.root)
    p.root.position.copy(pos)
    p.root.rotation.set(0,yaw,0)
    this.people.add(p)
  }
  private populate(){
    if(this.level==='off'||this.car<0||!this.carsRef[this.car])return
    const occ=occupancy(this.level,this.slots.seats.length,this.slots.stands.length)
    const rnd=random(this.sim.current.index*31+this.car*7+3)
    const y=this.train.floor
    const seats=shuffle([...this.slots.seats],rnd).slice(0,occ.seats)
    const stands=shuffle([...this.slots.stands],rnd).slice(0,occ.stands)
    for(const slot of [...seats,...stands]){
      if(this.people.size>=this.cap)break
      if(slot.user)continue
      const p=this.create('car',rnd());p.role='rider'
      this.put(p,'car',new T.Vector3(slot.x,y,slot.z),slot.yaw+(slot.seat?0:(rnd()-.5)*.8))
      p.car=this.car;p.slot=slot;slot.user=p
      p.play(slot.seat&&p.actions.sit?'sit':'idle',rnd())
    }
  }

  // ---------- stops ------------------------------------------------------------------------
  /** Doors on the platform side of the train, in coach coordinates. */
  private doorSide(){return this.stopSide>0?1:-1}
  /** A spot on the platform for a coach, relative to where that coach stands at the stop. */
  private platformPoint(stop:{d:number},car:number,x:number,z:number,out=new T.Vector3()){
    const c=this.course,pos=stop.d+c.halfTrain-this.train.length*(car+.5)-z
    const p=c.coach(pos)
    out.set(p.x-p.dz*x,p.y+this.train.floor-.026,p.z+p.dx*x)
    return out
  }
  private carPoint(x:number,y:number,z:number){return new T.Vector3(x,y,z)}
  private spawnWaiters(stop:{d:number;index:number;side:number;edge:number;width?:number}){
    if(this.spawned===stop.index)return
    this.spawned=stop.index
    this.stopSide=stop.side>0?1:-1
    if(this.level==='off'||this.car<0)return
    const occ=occupancy(this.level,this.slots.seats.length,this.slots.stands.length)
    const side=this.doorSide(),edge=stop.edge||1.55
    const room=Math.min(2.3,Math.max(.7,(stop.width||5)-edge-1.2))
    const rnd=random(stop.index*53+this.car)
    const from=Math.max(0,this.car-2),to=Math.min(this.carsRef.length-1,this.car+2)
    for(let car=from;car<=to;car++){
      for(const dz of this.spec.doors){
        const n=Math.round(occ.door*(car===this.car?.9:.55)*(.5+rnd()))
        for(let k=0;k<n&&this.people.size<this.cap;k++){
          const lateral=side*(edge+.75+rnd()*room)
          const along=dz+(rnd()<.5?-1:1)*(.45+rnd()*.7)
          const here=this.platformPoint(stop,car,lateral,along)
          const p=this.create('world',rnd());p.role='wait';p.car=car
          const face=this.carsRef[car].rotation.y
          this.put(p,'world',here,face+(side>0?-Math.PI/2:Math.PI/2)+(rnd()-.5)*.5)
          p.root.visible=false
          p.play('idle',rnd())
        }
      }
    }
  }

  /** Seconds a person needs for a path, from where they are, counting only steps that stay in one frame. */
  private travel(p:Person,steps:Step[],upto=steps.length){
    let at=p.root.position.clone(),frame=p.frame,len=0
    for(const s of steps.slice(0,upto)){
      if(s.frame===frame)len+=Math.hypot(s.p.x-at.x,s.p.z-at.z)
      at=s.p;frame=s.frame
    }
    return len/p.speed
  }

  /** Doors have opened: people get off, then the others get on. */
  private flow(){
    const stop=this.sim.current
    if(this.flowStop===stop.index)return
    this.flowStop=stop.index
    this.stopSide=stop.side>0?1:-1
    this.spawnWaiters(stop)
    const final=stop.index===this.sim.final.index
    const side=this.doorSide(),floor=this.train.floor,edge=stop.edge||1.55
    const rnd=random(stop.index*17+this.car*3+11)
    const riders=[...this.people].filter(p=>p.role==='rider')
    const leaving=shuffle(riders,rnd).slice(0,final?riders.length:Math.round(riders.length*(.25+rnd()*.2)))
    let t=.1
    for(const p of leaving){
      const door=nearestDoor(this.spec.doors,p.root.position.z)
      const out=this.platformPoint(stop,this.car,side*(edge+.9),door)
      const far=this.platformPoint(stop,this.car,side*(edge+1.1+rnd()),door+(rnd()<.5?-1:1)*(6+rnd()*8))
      const path:Step[]=[
        {frame:'car',p:this.carPoint(side*AISLE,floor,p.root.position.z)},
        {frame:'car',p:this.carPoint(side*AISLE,floor,door)},
        {frame:'car',p:this.carPoint(side*(this.spec.width/2-.15),floor,door)},
        {frame:'world',p:out},{frame:'world',p:far}]
      // Whoever could not be out of the door before it closes simply stays in their seat.
      if(t+this.travel(p,path,3)>WINDOW)continue
      p.role='alight';p.delay=t;t+=.25+rnd()*.5
      if(p.slot){p.slot.user=undefined;p.slot=undefined}
      p.path=path
    }
    // Waiting passengers board the nearest coach; the ones at other coaches just walk in and are gone.
    const free=(seat:boolean)=>(seat?this.slots.seats:this.slots.stands).filter(s=>!s.user)
    const target=occupancy(this.level,this.slots.seats.length,this.slots.stands.length)
    let room=Math.max(0,target.seats+target.stands-(riders.length-leaving.length))+Math.round(rnd()*2)
    let b=.9
    for(const p of [...this.people].filter(q=>q.role==='wait')){
      const door=nearestDoor(this.spec.doors,this.zOn(p))
      const here=p.root.position.clone()
      const inside=p.car===this.car&&room>0&&(free(true).length+free(false).length)>0
      if(!inside&&p.car===this.car){continue}
      if(!inside&&rnd()<.35)continue
      const out=this.platformPoint(stop,p.car,side*(edge+.55),door)
      const path:Step[]=[{frame:'world',p:here},{frame:'world',p:out}]
      let slot:Slot|undefined
      if(inside){
        const seat=rnd()<.6&&free(true).length>0&&p.actions.sit
        const list=free(!!seat).length?free(!!seat):free(!seat)
        slot=list[Math.floor(rnd()*list.length)]
        path.push(
          {frame:'car',p:this.carPoint(side*(this.spec.width/2-.15),floor,door)},
          {frame:'car',p:this.carPoint(side*AISLE,floor,door)},
          {frame:'car',p:this.carPoint(slot.seat?0:slot.x,floor,slot.z)},
          {frame:'car',p:this.carPoint(slot.x,floor,slot.z)})
      }
      if(b+this.travel(p,path)>WINDOW){slot=undefined;if(inside)continue}
      p.role=slot?'board':'vanish';p.delay=b;b+=.3+rnd()*.4
      p.path=slot?path:path.slice(0,2)
      if(slot){slot.user=p;p.aim=slot;room--}
    }
  }
  /** Position of a platform person measured along the coach, in coach coordinates. */
  private zOn(p:Person){
    const car=this.carsRef[p.car]
    if(!car)return 0
    car.updateMatrixWorld(true)
    return car.worldToLocal(p.root.position.clone()).z
  }

  /** Doors are closing: everybody who is still on the way is put in their place or removed. */
  private settle(){
    const floor=this.train.floor
    for(const p of [...this.people]){
      if(p.role==='board'&&p.aim){
        const s=p.aim
        this.put(p,'car',new T.Vector3(s.x,floor,s.z),s.yaw)
        p.role='rider';p.slot=s;p.aim=undefined;p.path=[];p.delay=0
        p.play(s.seat&&p.actions.sit?'sit':'idle')
      }else if((p.role==='alight'||p.role==='vanish')&&p.frame==='car'){
        this.remove(p)
      }
    }
  }

  /** Called with the simulation's events. */
  event(name:string){
    if(this.level==='off'||!this.kinds.length)return
    if(name==='approach'){
      const t=this.sim.target
      if(t)this.spawnWaiters(t)
    }else if(name==='arrival'){
      this.spawnWaiters(this.sim.current)
    }else if(name==='opened'){
      this.flow()
    }else if(name==='close'){
      this.settle()
    }else if(name==='depart'){
      this.leaveAt=this.clock+9
    }
  }

  // ---------- per frame --------------------------------------------------------------------
  update(camera:T.Camera){
    const e=this.sim.elapsed
    const dt=Math.min(.1,Math.max(0,e-this.lastElapsed));this.lastElapsed=e
    if(dt<=0&&this.people.size===0)return
    this.clock+=dt
    if(this.leaveAt>=0&&this.clock>this.leaveAt){
      this.leaveAt=-1
      for(const p of [...this.people])if(p.role==='wait'||p.role==='vanish')this.remove(p)
    }
    const stopD=(this.sim.stopped?this.sim.current:this.sim.target).d
    const near=Math.abs(this.sim.position-stopD)<110
    const eye=new T.Vector3(),at=new T.Vector3()
    camera.getWorldPosition(eye)
    for(const p of this.people){
      if(p.role==='wait')p.root.visible=near
      if(p.delay>0){p.delay-=dt}
      else if(p.path.length)this.walk(p,dt)
      else if(p.shrink>=0)this.fade(p,dt)
      p.root.getWorldPosition(at)
      const dist=at.distanceTo(eye)
      p.far=dist>46
      if(p.frame==='car'&&dist<.42)p.root.visible=false
      else if(p.role!=='wait')p.root.visible=true
      if(!p.far)p.mixer.update(dt)
    }
  }
  private walk(p:Person,dt:number){
    const step=p.path[0]
    if(p.frame!==step.frame){
      const parent=step.frame==='car'?this.carsRef[this.car]:this.scene
      if(parent){parent.attach(p.root);p.root.rotation.x=0;p.root.rotation.z=0;p.frame=step.frame}
    }
    const pos=p.root.position,to=step.p
    const dx=to.x-pos.x,dz=to.z-pos.z,dy=to.y-pos.y
    const d=Math.hypot(dx,dz)
    const move=p.speed*dt
    p.play('walk')
    if(d>.03){
      const aim=Math.atan2(dx,dz)
      let diff=aim-p.root.rotation.y
      diff=Math.atan2(Math.sin(diff),Math.cos(diff))
      p.root.rotation.y+=diff*Math.min(1,dt*9)
    }
    if(d<=move+.02){
      pos.copy(to)
      p.path.shift()
      if(!p.path.length)this.arrive(p)
    }else{
      pos.x+=dx/d*move;pos.z+=dz/d*move;pos.y+=dy/d*move
    }
  }
  private arrive(p:Person){
    if(p.role==='board'&&p.aim){
      const s=p.aim
      p.role='rider';p.slot=s;p.aim=undefined
      p.root.rotation.y=s.yaw
      p.play(s.seat&&p.actions.sit?'sit':'idle')
    }else if(p.role==='alight'||p.role==='vanish'){
      p.shrink=0
    }else p.play('idle')
  }
  private fade(p:Person,dt:number){
    p.shrink+=dt
    const k=Math.max(0,1-p.shrink/.7)
    p.root.scale.setScalar(k)
    if(k<=0)this.remove(p)
  }
}
