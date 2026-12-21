import {test} from 'node:test'
import assert from 'node:assert/strict'
import {pickClips,seatSpots,standSpots,occupancy,mirror,nearestDoor,random,shuffle} from '../src/people-core.ts'
import {getTrainSpec} from '../src/train/fleet.ts'

const space=(f,cab)=>({front:-f.length/2+(cab?.48:.216),back:f.length/2-.216,
  cabBack:cab?Math.min(f.doors[0]-f.doorWidth/2-.135,-f.length/2+2.21):-f.length/2+.216+.05,half:f.width/2})

test('animation clips are found by name, with overrides and sensible fallbacks',()=>{
  assert.deepEqual(pickClips(['Idle','Walk','Sit','Run']),{idle:'Idle',walk:'Walk',sit:'Sit'})
  assert.deepEqual(pickClips(['idle','walk','sit','sit-down','stand-up']),{idle:'idle',walk:'walk',sit:'sit'})
  assert.deepEqual(pickClips(['CharacterArmature|Idle_Neutral','CharacterArmature|Walk','CharacterArmature|Sitting']),
    {idle:'CharacterArmature|Idle_Neutral',walk:'CharacterArmature|Walk',sit:'CharacterArmature|Sitting'})
  const lone=pickClips(['Take 001'])
  assert.equal(lone.idle,'Take 001');assert.equal(lone.walk,undefined);assert.equal(lone.sit,undefined)
  assert.equal(pickClips(['A','B','C'],{walk:'C'}).walk,'C')
  assert.equal(pickClips(['walk-carry','walk']).walk,'walk')
})

test('every line gets seats between the doors and an aisle to stand in',()=>{
  for(const code of ['G','M','H','T','C','Y','Z','N','F','A','I','S','E']){
    const f=getTrainSpec(code)
    for(const cab of [false,true]){
      const g=space(f,cab),seats=seatSpots(f,g,cab),stands=standSpots(f,g,cab)
      assert.ok(seats.length>=12&&seats.length<=60,code+' seats '+seats.length)
      assert.ok(stands.length>=8,code+' stands')
      for(const s of seats){
        assert.ok(Math.abs(s.x)<g.half,code+' seat inside the car')
        assert.ok(s.z>g.front&&s.z<g.back,code+' seat along the car')
        for(const d of f.doors)assert.ok(Math.abs(s.z-d)>f.doorWidth/2,code+' no seat in a doorway')
      }
      for(const s of stands)assert.ok(Math.abs(s.x)<g.half-.2,code+' stand inside')
    }
  }
})

test('crowd settings scale the number of people',()=>{
  assert.deepEqual(occupancy('off',40,30),{seats:0,stands:0,door:0})
  const a=occupancy('light',40,30),b=occupancy('normal',40,30),c=occupancy('packed',40,30)
  assert.ok(a.seats<b.seats&&b.seats<c.seats)
  assert.ok(a.stands<b.stands&&b.stands<c.stands)
  assert.equal(c.seats,40)
})

test('the turned-around rear car mirrors its places',()=>{
  const s={x:.8,z:-3,yaw:-Math.PI/2}
  assert.deepEqual(mirror(s,false),s)
  const m=mirror(s,true)
  assert.equal(m.x,-.8);assert.equal(m.z,3)
  assert.ok(Math.abs(m.yaw-Math.PI/2)<1e-9)
  assert.equal(nearestDoor([-6,0,6],4.1),6)
})

test('seeded randomness is repeatable',()=>{
  const a=random(5),b=random(5)
  assert.equal(a(),b())
  assert.deepEqual(shuffle([1,2,3,4,5,6],random(9)),shuffle([1,2,3,4,5,6],random(9)))
})
