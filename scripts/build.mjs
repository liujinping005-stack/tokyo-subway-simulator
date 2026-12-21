import {build} from 'vite'
import {readFile,writeFile,copyFile,readdir,unlink} from 'node:fs/promises'
import {resolve,join,relative,sep} from 'node:path'
import {createHash} from 'node:crypto'

const common={configFile:false,logLevel:'warn'}
await build({...common,build:{outDir:'dist/client',emptyOutDir:true,chunkSizeWarningLimit:950,target:'es2022'}})
await copyFile('LICENSE','dist/client/licenses/MIT.txt')
await copyFile('ASSETS.md','dist/client/licenses/ASSETS.md')
// Departure melodies the owner dropped into public/audio as melody-<station or line code>.mp3.
const audioFiles=await readdir('dist/client/audio')
const melodies=audioFiles.flatMap(f=>/^melody-([A-Za-z0-9]+(?:-(?:fwd|back|\d{1,2}))?)\.mp3$/.exec(f)?.[1]??[]).sort()
// Recorded Chiyoda announcements keep the names of the source site (e19a.mp3, w02c_k.mp3 ...):
// e = toward Ayase (the line's last stop), w = toward Yoyogi-Uehara; the number counts from that
// direction's start, so e01 = C01 and w01 = C20. a = arrival, c = departure, w10a_1 = approach.
// They are renamed inside dist (never in the repo) to ann-<station>-<fwd|back>-<a|c|p>.mp3.
const announcements=new Map(),sources=[]
for(const f of audioFiles){
  const m=/^([ew])(\d{2})([abc])(?:_(\d?[bk]|\d))?\.mp3$/.exec(f)
  if(!m)continue
  sources.push(f)
  const [,way,num,kind,tag='']=m,n=Number(num)
  if(n<1||n>20)continue
  let slot,rank
  if(kind==='a'){slot=tag===''||tag==='2'?'a':tag==='1'?'p':'';rank=0}
  else if(kind==='c'){slot=tag===''||/b$/.test(tag)||/k$/.test(tag)?'c':'';rank=tag===''?0:/b$/.test(tag)?1:2}
  if(!slot)continue
  const stem=`ann-C${String(way==='e'?n:21-n).padStart(2,'0')}-${way==='e'?'fwd':'back'}-${slot}`
  const old=announcements.get(stem)
  if(!old||rank<old.rank)announcements.set(stem,{file:f,rank})
}
for(const [stem,{file}] of announcements){
  await copyFile(`dist/client/audio/${file}`,`dist/client/audio/${stem}.mp3`)
  melodies.push(stem)
}
for(const file of sources)await unlink(`dist/client/audio/${file}`).catch(()=>{})
await writeFile('dist/client/audio/melodies.json',JSON.stringify(melodies.sort()))
// Passenger models: any .glb in public/models/people is listed for the game. An optional
// people.config.json next to them (height, sitDrop, yaw, clips) is passed along.
const modelDir='dist/client/models/people'
const models=await readdir(modelDir).catch(()=>[])
const glbs=models.filter(f=>/\.glb$/i.test(f)).sort()
if(glbs.length){
  let config={}
  try{config=JSON.parse(await readFile(`${modelDir}/people.config.json`,'utf8'))}catch{}
  await writeFile(`${modelDir}/index.json`,JSON.stringify({files:glbs,config}))
}
const shell=await readFile('dist/client/index.html','utf8')
// Offline play: list every client file with a content hash, then stamp the
// service worker so a new build is picked up and only changed files re-download.
const walk=async dir=>(await Promise.all((await readdir(dir,{withFileTypes:true})).map(e=>
  e.isDirectory()?walk(join(dir,e.name)):[join(dir,e.name)]))).flat()
const digest=bytes=>createHash('sha1').update(bytes).digest('hex').slice(0,12)
const files=[]
for(const file of (await walk('dist/client')).sort()){
  const url='/'+relative('dist/client',file).split(sep).join('/')
  if(url==='/sw.js'||url==='/precache.json')continue
  const hash=digest(await readFile(file))
  files.push({url,hash})
  if(url==='/index.html')files.push({url:'/',hash})
}
await writeFile('dist/client/precache.json',JSON.stringify({files}))
const version=digest(files.map(f=>f.url+f.hash).join())
const worker=await readFile('dist/client/sw.js','utf8')
if(!worker.includes("'__VERSION__'"))throw Error('sw.js has no version placeholder')
await writeFile('dist/client/sw.js',worker.replace("'__VERSION__'",JSON.stringify(version)))
await build({...common,publicDir:false,plugins:[{
  name:'embedded-index',
  resolveId(id){if(id==='virtual:game-index')return '\0game-index'},
  load(id){if(id==='\0game-index')return 'export default '+JSON.stringify(shell)}
}],build:{
  outDir:'dist/server',emptyOutDir:true,target:'es2022',minify:true,
  lib:{entry:resolve('worker/index.js'),formats:['es'],fileName:()=> 'index.js'},
  rolldownOptions:{external:['cloudflare:workers'],output:{codeSplitting:false}}
}})
const code=await readFile('dist/server/index.js','utf8')
if(code.includes('node:fs')||code.includes('node:zlib')||code.includes('process.env.')||code.includes('__vite-browser-external'))
  throw Error('Server build contains local-only runtime dependencies')
if(!/export\s*\{[^}]*\bPadRoom\b/.test(code)&&!/export\s+class\s+PadRoom/.test(code))
  throw Error('Server build does not export the PadRoom Durable Object')
await writeFile('dist/server/wrangler.json',JSON.stringify({name:'tokyo-railways',main:'index.js',
 compatibility_date:'2026-05-01',assets:{directory:'../client',binding:'ASSETS',run_worker_first:['/','/index.html','/pad','/admin']},
 d1_databases:[{binding:'DB',database_name:'tokyo-subway-ranking'}],
 durable_objects:{bindings:[{name:'PAD',class_name:'PadRoom'}]},
 migrations:[{tag:'v1',new_sqlite_classes:['PadRoom']}]}))
console.log('Client and Worker ready. Worker bytes',Buffer.byteLength(code))
