import * as T from 'three'
import {type Course} from '../course.ts'
import type {CameraType} from '../game.ts'
import {clamp, mix, smoothstep, type Network, type Vehicle} from '../lines.ts'
import type {Simulation} from '../simulation.ts'
import {makeTrain,preloadTrainAds,type Train} from '../train/index.ts'
import {People} from '../people.ts'
import {prefs} from '../ui.ts'
import {tr} from '../i18n.ts'
import {Surfaces,lightingMode,type LightMode} from './materials.ts'
import {PI,type Batch} from './geometry.ts'
import {gapAt,isTube,trackSection} from './way.ts'
import {Station} from './station.ts'
import {exterior} from './exterior.ts'
import {Film} from './post.ts'
import {ResolutionPolicy} from './adaptive.ts'
import {Skyline} from './cityscape.ts'
import {Traffic} from './traffic.ts'
import {Rivers} from './rivers.ts'

const worldUp=new T.Vector3(0,1,0)
const len=60
const viewSettings={passenger:65,cab:68,window:61,exterior:53,front:67}
const skyBlue=new T.Color(0x91b2ca),night=new T.Color(0x17283c),dusk=new T.Color(0xb38f88)
const dark=new T.Color(0x060910),inside=new T.Color(0x101a23)
const sunlit=new T.Color(0xfff4e5),sunset=new T.Color(0xffc8a0),moonlit=new T.Color(0x94b6ef)
export class RailWorld {
  renderer:T.WebGLRenderer
  film:Film
  scene=new T.Scene()
  camera=new T.PerspectiveCamera(65,16/9,.035,2410)
  train!:Train
  net:Network
  mode:CameraType
  sim:Simulation
  kit=new Surfaces()
  course:Course
  private stations=new Map<number,Station>()
  private track=new Map<number,Batch>()
  private core=-999
  private city:Skyline
  private rivers:Rivers
  traffic?:Traffic
  people?:People
  private peopleStarting=false
  private snapshot?:{vehicles:Vehicle[],now:number}
  car=0
  sitting=false
  private aimSide=1
  get riding(){return this.mode==='passenger'||this.mode==='window'}
  get listenerCar(){return this.riding?this.car:0}
  private ambient=new T.HemisphereLight(0xe1edff,0x887568,1.1)
  private direct=new T.DirectionalLight(0xfff2d8,1.39)
  private lamp=new T.SpotLight(0xfff4dd,240,147,.38,.64,1.23)
  private fill=new T.SpotLight(0xe5ebff,78,46,.76,.86,1.48)
  private dots=[0,1,2,3].map(()=>new T.PointLight(0xffedce,10,12,1.75))
  private bounce=new T.PointLight(0xd4edff,6,9,1.96)
  private fog=new T.FogExp2(0x070c12,.012)
  private pmrem?:T.PMREMGenerator
  private env?:T.WebGLCubeRenderTarget
  private localEnv?:T.WebGLCubeRenderTarget
  private reflectionAt=-1
  private shadowPlane=new T.PlaneGeometry()
  private contacts:T.Mesh[]=[]
  private day:LightMode='day'
  private rot={x:0,y:0}
  private fov=0
  private eyeDistance=0
  private portals:{at:number;out:number}[]=[]
  private point=new T.Vector3()
  private focus=new T.Vector3()
  private resolution=new ResolutionPolicy()
  private closed=false
  private loaded=false
  private canvas:HTMLCanvasElement
  private offset=0
  private seat=0
  private signal=new AbortController()
  onDrag:()=>void=()=>{}
  constructor(canvas:HTMLCanvasElement,sim:Simulation,net:Network,mode:CameraType,feed?:{vehicles:Vehicle[],now:number}){
    this.canvas=canvas;this.snapshot=feed
    this.renderer=new T.WebGLRenderer({canvas,powerPreference:'high-performance',antialias:false,alpha:false,stencil:false})
    this.renderer.info.autoReset=false
    this.renderer.shadowMap.enabled=prefs.quality!=='low'
    this.renderer.shadowMap.type=T.PCFShadowMap
    this.renderer.toneMapping=T.NoToneMapping
    this.renderer.outputColorSpace=T.SRGBColorSpace
    this.film=new Film(this.renderer)
    this.sim=sim;this.course=sim.course;this.net=net;this.mode=mode
    for(const [i,[at,under]] of sim.course.track.zones.entries()){
      if(i&&sim.course.track.zones[i-1][1]!==under)this.portals.push({at,out:under?-1:1})
    }
    this.city=new Skyline(this.scene,this.kit,this.course)
    this.rivers=new Rivers(this.course,this.kit,this.scene)
    this.scene.fog=this.fog
    this.direct.castShadow=true
    this.direct.shadow.mapSize.set(2048,2048)
    Object.assign(this.direct.shadow.camera,{top:16,bottom:-16,left:-16,right:16,near:1,far:64})
    this.direct.shadow.camera.updateProjectionMatrix()
    this.direct.shadow.bias=-.00027;this.direct.shadow.normalBias=.014;this.direct.shadow.radius=4.2
    this.lamp.castShadow=true
    this.lamp.shadow.mapSize.set(1024,1024)
    this.lamp.shadow.bias=-.00026;this.lamp.shadow.normalBias=.021;this.lamp.shadow.radius=2.1
    this.scene.add(this.ambient,this.direct,this.direct.target,this.lamp,this.lamp.target,this.fill,this.fill.target,this.bounce,...this.dots)
    this.resize()
    this.attach()
  }
  async open(progress:(message:string)=>void){
    progress(tr('軌道とマテリアルを読み込み中','Loading track and materials'))
    const sim=this.sim
    await Promise.all([
      this.kit.load(v=>{if(!this.closed)progress(tr('照明とマテリアル　','Lighting and materials · ')+Math.round(v*100)+'%')},this.course.line.code==='G'),
      this.city.load(),this.rivers.load(),preloadTrainAds(),
      document.fonts.load('700 45px "Noto Sans JP Variable"',sim.course.line.stops.map(s=>s.name).join('')+'出口停先発各駅停車方面号車優先席'),
      document.fonts.load('700 45px "Inter Variable"','1234567890 TOKYO SUBWAY'),
      document.fonts.load('600 30px "Barlow Condensed"','0123456789 ABC Ginza')
    ])
    if(this.closed)return
    progress(tr('車両・ホームを配置中','Setting up trains and platforms'))
    this.pmrem=new T.PMREMGenerator(this.renderer)
    this.env=this.pmrem.fromEquirectangular(this.kit.stationEnv)
    this.scene.environment=this.env.texture
    this.buildTrain()
    void this.startPeople()
    if(this.snapshot)this.traffic=new Traffic(this.scene,this.course,sim.position,this.snapshot.vehicles,this.snapshot.now)
    this.contacts=this.train.cars.map(()=>{
      const mesh=new T.Mesh(this.shadowPlane,this.kit.material('shadow'))
      mesh.scale.set(this.train.width*1.83,this.train.length*1.57,1)
      mesh.renderOrder=1
      this.scene.add(mesh)
      return mesh
    })
    this.switchTo(this.mode)
    this.updateSettings()
    if(this.film.colorSpace==='HDR'&&prefs.quality!=='low')this.film.blendProbe(this.env,this.env,.5)
    const buildings=this.city.prepare(this.day)
    this.advance()
    this.locate()
    this.lights(false)
    progress(tr('光源と反射を準備中','Preparing lights and reflections'))
    try{
      await this.film.prepare(this.scene,this.camera)
    }finally{buildings?.dispose()}
    if(this.closed)return
    this.loaded=true
    this.render()
  }
  /** Passengers appear only when there are models in public/models/people and the setting is on. */
  private async startPeople(){
    if(this.people||this.peopleStarting||prefs.crowd==='off')return
    this.peopleStarting=true
    try{
      const made=await People.create(this.scene,this.train,this.course,this.sim)
      if(!made)return
      if(this.closed){made.dispose();return}
      this.people=made
      made.setCar(this.listenerCar)
    }catch(error){console.warn('passengers',error)}
    finally{this.peopleStarting=false}
  }
  private buildTrain(){
    const sim=this.sim
    this.train=makeTrain(this.course.line.code,sim.destination,sim.plan.train?.number??'21S',this.course.line.stops,
      {calls:sim.calls.map(st=>st.stop),type:sim.plan.train?.type})
    this.train.setInteriorCar(this.listenerCar)
    this.scene.add(...this.train.cars)
    for(const car of this.train.cars)car.traverse(o=>{
      if(o instanceof T.Mesh){
        o.castShadow=!o.material.transparent
        o.receiveShadow=true
      }
    })
  }
  refreshLanguage(){
    this.train?.refreshLanguage()
    for(const station of this.stations.values())station.labels.refreshLanguage()
  }
  /** Printed textures and signs depend on the railway identity. Rebuild
   * only their owners, preserving the exact trip, opposite traffic, camera
   * pose, audio clock and interior selection, including while paused. */
  refreshIdentity(){
    if(!this.loaded||this.closed)return
    this.train.dispose()
    this.buildTrain()
    this.people?.rebind(this.train)
    this.traffic?.refreshIdentity()
    for(const s of this.stations.values())s.dispose()
    this.stations.clear()
    this.core=-999
    this.reflectionAt=-1
    this.render()
  }
  private attach(){
    const signal=this.signal.signal
    const c=this.canvas
    const pointers=new Map<number,[number,number]>()
    let previous=0
    c.addEventListener('pointerdown',e=>{
      c.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);previous=0
    },{signal})
    c.addEventListener('pointermove',e=>{
      const p=pointers.get(e.pointerId)
      if(!p)return
      const dx=e.clientX-p[0],dy=e.clientY-p[1]
      pointers.set(e.pointerId,[e.clientX,e.clientY])
      if(pointers.size===2){
        const [a,b]=[...pointers.values()]
        const dist=Math.hypot(a[0]-b[0],a[1]-b[1])
        if(previous)this.fov=clamp(this.fov-(dist-previous)*.22,-29,22)
        previous=dist
      }else{
        this.look(dx,dy)
      }
      this.onDrag()
    },{signal})
    for(const k of ['pointerup','pointercancel'] as const)c.addEventListener(k,e=>pointers.delete(e.pointerId),{signal})
    c.addEventListener('wheel',e=>{e.preventDefault();this.fov=clamp(this.fov+e.deltaY*.029,-29,22);this.onDrag()},{signal,passive:false})
    c.addEventListener('dblclick',()=>{this.reset();this.onDrag()},{signal})
  }
  look(dx:number,dy:number){
    this.rot.x+=dx*.00435;this.rot.y=clamp(this.rot.y+dy*.0038,-1.18,1.18)
    if(this.mode==='cab'||this.mode==='front')this.rot.x=clamp(this.rot.x,-1.46,1.46)
  }
  switchTo(mode:CameraType){
    this.mode=mode;this.fov=0;this.rot={x:0,y:0};this.offset=0;this.seat=0
    this.train?.setInteriorCar(this.listenerCar)
    this.people?.setCar(this.listenerCar)
    this.sitting=false
    this.aimSide=(this.sim.stopped?this.sim.current:this.sim.target).side
  }
  passengerChoice(index:number,sitting:boolean){
    this.car=clamp(index,0,this.train.cars.length-1)
    this.train.setInteriorCar(this.car)
    this.people?.setCar(this.car)
    if(this.mode==='window'&&sitting)this.switchTo('passenger')
    this.sitting=sitting;this.offset=0;this.seat=0;this.rot={x:0,y:0}
    this.train.cars[this.car].traverse(o=>{
      if(o instanceof T.Mesh){o.castShadow=!o.material.transparent;o.receiveShadow=true}
    })
  }
  walk(forward:number,across:number){
    if(!this.riding||this.sitting)return
    const len=this.train.length
    const yaw=this.rot.x-(this.mode==='window'?this.aimSide*1.32:0)
    this.offset=clamp(this.offset+forward*Math.cos(yaw)-across*Math.sin(yaw),-len*.68,len*.07)
    this.seat=clamp(this.seat+across*Math.cos(yaw)+forward*Math.sin(yaw),-.56,.58)
  }
  reset(){
    this.fov=0;this.rot={x:0,y:0};this.offset=0;this.seat=0
  }
  resize(w?:number,h?:number){
    if(!w||!h){w=this.canvas.clientWidth||window.innerWidth;h=this.canvas.clientHeight||window.innerHeight}
    const quality=prefs.quality
    const ratio=Math.min(quality==='high'?2:quality==='low'?1:1.55,devicePixelRatio||1)
    const cap=quality==='high'?4200000:quality==='low'?960000:2500000
    const m=this.resolution.scale*Math.min(ratio,Math.sqrt(cap/(w*h)))
    const width=Math.round(w*m),height=Math.round(h*m)
    this.renderer.setSize(width,height,false);this.film.resize(width,height,quality!=='low',quality==='low'?0:4)
    this.camera.aspect=w/h;this.camera.updateProjectionMatrix()
  }
  updateSettings(){
    this.day=lightingMode(prefs.light)
    if(this.people)this.people.setCrowd(prefs.crowd);else if(this.loaded)void this.startPeople()
    this.reflectionAt=-1
    this.renderer.shadowMap.enabled=prefs.quality!=='low'
    this.resolution.reset()
    this.resize()
  }
  private advance(){
    const c=this.course,d=this.sim.position,key=Math.floor(d/len)
    if(key!==this.core){
      this.core=key
      const back=Math.ceil((c.halfTrain+105)/len),front=Math.ceil((c.halfTrain+330)/len)
      for(const [i,b] of this.track)if(i<key-back||i>key+front){b.dispose();this.track.delete(i)}
      for(let i=key-back;i<=key+front;i++){
        if(!this.track.has(i)){
          const b=trackSection(c,this.kit,i*len,(i+1)*len)
          this.track.set(i,b);this.scene.add(b.group)
        }
      }
      for(const [i,b] of this.stations)if(b.st.d<d-340||b.st.d>d+740){b.dispose();this.stations.delete(i)}
      for(const s of c.stations)if(s.d>=d-290&&s.d<d+680&&!this.stations.has(s.index)){
        const station=new Station(c,this.kit,s,this.net,this.scene,this.renderer)
        this.stations.set(s.index,station)
      }
    }
    let budget=true
    for(const s of this.stations.values()){
      if(s.pending){
        const immediate=!this.loaded||s.st.d-d<435
        if(budget||immediate){s.prepare(immediate);budget=false}
      }
      if(!s.pending)s.update(s.st.index===this.sim.current.index?this.sim.doors:0)
    }
    this.city.update(d,this.day)
    this.rivers.update(d,this.sim.elapsed,this.day)
  }
  private locate(){
    const sim=this.sim,c=this.course,d=sim.position,t=this.train
    const front=d+c.halfTrain
    const moving=Math.min(1,sim.speed*.12),time=sim.elapsed
    const strength=prefs.shake?moving:0
    for(let i=0;i<t.cars.length;i++){
      const car=t.cars[i],pos=front-t.length*(i+.5),p=c.coach(pos)
      const yaw=p.yaw
      const sway=strength*(Math.sin((time+i*.3)*4.7)*.003+Math.sin(pos*.59)*.0019+Math.sin(pos*.32)*.0015)
      const cant=clamp(c.curvature(pos)*sim.speed**2*.014,-.036,.036)
      car.position.set(p.x,p.y+Math.cos(pos*3.87)*strength*.0017,p.z)
      car.rotation.set(p.pitch+strength*Math.sin(time*3.8)*.0008,yaw,sway-cant,'YXZ')
      const contact=this.contacts[i]
      contact.position.copy(car.position);contact.position.y+=.034
      contact.rotation.set(p.pitch-PI/2,yaw,0,'YXZ')
    }
    t.update(sim.velocity,sim.notch,sim.left,sim.right,time,sim.stopped?sim.current.stop.name:sim.target.stop.name,sim.stopped,sim.lineSpeed)
    this.people?.update(this.camera)
    const a=t.cars[this.listenerCar]
    const camera=this.camera,mode=this.mode
    const small=Math.max(0,1.28-camera.aspect)
    camera.fov=clamp(viewSettings[mode]+this.fov+small*17,25,92)
    camera.updateProjectionMatrix()
    const face=sim.stopped?sim.current.side:mix(sim.current.side,sim.target.side,smoothstep(.24,.76,sim.progress))
    const turn=this.rot.x
    const tilt=this.rot.y
    if(mode==='exterior'){
      const {x:delta,d:pd,height}=exterior(c,front,face,turn,tilt,small)
      this.eyeDistance=pd
      const p=c.place(pd,delta,height)
      this.point.set(p.x,p.y,p.z)
      const a=c.place(front-1.62,delta*.24,t.height*.5+tilt*.9)
      this.focus.set(a.x,a.y,a.z)
      camera.position.copy(this.point);camera.up.copy(worldUp);camera.lookAt(this.focus)
    }else{
      let yaw=0,pitch=0
      if(mode==='cab'){this.point.copy(t.cab);pitch=-.127}
      if(mode==='front'){this.point.set(0,t.floor+1.36,-t.length/2-.22);pitch=-.046}
      if(mode==='passenger'){
        this.point.copy(t.passenger);pitch=-.089
        if(this.sitting){
          this.point.set(-this.aimSide*(t.width/2-.432),t.floor+1.13,t.doors.length===4?0:(t.doors[1]+t.doors[2])/2)
          yaw=-this.aimSide*1.16;pitch=-.012
        }
      }
      if(mode==='window'){this.point.set(.12*this.aimSide,t.floor+1.4,t.doors.at(-1)!-.08);yaw=-this.aimSide*1.32;pitch=-.04}
      if(this.riding){this.point.z=clamp(this.point.z+this.offset,-t.length/2+2.9,t.length/2-(this.car===t.cars.length-1?2.92:1));this.point.x+=this.seat}
      this.eyeDistance=front-(this.listenerCar+.5)*t.length-this.point.z
      camera.position.copy(this.point).applyQuaternion(a.quaternion).add(a.position)
      camera.quaternion.copy(a.quaternion)
      camera.rotateY(yaw+turn)
      camera.rotateX(clamp(pitch+tilt-.0015*sim.accel,-1.46,1.46))
    }
  }
  private lights(probes=true){
    const sim=this.sim,c=this.course,head=sim.position+c.halfTrain
    const camd=this.eyeDistance
    const s=c.nearest(camd),pt=c.frame(camd)
    const underground=c.tunnel(camd)
    const station=1-smoothstep(s.half-2,s.half+19,Math.abs(camd-s.d))
    const light=this.day,nightTime=light==='night',twilight=light==='dusk'
    const sun=nightTime?.028:twilight?.42:1
    // Camera-relative grading also follows a rear passenger still in the
    // tunnel when the cab has already emerged. The sky can be visible long
    // before direct sun reaches the current eye position.
    let outside=underground?0:1,sky=outside
    for(const gate of this.portals){
      const ray=(camd-gate.at)*gate.out
      if(Math.abs(ray)<28)outside=smoothstep(-19,17,ray)
      if(underground&&ray<=1)sky=Math.max(sky,smoothstep(-210,-42,ray))
    }
    const skyMap=light==='day'?this.kit.sky:this.kit.darkSky
    this.scene.background=sky>0?skyMap:dark
    this.scene.backgroundIntensity=(nightTime?.022:twilight?.72:.64)*sky
    this.scene.backgroundBlurriness=0
    this.scene.environment=this.env!.texture
    this.scene.environmentRotation.y=pt.yaw+PI*.25
    const exteriorLight=outside*sun
    this.scene.environmentIntensity=.065+.285*station+.36*exteriorLight
    this.ambient.intensity=.091+.58*station+.99*exteriorLight
    this.direct.position.set(pt.x-12,pt.y+22,pt.z-12)
    this.direct.target.position.set(pt.x,pt.y,pt.z)
    this.direct.intensity=.05+1.42*station+2.46*exteriorLight
    this.direct.color.set(0xf2f8ff).lerp(twilight?sunset:nightTime?moonlit:sunlit,outside)
    const luminaire=(light:T.SpotLight,start:number,end:number,sy:number,ey:number)=>{
      const a=c.frame(start),b=c.frame(end)
      light.position.set(a.x,a.y+sy,a.z);light.target.position.set(b.x,b.y+ey,b.z)
    }
    luminaire(this.lamp,head+.33,head+29,2.6,1.35)
    luminaire(this.fill,head+.53,head+12,1.37,.67)
    this.lamp.intensity=mix(132-74*station,nightTime?124:8,outside)
    this.fill.intensity=mix(63-26*station,nightTime?51:4,outside)
    // Recycle a fitting only where its falloff is zero on BOTH ends.
    const m=Math.floor((camd-1.25)/7.5)
    for(let i=0;i<this.dots.length;i++){
      const light=this.dots[i],n=m+i-1
      const dist=n*7.5+1.25
      const at=c.nearest(dist)
      const inStation=Math.abs(at.d-dist)<at.half
      const side=n%2===0?-1:1
      const x=inStation?(n%2===0?at.side*2.16:-at.side*1.18):side*(isTube(c,dist)?1.94:side>0?gapAt(c,dist)+1.93:1.94)
      const pos=c.place(dist,x,inStation?3.98:2.55)
      light.color.set(inStation?n%2?0xecf5ff:0xffedcb:0xbbd5ff)
      light.position.set(pos.x,pos.y,pos.z)
      light.intensity=(inStation?17.8:3.1)*(c.tunnel(dist)?1:.42)*(1-smoothstep(9,15,Math.abs(dist-camd)))
    }
    const centre=this.train.cars[this.listenerCar].position
    this.bounce.position.copy(centre).y+=this.train.floor+1.82
    this.bounce.intensity=.92+.84*station
    this.fog.color.copy(dark).lerp(inside,station*.65).lerp(nightTime?night:twilight?dusk:skyBlue,outside)
    this.fog.density=mix(.0175-.0057*station,nightTime?.0045:.00116,outside)
    this.film.exposure=mix(.94-.17*station,nightTime?1.01:twilight?.81:.57,outside)
    if(probes&&station>.02&&prefs.quality!=='low'&&this.film.colorSpace==='HDR'){
      if(this.reflectionAt!==s.index)this.captureEnvironment(s.index,s.d)
      if(this.localEnv){
        const blend=smoothstep(.02,.96,station)
        this.scene.environment=this.film.blendProbe(this.env!,this.localEnv,blend,this.scene.environmentRotation.y)
        this.scene.environmentRotation.y=0
        this.scene.environmentIntensity=mix(this.scene.environmentIntensity,.16+.52*station,blend)
      }
    }
  }
  /** A train-free radiance probe so the actual lights and coloured walls of a
   * station are present in the polished paint, steel and cab windows. */
  private captureEnvironment(index:number,d:number){
    const at=this.course.frame(d)
    const target=new T.WebGLCubeRenderTarget(256,{type:T.HalfFloatType})
    const camera=new T.CubeCamera(.2,94,target)
    camera.position.set(at.x,at.y+2.22,at.z)
    const objects=[...this.train.cars,...this.contacts,...(this.traffic?.cars??[]),...(this.people?.roots()??[])]
    const flags=objects.map(o=>o.visible)
    objects.forEach(o=>o.visible=false)
    // Zero power, not visibility. Removing a lamp changes the compiled
    // shader's light count and can force a synchronous driver compilation
    // in the very first reflection face as the train enters each station.
    const localLights=[this.bounce,this.fill,this.lamp,...(this.traffic?[this.traffic.light]:[])]
    const power=localLights.map(light=>light.intensity)
    for(const light of localLights)light.intensity=0
    const shadows=this.renderer.shadowMap.autoUpdate
    this.renderer.shadowMap.autoUpdate=false
    this.renderer.shadowMap.needsUpdate=true
    try{
      camera.update(this.renderer,this.scene)
      this.localEnv?.dispose()
      this.localEnv=this.pmrem!.fromCubemap(target.texture)
      this.reflectionAt=index
    }finally{
      this.renderer.shadowMap.autoUpdate=shadows
      objects.forEach((o,i)=>o.visible=flags[i])
      localLights.forEach((light,i)=>light.intensity=power[i])
      target.dispose()
    }
  }
  render(now=performance.now()){
    if(!this.loaded||this.closed)return
    if(prefs.quality==='auto'&&this.resolution.sample(now))this.resize()
    this.advance();this.locate();this.lights()
    this.traffic?.update(this.sim.position,this.sim.elapsed)
    this.film.render(this.scene,this.camera)

  }
  dispose(){
    if(this.closed)return
    this.closed=true;this.signal.abort()
    this.people?.dispose()
    for(const b of this.track.values())b.dispose()
    for(const b of this.stations.values())b.dispose()
    this.track.clear();this.stations.clear()
    this.city.dispose();this.rivers.dispose();this.traffic?.dispose();this.train?.dispose();this.env?.dispose();this.pmrem?.dispose()
    this.direct.shadow.dispose();this.lamp.shadow.dispose()
    this.localEnv?.dispose();this.shadowPlane.dispose()
    this.kit.dispose();this.film.dispose();this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.scene.clear()
  }
}
