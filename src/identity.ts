/** Display identities only. Never use these strings as routing or feed keys. */
// Names are fixed at build time, never by URL or saved preference. Set REAL_NAMES to false
// to show the fictional operators and lines instead.
const REAL_NAMES = true
// Source names below only translate live messages. Feed identifiers remain unchanged.
type Label = { name:string; en:string; operator:string; operatorEn:string; short:string }
const real = new Map<string, Label>(), fictional = new Map<string, Label>()
const routes = [
  ['G','銀座線','Ginza Line','AY','青山線','Aoyama Line'],
  ['M','丸ノ内線','Marunouchi Line','AK','赤坂線','Akasaka Line'],
  ['Mb','丸ノ内線','Marunouchi Branch Line','HN','方南町支線','Honancho Branch'],
  ['H','日比谷線','Hibiya Line','EB','恵比寿線','Ebisu Line'],
  ['T','東西線','Tozai Line','FK','深川線','Fukagawa Line'],
  ['C','千代田線','Chiyoda Line','YY','代々木線','Yoyogi Line'],
  ['Y','有楽町線','Yurakucho Line','TY','豊洲線','Toyosu Line'],
  ['Z','半蔵門線','Hanzomon Line','ST','水天宮線','Suitengu Line'],
  ['N','南北線','Namboku Line','SK','白金線','Shirokane Line'],
  ['F','副都心線','Fukutoshin Line','MJ','明治通り線','Meiji-dori Line'],
  ['A','浅草線','Asakusa Line','NH','日本橋線','Nihombashi Line'],
  ['I','三田線','Mita Line','HK','白山線','Hakusan Line'],
  ['S','新宿線','Shinjuku Line','YS','靖国通り線','Yasukuni-dori Line'],
  ['E','大江戸線','Oedo Line','TK','都心環状線','Toshin Loop Line'],
]
for (const [code, name, en, short, photoName, photoEn] of routes) {
  const city = ['A','I','S','E'].includes(code)
  real.set(code, { name:code === 'Mb' ? '丸ノ内線 方南町支線' : name,
    en:code === 'Mb' ? 'Marunouchi Line Honancho Branch' : en, operator:city ? '都営地下鉄' : '東京メトロ',
    operatorEn:city ? 'Toei Subway' : 'Tokyo Metro', short:code })
  fictional.set(code, { name:photoName, en:photoEn, operator:city ? '武蔵都市交通' : '都心高速鉄道',
    operatorEn:city ? 'Musashi City Transit' : 'Toshin Rapid Railway', short })
}

const labels = REAL_NAMES ? real : fictional
const routeKey = (code:string) => code.replace(/-?\d{2}$/, '')
export function displayLine(code:string):Label {
  return labels.get(routeKey(code)) ??
    { name:code, en:code, operator:'', operatorEn:'', short:code }
}
export function displayCode(code:string) {
  const key = routeKey(code)
  const label = labels.get(key)
  return label ? label.short + code.slice(key.length) : code
}

// Operate on rendered notices, never on source records, stop names, licences
// or the credits page. Preserve vehicle numbers and ordinary place names.
export function displayText(text:string) {
  if (REAL_NAMES) return text.replace(/丸の内線/g, '丸ノ内線')
  const a = fictional.get('G')!, b = fictional.get('A')!
  let converted = text
    .replace(/東京地下鉄株式会社|東京メトロ|東京地下鉄/g, a.operator)
    .replace(/東京都交通局|都営地下鉄|都営交通|都営/g, b.operator)
    .replace(/Tokyo Metro/gi, a.operatorEn).replace(/Toei(?: Subway)?/gi, b.operatorEn)
    .replace(/丸の内線/g, '丸ノ内線')
    .replace(/Fライナー|Ｆライナー/g, '直通急行').replace(/S-TRAIN|Ｓトレイン/g, '座席指定急行')
    .replace(/THライナー|ＴＨライナー|特急ロマンスカー/g, '座席指定特急')
    .replace(/アクセス特急/g, '空港特急').replace(/エアポート快特/g, '空港快特')
  for (const [code, actual] of real) {
    const alias = fictional.get(code)!
    if (code !== 'Mb') converted = converted.replaceAll(actual.name, alias.name)
    converted = converted.replaceAll(actual.en, alias.en)
  }
  return converted.replace(/(?<![A-Za-z0-9_])(?:Mb|[GMHTCYZNFAISE])-?\d{2}(?![A-Za-z0-9_])/g, displayCode)
}

const font = '"Inter Variable","Helvetica Neue",Arial,sans-serif'
const dark = '#0b1521'
function markInk(color:string) {
  const rgb = /^#([0-9a-f]{6})$/i.exec(color)
  if (!rgb) return dark
  const value = parseInt(rgb[1],16)
  const luma = .213 * (value >> 16) + .715 * (value >> 8 & 255) + .072 * (value & 255)
  return luma < 103 ? '#fff' : dark
}

export function drawMark(c:CanvasRenderingContext2D, code:string, x:number, y:number,
  r:number, color:string, led = false) {
  const short = displayLine(code).short, number = code.match(/\d{2}$/)?.[0]
  c.save()
  c.translate(x,y)
  c.scale(r,r)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.beginPath()
  c.roundRect(-1,-1,2,2,.365)
  c.fillStyle = led ? '#090f15' : color
  c.fill()
  if (led) {
    c.lineWidth = .09
    c.strokeStyle = color
    c.stroke()
  }
  const ink = led ? '#f8fafc' : markInk(color)
  c.fillStyle = led ? color : ink
  c.beginPath()
  c.moveTo(-.705,.63); c.lineTo(.21,.63); c.lineTo(.11,.772); c.lineTo(-.705,.772)
  c.closePath()
  c.moveTo(.345,.63); c.lineTo(.705,.63); c.lineTo(.705,.772); c.lineTo(.245,.772)
  c.closePath(); c.fill()
  c.fillStyle = ink
  if (number) {
    c.font = '800 .55px ' + font
    c.fillText(short,0,-.455,1.24)
    c.font = '850 .77px ' + font
    c.fillText(number,0,.188,1.31)
  } else {
    c.font = '850 .945px ' + font
    c.fillText(short,0,-.06,1.62)
  }
  c.restore()
}

// Independent insignia for the two fictional operators. Points use a 100-unit
// drawing grid so the SVG used on the map and the printed canvas signs agree.
const toshin = {
  color:'#006c68',
  paths:['M20 23H89L82 36H60L38 78H24L46 36H13Z', 'M66 42H79L60 78H47Z'],
}
const musashi = {
  color:'#384395',
  paths:['M9 73L35 24H47L61 51L54 64L41 39L24 73Z', 'M38 73L64 24H74L92 73H78L68 42L52 73Z'],
}
// Plain tiles with one kanji for the real operators, so no official logo is imitated.
const plainMetro = { color:'#566274', paths:[] as string[], glyph:'地' }
const plainToei = { color:'#566274', paths:[] as string[], glyph:'都' }
const symbol = (code:string): { color:string; paths:string[]; glyph?:string } => {
  const toei = labels.get(routeKey(code))?.operator
  if (REAL_NAMES) return toei === '都営地下鉄' ? plainToei : plainMetro
  return toei === '武蔵都市交通' ? musashi : toshin
}
export function operatorSvg(code:string) {
  const {color,paths,glyph} = symbol(code)
  return `<svg class="operator-symbol" aria-hidden="true" width="18" height="18" viewBox="0 0 100 100"><rect x="2" y="2" width="96" height="96" rx="20" fill="${color}" stroke="#ffffff80" stroke-width="3"/>${paths.map(path=>`<path d="${path}" fill="white"/>`).join('')}${glyph ? `<text x="50" y="51" text-anchor="middle" dominant-baseline="central" font-size="64" font-weight="700" fill="white" font-family="'Noto Sans JP Variable','Yu Gothic UI',sans-serif">${glyph}</text>` : ''}</svg>`
}
export function drawOperator(c:CanvasRenderingContext2D, code:string, x:number, y:number, halfSize:number) {
  const {color,paths,glyph} = symbol(code)
  c.save()
  c.translate(x-halfSize, y-halfSize)
  c.scale(halfSize/50,halfSize/50)
  c.beginPath(); c.roundRect(2,2,96,96,20)
  c.fillStyle = color; c.fill()
  c.lineWidth = 3; c.strokeStyle = '#ffffffbc'; c.stroke()
  c.fillStyle = '#fff'
  for (const path of paths) c.fill(new Path2D(path))
  if (glyph) {
    c.font = '700 64px "Noto Sans JP Variable","Yu Gothic UI",sans-serif'
    c.textAlign = 'center'; c.textBaseline = 'middle'
    c.fillText(glyph, 50, 51)
  }
  c.restore()
}
