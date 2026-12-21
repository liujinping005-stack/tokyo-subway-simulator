import {lines,branches,isToei,mainCode,routeName,jp,jst,terminal,type Network,type Journey,type Vehicle,type Feed,type Dir} from './lines.ts'
import {icon,$,action,badge,escape,dataBadge,rowText,jstatus,prefs,operatorLabel,type Preferences} from './ui.ts'
import {displayLine,displayCode} from './identity.ts'
import {tr,isEnglish,stationName,place,lineName,operatorName,modelName,serviceType,statusMessage} from './i18n.ts'

const d=$<HTMLDialogElement>
export function modal(title:string,body:string,kind='',focus=true){
  const el=d('#modal')
  $('#dialog-title').textContent=title
  $('#dialog-content').innerHTML=body
  $('#dialog-content').scrollTop=0
  el.dataset.kind=kind
  if(!el.open)el.showModal()
  if(focus) $('button',el)?.focus({preventScroll:true})
}
export function lineList(net:Network,codes=branches,sel='',extra=false){
  const block=(display:string[])=>display.map(code=>{
    const l=net[code],label=displayLine(code)
    const subtitle=extra?tr(label.en,label.name):stationName(l.stops[0])+' − '+stationName(l.stops.at(-1)!)
    return `<button class="list-row" data-line="${code}">${badge(l,l.code)}
    <span class="value"><strong>${routeName(l)}</strong><small>${subtitle}</small></span>
    <span class="sub">${modelName(l)}</span>${code===sel?icon('Check',18):icon('ChevronRight',15)}</button>`
  }).join('')
  const head=codes.filter(c=>!isToei(c)),tail=codes.filter(c=>isToei(c))
  return (head.length?operatorHeading('G')+block(head.sort((a,b)=>branches.indexOf(mainCode(a))-branches.indexOf(mainCode(b)))):'')+
    (tail.length?operatorHeading('A')+block(tail):'')
}
function operatorHeading(code:string){
  const label=displayLine(code)
  return `<h3 class="operator-heading">${operatorLabel(code)}<small>${tr(label.operatorEn,label.operator)}</small></h3>`
}
export function stationRows(net:Network,code:string,indices:number[],current=-1){
  const l=net[code]
  return indices.map(i=>{
    const st=l.stops[i]
    const links=lines.filter(k=>k!==mainCode(code)&&net[k].stops.some(s=>s.name===st.name))
    const side=code==='E'&&st.code==='E28'?
      `<em>${i===0?tr('新宿西口側','via Shinjuku-nishiguchi'):tr('光が丘側','toward Hikarigaoka')}</em>`:''
    return `<button class="list-row station ${i===current?'here':''}" data-stop="${code},${i}">
    ${badge(l,st.code,'num')}<span class="value"><strong>${stationName(st)}${side}</strong><small lang="${tr('en','ja')}">${tr(st.en,st.name)}</small></span>
    <span class="transfers">${links.map(id=>badge(net[id],id,'mini')).join('')}</span>
    ${i===current?icon('Check',18):icon('ChevronRight',15)}</button>`
  }).join('')
}

// Use the same keys in either language. Accept macrons and typographic dashes
// as well as the ASCII spellings used by the station data.
function searchKey(value:string){
  return jp(value).normalize('NFD').replace(/[\u0300-\u036f\u2011-\u2015−'’]/gu,'').normalize('NFC')
}
export function search(net:Network,active:Journey){
  const title=tr('駅・路線を検索','Search stations and lines')
  const hint=tr(`例　銀座、${displayCode('G09')}、Shibuya`,`Ginza, ${displayCode('G09')}, Shibuya`)
  modal(title,`<div class="searchbox">${icon('Search',19)}<input id="query" type="search" autocomplete="off" spellcheck="false" placeholder="${hint}" aria-label="${tr('駅・路線の検索',title)}"></div><div id="matches"></div>`,'search',false)
  const field=$<HTMLInputElement>('#query')
  const list=$('#matches')
  function results(){
    const q=searchKey(field.value)
    if(!q){
      list.innerHTML=`<h3>${tr('主な駅','Major stations')}</h3>${[['G',8],['M',16],['G',0],['M',7],['G',15],['G',18],['M',24],['E',23],['Z',13]].map(([code,i])=>stationRows(net,String(code),[+i])).join('')}<h3>${tr('路線','Lines')}</h3>${lineList(net,branches,active.line.code,true)}`
      return
    }
    const matching=branches.filter(code=>{
      const line=net[code], label=displayLine(code)
      return [line.operator,line.name,line.en,line.model,modelName(line),label.operator,label.operatorEn,label.name,label.en]
        .some(value=>searchKey(value).includes(q)) || searchKey(code)===q || searchKey(label.short)===q
    })
    // Enter picks the first result. Put Shinjuku ahead of Nishi-shinjuku, for example.
    const full:string[]=[],partial:string[]=[]
    for(const line of Object.values(net))line.stops.forEach((st,i)=>{
      const keys=[st.name,st.en,st.code,displayCode(st.code)].map(searchKey)
      const exact=keys.includes(q)||keys[0]+'駅'===q||keys[1]+'station'===q
      if(exact||keys.some(k=>k.includes(q))||(keys[0]+'駅').includes(q)){
        const group=exact?full:partial
        group.push(stationRows(net,line.code,[i]))
      }
    })
    const stations=full.join('')+partial.join('')
    const exact = matching.filter(code=>{
      const label=displayLine(code)
      return [code,label.short,label.name,label.en].some(v=>searchKey(v)===q)
    })
    const other = matching.filter(code=>!exact.includes(code))
    list.innerHTML=lineList(net,exact,active.line.code,true)+(stations?`<h3>${tr('駅','Stations')}</h3>`+stations:'')+
      lineList(net,other,active.line.code,true)||`<p class="empty">${tr('一致する駅や路線がありません','No matching stations or lines.')}</p>`
  }
  field.oninput=results
  field.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){
      e.preventDefault()
      $('button',list)?.click()
    }
  }
  results();field.focus()
}
export function stationDialog(net:Network,plan:Journey){
  const line=plan.line
  const switcher=line.code==='M'||line.code==='Mb'?`<div class="pills"><button data-branch="M" aria-pressed="${line.code==='M'}">${tr('荻窪 − 池袋','Ogikubo – Ikebukuro')}</button><button data-branch="Mb" aria-pressed="${line.code==='Mb'}">${lineName('Mb')}</button></div>`:''
  modal(routeName(line)+tr(' の出発駅',' · Starting station'),switcher+stationRows(net,line.code,line.stops.map((_,i)=>i),plan.start),'stations')
  $('.here')?.scrollIntoView({block:'center',behavior:'instant'})
}
export function directions(plan:Journey){
  const {line,start}=plan
  const list=([1,-1] as Dir[]).map(dir=>{
    const target=terminal(line,dir)
    if(target===start)return ''
    const name=stationName(line.stops[target]), next=stationName(line.stops[start+dir])
    const km=Math.abs(line.stops[start].d-line.stops[target].d)/1000
    return `<button class="list-row" data-dir="${dir}">${badge(line,line.stops[target].code,'num')}
     <span class="value"><strong>${tr(name+'方面','Toward '+name)}</strong><small>${tr('次は '+next+'　·　'+km+' km','Next stop · '+next+' · '+km+' km to destination')}</small></span>
     ${plan.dir===dir?icon('Check',20):icon('ChevronRight',16)}</button>`
  }).join('')
  modal(tr('行き先を選択','Choose a direction'),`<h3>${tr(line.stops[start].name+' 発','From '+stationName(line.stops[start]))}</h3>${list}
  <button class="link-row" data-do="stations">${icon('MapPin',16)}${tr('出発駅を変更','Change starting station')}</button>`,'directions')
}
export function serviceDialog(net:Network,feed?:Feed){
  const part=(codes:string[])=>codes.map(c=>{
    const line=net[c],status=feed?.lines[c]
    const count=feed?.trains.filter(t=>t.line===c).length
    const time=status?.updatedAt?jst(status.updatedAt):''
    const source=!time?'':status?.source==='metro'?tr('　'+time+' 確認',' · Checked '+time):tr('　'+time+' 更新',' · Updated '+time)
    const positions=count?tr('位置情報 ','')+trainCount(count)+tr('',' tracked'):
      status?.closed?tr('運転終了','Service ended'):tr('列車位置の配信なし','No position data')
    return `<button class="list-row service" data-service="${c}">${badge(line)}<span class="value"><strong>${routeName(line)}</strong>
    <small>${escape(statusMessage(status))}${escape(source)}</small></span>
    <span class="aside">${jstatus(status)}<small>${positions}</small></span>${icon('ChevronRight',14)}</button>`
  }).join('')
  const checked=feed?tr('最終照会　','Last checked ')+jst(feed.now)+' JST':tr('接続を確認しています','Checking connection…')
  const refresh=tr('再取得','Refresh')
  modal(tr('運行状況','Service status'),`<div class="caption">${icon('Radio',16)}<span>${checked}</span><button data-do="refresh" title="${refresh}" aria-label="${refresh}">${icon('RefreshCw',16)}</button></div>
    ${operatorHeading('G')}${part(lines.filter(k=>!isToei(k)))}${operatorHeading('A')}${part(lines.filter(isToei))}
    <p class="note">${tr('事業者名と路線名は実在のものを表示していますが、鉄道事業者とは関係のない非公式の個人制作です。運行状況と列車位置は別の情報です。遅れや運休の範囲は公式発表をご確認ください。','Operator and line names are the real ones, but this is an unofficial fan project with no affiliation to the operators. Service updates and train positions come from separate feeds. Check official notices for delays and suspensions.')}</p>
    <button class="link-row" data-do="credits">${icon('Info',17)}${tr('配信元・推定方法','Data sources and estimates')}</button>`,'status')
}
function trainCount(n:number){
  return isEnglish()?n+(n===1?' train':' trains'):n+' 本'
}
export function trainRows(net:Network,ts:Vehicle[],selected?:Vehicle){
  return ts.map(t=>{
    const line=net[t.line]
    if(!line?.stops[t.from])return ''
    const end=t.from===t.destinationIndex
    const late=t.delay&&t.delay>=60?`<em class="late">+${Math.round(t.delay/60)}${tr('分',' min')}</em>`:''
    const destination=escape(place(t.destination))
    return `<button data-vehicle="${escape(t.id)}" class="list-row train-row ${selected?.id===t.id?'here':''}">${badge(line,t.line)}
      <span class="value"><strong>${tr(destination+'行','To '+destination)} <em>${escape(serviceType(t.type))}</em></strong><small>${rowText(t,line)} ${end?tr('・終着','· Final stop'):''}${late}</small></span>
      <span class="aside"><small>${escape(t.number)}</small>${dataBadge(t)}</span>${icon('ChevronRight',15)}</button>`
  }).join('')
}
export function trainDialog(net:Network,plan:Journey,ts:Vehicle[],filter?:string){
  const code=filter??plan.line.code
  const list=ts.filter(t=>code==='live'?t.basis==='live':t.line===code)
  const source=list[0]?.basis
  const hasActual=list.some(t=>t.basis==='live')
  const mixed=hasActual&&list.some(t=>t.basis==='timetable')
  const text=!list.length?tr('現在、選択できる列車はありません。出発駅を指定して乗車・運転できます。','No trains are available right now. Choose a starting station to ride or drive.'):
    hasActual?tr('駅・駅間の情報をもとに現在位置を補間しています。','We interpolate train positions from reports at and between stations.')+
      (mixed?tr(lineName(code)+'の一部に時刻表推定を含みます。',' Some positions on the '+lineName(code)+' are timetable estimates.'):''):
    source==='timetable'?tr('公開時刻表の停車時刻から推定した列車です。','Train positions are estimated from published timetables.'):
    tr('公表本数や過去の運行統計から推定した列車です。実際の列車番号・位置とは異なります。','Estimates use service frequencies and historical statistics. Train numbers and positions differ from actual services.')
  const live=tr(operatorName('A')+' 4 路線　実データのみ','Live · '+operatorName('A')+' (4 lines)')
  modal(tr('列車を選択','Train list'),`<div class="select-line"><select id="train-filter" aria-label="${tr('列車を路線で絞り込み','Filter trains by line')}">
    <option value="live">${live}</option>${branches.map(k=>`<option value="${k}" ${code===k?'selected':''}>${displayCode(k)}${tr('　',' · ')}${routeName(net[k])}</option>`).join('')}
    </select>${icon('ChevronDown',15)}<span>${trainCount(list.length)}</span></div>
    <p class="note">${text}</p>
    ${trainRows(net,list.sort((a,b)=>a.from-b.from||b.dir-a.dir),plan.train)}`,'trains')
  $<HTMLSelectElement>('#train-filter').onchange=e=>trainDialog(net,plan,ts,(e.target as HTMLSelectElement).value)
}
export function settings(){
  const pills=(key:keyof Preferences,opts:[string,string][])=>`<div class="pills">${opts.map(([v,k])=>`<button data-pref="${key}" data-val="${v}" aria-pressed="${String(prefs[key])===v}">${k}</button>`).join('')}</div>`
  const toggle:[string,string][]=[['true',tr('あり','On')],['false',tr('なし','Off')]]
  const volume=tr('音量','Volume')
  modal(tr('設定','Settings'),`
    <h3>${volume}</h3><div class="slider">${action('sound','Volume2',tr('サウンド','Sound'),20,'sound')}<input type="range" aria-label="${volume}" data-range="volume" min="0" max="100" value="${Math.round(prefs.volume*100)}"><span id="vol-val">${Math.round(prefs.volume*100)}%</span></div>
    <h3>${tr('グラフィック','Graphics')}</h3>${pills('quality',[['auto',tr('自動','Auto')],['high',tr('高画質','High')],['low',tr('軽量','Low')]])}
    <h3>${tr('地上の光','Outdoor lighting')}</h3>${pills('light',[['real',tr('東京の時刻','Tokyo time')],['day',tr('昼','Day')],['dusk',tr('夕方','Dusk')],['night',tr('夜','Night')]])}
    <h3>${tr('乗客の多さ','Passengers')}</h3>${pills('crowd',[['off',tr('なし','None')],['light',tr('少ない','Few')],['normal',tr('ふつう','Normal')],['packed',tr('混雑','Crowded')]])}
    <h3>${tr('走行時の揺れ','Camera shake')}</h3>${pills('shake',toggle)}
    <h3>${tr('車内放送（まもなく・ドア閉まります）','Announcements (approach, doors closing)')}</h3>${pills('announce',toggle)}
    <h3>${tr('手動運転のブレーキ補助','Brake assist in Drive mode')}</h3>${pills('assist',toggle)}
    <p class="note">${tr('補助を有効にすると、カーブや駅の手前で自動的に減速します。発車・力行・ドアは手動です。','Brake assist slows the train before curves and stations. You still control departures, power and doors.')}</p>
    <button class="link-row" data-do="help">${icon('CircleHelp',17)}${tr('遊び方と操作','How to play')}</button>
    <button class="link-row" data-do="credits">${icon('Info',17)}${tr('データ出典・ライセンス','Data sources and licenses')}</button>`,'settings')
}
export function help(){
  modal(tr('遊び方と操作','How to play'),`<div class="guide">
    <h3>${tr('出発する','Plan a trip')}</h3><p>${tr(
      '路線や地図上の駅を選び、出発駅と行き先を設定します。動いている列車は地図の矢印か「列車一覧」から選べます。乗り込んだ後の走行はシミュレーションです。',
      'Choose a line or a station on the map, then set your starting station and direction. To board a train already in service, select an arrow on the map or open the Train list. Once you board, the simulator takes over.')}</p>
    <h3>${tr('乗車する','Ride')}</h3><p>${tr(
      '自動運転で各停車駅に止まります。ドラッグで見回し、視点ボタンで客室・窓際・運転台・車外・前面を切り替えられます。客室では右上の矢印で号車を移り、「座る」で着席。立っているときは W・A・S・D で車内を歩けます。',
      'The train stops automatically at each scheduled stop. Drag to look around. Switch between Cab, Interior, Window, Exterior and Front views. In Interior view, use the arrows at the top right to change cars. Select Sit to take a seat, or walk with W, A, S and D while standing.')}</p>
    <h3>${tr('実位置を参照する','Follow a live train')}</h3><p>${tr(
      '実データの列車から乗車した場合、等速の自動運転では駅・駅間の情報を参照し、巡航速度や停車時間を調整します。実際の位置と差が開いた場合や配信が途切れた場合は、シミュレーションを続けます。',
      'When you ride a live train at 1× speed, position reports help the simulator adjust cruising speed and time at stations. If the feed drops out or the two positions drift too far apart, the ride continues independently.')}</p>
    <h3>${tr('撮影する','Take a screenshot')}</h3><p>${tr(
      'H キーか目のボタンで操作パネルを隠せます。右下の「非公式・個人制作」を押すと操作パネルが再表示されます。',
      'Press H or select the eye icon to hide the controls. Select “Unofficial fan project” at the bottom right to bring them back.')}</p>
    <h3>${tr('運転する','Drive')}</h3><p>${tr(
      'ドアを閉め、戸閉表示を確認してから力行します。速度を保つときは惰行へ。駅の手前では目安速度まで減速し、停止位置の前後 1.25 m 以内で停車してドアを開けます。',
      'Close the doors and wait for the cab display to read “Closed”. Apply power, then coast when you reach the target speed. Slow down as the target speed drops. Look for the black STOP sign with a colored stripe. The distance beside the station name counts down to your stopping point. Stop within 1.25 m of it, then open the doors.')}</p>
    <div class="keys">${[
      ['ドア開閉','Open or close doors','Space'],['力行側へ','More power','↑ / W'],['ブレーキ側へ','More braking','↓ / S'],
      ['惰行に戻す','Coast','N'],['非常ブレーキ','Emergency brake','B'],['警笛（押している間）','Horn (hold)','E'],['視点を切り替え','Change view','V / 1–5'],
      ['見回し・ズーム','Look around or zoom',tr('ドラッグ・ホイール','Drag / scroll')],['視点を戻す','Reset view','R'],
      ['乗車と運転を交代','Switch between Ride and Drive','C'],['速度倍率を変更','Change simulation speed','T'],
      ['停車駅・路線の高低差','Stops and elevation profile','L'],['運行マップと走行を切り替え','Toggle network map','G'],
      ['一時停止・再開','Pause or resume','P'],['HUD を隠す','Toggle HUD','H'],['音のオン・オフ','Mute or unmute','M'],
      ['全画面','Toggle fullscreen','F'],['メニュー','Menu','Esc']
    ].map(([ja,en,key])=>`<div><span>${tr(ja,en)}</span><kbd>${key}</kbd></div>`).join('')}</div>
    <p>${tr('運転に慣れるまでは、設定の「ブレーキ補助」を使えます。乗り過ごした場合は停止位置の修正を選択してください。','While you learn to drive, try Brake assist in Settings. If you overshoot the marker, choose Adjust stop.')}</p>
    <button class="link-row" data-do="credits">${icon('Info',17)}${tr('データについて','About the data')}</button></div>`,'help')
}
export function credits(){
  const link=(url:string,label:string)=>`<a target="_blank" rel="noreferrer" href="${url}">${label}</a>`
  const metro=link('https://www.tokyometro.jp/unkou/',tr('東京メトロ公式','Tokyo Metro’s official service updates'))
  const odpt=link('https://api-public.odpt.org/','ODPT')
  const cc=link('https://creativecommons.org/licenses/by/4.0/deed.ja','CC BY 4.0')
  const rail=link('https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2025.html',tr('国土数値情報（鉄道データ）2025年度版','National Land Numerical Information railway data (2025)'))
  const osm=link('https://www.openstreetmap.org/copyright','© OpenStreetMap contributors')
  const odbl=link('https://opendatacommons.org/licenses/odbl/1-0/','ODbL 1.0')
  const dem=link('https://maps.gsi.go.jp/development/demtile.html',tr('国土地理院の標高タイル（DEM10B）','DEM10B elevation tiles'))
  const toei=link('https://www.kotsu.metro.tokyo.jp/about/service/aramashi2025/?pNo=14','東京都交通局『都営交通のあらまし2025』')
  const polyHaven=link('https://polyhaven.com/','Poly Haven')
  const freesound=link('https://freesound.org/','Freesound')
  modal(tr('データ出典・ライセンス','Data sources and licenses'),`<div class="guide">
    <h3>${tr('非公式・個人制作','Unofficial fan project')}</h3>
    <p>${tr(
      '鉄道事業者とは関係のない個人制作のシミュレーターです。ゲーム内の事業者名・路線名は実在のものを表示しています。駅名や経路は東京の地下鉄に基づいています。データ提供元と資料名は正式名称で記載しています。',
      'This independent simulator has no affiliation with any railway operator. It shows the real operator and line names. Station names and routes follow Tokyo’s subway network. These credits use the official names of data providers and sources.')}</p>
    <h3>${tr('運行情報','Service information')}</h3>
    <p>${tr(
      `東京メトロの運行状態は${metro}の発表を参照。東京メトロの個別列車位置は配信を受けていません。通常は公表本数や過去の運行統計から推定しています。`,
      `Service status comes from ${metro}. The simulator receives no individual train positions from Tokyo Metro. By default, it estimates them from service frequencies and historical statistics.`)}</p>
    <p>${tr(
      `都営の運行情報・位置は東京都交通局・公共交通オープンデータ協議会（${odpt}、${cc}、加工）。駅・駅間情報を補間し、非配信区間・欠測時は時刻表から推定します。`,
      `Toei service and position data are adapted from the Tokyo Metropolitan Bureau of Transportation and the Association for Open Data of Public Transportation (${odpt}, ${cc}). The simulator interpolates reports at and between stations and uses timetables to fill gaps in coverage.`)}</p>
    <h3>${tr('線路・駅・地図','Tracks, stations and maps')}</h3>
    <p>${tr(
      `国土交通省「${rail}」を加工（CC BY 4.0）。${osm}（${odbl}）。Geofabrik・OpenFreeMap・OpenMapTiles。`,
      `Adapted from ${rail} by Japan’s Ministry of Land, Infrastructure, Transport and Tourism (CC BY 4.0). Map data ${osm} (${odbl}). Additional sources include Geofabrik, OpenFreeMap and OpenMapTiles.`)}</p>
    <p>${tr(
      `地表標高は${dem}を加工。都営の駅の深さ・ホーム形式は${toei}を参照。駅間勾配と東京メトロの大部分の深さは推定です。`,
      `Ground elevations come from the Geospatial Information Authority of Japan’s ${dem}. Toei station depths and platform layouts follow the bureau’s 2025 guide, <span lang="ja">${toei}</span>. Gradients between stations and most Tokyo Metro station depths are estimates.`)}</p>
    <p>${tr(
      '上下線ごとの地図上の距離を走行に使い、経路案内には営業キロを使用。各駅の内装、ホーム形状、車両、音響等は公開資料を参考にした独自の再現です。行き先が他社線内の列車は地下鉄の境界駅までを走ります。号車は進行方向の先頭から数えます。',
      'The simulation uses mapped track lengths for each direction. Route information uses official distances. Station interiors, platforms, trains and sounds are original recreations based on public sources. Through trains run as far as the subway boundary. Cars are numbered from the front in the direction of travel.')}</p>
    <h3>${tr('素材','Art, audio and software')}</h3>
    <p>${tr(
      `マテリアル・HDR環境画像は${polyHaven}（CC0）。駅の広告や建物の外壁には生成したイメージを使っています。Inter、Noto Sans JP、Barlow Condensed、Lucide、Three.js を使用しています。`,
      `Materials and HDR environments come from ${polyHaven} (CC0). Station ads and building façades use generated imagery. The simulator uses Inter, Noto Sans JP, Barlow Condensed, Lucide and Three.js.`)}</p>
    <p>${tr(
      `日比谷線などの環境録音は manuke、RutgerMuller、LamaMakesMusic による ${freesound} の CC0 素材を加工し、速度と操作に同期した合成音を重ねています。`,
      `Ambient sounds from the Hibiya Line and other locations use edited CC0 recordings by manuke, RutgerMuller and LamaMakesMusic on ${freesound}. Synthesized sounds respond to train speed and your controls.`)}</p>
    <p class="note">${tr('非公式のシミュレーターです。実際の乗り換えや運行判断には各社の公式案内をご確認ください。','This simulator is unofficial. For real journeys, check the operators’ travel and service information.')}</p></div>`,'credits')
}
