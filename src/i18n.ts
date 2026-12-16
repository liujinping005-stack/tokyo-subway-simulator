import type {Feed,Line,Stop} from './lines.ts'
import {pageMeta} from './page-meta.ts'
import {displayLine,displayText} from './identity.ts'

export type Language='ja'|'en'
const prefKey='ts:language:v1'
const supported=(s:unknown):s is Language=>s==='en'||s==='ja'

/** Share links override the saved preference for one visit. */
export function resolveLanguage(query:string, saved:string|null, preferred:readonly string[]):Language {
  const fromLink=new URLSearchParams(query).get('lang')?.toLowerCase()
  if(supported(fromLink))return fromLink
  if(supported(saved))return saved
  for(const tag of preferred){
    const base=tag.split(/[-_]/)[0].toLowerCase()
    if(supported(base))return base
  }
  return preferred.length?'en':'ja'
}
function initialLanguage():Language{
  if(typeof window==='undefined')return 'ja'
  let saved=null
  try{saved=localStorage.getItem(prefKey)}catch{}
  return resolveLanguage(location.search,saved,navigator.languages?.length?navigator.languages:[navigator.language])
}
let language=initialLanguage()
export const isEnglish=()=>language==='en'
export const tr=(ja:string,en:string)=>isEnglish()?en:ja
export function applyDocumentLanguage(){
  document.documentElement.lang=language
  const meta=pageMeta[language]
  document.title=meta.title
  document.querySelector('meta[name="description"]')?.setAttribute('content',meta.description)
  document.querySelector('meta[property="og:title"]')?.setAttribute('content',meta.title)
  document.querySelector('meta[property="og:description"]')?.setAttribute('content',meta.social)
  document.querySelector('meta[property="og:locale"]')?.setAttribute('content',meta.locale)
  document.querySelector('#boot img')?.setAttribute('alt',tr('読み込み中','Loading'))
}
export function setLanguage(next:Language){
  if(!supported(next))return
  language=next
  if(typeof window==='undefined')return
  applyDocumentLanguage()
  try{localStorage.setItem(prefKey,next)}catch{}
  try{
    const url=new URL(location.href)
    url.searchParams.set('lang',next)
    history.replaceState(history.state,'',url)
  }catch{}
}

export const lineName=(code:string)=>{
  const s=displayLine(code)
  return tr(s.name,s.en)
}
export const operatorName=(code:string)=>{
  const s=displayLine(code)
  return tr(s.operator,s.operatorEn)
}
export const modelName=(line:Line)=>tr(line.model,line.train.series+' Series')
export const stationName=(s:Pick<Stop,'name'|'en'>)=>tr(s.name,s.en||s.name)

// A through train can have a destination outside the playable track.
// Other entries are populated from the network without changing any stop.
const stationNames=new Map(Object.entries({
  '青砥':'Aoto','京成高砂':'Keisei-takasago','京成佐倉':'Keisei-sakura','京成成田':'Keisei-narita',
  '成田空港':'Narita Airport','羽田空港第1・第2ターミナル':'Haneda Airport Terminals 1 & 2',
  '印西牧の原':'Inzai-makinohara','印旛日本医大':'Imba-nihon-idai','芝山千代田':'Shibayama-chiyoda',
  '宗吾参道':'Sogosando','品川':'Shinagawa','神奈川新町':'Kanagawa-shimmachi',
  '金沢文庫':'Kanazawa-bunko','逗子・葉山':'Zushi-Hayama','三崎口':'Misakiguchi',
  '京急久里浜':'Keikyu-kurihama','三浦海岸':'Miurakaigan','笹塚':'Sasazuka',
  '橋本':'Hashimoto','京王多摩センター':'Keio-tama-center','若葉台':'Wakabadai',
  '西谷':'Nishiya','海老名':'Ebina','日吉':'Hiyoshi','新横浜':'Shin-yokohama',
  '湘南台':'Shonandai','武蔵小杉':'Musashi-kosugi','大和':'Yamato',
}))
export function registerStops(stops:readonly Stop[]){
  for(const s of stops)if(s.en)stationNames.set(s.name,s.en)
}
export const place=(jp:string)=>isEnglish()?stationNames.get(jp)??jp:jp

const services=new Map(Object.entries({
  '各駅停車':'Local','普通':'Local','急行':'Express','特急':'Limited Express','快速':'Rapid',
  '空港特急':'Airport Limited Express','快特':'Rapid Limited Express','空港快特':'Airport Rapid Limited Express',
  '通勤特急':'Commuter Limited Express','通勤急行':'Commuter Express','通勤快速':'Commuter Rapid',
  '準急':'Semi-Express','直通急行':'Through Express','座席指定急行':'Reserved-seat Express',
  '座席指定特急':'Reserved-seat Limited Express','種別不明':'Service type unavailable',
  'アクセス特急':'Access Express','エアポート快特':'Airport Rapid Limited Express',
  'Fライナー':'F-Liner','THライナー':'TH Liner','S-TRAIN':'S-TRAIN'
}))
export function serviceType(jp:string){
  const label=displayText(jp)
  if(!isEnglish()||!label)return label
  return services.get(label)??'Service type unavailable'
}

type Status=Feed['lines'][string]
export function statusMessage(s?:Status){
  if(!isEnglish())return displayText(s?.text||'情報未取得')
  if(!s)return 'No service information'
  if(s.stale)return 'Last report out of date'
  if(s.closed)return 'Service has ended for the day'
  if(s.status==='normal')return s.source==='odpt'?'No delays of 15 minutes or more reported':'Normal service'
  if(s.status==='unknown')return 'No current service information'
  // Summarize only categories supported by the provider. Do not invent
  // stations, causes or recovery times for unstructured notices.
  const msg=s.text.normalize('NFKC')
  if(/運転(?:を)?再開/.test(msg))return 'Service has resumed'
  if(/直通運転(?:を)?(?:中止|見合わ)/.test(msg))return 'Through service suspended'
  if(/一部運休|一部.*運休/.test(msg))return 'Some trains cancelled'
  if(/運転(?:を)?見合わ|運休/.test(msg))return /全線/.test(msg)?'Service suspended on the entire line':'Service suspended on part or all of the line'
  if(/折[り]?返し運転/.test(msg))return 'Trains are turning back early'
  if(/遅延|遅れ|ダイヤ.*乱れ/.test(msg))return 'Delays reported'
  if(/運転変更/.test(msg))return 'Service changes in effect'
  return 'Service alert · Check the operator’s latest notice'
}
