// Loopback-only preview of the same ESM Worker and immutable browser build.
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {resolve,sep,extname} from 'node:path'
import {Readable} from 'node:stream'
import worker from '../dist/server/index.js'
const root=resolve('dist/client'),port=Number(process.env.PORT||5287)
const types={'.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.json':'application/json','.webmanifest':'application/manifest+json',
 '.woff2':'font/woff2','.js':'text/javascript; charset=utf-8','.css':'text/css','.wav':'audio/wav','.txt':'text/plain; charset=utf-8','.md':'text/plain; charset=utf-8'}
const env={ASSETS:{async fetch(request){
  const p=decodeURIComponent(new URL(request.url).pathname)
  const file=resolve(root,'.'+p)
  if(!file.startsWith(root+sep)||p.includes(':')||p.includes('\\'))return new Response(null,{status:404})
  try{return new Response(await readFile(file),{headers:{'content-type':types[extname(file)]||'application/octet-stream'}})}
  catch{return new Response(null,{status:404})}
}}}
createServer(async (req,res)=>{
  try{
    const request=new Request(new URL(req.url,'http://127.0.0.1:'+port),{method:req.method})
    const reply=await worker.fetch(request,env,{})
    res.writeHead(reply.status,Object.fromEntries(reply.headers))
    if(reply.body&&req.method!=='HEAD')Readable.fromWeb(reply.body).pipe(res)
    else res.end()
  }catch{res.writeHead(500);res.end()}
}).listen(port,'127.0.0.1',()=>console.log('Tokyo Subway Simulator http://127.0.0.1:'+port+'/'))
