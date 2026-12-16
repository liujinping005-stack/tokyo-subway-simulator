import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {handleScores,cleanName} from '../worker/ranking.js'

// A small D1 look-alike over node:sqlite so the real SQL runs.
function fakeD1(){
  const db=new DatabaseSync(':memory:')
  const wrap=sql=>{
    let args=[]
    return{bind(...a){args=a;return this},
      async run(){const r=db.prepare(sql).run(...args);return{meta:{changes:Number(r.changes)}}},
      async all(){return{results:db.prepare(sql).all(...args)}},
      async first(){return db.prepare(sql).get(...args)??null}}
  }
  return{prepare:wrap,async batch(list){const out=[];for(const s of list)out.push(await s.run());return out}}
}
const reply=(data,status=200)=>Response.json(data,{status})
const post=(env,body,origin)=>handleScores(new Request('https://game.test/api/scores',{method:'POST',body:JSON.stringify(body),headers:origin?{Origin:origin}:{}}),env,reply)
const get=(env,query='')=>handleScores(new Request('https://game.test/api/scores'+query),env,reply)
const good={name:'Taro',line:'G',stop:8,dir:1,score:92,error:.2}

test('names are cleaned to 12 visible characters without markup',()=>{
  assert.equal(cleanName('  <b>Ta  ro</b>  '),'bTa ro/b')
  assert.equal(cleanName('あいうえおかきくけこさしすせそ'),'あいうえおかきくけこさし')
  assert.equal(cleanName('ＡＢＣ'),'ABC')
  assert.equal(cleanName('\u0000\n'),'')
})
test('503 without a database',async()=>{
  assert.equal((await post({},good)).status,503)
  assert.equal((await get({})).status,503)
})
test('submit keeps the best score and reports the rank',async()=>{
  const env={DB:fakeD1()}
  let res=await (await post(env,good)).json()
  assert.deepEqual(res,{name:'Taro',best:92,improved:true,rank:1,total:1})
  res=await (await post(env,{...good,name:'Hanako',score:97,error:.05})).json()
  assert.equal(res.rank,1);assert.equal(res.total,2)
  res=await (await post(env,{...good,name:'taro',score:70,error:.8})).json()
  assert.equal(res.best,92);assert.equal(res.improved,false);assert.equal(res.rank,2);assert.equal(res.total,2)
  res=await (await post(env,{...good,score:95,error:.1})).json()
  assert.equal(res.improved,true);assert.equal(res.best,95);assert.equal(res.total,2)
})
test('board is sorted, filtered by line and limited',async()=>{
  const env={DB:fakeD1()}
  await post(env,good)
  await post(env,{...good,name:'Hanako',score:97,error:.05})
  await post(env,{...good,name:'Jiro',line:'A',stop:3,score:80,error:.5})
  const all=(await (await get(env)).json()).scores
  assert.deepEqual(all.map(r=>[r.name,r.line,r.stop,r.score]),[['Hanako','G',8,97],['Taro','G',8,92],['Jiro','A',3,80]])
  const onlyA=(await (await get(env,'?line=A')).json()).scores
  assert.equal(onlyA.length,1)
  assert.equal((await (await get(env,'?limit=1')).json()).scores.length,1)
  assert.equal((await get(env,'?line=ZZ')).status,400)
})
test('rejects implausible or malformed submissions',async()=>{
  const env={DB:fakeD1()}
  for(const bad of [
    {...good,name:'   '},{...good,line:'X'},{...good,stop:-1},{...good,stop:1.5},{...good,dir:0},
    {...good,score:101},{...good,score:0},{...good,score:99,error:1},{...good,error:'0'},{...good,error:5}
  ])assert.equal((await post(env,bad)).status,400,JSON.stringify(bad))
  assert.equal((await post(env,good,'https://evil.example')).status,403)
  assert.equal((await post(env,good,'https://game.test')).status,200)
  const huge=await handleScores(new Request('https://game.test/api/scores',{method:'POST',body:'x'.repeat(3000)}),env,reply)
  assert.equal(huge.status,413)
  const junk=await handleScores(new Request('https://game.test/api/scores',{method:'POST',body:'{'}),env,reply)
  assert.equal(junk.status,400)
})

// Scores produced by real manual driving must pass the server's own checks.
import {readFileSync} from 'node:fs'
import {networkFrom} from '../src/lines.ts'
import {Course} from '../src/course.ts'
import {Simulation} from '../src/simulation.ts'
test('stops driven by hand in the simulation are accepted by the leaderboard',async()=>{
  const read=file=>JSON.parse(readFileSync(new URL('../public/data/'+file+'.json',import.meta.url),'utf8'))
  const net=networkFrom(read('rail')),tracks=read('courses')
  const env={DB:fakeD1()}
  let accepted=0
  for(const code of ['G','M','A']){
    const course=new Course(net[code],1,tracks)
    const sim=new Simulation(course,{line:net[code],dir:1,start:0},'drive')
    sim.driverAssist=true
    for(let t=0;t<2400&&sim.results.length<4&&sim.phase!=='end';t+=.05){
      if(sim.phase==='stopped'||sim.phase==='open')sim.useDoor()
      else if(sim.phase==='closed')sim.setNotch(3)
      else if(sim.phase==='driving'){
        const need=sim.speed*sim.speed/(2*Math.max(sim.remaining-6,1))
        sim.setNotch(need>.35?-Math.min(8,Math.max(2,Math.round(need/.12))):sim.speed<19?3:0)
      }
      sim.step(.05)
    }
    for(const r of sim.results){
      assert.equal(r.automatic,false)
      if(r.corrected||r.score<1)continue
      const res=await post(env,{name:'Driver',line:code,stop:net[code].stops.findIndex(s=>s.name===r.name),dir:1,score:r.score,error:r.error})
      assert.equal(res.status,200,code+' '+JSON.stringify(r))
      accepted++
    }
  }
  assert.ok(accepted>=3,'drove '+accepted+' accepted stops')
})
