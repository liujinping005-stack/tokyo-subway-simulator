import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three'
import {displayCode,displayLine,displayText,drawMark,drawOperator} from '../identity.ts'
import {isEnglish,place,serviceType,tr} from '../i18n.ts'
import type { TrainSpec } from './fleet'
import type { Rect } from './geometry'

export interface StopLabel {name:string, code:string, en:string, d?:number}
export interface RunLabels {calls?:readonly StopLabel[], type?:string, lowDetail?:boolean}
type Ctx=CanvasRenderingContext2D
type Region=[number,number,number,number]

const A:Record<string,Region>={
  destination:[0,0,768,192], service:[768,0,256,192], number:[1024,0,480,192], emblem:[1504,0,192,192], line:[1696,0,352,192],
  operator:[896,384,384,128],
  doornote:[0,192,256,320], map:[256,192,640,320], access:[896,192,384,192], call:[1280,192,224,320],
  caution:[1504,192,64,320], label:[1568,192,480,320],
  ad0:[0,512,1024,512],ad1:[1024,512,1024,512],ad2:[0,1024,1024,512],ad3:[1024,1024,1024,512],
  ad4:[0,1536,1024,512],ad5:[1024,1536,1024,512],ad6:[0,2048,1024,512],ad7:[1024,2048,1024,512],
  cabStrip:[0,2560,1024,256],status:[1024,2560,512,256],staff:[1536,2560,512,256],
  runSheet:[0,2816,400,512], turnLabel:[400,2816,520,88], buttonLabel:[400,2904,520,92],
  lockLabel:[400,2996,520,104], register:[400,3100,520,228],
  notch:[920,2816,144,512], safety:[1064,2816,560,160], key:[1064,2976,560,160],
  driver:[1064,3136,560,192], doorLabel:[1624,2816,424,224], breakers:[1624,3040,424,288]
}
const D:Record<string,Region>={speed:[0,0,512,340], consist:[512,0,512,340],travel:[0,340,1024,172],
  car:[1024,0,128,128],carLabel:[1024,128,128,64]}
const rects=(regions:Record<string,Region>,width:number,height:number)=>{
  const output:Record<string,Rect>={}
  for(const [key,[x,y,w,h]] of Object.entries(regions)){
    const pad=key==='number'?16:key==='destination'?7:/^ad\d$/.test(key)?5:2
    output[key]=[(x+pad)/width,(y+pad)/height,(w-pad*2)/width,(h-pad*2)/height]
  }
  return output
}
export const placard=rects(A,2048,3328)
export const screen=rects(D,1152,512)
const cHex=(n:number)=>'#'+n.toString(16).padStart(6,'0')
function sheet(width:number,height:number,scale=1) {
  const canvas=document.createElement('canvas')
  canvas.width=width*scale
  canvas.height=height*scale
  const ctx=canvas.getContext('2d',{alpha:false})!
  ctx.scale(scale,scale)
  const texture=new CanvasTexture(canvas)
  texture.colorSpace=SRGBColorSpace
  texture.anisotropy=4
  return {ctx,texture}
}
function draw(c:Ctx,region:Region,bg:string,paint:(w:number,h:number)=>void){
  const [x,y,w,h]=region
  c.save()
  c.translate(x,y);c.beginPath();c.rect(0,0,w,h);c.clip()
  c.fillStyle=bg;c.fillRect(0,0,w,h)
  c.textAlign='center';c.textBaseline='middle';c.lineJoin='round'
  paint(w,h)
  c.restore()
}
function text(c:Ctx,s:string,x:number,y:number,size:number,ink='#fff',weight=700,width?:number) {
  c.fillStyle=ink
  c.font=weight+' '+size+'px "Bahnschrift", "Inter Variable", "Noto Sans JP Variable", "Noto Sans JP", "Meiryo", sans-serif'
  c.fillText(s,x,y,width)
}
// The English lettering has to fit the same physical panels. Use a real
// condensed face for narrow cells, keeping long station names complete.
function legend(c:Ctx,s:string,x:number,y:number,size:number,ink:string,width:number){
  c.fillStyle=ink
  c.font='600 '+size+'px "Barlow Condensed", "Inter Variable", sans-serif'
  const measured=c.measureText(s).width
  if(measured>width)c.font='600 '+Math.max(size*.72,Math.floor(size*width/measured))+'px "Barlow Condensed", "Inter Variable", sans-serif'
  c.fillText(s,x,y,width)
}
function block(c:Ctx,x:number,y:number,w:number,h:number,color:string,r=0) {
  c.fillStyle=color;c.beginPath()
  if(r)c.roundRect(x,y,w,h,r)
  else c.rect(x,y,w,h)
  c.fill()
}
function stroke(c:Ctx,color:string,width:number,...pts:[number,number][]) {
  c.strokeStyle=color;c.lineWidth=width;c.beginPath()
  pts.forEach(([x,y],i)=>i===0?c.moveTo(x,y):c.lineTo(x,y))
  c.stroke()
}
function circle(c:Ctx,x:number,y:number,r:number,color:string) {
  c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()
}
function badge(c:Ctx,code:string,x:number,y:number,r:number,color:string,led=false){
  drawMark(c,code,x,y,r,color,led)
}
function matrix(c:Ctx,w:number,h:number){
  c.fillStyle='rgba(0,0,0,.46)'
  for(let i=0;i<h;i+=5)c.fillRect(0,i,w,1.2)
  for(let i=0;i<w;i+=5)c.fillRect(i,0,1.1,h)
}
const linePalette:Record<string,string>={G:'#ff9c19',M:'#ea1634',H:'#a5b6c6',T:'#009bd7',C:'#00a870',Y:'#c8a556',F:'#9e5b30',Z:'#8f77b8',N:'#00a6a0',A:'#e85a65',I:'#1681c8',S:'#75b73d',E:'#c42e6c'}
const adsPath='/art/car-ads.png'
let ads:HTMLImageElement|undefined
let adsReady:Promise<void>|undefined

/** The world loader and the atlas share one decoded source. A camera cut or a
 * recording can therefore use the complete printed cards on its first frame. */
export function preloadTrainAds():Promise<void>{
  if(!adsReady){
    const art=new Image()
    art.src=adsPath
    adsReady=art.decode().then(()=>{
      ads=art
    }).catch(error=>{adsReady=undefined;throw error})
  }
  return adsReady
}
function carriageAds(ctx:Ctx,texture:CanvasTexture){
  const paint=(art:HTMLImageElement)=>{
    ctx.drawImage(art,0,512,2048,2048)
    texture.needsUpdate=true
  }
  if(ads){ paint(ads); return }
  let released=false
  texture.addEventListener('dispose',()=>{released=true})
  void preloadTrainAds().then(()=>{if(!released&&ads)paint(ads)}).catch(error=>console.warn(error))
}
function decals(spec:TrainSpec,destination:string,service:string,stops:readonly StopLabel[],run:RunLabels|undefined,code:string) {
  const {ctx:c,texture}=sheet(2048,3328,run?.lowDetail?.5:1)
  const st=stops.find(s=>s.name===destination)
  const line=linePalette[spec.code], route=displayLine(code), name=route.name
  draw(c,A.destination,'#070b11',(w,h)=>{
    const old=spec.code==='S'
    badge(c,st?.code||code,99,96,78,line,true)
    text(c,destination,464,st?.en?70:99,103,old?'#ff6331':'#fff9e2',650,540)
    if(st?.en)text(c,st.en.toUpperCase(),465,155,41,'#e1eaf7',530,515)
    matrix(c,w,h)
  })
  draw(c,A.service,'#080d14',(w,h)=>{
    const id=displayText(service).replace(/\s/g,'').split(/[-／]/).at(-1)?.slice(-6)||'01'
    text(c,id,128,103,107,spec.code==='S'?'#ff572a':'#f1f3ff',540,227); matrix(c,w,h)
  })
  draw(c,A.number,spec.code==='G'?cHex(spec.body):'#192329',()=>{
    text(c,spec.number,241,107,139,spec.code==='G'?'#141516':'#eeeedd',700,433)
  })
  draw(c,A.emblem,'#f2f5f2',()=>{
    drawOperator(c,code,96,96,92)
  })
  draw(c,A.operator,'#f8faf7',()=>{
    drawOperator(c,code,65,64,55)
    text(c,route.operator,248,47,39,'#172732',800,235)
    text(c,route.operatorEn,248,91,21,'#344651',600,235)
  })
  if(run?.lowDetail)return {texture,repaintCab:()=>{}}
  draw(c,A.line,'#f9fafa',()=>{
    badge(c,code,66,96,56,line)
    text(c,name,239,76,44,'#273d54',700,190)
    text(c,route.en,233,133,26,'#273d54',610,205)
  })
  draw(c,A.doornote,'#fffaf0',()=>{
    block(c,3,2,250,54,'#e03922')
    text(c,'ご注意',127,30,37)
    block(c,21,75,100,146,'#f7bc1b',8);block(c,135,75,100,146,'#f7bc1b',8)
    for (const x of [49,162])block(c,x,90,47,76,'#ffffff',9)
    text(c,'◀   ▶',127,194,39,'#162238')
    text(c,'ドアにご注意',127,250,28,'#132945')
    text(c,'Mind the doors',127,288,23,'#132945')
  })
  draw(c,A.map,'#fffdf9',(w,h)=>{
    block(c,0,0,w,42,'#192b43')
    text(c,name+'   駅のご案内    /    LINE GUIDE',w/2,22,23)
    const columns=Math.ceil(stops.length/2)
    for(let j=0;j<2;j++){
      const list=stops.slice(j*columns,(j+1)*columns)
      const y=135+129*j
      stroke(c,line,8,[15,y],[w-15,y])
      for(let i=0;i<list.length;i++){
        const s=list[i]
        const x=25+(w-50)*i/Math.max(1,list.length-1)
        badge(c,s.code,x,y,14,line)
        const dy=Math.min(15,70/s.name.length)
        ;[...s.name].forEach((char,k)=>text(c,char,x,y-78+k*dy,dy,'#1d2a3c',600))
      }
    }
    block(c,0,h-26,w,26,'#e9e8ea')
    text(c,(stops[0]?.name||name)+'     ⇄     '+(stops.at(-1)?.name||destination),320,h-13,16,'#333948')
  })
  draw(c,A.access,'#096ab6',()=>{
    text(c,'♿',82,93,112)
    text(c,'優先席',256,70,51)
    text(c,'Priority Seat',252,130,27)
  })
  draw(c,A.call,'#fffdf4',()=>{
    block(c,0,0,224,92,'#c61e26')
    text(c,'非常通報器',112,46,36)
    text(c,'SOS',112,171,79,'#ce2026')
    text(c,'Emergency',112,237,28,'#1e2735')
    text(c,'Call Button',112,276,27,'#1e2735')
  })
  draw(c,A.caution,'#fde517',()=>{
    for(const [i,s] of [...'⚠引き込まれ注意'].entries())text(c,s,32,26+i*34,29,'#1b1e26')
  })
  draw(c,A.label,'#fcfbf3',()=>{
    block(c,0,0,480,55,'#283e5c')
    text(c,'車 内 の ご 案 内',240,29,32)
    text(c,'ご乗車ありがとうございます',240,91,27,'#253852')
    for(let j=0;j<6;j++)for(let i=0;i<27;i++)block(c,29+i*15,130+j*22,12,12,j===1?'#c8604e':'#809096')
    text(c,'Please keep the aisle clear.',240,287,23,'#313746')
  })
  // Labels facing passengers keep the Japanese setting and bilingual signs.
  draw(c,A.staff,'#172232',()=>{
    text(c,'乗 務 員 室',256,82,67)
    text(c,'Crew only',256,180,49)
  })
  draw(c,A.doorLabel,'#fdfcf5',()=>{
    block(c,0,0,424,71,'#ba2d2d')
    text(c,'かけこみ乗車は',212,37,40)
    text(c,'おやめください',212,118,40,'#162534')
    text(c,'Please do not rush.',212,180,26,'#344357',500)
  })
  const repaintCab=()=>{
    cabPrints(c,spec,destination,service,stops,run,code)
    texture.needsUpdate=true
  }
  repaintCab()
  carriageAds(c,texture)
  return {texture,repaintCab}
}

function cabPrints(c:Ctx,spec:TrainSpec,destination:string,service:string,stops:readonly StopLabel[],run:RunLabels|undefined,code:string){
  const en=isEnglish(),line=linePalette[spec.code],route=displayLine(code)
  draw(c,A.cabStrip,'#262e31',()=>{
    const labels=en?['HEADLIGHTS','LIGHTS','FAN','COOL','HEAT','PA','BUZZER','HORN']:
      ['前照灯','室内灯','送 風','冷 房','暖 房','放 送','合 図','警 笛']
    labels.forEach((s,i)=>{
      block(c,5+128*i,21,117,86,'#12171d',4)
      if(en)legend(c,s,64+128*i,65,34,'#e4e1d2',107)
      else text(c,s,64+128*i,65,30,'#e4e1d2')
      text(c,tr('入','ON'),64+128*i,152,26,'#e4e1d2')
      text(c,tr('切','OFF'),64+128*i,222,26,'#e4e1d2')
    })
  })
  draw(c,A.status,'#151b20',()=>{
    const labels=en?['DOORS','BRAKE','NORMAL','REGEN','EMERGENCY','POWER']:['戸 閉','常 用','定 位','回 生','非 常','力 行']
    labels.forEach((s,i)=>{
      const x=12+i%3*164,y=15+113*Math.floor(i/3)
      block(c,x,y,151,96,['#1b7c5c','#3e4445','#704419','#1d312d','#592420','#273331'][i],5)
      if(en)legend(c,s,x+76,y+49,38,i===0?'#e3fff1':'#aaa79c',137)
      else text(c,s,x+76,y+49,39,i===0?'#e3fff1':'#aaa79c')
    })
  })
  draw(c,A.runSheet,'#e8e4d6',(w,h)=>{
    block(c,0,0,w,11,line)
    const units=stops.findIndex(v=>v.name===destination)
    if(en){
      legend(c,route.en+'  ·  Stops',w/2,46,33,'#192124',368)
      const dest=stops[units]?.en||place(destination)
      legend(c,displayText(service)+'   '+serviceType(run?.type||'各駅停車')+' to '+dest,w/2,82,24,'#1a3947',368)
    }else{
      text(c,route.name+'    停車駅一覧',w/2,46,31,'#192124',750)
      text(c,displayText(service)+'    '+displayText(run?.type||'')+'   '+destination+' 行',w/2,82,23,'#1a3947',750,370)
    }
    const arr=run?.calls?.length?run.calls:units===0?stops.toReversed():Array.from(stops)
    const cols=arr.length>15?2:1,n=Math.ceil(arr.length/cols)
    const step=Math.min(36,364/Math.max(n,1))
    if(en){
      for(let k=0;k<cols;k++){
        const x=13+k*188
        legend(c,'CODE',x+27,110,17,'#313e40',46)
        legend(c,'STATION',x+(cols===1?175:118),110,17,'#313e40',90)
      }
      if(cols===1)legend(c,'km',346,110,17,'#313e40',44)
    }else text(c,cols===1?'駅番号         駅　名         営業キロ':'駅番号       駅 名             駅番号       駅 名',w/2,113,16,'#313e40',650)
    arr.forEach((s,i)=>{
      const a=i%n,k=Math.floor(i/n),x=13+k*188,y=128+a*step
      const span=cols===1?374:185
      block(c,x,y,span,step,a%2===0?'#d1d8cc':'#edebdf')
      stroke(c,'#8d999b',1,[x,y],[x+span,y])
      const size=clampSize(step*.73)
      if(en){
        const font=Math.min(24,step*.82)
        legend(c,displayCode(s.code),x+27,y+step/2,font,'#38495a',44)
        legend(c,s.en||place(s.name),x+(cols===1?175:118),y+step/2,font,'#141b24',cols===1?235:126)
        if(cols===1&&typeof s.d==='number')legend(c,(s.d/1000).toFixed(1),x+333,y+step/2,font,'#243a4a',58)
      }else{
        text(c,displayCode(s.code),x+(cols===1?40:33),y+step/2,size,'#38495a',500,53)
        text(c,s.name,x+(cols===1?176:122),y+step/2,size,'#141b24',600,cols===1?161:112)
        if(cols===1&&typeof s.d==='number')text(c,(s.d/1000).toFixed(1),x+305,y+step/2,size,'#243a4a',550)
      }
      if(s.name===destination)stroke(c,'#be3323',3,[x+8,y+step-3],[x+span-6,y+step-5])
    })
    stroke(c,'#3a4846',2,[11,121],[11,h-13],[w-11,h-13],[w-11,121],[11,121])
    function clampSize(n:number){return Math.min(22,Math.max(13,n))}
  })
  draw(c,A.turnLabel,'#ddd8c3',()=>text(c,tr('前進　　切　　後進','FWD     OFF     REV'),260,48,49,'#172021',700,498))
  draw(c,A.buttonLabel,'#252c31',()=>text(c,tr('停 車　 確 認　 出 発','STOP    ACK    START'),260,50,47,'#d7d8cc',700,498))
  draw(c,A.lockLabel,'#efc426',()=>text(c,tr('発車時　戸閉確認','CHECK DOORS'),260,55,54,'#261e16',700,498))
  draw(c,A.register,'#ebe9dc',()=>{
    text(c,tr('車　両　番　号','CAR NUMBER'),260,49,37,'#282b2a')
    text(c,spec.number,260,139,101,'#181e29',550)
  })
  draw(c,A.notch,'#11181e',()=>{
    for(let i=-8;i<=5;i++){
      const y=17+(i+8)*36
      block(c,4,y,34,4,i===0?'#ffd124':'#aaadac')
      text(c,i===0?'N':(i>0?'P':'B')+Math.abs(i),96,y+4,30,i===0?'#ffd124':'#e3e2d5')
    }
  })
  draw(c,A.safety,'#f5c837',()=>text(c,tr('計器・進路　確認','CHECK GAUGES & ROUTE'),280,83,en?42:65,'#211e1c',700,536))
  draw(c,A.key,'#171c24',()=>{
    text(c,tr('停　止　　　運　転','STOP        RUN'),280,44,44,'#eeeae1')
    text(c,tr('起 動　　中 立　　入','START     NEUTRAL     ON'),280,118,36,'#eeeae1',700,538)
  })
  draw(c,A.driver,'#eaebe2',()=>{
    text(c,tr('指差確認','POINT & CALL'),280,56,59,'#af2925',750,530)
    text(c,tr('戸閉よし　進路よし','Check doors and route'),280,141,41,'#1d2632',700,532)
  })
  draw(c,A.breakers,'#cccbbd',()=>{
    const labels=en?['Lights','Headlights','Markers','PA','Destination','Info']:['室内灯','前照灯','標識灯','車内放送','行先表示','案内表示']
    block(c,10,14,404,99,'#262925')
    for(let i=0;i<labels.length;i++){
      const x=47+i*66
      block(c,x-28,120,56,152,'#eeecdf')
      if(en){
        c.save();c.translate(x,196);c.rotate(-Math.PI/2)
        legend(c,labels[i],0,0,30,'#323637',138)
        c.restore()
      }else [...labels[i]].forEach((letter,k)=>text(c,letter,x,151+31*k,26,'#323637',600))
    }
  })
}
function speedDial(c:Ctx,speed:number,notch:number,old:boolean,limit:number) {
  const cx=220,cy=180,r=126
  const angle=(n:number)=>Math.PI*(.78+n/120*1.44)
  const pos=(i:number,k:number):[number,number]=>[cx+k*Math.cos(angle(i)),cy+k*Math.sin(angle(i))]
  if(old){
    circle(c,cx,cy,154,'#080b0e')
    circle(c,cx,cy,145,'#d7d4c3')
    circle(c,cx,cy,139,'#edead9')
  } else {
    circle(c,cx,cy,148,'#172439')
    circle(c,cx,cy,142,'#101c2a')
  }
  const fg=old?'#1d2528':'#dae9f7'
  const over=limit>0&&speed>limit+.4
  if(limit>0){
    c.beginPath();c.arc(cx,cy,r+13,angle(limit),angle(120))
    c.strokeStyle=over?'#ff563e':'#a44a39';c.lineWidth=6;c.stroke()
    stroke(c,over?'#ff4221':'#ffd13a',5,pos(limit,r+20),pos(limit,r-9))
    block(c,8,98,68,96,over?'#bf2814':'#202931',5)
    text(c,tr('制限','LIMIT'),42,124,20,'#ffe594',700,60)
    text(c,String(limit),42,164,36,'#fff29a',700,62)
  }
  for(let i=0;i<=120;i+=2){
    const major=i%10===0
    stroke(c,fg,major?3:1.2,pos(i,r-(major?15:7)),pos(i,r+1))
    if(major)text(c,''+i,...pos(i,r-32),19,fg,500)
  }
  if(!old){
    c.beginPath();c.arc(cx,cy,r+7,angle(0),angle(Math.min(120,speed)))
    c.strokeStyle='#5ad9c1';c.lineWidth=7;c.stroke()
  }
  text(c,'km/h',cx,cy-41,15,fg,500)
  stroke(c,old?'#9d2314':'#ffc55b',5,[cx,cy],pos(speed,r-14))
  circle(c,cx,cy,13,old?'#263035':'#ffcd77')
  block(c,168,219,103,55,'#050a0f',5)
  text(c,String(Math.round(speed)),cx,250,48,over?'#ff6242':'#fff6d8',500)
  const power=notch>0,brake=notch<0
  const name=power?'P'+notch:brake?notch<=-9?'EB':'B'+(-notch):'N'
  text(c,tr('運転','NOTCH'),441,47,22,'#becbdc',700,112)
  block(c,390,71,102,62,power?'#14684e':brake?'#835124':'#3a4654',4)
  text(c,name,441,105,36)
  for(let i=-8;i<=5;i++) {
    const active=i>0?i<=notch:i<0?i>=notch:true
    block(c,405,207-i*11,72,8,!active?'#324055':i>0?'#73f6c6':i<0?'#ffaf54':'#f0f0eb',1)
  }
  text(c,brake?tr('ブレーキ','BRAKE'):power?tr('力 行','POWER'):tr('惰 行','COAST'),442,310,isEnglish()?20:17,'#c8deeb',700,108)
}
export function printing(spec:TrainSpec,destination:string,service:string,stops:readonly StopLabel[],run?:RunLabels,code=spec.code) {
  const {texture:atlas,repaintCab}=decals(spec,destination,service,stops,run,code)
  const {ctx:c,texture:display}=sheet(1152,512,run?.lowDetail?.125:1)
  display.minFilter=LinearFilter
  display.generateMipmaps=false
  let oldKey=''
  let car=0
  const setCar=(index:number)=>{
    car=index
    oldKey=''
    draw(c,D.car,'#112139',()=>text(c,String(index+1),64,69,91,'#f6f6ec',700,109))
    draw(c,D.carLabel,'#c9cbc6',()=>text(c,(index+1)+'号車',64,34,34,'#1a2129',700,105))
    display.needsUpdate=true
  }
  const update=(speed:number,notch:number,left:number,right:number,next:string,atStation=left>.01||right>.01,limit=0)=>{
    const side=left>.01?'左側':right>.01?'右側':''
    const key=[Math.round(speed),notch,left>.01,right>.01,next,atStation,limit].join('|')
    if(oldKey===key)return
    oldKey=key
    const station=stops.find(s=>s.name===next)
    const en=isEnglish()
    draw(c,D.speed,'#0c1522',()=>speedDial(c,speed,notch,spec.code==='N'||spec.code==='S',limit))
    draw(c,D.consist,'#101b25',()=>{
      block(c,0,0,512,44,'#38526f')
      text(c,tr('車両情報','Train status'),en?96:75,23,en?26:22)
      text(c,spec.number,435,23,21,'#f4f0b4',500)
      const doorInk=side?'#ffb545':'#58e0a9'
      if(en){
        const state=left>.01&&right>.01?'Both open':left>.01?'Left open':right>.01?'Right open':'Closed'
        legend(c,atStation?'AT':'NEXT',48,69,22,'#bfd2e4',69)
        legend(c,station?displayCode(station.code):displayCode(code),48,99,24,'#91c9e8',70)
        legend(c,station?.en||place(next),212,83,37,'#fff',246)
        block(c,343,52,2,64,'#36485c')
        legend(c,'DOORS',426,67,20,'#bfd2e4',145)
        legend(c,state,426,98,30,doorInk,147)
      }else{
        text(c,atStation?'停車駅':'次駅',55,80,20,'#b7c3d4')
        text(c,next,203,79,31,'#fff',600,190)
        text(c,side?side+'開扉':'全閉',425,81,24,doorInk)
      }
      const dx=456/spec.count
      for(let i=0;i<spec.count;i++){
        block(c,26+i*dx,151,dx-4,51,i===car?'#69c5ea':'#b9c8cf',3)
        text(c,String(i+1),26+(i+.5)*dx,179,23,'#192434')
        for(let j=0;j<spec.doors.length;j++){
          const x=29+i*dx+j*(dx-8)/spec.doors.length
          block(c,x,129,6,14,left>.01?'#ffba46':'#49c499')
          block(c,x,211,6,14,right>.01?'#ffba46':'#49c499')
        }
        block(c,26+i*dx,247,dx-5,29,'#325c82',3)
        if(en)legend(c,side?'Open':'Closed',24+(i+.5)*dx,262,19,'#fff',dx-9)
        else text(c,side?'開':'閉',25+(i+.5)*dx,264,16)
      }
      const tabs=en?['Status','Equip.','Info','A/C','Guide','Setup']:['状態','機器','情報','空調','案内','設定']
      tabs.forEach((label,i)=>{
        block(c,3+i*85,297,80,38,i===0?'#3375b6':'#36465b')
        text(c,label,43+i*85,317,18,'#fff',700,74)
      })
    })
    draw(c,D.travel,'#f9faf5',(w,h)=>{
      const color=linePalette[spec.code]
      block(c,0,0,172,h,color)
      text(c,atStation?'ただいま':'つぎは',86,63,33)
      text(c,atStation?'Now':'Next',86,111,27)
      badge(c,station?.code||code,255,85,65,color)
      text(c,next||destination,539,62,68,'#09192a',750,390)
      text(c,station?.en||displayLine(code).en,537,127,34,'#263557',500,380)
      block(c,772,16,2,136,'#c0c8d6')
      text(c,destination+' 行き',899,55,32,'#19243a',700,220)
      text(c,side?side+'のドア':displayText(run?.type||'各駅停車'),899,114,25,'#29364d',700,215)
      block(c,172,h-7,w-172,7,color)
    })
    display.needsUpdate=true
  }
  const refreshLanguage=()=>{
    repaintCab()
    // Force the next frame to refresh both monitors even when stationary.
    oldKey=''
  }
  if(!run?.lowDetail)update(0,0,0,0,stops[0]?.name||destination)
  return {atlas,display,update,setCar,refreshLanguage}
}
