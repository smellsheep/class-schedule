/* 课程表 Service Worker
   策略：
   - 导航请求：网络优先，失败回退缓存的首页（保证离线可用 + 部署后能拿到新版本）
   - 同源静态资源：缓存优先，后台回源
   - 非 GET、跨源请求：不拦截
   缓存名带版本，激活时清理旧缓存。 */

const VERSION = 'tt-v1'
const CORE = ['./', './index.html', './manifest.webmanifest', './icon.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(CORE))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

async function putCache(request, response) {
  const cache = await caches.open(VERSION)
  await cache.put(request, response.clone())
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // 导航：网络优先，离线回退首页
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          void putCache(request, response)
          return response
        })
        .catch(async () => {
          const hit = await caches.match(request)
          return hit || caches.match('./index.html')
        }),
    )
    return
  }

  // 静态资源：缓存优先
  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ||
        fetch(request)
          .then((response) => {
            if (response && response.ok && response.type === 'basic') void putCache(request, response)
            return response
          })
          .catch(() => hit),
    ),
  )
})
