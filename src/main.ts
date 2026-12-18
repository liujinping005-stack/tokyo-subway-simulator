import '@fontsource-variable/inter'
import '@fontsource-variable/noto-sans-jp'
import '@fontsource/barlow-condensed/600.css'
import './style.css'
import './language.css'
import './ranking.css'
import './remote.css'
import {lines,loadNetwork,mainCode,home,jst,optionsAt,terminal,routeName,destName,destIndex,progressAt,type Feed,type Journey,type Vehicle,type Dir,type Line} from './lines.ts'
import {RailMap,type Pick} from './map.ts'
import {icon,$,all,action,badge,jstatus,prefs,savePrefs,toast,showError,escape,basis,rowText,volumeIcon,clockText,operatorLabel,type Preferences} from './ui.ts'
import {displayCode,displayLine,displayText} from './identity.ts'
import {search,stationDialog,modal,lineList,trainDialog,settings,serviceDialog,directions,help,credits} from './dialogs.ts'
import {shell,renderChrome} from './shell.ts'
import {loginDialog,signedIn,skippedLogin,rankingDialog,submitScore,trackPlayTime} from './ranking.ts'
import {remote,padDialog,resumePad} from './remote.ts'
import {tr,isEnglish,applyDocumentLanguage,setLanguage,stationName,lineName,operatorName,place,modelName,type Language} from './i18n.ts'
import type {Mode} from './simulation.ts'
import type {Game} from './game.ts'

const app=$('#app')
const delay=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
async function init(){
  applyDocumentLanguage()
  const hero=document.createElement('link')
  hero.rel='preload';hero.as='image';hero.href='/art/photo/G.webp'
  document.head.appendChild(hero)
  const net=await loadNetwork()
  app.innerHTML=shell
  renderChrome()
  let journey=home(net.G)
  let active:Game|undefined
  let feed:Feed|undefined
  let vehicles:Vehicle[]=[]
  let refreshTimer=0,loading=false,request=0,lastRequest=0
  const dlg=$<HTMLDialogElement>('#modal')
  const map=new RailMap($('#geography'),net,journey)
  new ResizeObserver(()=>{
    const list=$('.line-buttons')
    if(!list||list.scrollWidth<=list.clientWidth)return
    const current=$('[aria-pressed=true]',list)
    const x=current.offsetLeft-list.offsetLeft
    if(x<list.scrollLeft||x+current.offsetWidth>list.scrollLeft+list.clientWidth){
      list.scrollLeft=x-(list.clientWidth-current.offsetWidth)/2
    }
  }).observe($('#railbar'))
  const close=()=>{if(dlg.open)dlg.close();$('#layers').hidden=true}
  const status=()=>serviceDialog(net,feed)
  function tools(){
    all('.sound').forEach(el=>{
      el.innerHTML=volumeIcon(prefs.muted||!prefs.volume)
      el.setAttribute('aria-pressed',String(!prefs.muted&&!!prefs.volume))
      el.title=prefs.muted?tr('音をオン（M）','Unmute (M)'):tr('音をオフ（M）','Mute (M)')
      el.setAttribute('aria-label',el.title)
    })
    all('.full').forEach(el=>el.innerHTML=icon(document.fullscreenElement?'Minimize':'Fullscreen',19))
  }
  function changeLanguage(code:Language){
    setLanguage(code)
    close()
    $('#toast').hidden=true
    renderChrome(!!active?.onMap)
    renderCard()
    layers()
    map.refreshLanguage()
    active?.refreshLanguage()
    clock();sync();tools()
    const control=$('[data-lang="'+code+'"]')
    control.focus({preventScroll:true})
    document.fonts.ready.then(()=>map.invalidate())
  }
  function clock(){
    const now=jst(Date.now())
    $('#jst').innerHTML=clockText(now)
  }
  function sync(){
    const live=feed?.trains.length??0
    const online=$('#online')
    const freshData=!!feed&&Date.now()-feed.now<90000
    const connected=freshData&&Object.values(feed!.feeds).some(x=>x.state==='ok')
    const hasPositions=feed?.feeds.toeiTrains?.state==='ok'
    online.className=connected?'live':''
    $('span',online).textContent=connected?hasPositions?'LIVE':tr('運行情報','Status'):tr('オフライン','Offline')
    online.setAttribute('aria-label',tr('運行状況','Service status')+' · '+$('span',online).textContent)
    online.title=connected?tr(
      `${displayLine('A').operator}の実位置 ${live}本 ・ 推定 ${feed!.estimates.length}本　最終照会 ${jst(feed!.now)}`,
      `${displayLine('A').operatorEn} · ${live} tracked · ${feed!.estimates.length} estimated · Updated ${jst(feed!.now)} JST`
    ):tr('リアルタイム情報なし','Live data unavailable')
    $('#live-count').textContent=vehicles.length?String(vehicles.length):''
    $('#number-live').textContent=live+tr(' 本','')
    $('#number-model').textContent=(feed?.estimates.length??0)+tr(' 本','')
    $('#service-alert').hidden=!feed||!Object.values(feed.lines).some(s=>s.status==='disrupted')
    if($('#line-status'))$('#line-status').innerHTML=jstatus(feed?.lines[journey.line.code])
    if(dlg.open&&dlg.dataset.kind==='status'){
      const y=$('#dialog-content').scrollTop
      status();$('#dialog-content').scrollTop=y
    }
    if(dlg.open&&dlg.dataset.kind==='trains'){
      const filter=$<HTMLSelectElement>('#train-filter')
      const focused=document.activeElement
      if(focused!==filter){
        const id=(focused as HTMLElement|null)?.dataset.vehicle
        const y=$('#dialog-content').scrollTop
        trainDialog(net,journey,vehicles,filter.value)
        $('#dialog-content').scrollTop=y
        if(id)all('[data-vehicle]').find(b=>b.dataset.vehicle===id)?.focus({preventScroll:true})
      }
    }
  }
  async function poll(){
    if(loading)return
    loading=true;lastRequest=Date.now();clearTimeout(refreshTimer)
    try{
      const res=await fetch('/api/live',{cache:'no-store',signal:AbortSignal.timeout(11500)})
      if(!res.ok)throw new Error('No live service')
      const data:Feed=await res.json()
      if(!data.lines||!Array.isArray(data.trains)||!Array.isArray(data.estimates))throw new Error('Unexpected data')
      feed=data
      vehicles=[...feed.trains,...feed.estimates]
      map.setFeed(vehicles,feed.now)
      if(journey.train){
        const updated=vehicles.find(t=>t.id===journey.train?.id)
        if(updated&&updated.from!==updated.destinationIndex)select({line:journey.line,start:updated.from,dir:updated.dir,train:updated},'none',false)
        else if(!active){
          const line=journey.line,start=updated?.from??journey.start
          select({line,start,dir:start===line.stops.length-1?-1:start===0?1:journey.dir},'none',false)
          toast(tr('選択列車の追跡が終了したため、駅からの出発に切り替えました','Train tracking ended. You can start a new trip from this station.'))
        }
      }
    }catch{
      if(!feed||Date.now()-feed.now>65000){
        feed=undefined;vehicles=[];map.setFeed([],0)
        if(journey.train)select({line:journey.line,start:journey.start,dir:journey.dir},'none',false)
      }
    }finally{
      sync();loading=false
      refreshTimer=window.setTimeout(poll,document.hidden?45000:15000)
    }
  }

  function renderCard(){
    const scroller=$('.line-buttons')
    const old=Number(scroller?.scrollLeft||0)
    const previous=scroller?.querySelector<HTMLElement>('[aria-pressed=true]')?.dataset.line
    const {line,start,train}=journey
    const code=mainCode(line.code),end=destIndex(journey)
    const label=displayLine(line.code)
    const origin=line.stops[start],destination=line.stops[end]
    const model=modelName(line)
    const track=train?rowText(train,line):stationName(origin)
    const rawDest=train?.destination||destName(journey)
    const short=place(rawDest)
    const through=rawDest!==destination.name
    document.documentElement.style.setProperty('--route',line.color)
    const img='/art/photo/'+line.code+'.webp'
    const title=lineName(line.code)
    const vehicleText=train?`<button data-do="trains" class="journey-source">${icon('Radio',15)}<b>${escape(train.number)}</b> <span>${basis(train)}${train.basis==='live'?'　'+jst(train.updatedAt):''}</span>${icon('ChevronRight',14)}</button>`:''
    $('#card').innerHTML=`<div class="card-heading">
        <button data-do="lines" id="choose-line">${badge(line,line.code)}
          <span class="line-name"><span class="operator-name">${operatorLabel(line.code)}</span><strong>${title}</strong><small lang="${tr('en','ja')}">${tr(label.en,label.name)}</small></span>${icon('ChevronDown',16)}</button>
        <button data-do="status" id="line-status">${jstatus(feed?.lines[line.code])}</button>
        ${action('collapse','X',tr('車両パネルを閉じる','Collapse train panel'),17,'hide-card')}
      </div>
      <div class="art">
        <img class="train-photo" src="${img}" alt="${operatorName(line.code)} ${model}${tr(' 車両イメージ',' train')}" fetchpriority="high">
        <div class="art-label"><strong>${model}</strong><span>${line.train.count}${tr('両編成',' cars')}</span></div>
        <button class="switch-model" data-do="trains" title="${tr('運行中の列車を選択','Pick a train on this line')}">${icon('TrainFront',15)}${tr('列車選択','Pick train')}${icon('ChevronRight',13)}</button>
      </div>
      <div class="choices">
        ${vehicleText}
        <div class="journey">
          <div class="dots"><i></i><i></i></div>
          <button data-do="stations" class="choose" aria-label="${tr('出発駅','From')} ${stationName(origin)}" title="${escape(track)}">
            <span>${train?tr('現在地','At'):tr('出発駅','From')}</span>
            <strong class="${track.length>(isEnglish()?13:7)?'long':''}">${escape(track)}</strong>
            ${train?'':'<small>'+displayCode(origin.code)+'</small>'}${icon('ChevronDown',15)}
          </button>
          <button data-do="directions" class="choose" aria-label="${tr('行き先','To')} ${escape(short)}" title="${escape(short)}">
            <span>${tr('行き先','To')}</span><strong class="${short.length>(isEnglish()?13:6)?'long':''}">${escape(short)}${tr('<em> 行</em>','')}</strong>
            ${!through?'<small>'+displayCode(destination.code)+'</small>':''}${icon('ChevronDown',15)}
          </button>
          ${action('reverse','ArrowUpDown',tr('反対方面に切り替え','Reverse direction'),17)}
        </div>
        ${train&&through?'<span class="boundary">'+tr('シミュレーションは '+destination.name+' まで','Playable as far as '+stationName(destination))+'</span>':''}
        <div class="actions">
          <button class="btn light" data-do="ride">${icon('Armchair',19)}${tr('乗車する','Ride')}</button>
          <button class="btn amber" data-do="drive">${icon('Gauge',20,2.1)}${tr('運転する','Drive')}</button>
        </div>
      </div>`
    $('#selected-marker button').innerHTML=`<span class="mark-label">${train?icon('TrainFront',16):'<span>'+displayCode(origin.code)+'</span>'}<b>${train?escape(train.number):stationName(origin)}</b></span>`
    $('#selected-marker button').dataset.do=train?'trains':'stations'
    $('#railbar').innerHTML=`<button class="line-menu" data-do="lines">${icon('List',17)}<span>${tr('路線','Lines')}</span></button><div class="line-buttons">${lines.map(k=>
      `<button data-line="${k}" title="${routeName(net[k])}" aria-label="${routeName(net[k])}" aria-pressed="${code===k}" class="${k==='A'?'toei':''}" style="--line:${net[k].color}">${badge(net[k],k)}</button>`).join('')}</div>`
    $('#expand').innerHTML=badge(line)+title+icon('ChevronRight',16)
    const list=$('.line-buttons')
    if(list.scrollWidth>list.clientWidth){
      if(code===previous)list.scrollLeft=old
      else{
        const current=$('[aria-pressed=true]',list)
        list.scrollLeft=current.offsetLeft-list.offsetLeft-list.clientWidth/2+current.offsetWidth/2
      }
    }
  }
  function select(plan:Journey,fly:'none'|'center'|'fit'|'reveal'='none',reopen=true){
    if(reopen)close()
    journey=plan
    if(reopen){
      $('#card').hidden=false;$('#expand').hidden=true
      $('#geography').classList.remove('reduced')
    }
    renderCard();map.setJourney(plan,fly)
  }
  function chooseStation(line:Line,start:number,fly:'none'|'center'|'reveal'='reveal'){
    const dir=start===line.stops.length-1?-1:start===0?1:journey.line===line?journey.dir:1
    select({line,start,dir},fly)
  }
  function chooseTrain(t:Vehicle){
    const line=net[t.line]
    if((t.destinationIndex-t.from)*t.dir<=0){
      chooseStation(line,t.from,'center')
      toast(tr('この列車は終着です。この駅から新しく出発できます。','This train has reached its last stop. Start a new trip from here.'));return
    }
    select({line,start:t.from,dir:t.dir,train:t},'center')
  }
  function clickStation(p:Pick){
    const name=p.line.stops[p.index].name
    const choices=optionsAt(net,name)
    if(choices.length===1||map.solo){chooseStation(p.line,p.index);return}
    modal(tr(name+'駅',place(name)+' Station'),`<h3>${tr('乗車する路線','Choose a line')}</h3>${choices.map(({line,index,st})=>
      `<button class="list-row" data-stop="${line.code},${index}">${badge(line,st.code,'num')}
      <span class="value"><strong>${routeName(line)}</strong><small>${line.code==='E'&&name==='都庁前'?index===0?tr('新宿西口方面','Toward Shinjuku-nishiguchi'):tr('新宿・光が丘方面','Toward Shinjuku and Hikarigaoka'):tr(displayLine(line.code).en,displayLine(line.code).operatorEn)}</small></span>${icon('ChevronRight',17)}</button>`).join('')}`,'transfer')
  }
  map.onPick=p=>p.train?chooseTrain(p.train):clickStation(p)
  map.onStation=clickStation
  map.onBlank=()=>{$('#layers').hidden=true}
  function layers(){
    const layer=$('#layers')
    layer.innerHTML=`<h3>${tr('地図の表示','Map layers')}</h3>${([['solo',tr('選択路線のみ','Selected line only'),map.solo],['city',tr('市街地','City map'),map.cityVisible],['labels',tr('駅名','Station names'),map.labels]] as const).map(([k,name,state])=>
     `<button class="check" data-toggle="${k}" role="switch" aria-checked="${state}"><span>${name}</span><i></i></button>`).join('')}
     <h3>${tr('列車の表示','Trains')}</h3><div class="pills">${[['all',tr('すべて','All')],['live',tr('実データ','Live')],['off',tr('なし','Off')]].map(([k,l])=>`<button data-show="${k}" aria-pressed="${map.trains===k}">${l}</button>`).join('')}</div>
     <button data-do="line-fit" class="link-row">${icon('Route',16)}${tr('路線全体を表示','Show whole line')}</button>`
    $('#map-key').hidden=map.trains==='off'
    $('#map-key span:last-child').hidden=map.trains==='live'
  }
  function sound(){
    prefs.muted=!prefs.muted
    if(!prefs.muted&&!prefs.volume)prefs.volume=.5
    savePrefs();tools();active?.applySettings()
    if(!active)toast(prefs.muted?tr('走行音をオフにしました','Sound off'):tr('乗車・運転時の走行音をオンにしました','Train sounds on'),1700)
  }
  function full(){
    (document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>toast(tr('このブラウザでは全画面にできません','Full screen is unavailable in this browser.')))
  }
  function preference(k:keyof Preferences,v:string){
    Object.assign(prefs,{[k]:v==='true'?true:v==='false'?false:v})
    all('[data-pref="'+k+'"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.val===v)))
    savePrefs();tools();active?.applySettings()
  }
  function back(){
    request++;$('#loading').hidden=true
    active?.dispose();active=undefined
    $('#game').hidden=true;$('#hub').hidden=false
    map.player=undefined;$('#continue').hidden=true
    map.setVisible(true);close();tools()
  }
  function chart(line:Line,d:number,dir:Dir){
    $('#game').hidden=true;$('#hub').hidden=false;$('#continue').hidden=false
    map.setVisible(true);map.showPlayer(line,d,dir)
    tools()
  }
  function continueGame(){
    if(!active?.onMap||!map.player)return
    close()
    $('#continue').hidden=true;map.player=undefined
    map.setVisible(false);$('#game').hidden=false;$('#hub').hidden=true
    active.fromMap()
  }
  async function play(mode:Mode,plan=journey){
    close()
    if(plan===journey&&plan.train&&feed){
      plan={...plan,train:{...plan.train,progress:progressAt(plan.train,(Date.now()-feed.now)/1000)}}
    }
    const token=++request
    $('#continue').hidden=true;map.player=undefined
    $('#loading').hidden=false
    $('#preparing').textContent=lineName(plan.line.code)+tr('　',' · ')+modelName(plan.line)
    $('#loading-message').textContent=tr('車両を準備中','Preparing train')
    const audio=active?.audioContext??(!window.AudioContext?undefined:new AudioContext({latencyHint:'interactive'}))
    void audio?.resume().catch(()=>{})
    active?.dispose(true);active=undefined
    try{
      await delay()
      const {Game}=await import('./game.ts')
      if(token!==request){void audio?.close();return}
      const game=new Game(net,plan,mode,audio,{
        back,chart,restart:(m,p)=>void play(m,p),
        settings:()=>{settings();tools()},help,ranking:()=>rankingDialog(net),pad:padDialog,score:submitScore,
        message:text=>$('#loading-message').textContent=displayText(text),
        full,sound,vehicles:()=>({vehicles,now:feed?.now??0})
      })
      active=game
      map.setVisible(false)
      $('#hub').hidden=true;$('#game').hidden=false
      await game.open()
      if(token!==request)return
      $('#loading').hidden=true;tools()
      game.begin()
    }catch(e){
      if(token!==request)return
      if(!active)void audio?.close()
      back();showError(e)
    }
  }
  function execute(k:string){
    const {line,start,dir}=journey
    switch(k){
      case 'dismiss':close();break
      case 'continue':continueGame();break
      case 'map-home':map.home();break
      case 'collapse':$('#card').hidden=true;$('#expand').hidden=false;$('#geography').classList.add('reduced');break
      case 'expand':$('#card').hidden=false;$('#expand').hidden=true;$('#geography').classList.remove('reduced');break
      case 'search':search(net,journey);break
      case 'lines':modal(tr('路線を選択','Choose a line'),lineList(net,branchesSorted(),line.code),'lines');break
      case 'stations':stationDialog(net,journey);break
      case 'directions':directions(journey);break
      case 'reverse':{
        const flip=dir===1?-1:1
        const atEnd=terminal(line,flip)===start
        select({line,start:atEnd?destIndex(journey):start,dir:flip},'reveal');break
      }
      case 'trains':trainDialog(net,journey,vehicles);break
      case 'status':status();break
      case 'refresh':void poll();break
      case 'layers':layers();$('#layers').hidden=!$('#layers').hidden;break
      case 'locate':map.locate();break
      case 'fit':map.fit();break
      case 'line-fit':map.fit(line);close();break
      case 'in':map.zoom(1.5);break
      case 'out':map.zoom(1/1.5);break
      case 'settings':settings();tools();break
      case 'help':help();break
      case 'credits':credits();break
      case 'sound':sound();break
      case 'full':full();break
      case 'ride':void play(k);break
      case 'drive':if(!signedIn()&&!skippedLogin())loginDialog(()=>void play(k));else void play(k);break
      case 'ranking':rankingDialog(net);break
      case 'pad':padDialog();break
      case 'cancel-load':back();break
    }
  }
  function branchesSorted(){const a=[...lines];a.splice(2,0,'Mb');return a}
  app.addEventListener('click',ev=>{
    const el=ev.target as HTMLElement
    if(el===dlg){const b=dlg.getBoundingClientRect();if(ev.clientX<b.left||ev.clientX>b.right||ev.clientY<b.top||ev.clientY>b.bottom)close();return}
    if(!el.closest('#map-flags'))$('#layers').hidden=true
    const button=el.closest<HTMLButtonElement>('button')
    if(!button||button.disabled)return
    const a=button.dataset
    if(a.lang==='en'||a.lang==='ja')changeLanguage(a.lang)
    else if(a.do)execute(a.do)
    else if(a.line)select(home(net[a.line]),'fit')
    else if(a.branch)stationDialog(net,home(net[a.branch]))
    else if(a.stop){
      const [code,index]=a.stop.split(',')
      chooseStation(net[code],Number(index),'center')
    }else if(a.service){const plan=home(net[a.service]);select(plan,'fit');trainDialog(net,plan,vehicles)}
    else if(a.vehicle){
      const t=vehicles.find(v=>v.id===a.vehicle)
      if(t)chooseTrain(t)
      else{trainDialog(net,journey,vehicles);toast(tr('列車一覧を更新しました','Train list updated'))}
    }else if(a.dir){
      select({...journey,dir:Number(a.dir) as Dir,train:undefined},'reveal')
    }else if(a.pref&&a.val)preference(a.pref as keyof Preferences,a.val)
    else if(a.toggle||a.show){
      if(a.toggle==='solo')map.solo=!map.solo
      if(a.toggle==='labels')map.labels=!map.labels
      if(a.toggle==='city')map.cityVisible=!map.cityVisible
      if(a.show)map.trains=a.show as typeof map.trains
      layers();map.invalidate()
    }
  })
  app.addEventListener('input',ev=>{
    const el=ev.target as HTMLInputElement
    if(el.dataset.range==='volume'){
      prefs.volume=Number(el.value)*.01;prefs.muted=prefs.volume===0
      $('#vol-val').textContent=el.value+'%';tools();savePrefs();active?.applySettings()
    }
  })
  window.addEventListener('keydown',ev=>{
    if(ev.metaKey||ev.ctrlKey||ev.altKey||dlg.open||(ev.target as HTMLElement).matches('input,select'))return
    if(!$('#loading').hidden){if(ev.key==='Escape')back();return}
    if(ev.code==='KeyM')sound()
    else if(ev.code==='KeyF')full()
    else if(active?.onMap&&(ev.key==='Escape'||ev.code==='KeyG'))continueGame()
    else if(active&&!active.onMap)active.key(ev)
    else if(ev.key==='/'){ev.preventDefault();search(net,journey)}
    else if(ev.key==='Escape')close()
    else if(ev.key==='+')map.zoom(1.55)
    else if(ev.key==='-')map.zoom(1/1.55)
  })
  document.addEventListener('fullscreenchange',tools)
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)active?.autoPause()
    else if(Date.now()-lastRequest>15000)void poll()
  })
  clock();setInterval(clock,500)
  remote.onCommand=cmd=>active?.remote(cmd)
  setInterval(()=>remote.send({t:'state',...(active?active.padState():{g:'idle' as const})}),200)
  resumePad()
  trackPlayTime(()=>active?.padState().g==='on')
  renderCard();tools();void poll()
  if(!signedIn()&&!skippedLogin())loginDialog()
}
const padPage=location.pathname==='/pad'
const adminPage=location.pathname==='/admin'
// Offline play: the worker stores the whole game after the first visit.
if(!padPage&&!adminPage&&'serviceWorker' in navigator&&import.meta.env.PROD){
  navigator.serviceWorker.addEventListener('message',e=>{
    if(e.data?.type==='offline-ready')toast(tr('オフライン用に保存しました。次回から通信なしでも遊べます。','Saved for offline play. Next time it works without a connection.'),5000)
  })
  addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{})})
}
if(adminPage)void import('./admin.ts').then(m=>m.start()).catch(e=>{console.error(e);app.textContent='Unable to start the dashboard. Reload the page.'})
else if(padPage)void import('./pad.ts').then(m=>m.start()).catch(e=>{console.error(e);app.textContent='Unable to start the controller. Reload the page.'})
else init().catch(e=>{console.error(e);app.textContent=tr('起動できませんでした。サーバーの接続と地図ファイルを確認してください。','Unable to load the map. Check your connection and reload the page.')})
