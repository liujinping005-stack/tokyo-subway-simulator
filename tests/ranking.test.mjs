import {test,mock} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {handleScores,handleAccount,handlePlay,cleanName} from '../worker/ranking.js'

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
const origin='https://game.test'
const account=(env,body,extra={})=>handleAccount(new Request(origin+'/api/account',{method:'POST',body:JSON.stringify(body),headers:extra}),env,reply)
const post=(env,body,token,extra={})=>handleScores(new Request(origin+'/api/scores',{method:'POST',body:JSON.stringify(body),
  headers:{...(token?{Authorization:'Bearer '+token}:{}),...extra}}),env,reply)
const get=(env,query='')=>handleScores(new Request(origin+'/api/scores'+query),env,reply)
const login=async(env,name,password='19900131')=>(await (await account(env,{name,password})).json())
const good={line:'G',stop:8,dir:1,score:92,error:.2}

test('names are cleaned to 12 visible characters without markup',()=>{
  assert.equal(cleanName('  <b>Ta  ro</b>  '),'bTa ro/b')
  assert.equal(cleanName('あいうえおかきくけこさしすせそ'),'あいうえおかきくけこさし')
  assert.equal(cleanName('ＡＢＣ'),'ABC')
  assert.equal(cleanName('\u0000\n'),'')
})
test('503 without a database',async()=>{
  assert.equal((await post({},good)).status,503)
  assert.equal((await get({})).status,503)
  assert.equal((await account({},{name:'a',password:'19900131'})).status,503)
})
test('a new name creates an account and the same birthday signs in again',async()=>{
  const env={DB:fakeD1()}
  const first=await login(env,'Taro')
  assert.equal(first.created,true);assert.equal(first.name,'Taro');assert.match(first.token,/^[0-9a-f]{64}$/)
  const again=await login(env,'taro')
  assert.equal(again.created,false);assert.equal(again.name,'Taro');assert.notEqual(again.token,first.token)
  const wrong=await account(env,{name:'Taro',password:'19900132'})
  assert.equal(wrong.status,401);assert.equal((await wrong.json()).left,4)
})
test('the birthday is stored hashed, never as plain text',async()=>{
  const db=fakeD1(),env={DB:db}
  await login(env,'Taro','19850505')
  const row=await db.prepare('SELECT * FROM players').first()
  assert.ok(!JSON.stringify(row).includes('19850505'))
  assert.match(row.hash,/^[0-9a-f]{64}$/)
  const token=(await login(env,'Taro','19850505')).token
  const sessions=await db.prepare('SELECT token FROM sessions').all()
  assert.ok(!sessions.results.some(r=>r.token===token),'tokens are stored as hashes')
})
test('input must be a name and exactly eight digits',async()=>{
  const env={DB:fakeD1()}
  for(const bad of [{name:'Taro',password:'1990013'},{name:'Taro',password:'199001311'},{name:'Taro',password:'abcdefgh'},{name:'Taro'},{name:'  ',password:'19900131'}])
    assert.equal((await account(env,bad)).status,400,JSON.stringify(bad))
  assert.equal((await account(env,{name:'Taro',password:'19900131'},{Origin:'https://evil.example'})).status,403)
  assert.equal((await handleAccount(new Request(origin+'/api/account',{method:'POST',body:'{'}),env,reply)).status,400)
})
test('five wrong tries lock the name for a while, even for the right number',async()=>{
  const env={DB:fakeD1()}
  await login(env,'Taro')
  for(let i=0;i<4;i++)assert.equal((await account(env,{name:'Taro',password:'11111111'})).status,401)
  const locked=await account(env,{name:'Taro',password:'11111111'})
  assert.equal(locked.status,429);assert.ok((await locked.json()).retry>800)
  assert.equal((await account(env,{name:'Taro',password:'19900131'})).status,429)
  assert.equal((await account(env,{name:'Hanako',password:'19900131'})).status,200,'other names are unaffected')
})
test('signing out removes the session',async()=>{
  const env={DB:fakeD1()}
  const {token}=await login(env,'Taro')
  assert.equal((await post(env,good,token)).status,200)
  await handleAccount(new Request(origin+'/api/account',{method:'DELETE',headers:{Authorization:'Bearer '+token}}),env,reply)
  assert.equal((await post(env,good,token)).status,401)
})
test('scores need a session and are saved under the account name',async()=>{
  const env={DB:fakeD1()}
  assert.equal((await post(env,good)).status,401)
  assert.equal((await post(env,good,'0'.repeat(64))).status,401)
  const {token}=await login(env,'Taro')
  const res=await (await post(env,good,token)).json()
  assert.deepEqual(res,{name:'Taro',best:92,improved:true,rank:1,total:1,avg:92,stops:1})
})
test('submit keeps the best score per station and reports the station rank',async()=>{
  const env={DB:fakeD1()}
  const taro=(await login(env,'Taro')).token,hana=(await login(env,'Hanako')).token
  await post(env,good,taro)
  let res=await (await post(env,{...good,score:97,error:.05},hana)).json()
  assert.equal(res.rank,1);assert.equal(res.total,2)
  res=await (await post(env,{...good,score:70,error:.8},taro)).json()
  assert.equal(res.best,92);assert.equal(res.improved,false);assert.equal(res.rank,2)
  res=await (await post(env,{...good,score:95,error:.1},taro)).json()
  assert.equal(res.improved,true);assert.equal(res.best,95)
})
test('the board ranks players by average and needs three stations for a rank',async()=>{
  const env={DB:fakeD1()}
  const a=(await login(env,'Aki')).token,b=(await login(env,'Bun')).token,c=(await login(env,'Chi')).token
  const stop=(n,score,error=0)=>({line:'G',stop:n,dir:1,score,error})
  for(const [n,s] of [[1,90],[2,80],[3,100]])await post(env,stop(n,s,(100-s)/35),a)   // avg 90, 3 stops
  for(const [n,s] of [[1,99],[2,95],[3,96],[4,94]])await post(env,stop(n,s,(100-s)/35),b)  // avg 96, 4 stops
  await post(env,stop(1,100),c)                                                         // avg 100 but one stop
  await post(env,{line:'A',stop:3,dir:1,score:60,error:40/35},a)
  const board=await (await get(env)).json()
  assert.deepEqual(board.players.map(p=>[p.name,p.avg,p.stops,p.ranked]),[['Bun',96,4,true],['Aki',82.5,4,true],['Chi',100,1,false]])
  const onlyG=await (await get(env,'?line=G')).json()
  assert.deepEqual(onlyG.players.map(p=>p.name),['Bun','Aki','Chi'])
  assert.equal(onlyG.players[1].avg,90)
  const onlyA=await (await get(env,'?line=A')).json()
  assert.deepEqual(onlyA.players.map(p=>p.name),['Aki'])
  assert.equal(onlyA.players[0].ranked,false)
  assert.equal((await get(env,'?limit=1')).status,200)
  assert.equal((await (await get(env,'?limit=1')).json()).players.length,1)
  assert.equal((await get(env,'?line=ZZ')).status,400)
})
test('a player record lists every station, best first',async()=>{
  const env={DB:fakeD1()}
  const a=(await login(env,'Aki')).token
  await post(env,{line:'G',stop:1,dir:1,score:80,error:20/35},a)
  await post(env,{line:'A',stop:3,dir:1,score:95,error:5/35},a)
  const d=await (await get(env,'?player=aki')).json()
  assert.equal(d.name,'Aki');assert.equal(d.stops,2);assert.equal(d.avg,87.5)
  assert.deepEqual(d.scores.map(r=>[r.line,r.stop,r.score]),[['A',3,95],['G',1,80]])
  assert.equal((await get(env,'?player=Nobody')).status,404)
})
test('play time adds up beats into stretches and reports today only',async()=>{
  const env={DB:fakeD1()}
  const {token}=await login(env,'Taro')
  const beat=t=>{mock.method(Date,'now',()=>t*1000);return handlePlay(new Request(origin+'/api/play',{method:'POST',headers:{Authorization:'Bearer '+token}}),env,reply)}
  const midnight=1_800_000_000-(1_800_000_000%86400)   // an arbitrary day boundary
  try{
    for(let t=midnight+3600;t<=midnight+3600+600;t+=20)assert.equal((await beat(t)).status,200)   // 10 min
    for(let t=midnight+7200;t<=midnight+7200+300;t+=20)await beat(t)                          // 5 min, later
    await beat(midnight-1000)                                                                // yesterday-ish: a single stray beat
    mock.method(Date,'now',()=>(midnight+9000)*1000)
    const d=await (await get(env,'?player=Taro&since='+midnight)).json()
    assert.equal(d.today.windows.length,2)
    assert.deepEqual(d.today.windows.map(w=>[w.from-midnight,w.to-midnight]),[[3600,4200],[7200,7500]])
    assert.equal(d.today.seconds,900)
    assert.equal((await (await get(env,'?player=Taro')).json()).today,null,'no since → no play data')
    const tomorrow=await (await get(env,'?player=Taro&since='+(midnight+86400))).json()
    assert.equal(tomorrow.today.seconds,0)
  }finally{mock.restoreAll()}
})
test('play beats need a session',async()=>{
  const env={DB:fakeD1()}
  assert.equal((await handlePlay(new Request(origin+'/api/play',{method:'POST'}),env,reply)).status,401)
  assert.equal((await handlePlay(new Request(origin+'/api/play',{method:'POST',headers:{Authorization:'Bearer '+'1'.repeat(64)}}),env,reply)).status,401)
  assert.equal((await handlePlay(new Request(origin+'/api/play',{method:'POST'}),{},reply)).status,503)
})
test('rejects implausible or malformed submissions',async()=>{
  const env={DB:fakeD1()}
  const {token}=await login(env,'Taro')
  for(const bad of [
    {...good,line:'X'},{...good,stop:-1},{...good,stop:1.5},{...good,dir:0},
    {...good,score:101},{...good,score:0},{...good,score:99,error:1},{...good,error:'0'},{...good,error:5}
  ])assert.equal((await post(env,bad,token)).status,400,JSON.stringify(bad))
  assert.equal((await post(env,good,token,{Origin:'https://evil.example'})).status,403)
  assert.equal((await post(env,good,token,{Origin:origin})).status,200)
  const huge=await handleScores(new Request(origin+'/api/scores',{method:'POST',body:'x'.repeat(3000)}),env,reply)
  assert.equal(huge.status,413)
  const junk=await handleScores(new Request(origin+'/api/scores',{method:'POST',body:'{',headers:{Authorization:'Bearer '+token}}),env,reply)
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
  const {token}=await login(env,'Driver')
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
      const res=await post(env,{line:code,stop:net[code].stops.findIndex(s=>s.name===r.name),dir:1,score:r.score,error:r.error},token)
      assert.equal(res.status,200,code+' '+JSON.stringify(r))
      accepted++
    }
  }
  assert.ok(accepted>=3,'drove '+accepted+' accepted stops')
})

import {dailyLegs,dayKey,legIndex} from '../worker/daily.js'

test('the daily assignment is 3 to 5 legs, the same all day and different across days',()=>{
  const sizes=new Set(),seen=new Set()
  for(let d=1;d<=60;d++){
    const day='2026-11-'+String(d%28+1).padStart(2,'0')+'-'+d
    const legs=dailyLegs(day);sizes.add(legs.length)
    assert.ok(legs.length>=3&&legs.length<=5)
    assert.deepEqual(legs,dailyLegs(day))
    assert.equal(new Set(legs.map(l=>l.from+':'+l.dir)).size,legs.length)
    for(const l of legs){assert.equal(l.to,l.from+l.dir);assert.ok(l.from>=0&&l.from<20&&l.to>=0&&l.to<20)}
    seen.add(JSON.stringify(legs))
  }
  assert.deepEqual([...sizes].sort(),[3,4,5])
  assert.ok(seen.size>40,'days differ')
})
test('days roll over at midnight in Japan',()=>{
  assert.equal(dayKey(Date.UTC(2026,11,20,14,59,59)/1000),'2026-12-20')
  assert.equal(dayKey(Date.UTC(2026,11,20,15,0,0)/1000),'2026-12-21')
})

test('driving a leg of the assignment completes it, once the score passes',async()=>{
  const env={DB:fakeD1()}
  const {token}=await login(env,'Taro')
  const {handleDaily}=await import('../worker/ranking.js')
  const today=await (await handleDaily(new Request(origin+'/api/daily?player=Taro'),env,reply)).json()
  assert.ok(today.legs.length>=3);assert.deepEqual(today.done,[]);assert.equal(today.complete,false)
  const [first,...rest]=today.legs
  // wrong line, wrong direction and a failing score do not count
  await post(env,{line:'G',stop:first.to,dir:first.dir,score:95,error:.1},token)
  await post(env,{line:'C',stop:first.to,dir:-first.dir,score:95,error:.1},token)
  let res=await (await post(env,{line:'C',stop:first.to,dir:first.dir,score:40,error:.9},token)).json()
  assert.equal(res.assignment.done,0)
  res=await (await post(env,{line:'C',stop:first.to,dir:first.dir,score:80,error:.4},token)).json()
  assert.equal(res.assignment.done,1);assert.equal(res.assignment.leg,0);assert.equal(res.assignment.complete,false)
  for(const l of rest)res=await (await post(env,{line:'C',stop:l.to,dir:l.dir,score:90,error:.2},token)).json()
  assert.equal(res.assignment.complete,true)
  const board=await (await get(env,'?limit=10')).json()
  assert.equal(board.players.find(p=>p.name==='Taro').assignment,true)
  const detail=await (await get(env,'?player=Taro')).json()
  assert.equal(detail.assignment.complete,true)
})

test('a player can rename the account and everything moves along',async()=>{
  const env={DB:fakeD1()}
  const a=await login(env,'Taro'),b=await login(env,'Hanako','20000101')
  await post(env,good,a.token)
  const patch=(token,name)=>handleAccount(new Request(origin+'/api/account',{method:'PATCH',body:JSON.stringify({name}),headers:token?{Authorization:'Bearer '+token}:{}}),env,reply)
  assert.equal((await patch(null,'X')).status,401)
  assert.equal((await patch(a.token,'hanako')).status,409,'taken, ignoring case')
  assert.equal((await patch(a.token,'Administrator')).status,403)
  assert.equal((await patch(a.token,'   ')).status,400)
  const ok=await patch(a.token,'Jiro')
  assert.equal(ok.status,200);assert.equal((await ok.json()).name,'Jiro')
  const board=await (await get(env)).json()
  assert.deepEqual(board.players.map(p=>p.name),['Jiro'])
  assert.equal((await get(env,'?player=Taro')).status,404)
  assert.equal((await post(env,{...good,stop:9},a.token)).status,200,'the same session keeps working')
  const back=await login(env,'jiro');assert.ok(back.token)
  assert.equal((await patch(a.token,'JIRO')).status,200,'changing only the capitals is allowed')
  void b
})
