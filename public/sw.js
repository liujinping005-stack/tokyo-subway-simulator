// Offline cache for Tokyo Subway Simulator. The build writes precache.json
// (every file with a content hash) and replaces __VERSION__, so a new build
// updates this worker and downloads only the files that changed.
// Live train data (/api/*) always goes to the network; without a connection the
// game still starts from any station with timetable-based running times.
const VERSION = '__VERSION__'
const CACHE = 'ts-files'
const LISTING = '/__listing'

self.addEventListener('install', event => event.waitUntil(precache()))

async function precache() {
  const listing = await (await fetch('/precache.json', { cache: 'no-store' })).json()
  const cache = await caches.open(CACHE)
  const queue = [...listing.files]
  let fetched = 0
  async function worker() {
    for (let item; (item = queue.shift());) {
      const hit = await cache.match(item.url)
      if (hit && hit.headers.get('x-hash') === item.hash) continue
      const response = await fetch(item.url, { cache: 'reload' })
      if (!response.ok) throw new Error(item.url + ' ' + response.status)
      const headers = new Headers(response.headers)
      headers.set('x-hash', item.hash)
      await cache.put(item.url, new Response(await response.blob(), { status: 200, headers }))
      fetched++
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  await cache.put(LISTING, new Response(JSON.stringify(listing), { headers: { 'content-type': 'application/json' } }))
  if (fetched) {
    for (const client of await self.clients.matchAll({ includeUncontrolled: true })) {
      client.postMessage({ type: 'offline-ready', files: listing.files.length, version: VERSION })
    }
  }
}

self.addEventListener('activate', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE)
  const saved = await cache.match(LISTING)
  if (saved) {
    const keep = new Set((await saved.json()).files.map(f => new URL(f.url, self.location).href))
    keep.add(new URL(LISTING, self.location).href)
    for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request)
  }
  await self.clients.claim()
})()))

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
  if (request.headers.has('range')) return
  event.respondWith(serve(request, url))
})

async function serve(request, url) {
  const cache = await caches.open(CACHE)
  const page = request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')
  const hit = await cache.match(page ? '/' : request, { ignoreSearch: true })
  return hit || fetch(request)
}
