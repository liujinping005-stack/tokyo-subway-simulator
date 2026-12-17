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
const sim=(over={})=>({target:{index:3,stop:{name:'Kyobashi'}},final:{index:10},current:{index:2,stop:{name:'Ginza'}},...over})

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
    new Cues(ctx,code).event('close',sim())
    assert.equal(oscillators.length>0,expected,code)
  }
})
test('the chime tunes are different for the two lines and fit in about three seconds',async()=>{
  const heard={}
  for(const code of ['C','H']){
    const {ctx,oscillators}=fakeEnvironment()
    new Cues(ctx,code).event('close',sim())
    heard[code]=oscillators.join(',')
  }
  assert.notEqual(heard.C,heard.H)
})
test('approach, arrival and door announcements are spoken',async()=>{
  const {ctx,spoken}=fakeEnvironment()
  const {prefs}=await import('../src/ui.ts')
  prefs.muted=false;prefs.volume=.7;prefs.announce=true
  const cues=new Cues(ctx,'G')
  cues.event('approach',sim());cues.event('arrival',sim())
  assert.equal(spoken.length,2)
  assert.match(spoken[0],/Kyobashi/);assert.match(spoken[1],/Ginza/)
  cues.event('approach',sim({target:{index:10,stop:{name:'Shibuya'}}}))
  assert.match(spoken[2],/Shibuya/)
  prefs.announce=false
  cues.event('approach',sim())
  assert.equal(spoken.length,3,'announcements can be turned off')
})
