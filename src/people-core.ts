// Pure helpers for the passengers: which animation clip is which, where the seats and standing
// places of a coach are, and how many people a crowd setting means. No three.js, so it is testable.

export type Crowd='off'|'light'|'normal'|'packed'
export const crowdLevels:Crowd[]=['off','light','normal','packed']

export interface Spot{x:number;z:number;yaw:number}
export interface CoachShape{
  doors:number[];doorWidth:number;length:number;width:number;floor:number
}
export interface CoachSpace{front:number;back:number;cabBack:number;half:number}
export interface ClipNames{idle?:string;walk?:string;sit?:string}

export function random(seed:number){
  let n=seed|0
  return ()=>((n=(Math.imul(n,1664525)+1013904223)|0)>>>0)/4294967296
}
export function shuffle<T>(list:T[],rnd:()=>number){
  for(let i=list.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[list[i],list[j]]=[list[j],list[i]]}
  return list
}

/** Find the idle, walk and sit clips of a model by their names. Overrides win. */
export function pickClips(names:string[],override:ClipNames={}):ClipNames{
  const has=(n?:string)=>n!==undefined&&names.includes(n)
  const find=(rules:RegExp[],skip?:RegExp)=>{
    for(const rule of rules){
      const hit=names.find(n=>rule.test(n)&&!(skip&&skip.test(n)))
      if(hit)return hit
    }
  }
  return {
    idle:has(override.idle)?override.idle:find([/^idle$/i,/idle|stand|static|breath/i])??names[0],
    walk:has(override.walk)?override.walk:find([/^walk$/i,/^walk/i,/walk/i],/carry|back|injur|zombie|run|sneak/i),
    sit:has(override.sit)?override.sit:find([/^sit$/i,/^sit/i,/sit|seat/i],/down|up|stand|get/i)
  }
}

/** Seats of one coach in the coach's own frame: x across (right), z along (forward is -z). */
export function seatSpots(f:CoachShape,g:CoachSpace,cab:boolean):Spot[]{
  const out:Spot[]=[]
  const w=g.half-.11,pitch=.46
  const bay=(s:number,a:number,v:number)=>{
    const n=Math.floor((v-a)/pitch)
    if(n<1)return
    const step=(v-a)/n
    for(let k=0;k<n;k++)out.push({x:s*(w-.251),z:a+(k+.5)*step,yaw:-s*Math.PI/2})
  }
  for(const s of [-1,1]){
    for(let i=0;i<f.doors.length-1;i++)
      bay(s,f.doors[i]+f.doorWidth/2+.111,f.doors[i+1]-f.doorWidth/2-.111)
    const last=f.doors.at(-1)!+f.doorWidth/2+.111
    if(s>0&&g.back-.17-last>.37)bay(s,last,g.back-.17)
    // The first bay, between the end wall (or the cab) and the first door.
    const first=f.doors[0]-f.doorWidth/2-.111,start=cab?g.cabBack:g.front
    if(s>0&&first-start>.37)bay(s,start+.17,first)
  }
  return out
}

/** Places to stand in the aisle, away from the door pockets so the doors stay clear. */
export function standSpots(f:CoachShape,g:CoachSpace,cab:boolean):Spot[]{
  const out:Spot[]=[]
  const start=(cab?g.cabBack:g.front)+.5,end=g.back-.5
  for(let z=start;z<=end;z+=.78){
    const nearDoor=f.doors.some(d=>Math.abs(z-d)<f.doorWidth/2+.35)
    const columns=nearDoor?[-.95,.95]:[-.3,.3]
    columns.forEach((x,i)=>out.push({x:x*(g.half>1.4?1:.9),z,yaw:(i?-1:1)*Math.PI/2*(((z*7)|0)%2?1:-1)}))
  }
  return out
}

/** How many of the seats and standing places are used, for a crowd setting. */
export function occupancy(level:Crowd,seats:number,stands:number){
  switch(level){
    case 'light':return {seats:Math.round(seats*.3),stands:Math.min(2,stands),door:1}
    case 'normal':return {seats:Math.round(seats*.72),stands:Math.min(Math.round(stands*.28),7),door:3}
    case 'packed':return {seats:seats,stands:Math.min(Math.round(stands*.85),26),door:6}
    default:return {seats:0,stands:0,door:0}
  }
}

/** A coach is built in its own frame; the rear cab car is turned around inside its anchor. */
export function mirror(s:Spot,reversed:boolean):Spot{
  return reversed?{x:-s.x,z:-s.z,yaw:s.yaw+Math.PI}:s
}

/** The door that is nearest to a spot along the coach. */
export function nearestDoor(doors:number[],z:number){
  return doors.reduce((a,b)=>Math.abs(b-z)<Math.abs(a-z)?b:a,doors[0])
}
