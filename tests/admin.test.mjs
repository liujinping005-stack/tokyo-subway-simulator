import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {handleAdmin,handleAds} from '../worker/admin.js'
import {handleAccount,handleScores} from '../worker/ranking.js'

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
const plain=(status,body=null,headers={})=>new Response(body,{status,headers})
const origin='https://game.test'
const env=()=>({DB:fakeD1(),ADMIN_PASSWORD:'20100930'})
const admin=(e,path,init={})=>handleAdmin(new Request(origin+'/api/admin/'+path,init),e,reply)
const signIn=async(e,name='administrator',password='20100930')=>admin(e,'login',{method:'POST',body:JSON.stringify({name,password})})
const ads=(e,path,init={})=>handleAds(new Request(origin+'/api/ads'+path,init),e,reply,plain)
const jpeg=(size=200)=>{const b=new Uint8Array(size).fill(7);b.set([0xff,0xd8,0xff,0xe0]);return b}
const auth=t=>({Authorization:'Bearer '+t})

test('without the ADMIN_PASSWORD secret nobody can sign in',async()=>{
  const e={DB:fakeD1()}
  assert.equal((await signIn(e)).status,503)
  assert.equal((await (await signIn(e)).json()).error,'not_configured')
})
test('the owner signs in with the name and password',async()=>{
  const e=env()
  const ok=await signIn(e)
  assert.equal(ok.status,200)
  const {token}=await ok.json();assert.match(token,/^[0-9a-f]{64}$/)
  assert.equal((await signIn(e,'Administrator')).status,200,'the name is not case sensitive')
  const wrong=await signIn(e,'administrator','20100931')
  assert.equal(wrong.status,401);assert.equal((await wrong.json()).left,4)
  assert.equal((await signIn(e,'someone','20100930')).status,401)
  assert.equal((await signIn(e,'administrator','20100930',{Origin:'x'})).status,200)
  assert.equal((await admin(e,'login',{method:'POST',body:'{',})).status,400)
})
test('five wrong tries lock the dashboard',async()=>{
  const e=env()
  for(let i=0;i<4;i++)assert.equal((await signIn(e,'administrator','11111111')).status,401)
  const locked=await signIn(e,'administrator','11111111')
  assert.equal(locked.status,429)
  assert.equal((await signIn(e)).status,429,'even the right password waits')
})
test('only a signed-in owner reaches stats and can change the ads',async()=>{
  const e=env()
  assert.equal((await admin(e,'stats')).status,401)
  assert.equal((await ads(e,'/0',{method:'PUT',headers:{'Content-Type':'image/jpeg'},body:jpeg()})).status,401)
  assert.equal((await ads(e,'/0',{method:'DELETE'})).status,401)
  const {token}=await (await signIn(e)).json()
  const stats=await (await admin(e,'stats?since=1',{headers:auth(token)})).json()
  assert.equal(stats.players,0);assert.deepEqual(stats.replaced,[])
  await admin(e,'logout',{method:'POST',headers:auth(token)})
  assert.equal((await admin(e,'stats',{headers:auth(token)})).status,401)
})
test('a player session is not an admin session, and the name is reserved',async()=>{
  const e=env()
  const reg=await handleAccount(new Request(origin+'/api/account',{method:'POST',body:JSON.stringify({name:'Administrator',password:'20100930'})}),e,reply)
  assert.equal(reg.status,403)
  const player=await (await handleAccount(new Request(origin+'/api/account',{method:'POST',body:JSON.stringify({name:'Taro',password:'19900131'})}),e,reply)).json()
  assert.equal((await admin(e,'stats',{headers:auth(player.token)})).status,401)
  assert.equal((await ads(e,'/1',{method:'PUT',headers:{...auth(player.token),'Content-Type':'image/jpeg'},body:jpeg()})).status,401)
})
test('the owner replaces an ad, everyone can read it, and it can be reset',async()=>{
  const e=env()
  const {token}=await (await signIn(e)).json()
  assert.deepEqual((await (await ads(e,'')).json()).slots,[])
  const put=await ads(e,'/3',{method:'PUT',headers:{...auth(token),'Content-Type':'image/jpeg'},body:jpeg(5000)})
  assert.equal(put.status,200)
  const list=(await (await ads(e,'')).json()).slots
  assert.equal(list.length,1);assert.equal(list[0].slot,3)
  const img=await ads(e,'/3')
  assert.equal(img.status,200);assert.equal(img.headers.get('Content-Type'),'image/jpeg')
  const bytes=new Uint8Array(await img.arrayBuffer())
  assert.equal(bytes.length,5000);assert.deepEqual([...bytes.slice(0,4)],[0xff,0xd8,0xff,0xe0])
  assert.equal((await ads(e,'/4')).status,404)
  assert.equal((await ads(e,'/9')).status,404)
  assert.deepEqual((await (await admin(e,'stats',{headers:auth(token)})).json()).replaced,[3])
  await ads(e,'/3',{method:'DELETE',headers:auth(token)})
  assert.equal((await ads(e,'/3')).status,404)
})
test('only real, small images in the right slots are accepted',async()=>{
  const e=env()
  const {token}=await (await signIn(e)).json()
  const put=(slot,type,body)=>ads(e,'/'+slot,{method:'PUT',headers:{...auth(token),'Content-Type':type},body})
  assert.equal((await put(0,'text/html',jpeg())).status,400)
  assert.equal((await put(0,'image/png',jpeg())).status,400,'the bytes must match the type')
  assert.equal((await put(0,'image/jpeg',new Uint8Array(10))).status,400)
  assert.equal((await put(8,'image/jpeg',jpeg())).status,400)
  assert.equal((await put(0,'image/jpeg',jpeg(700*1024))).status,413)
  assert.equal((await put(7,'image/jpeg',jpeg())).status,200)
})
test('without a database the game still gets an empty list',async()=>{
  assert.deepEqual(await (await ads({},'')).json(),{slots:[]})
  assert.equal((await ads({},'/1')).status,503)
})
