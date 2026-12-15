import type {Dir,Line} from './lines.ts'
import type {Simulation} from './simulation.ts'

/** Real running and dwell times per station, in seconds. Built by
 * scripts/prepare-leg-times.mjs from the Toei timetable and Tokyo Metro
 * service data. run[k] is the time from stop k to the next stop in that
 * direction; dwell[k] is the time the doors stay open at stop k. */
export type LegTable={source:'toei'|'metro';run:number[];dwell:number[];pairs?:Record<string,number>}
export type LegData={lines:Record<string,Record<string,LegTable>>}

let data:LegData|null=null
let promise:Promise<void>|null=null
/** Never rejects. Without the file the HUD simply hides the timetable figures. */
export function loadLegTimes():Promise<void>{
  promise??=fetch('/data/leg-times.json').then(r=>r.ok?r.json():Promise.reject(new Error(String(r.status))))
    .then((d:LegData)=>{data=d}).catch(()=>{promise=null})
  return promise
}
export function setLegTimes(d:LegData|null){data=d}

const table=(line:Line,dir:Dir)=>data?.lines[line.code]?.[String(dir)]

/** Timetable running time between two stops of one line, in seconds. A leg
 * that skips stops saves the dwell and part of each braking cycle. */
export function scheduledLeg(line:Line,dir:Dir,from:number,to:number):number|null{
  const t=table(line,dir)
  const count=Math.abs(to-from)
  if(!t||!count||!line.stops[from]||!line.stops[to])return null
  const pair=t.pairs?.[from+':'+to]
  if(pair)return pair
  let sum=0
  for(let k=from;k!==to;k+=Math.sign(to-from)){
    const run=t.run[k]
    if(!(run>0))return null
    sum+=run
  }
  if(count===1)return sum
  const metres=Math.abs(line.stops[to].d-line.stops[from].d)
  return Math.max(sum-16*(count-1),Math.ceil(metres/24+12))
}
export function scheduledDwell(line:Line,dir:Dir,stop:number):number{
  return table(line,dir)?.dwell[stop]||0
}
/** Timetable time from `from` to the last call, including station stops in between. */
export function scheduledTrip(line:Line,dir:Dir,calls:readonly number[]):number|null{
  let total=0
  for(let k=1;k<calls.length;k++){
    const leg=scheduledLeg(line,dir,calls[k-1],calls[k])
    if(leg==null)return null
    total+=leg+(k>1?scheduledDwell(line,dir,calls[k-1]):0)
  }
  return total
}

/** Seconds to the next stop if the train keeps running as the automatic
 * driver does: guided speed, limited by acceleration and by the braking curve.
 * Within about 2 s of the simulation for every line, and 0 on arrival. */
export function estimateEta(sim:Simulation):number|null{
  if(sim.phase!=='driving')return null
  const course=sim.course,end=sim.target.d,from=sim.position
  const length=end-from
  if(length<=0)return null
  const accel=Math.max(.5,course.line.accel/3.6*.8)
  const v0=sim.speed
  const steps=Math.max(4,Math.ceil(length/8)),h=length/steps
  let time=0
  for(let i=0;i<steps;i++){
    const x=from+(i+.5)*h
    const guided=Math.min(course.suggested(x),course.limit(x))/3.6
    const braking=Math.sqrt(1.32*Math.max(.3,end-x))
    const reachable=Math.sqrt(v0*v0+2*accel*(i+.5)*h+1.4)
    time+=h/Math.max(1.2,Math.min(guided,braking,reachable))
  }
  // The measured estimate runs about 1.5 s short because of the final creep.
  return time+1.5
}

export const clock=(seconds:number)=>{
  const s=Math.max(0,Math.round(seconds))
  return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')
}
