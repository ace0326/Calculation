const prefix = 'ace0326-calculation-'
const version = prefix + 'v2'
const models = prefix + 'ocr-7'
const assets = ['./index.html', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png']
assets.push('./scan.js')
const urls = assets.map(path => new URL(path, self.registration.scope).href)

self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache => cache.addAll(assets)))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== version && key !== models)
      .map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  url.search = ''
  const key = url.href === self.registration.scope ? urls[0] : url.href
  if (key.startsWith(self.registration.scope + 'ocr/')) {
    event.respondWith((async () => {
      const cache = await caches.open(models)
      const hit = await cache.match(key)
      if (hit) return hit
      const response = await fetch(request)
      if (response.ok) await cache.put(key, response.clone()).catch(() => {})
      return response
    })())
    return
  }
  if (!urls.includes(key)) return
  event.respondWith((async () => {
    const cache = await caches.open(version)
    try {
      const response = await fetch(request)
      if (response.ok) {
        await cache.put(key, response.clone()).catch(() => {})
        return response
      }
      return (await cache.match(key)) || response
    } catch (error) {
      const offline = await cache.match(key)
      if (offline) return offline
      throw error
    }
  })())
})
