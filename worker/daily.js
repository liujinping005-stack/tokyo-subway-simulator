// Today's assignment: a few sections of the Chiyoda Line, the same for everybody on the same day.
// A section is one leg between neighbouring stations. Stop numbers are the line's own (0 = Yoyogi-Uehara
// ... 19 = Kita-Ayase) and dir is the direction of travel (1 = toward Kita-Ayase, -1 = toward Yoyogi-Uehara).
export const DAILY_LINE = 'C'
export const DAILY_STOPS = 20
export const DAILY_PASS = 60          // the score a stop needs to count toward the assignment
const JST = 9 * 3600

/** The date in Japan, as YYYY-MM-DD. */
export const dayKey = (seconds = Math.floor(Date.now() / 1000)) => new Date((seconds + JST) * 1000).toISOString().slice(0, 10)

function seeded(text) {
  let h = 2166136261
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 3 to 5 distinct legs picked by the date alone, listed in the order a train would run them. */
export function dailyLegs(day = dayKey()) {
  const every = []
  for (const dir of [1, -1]) for (let from = 0; from < DAILY_STOPS; from++) {
    const to = from + dir
    if (to >= 0 && to < DAILY_STOPS) every.push({ from, to, dir })
  }
  const random = seeded('chiyoda-daily-' + day)
  const count = 3 + Math.floor(random() * 3)
  for (let i = every.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [every[i], every[j]] = [every[j], every[i]]
  }
  return every.slice(0, count).sort((a, b) => b.dir - a.dir || a.from * a.dir - b.from * b.dir)
}

/** Which of today's legs does this stop (arrival at `stop` travelling `dir`) complete? -1 for none. */
export const legIndex = (legs, stop, dir) => legs.findIndex(l => l.to === stop && l.dir === dir)
