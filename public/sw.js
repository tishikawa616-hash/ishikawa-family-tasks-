// 画面と、保存した番組を、電波のない場所でも使えるようにする。
const SHELL = 'mimimana-shell-1', AUDIO = 'mimimana-audio'
const FILES = ['./', 'style.css', 'app.js', 'live.js', 'manifest.webmanifest', 'icon-192.png', 'data/catalog.json']
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())))
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('mimimana-shell') && x !== SHELL).map(x => caches.delete(x)))).then(() => self.clients.claim())))
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || (u.origin !== location.origin && !/fonts\.(googleapis|gstatic)\.com$/.test(u.host))) return
  if (u.pathname.includes('/audio/')) return e.respondWith(audio(e.request))
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(SHELL).then(x => x.put(e.request, c))) } return r })
    .catch(async () => await caches.match(e.request, { ignoreSearch: true }) || Response.error()))
})
// iPhoneの音声再生は部分取得(Range)で来るので、保存済みの音声から必要な範囲を切り出して返す
async function audio(req) {
  const hit = await (await caches.open(AUDIO)).match(req.url)
  if (!hit) return fetch(req)
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '')
  if (!m) return hit
  const b = await hit.blob(), from = m[1] ? +m[1] : b.size - +m[2], to = m[1] && m[2] ? Math.min(+m[2], b.size - 1) : b.size - 1
  return new Response(b.slice(from, to + 1), { status: 206, headers: { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Content-Length': to - from + 1, 'Content-Range': `bytes ${from}-${to}/${b.size}` } })
}
