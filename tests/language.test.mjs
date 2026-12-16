import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveLanguage, setLanguage, stationName, lineName, operatorName, modelName, place, serviceType, statusMessage } from '../src/i18n.ts'
import { branches, networkFrom, optionsAt, routeName } from '../src/lines.ts'
import { displayCode } from '../src/identity.ts'
import { lineList, stationRows, trainRows } from '../src/dialogs.ts'
import { basis, jstatus, rowText } from '../src/ui.ts'
import { destinationName, typeName } from '../server/rail.mjs'
import { localSchedule } from '../server/timetable.mjs'
const net = networkFrom(JSON.parse(readFileSync(new URL('../public/data/rail.json',import.meta.url))))
const before = JSON.stringify(net)
const japanese = /[ぁ-んァ-ヶ一-龯]/

test('URL, preference, browser and non-browser defaults in order', () => {
  assert.equal(resolveLanguage('?lang=en&photo=0','ja',['ja-JP']),'en')
  assert.equal(resolveLanguage('?lang=JA','en',['en-GB']),'ja')
  assert.equal(resolveLanguage('?lang=fr','en',['ja']),'en')
  assert.equal(resolveLanguage('',null,['ja-JP','en']),'ja')
  assert.equal(resolveLanguage('',null,['en-AU','ja']),'en')
  assert.equal(resolveLanguage('',null,['ko','ja']),'ja')
  assert.equal(resolveLanguage('',null,['fr-FR']),'en')
  assert.equal(resolveLanguage('',null,[]),'ja')
})

test('both locales use the same line IDs and all stop names',()=>{
  const ja=lineList(net)
  setLanguage('en')
  try {
    const en=lineList(net)
    assert.match(en,/Ginza Line/)
    assert.match(en,/Oedo Line/)
    assert.match(en,/Tokyo Metro/)
    assert.match(en,/Toei Subway/)
    let n=0
    for(const code of branches){
      const line=net[code]
      assert.equal(routeName(line),lineName(code))
      assert.ok(en.includes(lineName(code)))
      assert.ok(en.includes(operatorName(code)))
      assert.ok(en.includes(modelName(line)))
      for(const stop of line.stops){
        assert.equal(stationName(stop),stop.en)
        assert.equal(place(stop.name),stop.en)
        assert.doesNotMatch(stop.en,japanese)
        n++
      }
    }
    assert.equal(n,293)
    const moment=stationRows(net,'G',[8])
    assert.match(moment,/G09/)
    assert.match(moment,/Ginza/)
    assert.deepEqual(optionsAt(net,'銀座').map(p=>p.line.code),['G','M','H'])
  }finally{setLanguage('ja')}
  assert.equal(lineList(net),ja)
  assert.equal(JSON.stringify(net),before)
})

test('through destinations, timetable trips and train categories use passenger-facing English',()=>{
  setLanguage('en')
  try{
    for(const day of ['Weekday','SaturdayHoliday']){
      for(const line of Object.values(localSchedule(day)))for(const t of line.trips){
        assert.doesNotMatch(place(t.destination),japanese)
        assert.doesNotMatch(serviceType(t.type),japanese)
      }
    }
    const destination=destinationName('A','odpt.Station:Keikyu.HanedaAirportTerminal1and2',0)
    assert.equal(place(destination),'Haneda Airport Terminals 1 & 2')
    const v={line:'A',id:'live-A-993',from:8,to:9,number:'993',basis:'live',delay:120,type:typeName('odpt.TrainType:Toei.AccessExpress'),destination,destinationIndex:19}
    const html=trainRows(net,[v])
    assert.match(html,/Haneda Airport Terminals 1 &amp; 2/)
    assert.match(html,/Access Express/)
    assert.match(html,/Live \(interpolated\)/)
    assert.ok(rowText(v,net.A).includes(net.A.stops[8].en))
    assert.match(basis({...v,basis:'pattern'}),/Frequency estimate/)
    assert.match(basis({...v,basis:'timetable'}),/Timetable estimate/)
    assert.equal(v.destination,destination)
  }finally{setLanguage('ja')}
})

test('English notices distinguish stale, unavailable, suspended and normal service',()=>{
  setLanguage('en')
  try {
    assert.match(statusMessage(),/No service/)
    assert.match(statusMessage({stale:true,text:'平常運転',status:'normal'}),/out of date/)
    assert.match(statusMessage({closed:true,text:'運転終了',status:'unknown'}),/ended/)
    assert.match(statusMessage({source:'odpt',status:'normal'}),/15 minutes/)
    assert.match(statusMessage({text:'全線で運転を見合わせ',status:'disrupted'}),/entire line/)
    assert.match(statusMessage({text:'運転再開',status:'disrupted'}),/resumed/)
    assert.match(statusMessage({text:'直通運転中止',status:'disrupted'}),/Through service/)
    assert.match(statusMessage({text:'未分類のお知らせ',status:'disrupted'}),/alert/)
    assert.match(jstatus({stale:true}),/Stale/)
  }finally{setLanguage('ja')}
})
