import './admin.css'

// Owner dashboard at /admin. Written in Chinese on purpose: it is for the owner only.
const KEY='ts:admin'
const W=1024,H=512
const token=()=>{try{return sessionStorage.getItem(KEY)}catch{return null}}
const keep=(t:string|null)=>{try{t?sessionStorage.setItem(KEY,t):sessionStorage.removeItem(KEY)}catch{}}

async function api(path:string,init:RequestInit={}){
  const t=token()
  try{
    const res=await fetch(path,{...init,cache:'no-store',headers:{...(init.headers as Record<string,string>|undefined),...(t?{Authorization:'Bearer '+t}:{})}})
    let data:any=null
    try{data=await res.json()}catch{}
    return {status:res.status,data}
  }catch{return {status:0,data:null}}
}

export function start(){
  document.documentElement.classList.add('admin-page')
  document.title='管理后台｜东京地铁模拟器'
  const app=document.querySelector<HTMLElement>('#app')!
  if(token())dashboard(app);else loginView(app)
}

function loginView(app:HTMLElement){
  app.innerHTML=`<main class="adm"><form class="login" id="form" autocomplete="on">
    <h1>管理后台</h1><p>仅限管理员</p>
    <label>账号<input id="name" name="username" autocomplete="username" value="administrator" spellcheck="false"></label>
    <label>密码<input id="pass" name="password" type="password" autocomplete="current-password" autofocus></label>
    <p class="err" id="err" role="alert" hidden></p>
    <button type="submit">登录</button>
  </form></main>`
  const form=app.querySelector<HTMLFormElement>('#form')!,err=app.querySelector<HTMLElement>('#err')!
  form.addEventListener('submit',async e=>{
    e.preventDefault()
    const button=form.querySelector('button')!;button.disabled=true
    const r=await api('/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:(form.querySelector('#name') as HTMLInputElement).value,password:(form.querySelector('#pass') as HTMLInputElement).value})})
    button.disabled=false
    if(r.status===200&&r.data?.token){keep(r.data.token);dashboard(app);return}
    err.hidden=false
    err.textContent=r.data?.error==='wrong'?`账号或密码不对（还剩 ${r.data.left} 次机会）`
      :r.data?.error==='locked'?`输错次数太多，已锁定约 ${Math.ceil((r.data.retry||900)/60)} 分钟`
      :r.data?.error==='not_configured'?'还没有设置管理员密码。请在 Cloudflare 的「变量和机密」里添加名为 ADMIN_PASSWORD 的机密（类型选 Secret），然后重新部署。'
      :r.status===0?'无法连接，请检查网络':'无法登录，请稍后再试'
  })
}

const fmt=(s:number)=>s<60?`${Math.round(s)} 秒`:s<3600?`${Math.round(s/60)} 分钟`:`${Math.floor(s/3600)} 小时 ${Math.round(s%3600/60)} 分钟`

async function dashboard(app:HTMLElement){
  app.innerHTML=`<main class="adm">
    <header><h1>管理后台</h1><button class="ghost" id="out" type="button">退出登录</button></header>
    <section class="stats" id="stats"></section>
    <section>
      <h2>车内广告</h2>
      <p class="hint">列车车厢里一共有 8 张广告（2 列 × 4 排）。每张建议用横图，比例 2:1（例如 1024×512），上传后会自动裁成这个比例。换好后，<b>重新载入游戏页面</b>就能在车厢里看到。</p>
      <div class="ads" id="ads"></div>
    </section>
    <p class="msg" id="msg" role="status"></p>
  </main>`
  const $=<T extends HTMLElement>(s:string)=>app.querySelector<T>(s)!
  const say=(text:string,bad=false)=>{const m=$('#msg');m.textContent=text;m.className='msg '+(bad?'bad':'ok')}
  const expired=()=>{keep(null);loginView(app)}
  $('#out').addEventListener('click',async()=>{await api('/api/admin/logout',{method:'POST'});keep(null);loginView(app)})

  const midnight=Math.floor(new Date().setHours(0,0,0,0)/1000)
  const stats=await api('/api/admin/stats?since='+midnight)
  if(stats.status===401)return expired()
  const s=stats.data
  $('#stats').innerHTML=s?`<div><small>注册玩家</small><b>${s.players}</b></div><div><small>成绩记录</small><b>${s.scores}</b></div>
    <div><small>今天玩过的人</small><b>${s.today.players}</b></div><div><small>今天总游玩时间</small><b>${fmt(s.today.seconds)}</b></div>`
    :'<p class="bad">无法读取统计数据（数据库可能还没有准备好）。</p>'
  const replaced=new Map<number,number>()
  const list=await api('/api/ads')
  for(const x of list.data?.slots??[])replaced.set(x.slot,x.v)

  const base=new Image();base.src='/art/car-ads.png'
  await base.decode().catch(()=>{})
  const grid=$('#ads')
  const draw=(canvas:HTMLCanvasElement,src:CanvasImageSource,sx=0,sy=0,sw=W,sh=H)=>{
    canvas.width=512;canvas.height=256
    canvas.getContext('2d')!.drawImage(src,sx,sy,sw,sh,0,0,512,256)
  }
  for(let slot=0;slot<8;slot++){
    const card=document.createElement('article');card.className='card'
    card.innerHTML=`<canvas></canvas><div class="row"><b>广告 ${slot+1}</b><span class="tag"></span></div>
      <div class="buttons"><label class="btn">更换图片<input type="file" accept="image/jpeg,image/png,image/webp" hidden></label>
      <button type="button" class="ghost reset">恢复原图</button></div>
      <div class="confirm" hidden><button type="button" class="ok">确认使用这张</button><button type="button" class="ghost cancel">取消</button></div>`
    grid.append(card)
    const canvas=card.querySelector('canvas')!,tag=card.querySelector('.tag')!,reset=card.querySelector<HTMLElement>('.reset')!
    const confirm=card.querySelector<HTMLElement>('.confirm')!,file=card.querySelector<HTMLInputElement>('input')!
    let pending:Blob|null=null
    const showCurrent=async()=>{
      pending=null;confirm.hidden=true
      const v=replaced.get(slot)
      if(v!==undefined){
        const img=new Image();img.src=`/api/ads/${slot}?v=${v}`
        try{await img.decode();draw(canvas,img,0,0,img.naturalWidth,img.naturalHeight)}catch{}
      }else if(base.naturalWidth)draw(canvas,base,slot%2*W,Math.floor(slot/2)*H)
      tag.textContent=v!==undefined?'已替换':'原图';tag.className='tag '+(v!==undefined?'on':'')
      reset.hidden=v===undefined
    }
    void showCurrent()
    file.addEventListener('change',async()=>{
      const f=file.files?.[0];file.value=''
      if(!f)return
      try{
        const bitmap=await createImageBitmap(f)
        // crop to 2:1 from the middle, then scale to 1024 × 512
        const ratio=bitmap.width/bitmap.height
        const sw=ratio>2?bitmap.height*2:bitmap.width,sh=ratio>2?bitmap.height:bitmap.width/2
        const out=document.createElement('canvas');out.width=W;out.height=H
        out.getContext('2d')!.drawImage(bitmap,(bitmap.width-sw)/2,(bitmap.height-sh)/2,sw,sh,0,0,W,H)
        pending=await new Promise<Blob|null>(r=>out.toBlob(r,'image/jpeg',.88))
        if(!pending||pending.size>600*1024)throw Error('large')
        draw(canvas,out);tag.textContent='预览（还没保存）';tag.className='tag preview';confirm.hidden=false;reset.hidden=true
      }catch{say(`广告 ${slot+1}：这张图片读取失败或太大，请换一张。`,true)}
    })
    card.querySelector('.cancel')!.addEventListener('click',()=>void showCurrent())
    card.querySelector('.ok')!.addEventListener('click',async()=>{
      if(!pending)return
      const r=await api('/api/ads/'+slot,{method:'PUT',headers:{'Content-Type':'image/jpeg'},body:pending})
      if(r.status===401)return expired()
      if(r.status!==200)return say(`广告 ${slot+1} 保存失败（${r.data?.error??r.status}）`,true)
      replaced.set(slot,Math.floor(Date.now()/1000))
      say(`广告 ${slot+1} 已更换。重新载入游戏页面就能看到。`)
      void showCurrent()
    })
    reset.addEventListener('click',async()=>{
      const r=await api('/api/ads/'+slot,{method:'DELETE'})
      if(r.status===401)return expired()
      if(r.status!==200)return say(`广告 ${slot+1} 恢复失败`,true)
      replaced.delete(slot);say(`广告 ${slot+1} 已恢复成原图。`);void showCurrent()
    })
  }
}
