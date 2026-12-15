// Build-time only. Writes public/data/leg-times.json, the real running and
// dwell times the HUD uses for "arrives in" countdowns.
//
//   Toei (A I S E): medians from the published Toei timetable
//     (東京都交通局・公共交通オープンデータ協議会, CC BY 4.0), both calendars.
//   Tokyo Metro (G M Mb H T C Y Z N F): the pooled segment times and dwell
//     times already used by the live estimator in server/data/metro-service.json.
//
// Seconds. run[k] is departure from stop k to arrival at the next stop in that
// direction. dwell[k] is the time the doors stay open at stop k.
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const data = new URL('../server/data/', import.meta.url)
const rail = JSON.parse(readFileSync(new URL('../public/data/rail.json', import.meta.url), 'utf8'))
const metro = JSON.parse(readFileSync(new URL('metro-service.json', data), 'utf8'))
const toei = JSON.parse(gunzipSync(readFileSync(new URL('toei.json.gz', data))))

const median = list => {
  const s = [...list].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2)
}
const out = { lines: {} }

// metro-service.json is keyed timings[line][dir].{travel,dwell}
for (const code of Object.keys(metro.timings)) {
  out.lines[code] = {}
  for (const dir of ['1', '-1']) {
    const t = metro.timings[code][dir]
    out.lines[code][dir] = { source: 'metro', run: t.travel, dwell: t.dwell }
  }
}

for (const code of 'AISE') {
  const count = rail[code].stops.length
  const runs = {}
  const dwells = {}
  for (const calendar of ['Weekday', 'SaturdayHoliday']) {
    for (const trip of toei[calendar][code]) {
      const { indices, times } = trip
      if (indices.length < 2) continue
      const dir = Math.sign(indices[1] - indices[0])
      for (let i = 0; i + 1 < indices.length; i++) {
        const run = times[2 * i + 2] - times[2 * i + 1]
        if (!(run > 0 && run < 1200)) continue
        ;((runs[dir] ??= {})[indices[i] + ':' + indices[i + 1]] ??= []).push(run)
      }
      for (let i = 1; i + 1 < indices.length; i++) {
        const stay = times[2 * i + 1] - times[2 * i]
        if (stay >= 0 && stay < 300) ((dwells[dir] ??= {})[indices[i]] ??= []).push(stay)
      }
    }
  }
  out.lines[code] = {}
  for (const dir of [1, -1]) {
    const run = Array(count).fill(0)
    const dwell = Array(count).fill(0)
    const pairs = {}
    for (const [key, list] of Object.entries(runs[dir] ?? {})) {
      const [a, b] = key.split(':').map(Number)
      if (Math.abs(b - a) === 1) run[a] = median(list)
      else if (list.length >= 3) pairs[key] = median(list)
    }
    const stays = Object.entries(dwells[dir] ?? {}).map(([k, v]) => [Number(k), median(v)])
    const typical = stays.length ? median(stays.map(x => x[1])) : 25
    dwell.fill(typical)
    for (const [k, v] of stays) dwell[k] = v
    out.lines[code][dir] = { source: 'toei', run, dwell, pairs }
  }
}

// Sanity: every line has a positive run time for every non-terminal stop.
for (const [code, line] of Object.entries(out.lines)) {
  const count = rail[code].stops.length
  for (const dir of [1, -1]) {
    const { run } = line[dir]
    if (run.length !== count) throw Error(`${code} ${dir}: ${run.length} run times for ${count} stops`)
    for (let k = 0; k < count; k++) {
      const last = dir === 1 ? k === count - 1 : k === 0
      if (!last && !(run[k] > 20 && run[k] < 600)) throw Error(`${code} ${dir} stop ${k}: run ${run[k]}`)
    }
  }
}
const json = JSON.stringify(out) + '\n'
writeFileSync(new URL('../public/data/leg-times.json', import.meta.url), json)
console.log('leg-times.json', new TextEncoder().encode(json).byteLength, 'bytes')
