import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {networkFrom,branches} from '../src/lines.ts'
import {Course} from '../src/course.ts'
import {Simulation} from '../src/simulation.ts'
import {clock,estimateEta,scheduledLeg,scheduledTrip,setLegTimes} from '../src/legtimes.ts'
const json=file=>JSON.parse(readFileSync(new URL('../public/data/'+file+'.json',import.meta.url),'utf8'))
const network=networkFrom(json('rail'))
const tracks=json('courses')
setLegTimes(json('leg-times'))

test('clock formats m:ss',()=>{
  assert.equal(clock(90),'1:30');assert.equal(clock(65.4),'1:05');assert.equal(clock(-3),'0:00')
})
test('every adjacent pair on every line has a real timetable running time',()=>{
  for(const code of branches){
    const line=network[code],last=line.stops.length-1
    for(const dir of [1,-1]){
      for(let k=dir===1?0:last;k!==(dir===1?last:0);k+=dir){
        const t=scheduledLeg(line,dir,k,k+dir)
        assert.ok(t>=30&&t<=400,code+' '+dir+' '+k+' '+t)
      }
      const calls=Array.from({length:last+1},(_,i)=>dir===1?i:last-i)
      const trip=scheduledTrip(line,dir,calls)
      assert.ok(trip>300,code+' '+dir+' '+trip)
    }
  }
})
test('Ginza line Ginza to Kyobashi uses the published pooled time',()=>{
  const G=network.G
  assert.equal(scheduledLeg(G,1,8,9),json('leg-times').lines.G['1'].run[8])
  assert.equal(scheduledLeg(G,1,8,8),null)
})
test('estimate tracks the simulated running time and reaches zero on arrival',()=>{
  for(const [code,dir] of [['G',1],['T',-1],['A',1],['E',1]]){
    const c=new Course(network[code],dir,tracks)
    const sim=new Simulation(c,{line:network[code],dir,start:c.stations[0].i},'ride')
    let start=0,samples=[],legs=0,previous=sim.phase
    while(sim.elapsed<3000&&sim.phase!=='end'&&legs<8){
      sim.step(.2)
      if(sim.phase==='driving'){
        if(previous!=='driving'){start=sim.elapsed;samples=[]}
        samples.push([sim.elapsed,estimateEta(sim)])
      }
      if(previous==='driving'&&sim.phase!=='driving'){
        legs++
        for(const [at,eta] of samples){
          assert.ok(Math.abs(eta-(sim.elapsed-at))<6,code+' leg '+legs+' eta '+eta+' actual '+(sim.elapsed-at))
        }
      }
      previous=sim.phase
    }
    assert.ok(legs>=8||sim.phase==='end')
  }
})
test('no estimate while stopped',()=>{
  const c=new Course(network.G,1,tracks)
  const sim=new Simulation(c,{line:network.G,dir:1,start:0},'ride')
  assert.equal(estimateEta(sim),null)
})
