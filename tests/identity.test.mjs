import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { branches, home, networkFrom, optionsAt, routeName } from '../src/lines.ts'
import { displayCode, displayLine, displayText } from '../src/identity.ts'
import { badge } from '../src/ui.ts'
import { lineList, stationRows, trainRows } from '../src/dialogs.ts'

const labels = {
  G:['G','銀座線'], M:['M','丸ノ内線'], Mb:['Mb','丸ノ内線 方南町支線'], H:['H','日比谷線'],
  T:['T','東西線'], C:['C','千代田線'], Y:['Y','有楽町線'], Z:['Z','半蔵門線'],
  N:['N','南北線'], F:['F','副都心線'], A:['A','浅草線'], I:['I','三田線'],
  S:['S','新宿線'], E:['E','大江戸線'],
}
const net = networkFrom(JSON.parse(readFileSync(new URL('../public/data/rail.json',import.meta.url))))
const before = JSON.stringify(net)

test('the hosted build has no real-name switch or URL override', async () => {
  const api = await import('../src/identity.ts')
  assert.equal('setPhotoMode' in api, false)
  assert.equal('photoMode' in api, false)
  const source = ['identity.ts','dialogs.ts','main.ts','ui.ts'].map(path => readFileSync(new URL('../src/'+path,import.meta.url),'utf8')).join('\n')
  assert.doesNotMatch(source, /ts:photo:v1|photo-toggle|normal-toggle|setPhotoMode|data-do="photo"|通常表示|撮影用表示/)
  assert.equal(displayCode('Mb04'),'Mb04')
  assert.equal(routeName(net.Mb),'丸ノ内線 方南町支線')
  assert.equal(net.G.name,'銀座線')
  assert.equal(net.G.operator,'東京メトロ')
  assert.equal(net.I.operator,'都営地下鉄')
})

test('real-name presentation preserves station names, track order and feed keys', () => {
  assert.equal(new Set(branches.map(displayCode)).size,14)
  for (const code of branches) {
    const line = net[code], [symbol, name] = labels[code]
    assert.equal(displayCode(code), symbol)
    assert.equal(displayLine(code).name, name)
    assert.equal(routeName(line), name)
    assert.equal(displayLine(code).operator, 'AISE'.includes(code) ? '都営地下鉄' : '東京メトロ')
    assert.equal(home(line).line.code, code)
    assert.ok(badge(line).includes('>'+symbol+'<'))
    for (const stop of line.stops) {
      const key = stop.code.slice(0,-2)
      assert.equal(displayCode(stop.code), labels[key][0]+stop.code.slice(-2))
      assert.equal(displayLine(stop.code).name, labels[key][1])
    }
  }
  assert.equal(displayCode(net.Mb.stops.at(-1).code), 'M06')
  assert.equal(displayCode('E28'), 'E28')
  assert.equal(displayCode('G-09'), 'G-09')
  assert.deepEqual(optionsAt(net,'銀座').map(p => p.line.code),['G','M','H'])
  assert.equal(optionsAt(net,'都庁前').filter(p => p.line.code==='E').length,2)
  assert.equal(JSON.stringify(net),before)
})

test('alerts keep real names and spelling is normalised', () => {
  const text = '東京メトロ銀座線 G09 銀座・都営浅草線 A11 東銀座、Ginza Line'
  assert.equal(displayText(text),text)
  assert.equal(displayText('丸の内線'),'丸ノ内線')
  assert.equal(displayText('列車 810T・E123・1000系・10-300形'),'列車 810T・E123・1000系・10-300形')
  assert.equal(displayText('Fライナー・THライナー・S-TRAIN'),'Fライナー・THライナー・S-TRAIN')
  const all = lineList(net)
  for (const code of branches) {
    assert.ok(all.includes(labels[code][1]))
    assert.ok(all.includes('data-line="'+code+'"'))
  }
  const station = stationRows(net,'G',[8])
  assert.ok(station.includes('>M<') && station.includes('>H<') && station.includes('G09'))
  const vehicle = { id:'live-A-810T', line:'A', number:'810T', type:'アクセス特急', basis:'live',
    destination:'成田空港', from:8,to:9,destinationIndex:19,delay:180 }
  const html = trainRows(net,[vehicle])
  assert.match(html,/アクセス特急/)
  assert.match(html,/data-vehicle="live-A-810T"/)
  assert.match(html,/成田空港/)
  assert.equal(vehicle.type,'アクセス特急')
})
