{
const $ = id => document.getElementById(id), A = $('audio')
const COLOR = { ビジネス: '#ff6b1a', 財務: '#f2c230', AI: '#4fb3d9', 雑学: '#ee7fa8', つくった回: '#8fa3b8' }
const PLAY = 'M7 4v16l13-8z', PAUSE = 'M6 4h4.500v16H6zM13.500 4H18v16h-4.500z'
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const mmss = s => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const box = { get(k, d) { try { return JSON.parse(localStorage.getItem('mimimana.' + k)) ?? d } catch { return d } }, set(k, v) { try { localStorage.setItem('mimimana.' + k, JSON.stringify(v)) } catch {} } }

let eps = [], mine = box.get('mine', []), pos = box.get('pos', {})   // pos[id] = {t:秒, done:聴き終えた, at:更新時刻}
let cur = null, body = null, cat = 'すべて', voice = null, cloud = null, saved = new Set()
let sleepAt = 0, sleepEnd = false, making = null, wantSeek = 0, lineNow = -1, loadNo = 0
const sw = 'serviceWorker' in navigator && !window.claude && location.protocol.startsWith('http')

// ---- 再生。cur.live なら Claudeの声(voice)、それ以外は音声ファイル(A) ----
const live = () => !!cur?.live
const paused = () => live() ? (voice?.paused ?? true) : A.paused
const time = () => live() ? (voice?.time ?? 0) : (wantSeek || A.currentTime)
const total = () => live() ? cur.sec : (isFinite(A.duration) && A.duration) || cur?.sec || 0
const say = t => { $('msg').textContent = t || '' }

async function load(ep, start) {
  if (!ep) return
  const no = ++loadNo
  keep(); voice?.stop(); A.pause()
  cur = ep; body = ep.live ? ep : null; lineNow = -1; say('')
  const p = pos[ep.id], t = p && !p.done && p.t < ep.sec - 8 ? p.t : 0
  box.set('last', ep.id)
  if (ep.live) { A.removeAttribute('src'); wantSeek = 0; voice?.load(ep, t); if (!voice) say('この回は、Claudeの中で開くと声で聴けます。台本は下で読めます。') }
  else { wantSeek = t; A.src = `audio/${ep.id}.mp3`; A.playbackRate = A.defaultPlaybackRate = +$('rate').value }
  if (start) play()
  face(); draw(); media()
  if (!ep.live) {
    try { const r = await fetch(`data/${ep.id}.json`); if (!r.ok) throw 0; const j = await r.json(); if (no === loadNo) body = j }
    catch { if (no === loadNo) body = { chapters: [], lines: [] } }
  }
  if (no === loadNo) { script(); tick() }
}
function play() {
  if (!cur) return
  say('')
  if (live()) return voice ? voice.play() : say('この回は、Claudeの中で開くと声で聴けます。')
  A.play().catch(e => { if (e.name === 'NotAllowedError') say('再生ボタンを押すと始まります。'); else if (e.name !== 'AbortError') say('音声を読み込めませんでした。通信の状態を確かめて、もう一度押してください。') })
}
const pause = () => live() ? voice?.pause() : A.pause()
const toggle = () => paused() ? play() : pause()
function seek(t) {
  if (!cur) return
  t = Math.max(0, Math.min(t, total() - .5))
  if (live()) voice?.seek(t)
  else if (A.readyState) { wantSeek = 0; A.currentTime = t } else wantSeek = t
  tick()
}
function chapter(d) {
  const c = body?.chapters || [], t = time()
  if (d > 0) { const n = c.find(x => x.t > t + .5); return n ? seek(n.t) : go(1) }
  const b = c.filter(x => x.t < t - 3).pop()
  seek(b ? b.t : 0)
}
function go(d) {
  const q = shown(), i = q.indexOf(cur), n = d > 0 ? q.slice(i + 1).find(e => !pos[e.id]?.done) : q[i - 1]
  if (n) load(n, true)
  return !!n
}
function ended() {
  pos[cur.id] = { t: 0, done: true, at: Date.now() }; persist(); state(); draw()
  if (sleepEnd) { sleepEnd = false; $('sleep').value = '0'; return say('おやすみタイマーで止めました。') }
  if (!$('auto').checked) return say('聴き終えました。覚えていることを、三つ言ってみましょう。')
  if (!go(1)) say('この棚は、最後まで聴き終えました。')
}

// ---- 記録 ----
let cloudAt = 0
function keep() {
  const t = time()
  if (!cur || t <= 3) return
  pos[cur.id] = t > total() - 5 ? { t: 0, done: true, at: Date.now() } : { t: Math.round(t), done: false, at: Date.now() }
  persist()
}
function persist(now) {
  box.set('pos', pos)
  if (cloud && (now || Date.now() - cloudAt > 20000)) { cloudAt = Date.now(); cloud.save('progress', { kind: 'progress', pos }).catch(() => {}) }
}

// ---- 表示 ----
function face() {
  $('title').textContent = cur.title
  $('meta').textContent = `${cur.category}　${cur.level}　約${Math.max(1, Math.round(cur.sec / 60))}分`
  $('tape').style.setProperty('--c', COLOR[cur.category])
  $('mtitle').textContent = cur.title
  $('now').textContent = ''
}
function state() {
  const p = paused(), t = p ? '再生' : '一時停止'
  document.body.classList.toggle('playing', !p)
  for (const [b, i] of [['play', 'playicon'], ['mplay', 'micon']]) { $(b).setAttribute('aria-label', t); $(i).setAttribute('d', p ? PLAY : PAUSE) }
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = p ? 'paused' : 'playing'
  for (const li of $('list').children) { const on = li.dataset.id === cur?.id; li.dataset.on = on; li.querySelector('path').setAttribute('d', on && !p ? PAUSE : PLAY) }
  if (p) { keep(); persist(true) }
}
let kept = 0
function tick() {
  if (!cur) return
  const t = time(), T = total(), f = T ? Math.min(1, t / T) : 0
  $('t0').textContent = mmss(t); $('t1').textContent = '−' + mmss(T - t)
  const s = $('seek')
  if (document.activeElement !== s || !s.dataset.drag) { s.max = Math.ceil(T); s.value = t; s.style.setProperty('--p', f * 100 + '%'); s.setAttribute('aria-valuetext', `${mmss(t)}、全体${mmss(T)}`) }
  const r = x => Math.sqrt(24 ** 2 + x * (62 ** 2 - 24 ** 2))
  $('r1').setAttribute('r', r(1 - f)); $('r2').setAttribute('r', r(f))
  const c = body?.chapters.filter(x => x.t <= t + .3).pop() || body?.chapters[0]
  if (c && $('now').textContent !== c.title) $('now').textContent = c.title
  let n = -1; body?.lines.forEach((l, i) => { if (l[0] <= t + .15) n = i })
  if (n !== lineNow) {
    $('script').querySelector('[aria-current]')?.removeAttribute('aria-current')
    const el = $('script').querySelector(`[data-i="${n}"]`); lineNow = n
    if (el) { el.setAttribute('aria-current', 'true'); if (!paused()) $('script').scrollTo({ top: el.offsetTop - 90, behavior: 'smooth' }) }
  }
  if (Date.now() - kept > 5000 && !paused()) { kept = Date.now(); keep(); if ('mediaSession' in navigator && !live() && A.duration) try { navigator.mediaSession.setPositionState({ duration: A.duration, playbackRate: A.playbackRate, position: A.currentTime }) } catch {} }
  if (sleepAt && Date.now() > sleepAt) { sleepAt = 0; $('sleep').value = '0'; pause(); say('おやすみタイマーで止めました。') }
}
function script() {
  const T = cur.sec || 1
  $('ticks').innerHTML = body.chapters.slice(1).map(c => `<i style="left:${c.t / T * 100}%"></i>`).join('')
  $('script').innerHTML = body.lines.map(([t, w, s], i) => {
    const c = body.chapters.find(c => c.t === t)
    return `${c ? `<h3>${esc(c.title)}</h3>` : ''}<button data-i="${i}" class="${w === '聞き手' ? 'q' : ''}">${esc(s)}</button>`
  }).join('') || '<p style="padding:14px 8px">台本を読み込めませんでした。</p>'
  lineNow = -1
}
const all = () => [...mine, ...eps]
function shown() {
  const q = $('q').value.trim().toLowerCase()
  return all().filter(e => (cat === 'すべて' || e.category === cat || e.level === cat) && (!$('fresh').checked || !pos[e.id]?.done || e === cur)
    && (!q || [e.title, e.summary, e.category, ...e.points].join(' ').toLowerCase().includes(q)))
}
function draw() {
  const list = shown(), open = new Set([...document.querySelectorAll('#list details[open]')].map(d => d.closest('li').dataset.id))
  const cats = ['すべて', '最新', 'ビジネス', '財務', 'AI', '雑学', ...(mine.length ? ['つくった回'] : [])]
  $('cats').innerHTML = cats.map(c => `<button aria-pressed="${c === cat}">${c}</button>`).join('')
  $('list').innerHTML = list.map(e => {
    const p = pos[e.id], f = p?.done ? 1 : p ? Math.min(1, p.t / e.sec) : 0, min = Math.max(1, Math.round(e.sec / 60))
    const note = p?.done ? '聴き終えた' : f > .02 ? `残り${Math.max(1, Math.round(e.sec * (1 - f) / 60))}分` : `${min}分`
    return `<li data-id="${esc(e.id)}" style="--c:${COLOR[e.category]}"><div class="row"><div><h3>${esc(e.title)}</h3><p>${e.category}・${e.level === '最新' ? `最新 ${+e.date.slice(5, 7)}/${+e.date.slice(8)}` : e.level}・${note}${saved.has(e.id) ? '・保存済み' : ''}</p></div>
<button data-do="play" aria-label="${esc(e.title)}を再生"><svg viewBox="0 0 24 24"><path d="${PLAY}"/></svg></button></div>
${f > .02 ? `<div class="bar"><i style="width:${f * 100}%"></i></div>` : ''}
<details${open.has(e.id) ? ' open' : ''}><summary>内容</summary><p>${esc(e.summary)}</p>${e.points.length ? `<ul>${e.points.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
${e.sources.length ? `<h4>出典</h4><ul>${e.sources.map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a></li>`).join('')}</ul>` : ''}
<div class="acts">${sw && !e.live ? `<button class="line" data-do="save">${saved.has(e.id) ? '端末から消す' : '端末に保存する'}</button>` : ''}<button class="line" data-do="done">${p?.done ? 'まだ聴いていないことにする' : '聴き終えたことにする'}</button>${e.live ? '<button class="line" data-do="del">この番組を消す</button>' : ''}</div></details></li>`
  }).join('')
  $('none').hidden = !!list.length
  const left = all().filter(e => !pos[e.id]?.done), m = Math.round(left.reduce((a, e) => a + e.sec, 0) / 60)
  $('stat').textContent = left.length ? `あと${left.length}本、${m}分` : '全部聴き終えました'
  for (const li of $('list').children) if (li.dataset.id === cur?.id) { li.dataset.on = true; if (!paused()) li.querySelector('path').setAttribute('d', PAUSE) }
}
function media() {
  if (!('mediaSession' in navigator)) return
  const m = navigator.mediaSession
  m.metadata = new MediaMetadata({ title: cur.title, artist: 'みみまな', album: cur.category, artwork: [192, 512].map(s => ({ src: new URL(`icon-${s}.png`, location.href).href, sizes: `${s}x${s}`, type: 'image/png' })) })
  const h = { play, pause, seekbackward: () => seek(time() - 15), seekforward: () => seek(time() + 15), previoustrack: () => chapter(-1), nexttrack: () => chapter(1), seekto: d => seek(d.seekTime) }
  for (const k in h) try { m.setActionHandler(k, h[k]) } catch {}
}

// ---- 操作 ----
$('play').onclick = $('mplay').onclick = toggle
$('back').onclick = () => seek(time() - 15); $('fwd').onclick = () => seek(time() + 15)
$('prev').onclick = () => chapter(-1); $('next').onclick = () => chapter(1)
$('seek').oninput = e => { e.target.dataset.drag = 1; e.target.style.setProperty('--p', e.target.value / e.target.max * 100 + '%'); $('t0').textContent = mmss(e.target.value) }
$('seek').onchange = e => { delete e.target.dataset.drag; seek(+e.target.value) }
$('rate').onchange = e => { const r = +e.target.value; A.playbackRate = A.defaultPlaybackRate = r; if (voice) voice.rate = r; box.set('rate', e.target.value); if (live() && r > 1.5) say('この声は1.5倍までです。') }
$('auto').onchange = e => box.set('auto', e.target.checked)
$('sleep').onchange = e => { const v = e.target.value; sleepEnd = v === 'end'; sleepAt = +v ? Date.now() + v * 60000 : 0; say(sleepEnd ? 'この回が終わったら止めます。' : sleepAt ? `${v}分後に止めます。` : '') }
$('showtext').onclick = e => { const o = $('script').hidden; $('script').hidden = !o; e.target.setAttribute('aria-expanded', o); e.target.textContent = o ? '台本を閉じる' : '台本を見る'; lineNow = -1; tick() }
$('script').onclick = e => { const b = e.target.closest('[data-i]'); if (b) { seek(body.lines[b.dataset.i][0]); if (paused()) play() } }
$('cats').onclick = e => { const b = e.target.closest('button'); if (b) { cat = b.textContent; box.set('cat', cat); draw() } }
$('q').oninput = draw; $('fresh').onchange = e => { box.set('fresh', e.target.checked); draw() }
$('mix').onclick = () => { cat = 'すべて'; $('q').value = ''; $('auto').checked = true; const n = all().find(e => !pos[e.id]?.done); draw(); n ? load(n, true) : say('全部聴き終えました。もう一度聴きたい回を選んでください。') }
$('list').onclick = async e => {
  const b = e.target.closest('[data-do]'); if (!b) return
  const ep = all().find(x => x.id === b.closest('li').dataset.id), d = b.dataset.do
  if (d === 'play') return ep === cur ? toggle() : load(ep, true)
  if (d === 'done') { pos[ep.id] = { t: 0, done: !pos[ep.id]?.done, at: Date.now() }; persist(true) }
  if (d === 'del') { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'もう一度押すと消えます'; return } mine = mine.filter(x => x !== ep); box.set('mine', mine); cloud?.del(ep.id).catch(() => {}); if (ep === cur) load(all()[0]) }
  if (d === 'save') { b.textContent = '処理しています'; await keepFile(ep) }
  draw()
}
A.onplay = A.onpause = state; A.ontimeupdate = tick; A.onended = ended
A.onloadedmetadata = () => { if (wantSeek) { A.currentTime = wantSeek; wantSeek = 0 } A.playbackRate = +$('rate').value; tick() }
A.onerror = () => { if (!live() && A.getAttribute('src')) say('音声を読み込めませんでした。通信の状態を確かめて、もう一度押してください。') }
setInterval(() => { if (!paused()) tick() }, 1000)
addEventListener('pagehide', () => { keep(); persist(true) })
document.addEventListener('keydown', e => {
  if (e.target.closest('input:not([type=range]):not([type=checkbox]),select,textarea') || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === ' ' && !e.target.closest('button,summary,a,input')) { e.preventDefault(); toggle() }
  if (e.target.type !== 'range' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) seek(time() + (e.key === 'ArrowLeft' ? -15 : 15))
})
new IntersectionObserver(([x]) => { $('mini').hidden = x.isIntersecting || !cur }).observe(document.querySelector('.keys'))

// ---- 端末への保存(ふつうのブラウザで開いたとき) ----
async function keepFile(ep) {
  const c = await caches.open('mimimana-audio'), u = [`audio/${ep.id}.mp3`, `data/${ep.id}.json`]
  if (saved.has(ep.id)) { await Promise.all(u.map(x => c.delete(x))); saved.delete(ep.id) }
  else try { await c.addAll(u.map(x => new Request(x, { cache: 'reload' }))); saved.add(ep.id) } catch { say('保存できませんでした。通信か、端末の空き容量を確かめてください。') }
  box.set('saved', eps.filter(e => saved.has(e.id)).map(e => [e.id, e.v]))
}

// ---- その場で番組を作る(Claudeの中で開いたとき) ----
const IDEAS = ['今日のビジネスニュース', '今週のAIニュースと使い道', '個人事業主のお金と税の最新情報', '今日話したくなる雑学', '小さな会社の値上げの成功例']
$('ideas').innerHTML = IDEAS.map(x => `<button type="button">${x}</button>`).join('')
$('ideas').onclick = e => { const b = e.target.closest('button'); if (b) { $('topic').value = b.textContent; box.set('topic', b.textContent); create() } }
$('topic').value = box.get('topic', ''); $('topic').oninput = e => box.set('topic', e.target.value)
$('ask').onsubmit = e => { e.preventDefault(); create() }
$('cancel').onclick = () => making?.abort()
async function create() {
  const topic = $('topic').value.trim()
  if (!topic) return $('topic').focus()
  if (making) return
  making = new AbortController()
  const show = t => { $('making').hidden = !t; $('making').firstElementChild.textContent = t || ''; $('cancel').hidden = !making }
  show('準備しています')
  try {
    const ep = await Live.make(topic, +$('len').value, { signal: making.signal, onProgress: show })
    making = null; mine = [ep, ...mine]; box.set('mine', mine.slice(0, 40)); cat = 'すべて'; $('q').value = ''
    cloud?.save(ep.id, { kind: 'program', ...ep, at: Date.now() }).catch(() => say('作った番組を同期できませんでした。この端末には残っています。'))
    show(''); $('topic').value = ''; box.set('topic', '')
    // 聴いている途中なら邪魔をしない
    if (paused()) load(ep, true); else { draw(); say(`「${ep.title}」ができました。棚のいちばん上にあります。`) }
  } catch (e) { const stop = making?.signal.aborted; making = null; show(stop ? '' : e.message) }
}
async function connect() {
  if (!window.claude?.use) return
  Live.use('sample').then(s => { $('make').hidden = !s })
  Live.use('tts').then(t => {
    if (!t) return
    voice = Live.speaker(t, { time: () => live() && tick(), state: () => live() && state(), ended: () => live() && ended(), error: say })
    voice.rate = +$('rate').value
    if (live()) { voice.load(cur, pos[cur.id]?.t || 0); say('') }
  })
  const s = await Live.store(); if (!s) return
  try {
    const rows = await s.all(); cloud = s
    for (const r of rows) {
      if (r.kind === 'progress') for (const [id, p] of Object.entries(r.pos || {})) { if (!pos[id] || p.at > pos[id].at) pos[id] = { ...p } }
      if (r.kind === 'program' && Array.isArray(r.lines) && !mine.some(m => m.id === r.key)) mine.push({ ...r, id: r.key, live: true, category: 'つくった回', level: r.level === '最新' ? '最新' : '基礎', points: [], sources: (r.sources || []).filter(s => /^https?:/.test(s.url)) })
    }
    mine.sort((a, b) => a.id < b.id ? 1 : -1)
    box.set('mine', mine.slice(0, 40)); box.set('pos', pos); draw()
    if (paused() && cur && !live() && time() < 3 && pos[cur.id]?.t > 3 && !pos[cur.id].done) seek(pos[cur.id].t)
  } catch {}
}

// ---- 起動 ----
async function start() {
  $('rate').value = box.get('rate', '1'); $('auto').checked = box.get('auto', true); $('fresh').checked = box.get('fresh', false); cat = box.get('cat', 'すべて')
  try {
    const r = await fetch('data/catalog.json', { cache: 'no-cache' }); if (!r.ok) throw 0
    const j = await r.json(), n = e => +(e.id.match(/-(\d+)$/)?.[1] || 0), o = ['AI', '財務', 'ビジネス', '雑学']
    const news = e => e.level === '最新' ? 1 : 0
    eps = j.episodes.sort((a, b) => news(b) - news(a) || (news(a) ? b.date.localeCompare(a.date) || a.id.localeCompare(b.id) : n(a) - n(b) || o.indexOf(a.category) - o.indexOf(b.category)))
    $('credit').textContent = j.credit
  } catch { $('title').textContent = '番組を読み込めませんでした'; $('meta').textContent = '通信を確かめて、開き直してください' }
  if (cat === 'つくった回' && !mine.length) cat = 'すべて'
  const list = all(); if (!list.length) return
  await load(list.find(e => e.id === box.get('last')) || list.find(e => !pos[e.id]?.done) || list[0])
  connect()
  if (sw) {
    navigator.serviceWorker.register('sw.js').catch(() => {})
    const v = box.get('saved', []); saved = new Set(v.map(x => x[0])); draw()
    for (const [id, ver] of v) { const e = eps.find(x => x.id === id); if (e && e.v !== ver) { saved.delete(id); await keepFile(e) } }
    draw()
  }
}
start()
}
