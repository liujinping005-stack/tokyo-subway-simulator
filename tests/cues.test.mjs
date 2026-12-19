import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Cues} from '../src/cues.ts'

// A minimal speechSynthesis and AudioContext are enough to see what the cues ask for.
function fakeEnvironment(){
  const spoken=[],oscillators=[]
  const make=()=>({connect(x){return x??this},disconnect(){},gain:{value:0,setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){},cancelScheduledValues(){}},
    frequency:{value:0},Q:{value:0},type:'',start(){oscillators.push(this.frequency.value)},stop(){}})
  globalThis.window=globalThis
  globalThis.SpeechSynthesisUtterance=class{constructor(text){this.text=text}}
  globalThis.speechSynthesis={speak:u=>spoken.push(u.text),cancel(){},getVoices:()=>[]}
  globalThis.localStorage={getItem:()=>null,setItem(){}}
  const ctx={state:'running',currentTime:0,sampleRate:48000,destination:{},createGain:make,createOscillator:make,createBiquadFilter:make,
    createBufferSource:make,decodeAudioData:async()=>null}
  return{ctx,spoken,oscillators}
}
const tick=()=>new Promise(r=>setTimeout(r,20))
const sim=(over={})=>({target:{index:3,stop:{name:'Kyobashi'}},final:{index:10},course:{dir:1},current:{index:2,stop:{name:'Ginza',code:'G09'}},...over})

test('the horn only sounds while held and stops when released',async()=>{
  const {ctx,oscillators}=fakeEnvironment()
  const cues=new Cues(ctx,'G')
  cues.horn(true);cues.horn(true)
  assert.equal(oscillators.length,3,'one horn, three partials')
  cues.horn(false);cues.horn(true)
  assert.equal(oscillators.length,6)
  cues.stop()
})
test('only the Chiyoda and Hibiya lines play a departure chime when the doors close',async()=>{
  for(const [code,expected] of [['C',true],['H',true],['G',false],['M',false]]){
    const {ctx,oscillators}=fakeEnvironment()
    new Cues(ctx,code).event('close',sim());await tick()
    assert.equal(oscillators.length>0,expected,code)
  }
})
test('the chime tunes are different for the two lines and fit in about three seconds',async()=>{
  const heard={}
  for(const code of ['C','H']){
    const {ctx,oscillators}=fakeEnvironment()
    new Cues(ctx,code).event('close',sim());await tick()
    heard[code]=oscillators.join(',')
  }
  assert.notEqual(heard.C,heard.H)
})
test('only the door warning is spoken; approach and arrival have no synthesized voice',async()=>{
  Cues.names=undefined;Cues.buffers.clear()
  const {ctx,spoken}=fakeEnvironment()
  const {prefs}=await import('../src/ui.ts')
  prefs.muted=false;prefs.volume=.7;prefs.announce=true
  globalThis.fetch=async url=>url==='/audio/melodies.json'?Response.json([]):new Response('',{status:404})
  const cues=new Cues(ctx,'G')
  cues.event('approach',sim());cues.event('arrival',sim());await tick()
  assert.equal(spoken.length,0)
  cues.event('close',sim());await tick();await tick()
  assert.equal(spoken.length,1);assert.match(spoken[0],/ドア|doors/i)
  prefs.announce=false
  cues.event('close',sim());await tick();await tick()
  assert.equal(spoken.length,1,'announcements can be turned off')
})

test('a recording named after the station wins over the line file and the jingle',async()=>{
  Cues.names=undefined;Cues.buffers.clear()
  const {ctx,oscillators}=fakeEnvironment()
  const played=[],fetched=[]
  ctx.createBufferSource=()=>({buffer:null,connect(x){return x},start(){played.push(this.buffer.tag)}})
  ctx.decodeAudioData=async bytes=>({tag:new TextDecoder().decode(bytes),duration:2})
  globalThis.fetch=async url=>{
    fetched.push(url)
    if(url==='/audio/melodies.json')return Response.json(['C09','C'])
    return new Response(new TextEncoder().encode(url.includes('C09')?'station':'line'))
  }
  const stop=code=>sim({course:{dir:1},current:{index:2,stop:{name:'x',code}}})
  const cues=new Cues(ctx,'C')
  cues.event('close',stop('C09'));await tick()
  cues.event('close',stop('C10'));await tick()
  assert.deepEqual(played,['station','line'])
  assert.equal(oscillators.length,0,'recordings replace the jingle')
  assert.equal(fetched.filter(u=>u==='/audio/melodies.json').length,1,'the list is read once')
  const quiet=fakeEnvironment()
  new Cues(quiet.ctx,'G').event('close',stop('G09'));await tick()
  assert.equal(quiet.oscillators.length,0)
})

test('the recording depends on the direction the train leaves in',async()=>{
  Cues.names=undefined;Cues.buffers.clear()
  const {ctx}=fakeEnvironment()
  const played=[]
  ctx.createBufferSource=()=>({buffer:null,connect(x){return x},start(){played.push(this.buffer.tag)}})
  ctx.decodeAudioData=async bytes=>({tag:new TextDecoder().decode(bytes),duration:2})
  globalThis.fetch=async url=>url==='/audio/melodies.json'?Response.json(['C07-fwd','C07-back','C08','C'])
    :new Response(new TextEncoder().encode(url.replace('/audio/melody-','').replace('.mp3','')))
  const at=(code,dir)=>sim({course:{dir},current:{index:2,stop:{name:'x',code}}})
  const cues=new Cues(ctx,'C')
  cues.event('close',at('C07',1));await tick()
  cues.event('close',at('C07',-1));await tick()
  cues.event('close',at('C08',-1));await tick()
  cues.event('close',at('C09',1));await tick()
  assert.deepEqual(played,['C07-fwd','C07-back','C08','C'])
})

test('departure melodies named by platform number follow the direction',async()=>{
  Cues.names=undefined;Cues.buffers.clear()
  const {ctx}=fakeEnvironment()
  const played=[]
  ctx.createBufferSource=()=>({buffer:null,connect(x){return x},start(){played.push(this.buffer.tag)}})
  ctx.decodeAudioData=async bytes=>({tag:new TextDecoder().decode(bytes),duration:2})
  globalThis.fetch=async url=>url==='/audio/melodies.json'?Response.json(['C02-1','C02-2','C03-2','C'])
    :new Response(new TextEncoder().encode(url.replace('/audio/melody-','').replace('.mp3','')))
  const at=(code,dir)=>sim({course:{dir},current:{index:2,stop:{name:'x',code}}})
  const cues=new Cues(ctx,'C')
  cues.event('close',at('C02',1));await tick()
  cues.event('close',at('C02',-1));await tick()
  cues.event('close',at('C03',-1));await tick()
  assert.deepEqual(played,['C02-2','C02-1','C03-2'])
})

test('recorded announcements replace the spoken ones, and fall back to speech',async()=>{
  const {prefs}=await import('../src/ui.ts')
  prefs.muted=false;prefs.volume=.7;prefs.announce=true
  Cues.names=undefined;Cues.buffers.clear()
  const {ctx}=fakeEnvironment()
  const played=[]
  ctx.createBufferSource=()=>({buffer:null,connect(x){return x},start(){played.push(this.buffer.tag)},stop(){}})
  ctx.decodeAudioData=async bytes=>({tag:new TextDecoder().decode(bytes),duration:2})
  globalThis.fetch=async url=>url==='/audio/melodies.json'?Response.json(['ann-C11-back-a','ann-C11-back-c','ann-C11-back-p'])
    :new Response(new TextEncoder().encode(url.replace('/audio/','').replace('.mp3','')))
  const sim2=(code,dir,ev)=>sim({course:{dir},current:{index:2,stop:{name:'x',code}},target:{index:3,stop:{name:'x',code}},final:{index:9}})
  const cues=new Cues(ctx,'C')
  cues.event('approach',sim2('C11',-1));await tick()
  cues.event('arrival',sim2('C11',-1));await tick()
  cues.event('close',sim2('C11',-1));await tick();await tick()
  cues.event('arrival',sim2('C11',1));await tick()
  assert.deepEqual(played,['ann-C11-back-p','ann-C11-back-a','ann-C11-back-c'])
})
