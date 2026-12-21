import {getLive} from '../server/live.mjs'
import shell from 'virtual:game-index'
import {pageMeta} from '../src/page-meta.ts'
import {handleScores,handleAccount,handlePlay,handleDaily} from './ranking.js'
import {handleAdmin,handleAds} from './admin.js'
export {PadRoom} from './pad-room.js'

// Link previews cannot depend on JavaScript, cookies or the player's preferences.
const englishShell=shell.replace('lang="ja"','lang="en"')
  .replaceAll(pageMeta.ja.title,pageMeta.en.title)
  .replace(pageMeta.ja.description,pageMeta.en.description)
  .replace(pageMeta.ja.social,pageMeta.en.social)
  .replace(pageMeta.ja.locale,pageMeta.en.locale)
  .replace('alt="読み込み中"','alt="Loading"')

const headers={
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'X-Robots-Tag':'noindex, nofollow',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()'
}
const json=(data,status=200)=>Response.json(data,{status,headers:{...headers,'Cache-Control':'no-store'}})

export default {
  async fetch(request,env){
    const {pathname,searchParams}=new URL(request.url)
    if(pathname.startsWith('/api/admin/'))return handleAdmin(request,env,json)
    if(pathname==='/api/ads'||pathname.startsWith('/api/ads/'))
      return handleAds(request,env,json,(status,body=null,extra={})=>new Response(request.method==='HEAD'?null:body,{status,headers:{...headers,...extra}}))
    if(pathname==='/api/play'){
      if(request.method!=='POST')return new Response(null,{status:405,headers:{...headers,Allow:'POST'}})
      return handlePlay(request,env,json)
    }
    if(pathname==='/api/account'){
      if(!['POST','DELETE','PATCH'].includes(request.method))return new Response(null,{status:405,headers:{...headers,Allow:'POST, DELETE, PATCH'}})
      return handleAccount(request,env,json)
    }
    if(pathname==='/api/daily'){
      if(request.method!=='GET')return new Response(null,{status:405,headers:{...headers,Allow:'GET'}})
      return handleDaily(request,env,json)
    }
    if(pathname==='/api/scores'){
      if(!['GET','POST'].includes(request.method))return new Response(null,{status:405,headers:{...headers,Allow:'GET, POST'}})
      return handleScores(request,env,json)
    }
    if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}})
    if(pathname==='/api/health')return json({app:'Tokyo Subway Simulator',status:'ok'})
    if(pathname==='/api/live'){
      try{
        return json(await getLive())
      }catch{
        return Response.json({error:'feed_unavailable'},{status:503,headers:{...headers,'Cache-Control':'no-store'}})
      }
    }
    if(pathname.startsWith('/api/pad/')){
      const code=pathname.slice(9)
      if(!/^\d{6}$/.test(code)||request.headers.get('Upgrade')!=='websocket')return new Response('Bad request',{status:400,headers})
      const origin=request.headers.get('Origin')
      if(origin&&origin!==new URL(request.url).origin)return new Response('Forbidden',{status:403,headers})
      if(!env?.PAD)return new Response('Unavailable',{status:503,headers})
      return env.PAD.get(env.PAD.idFromName(code)).fetch(request)
    }
    if(pathname==='/'||pathname==='/index.html'||pathname==='/pad'||pathname==='/admin'){
      const html=searchParams.get('lang')?.toLowerCase()==='en'?englishShell:shell
      return new Response(request.method==='HEAD'?null:html,{headers:{...headers,
        'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'}})
    }
    if(env?.ASSETS&&/^\/(assets|art|audio|data|materials|licenses)\/|^\/(mark\.svg|robots\.txt|sw\.js|precache\.json|manifest\.webmanifest|icon-\d+\.png)$/.test(pathname))return env.ASSETS.fetch(request)
    return new Response('Not found',{status:404,headers})
  }
}
