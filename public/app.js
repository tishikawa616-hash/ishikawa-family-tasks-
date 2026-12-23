{
const $ = id => document.getElementById(id), $$ = s => document.querySelectorAll(s), A = $('audio'), root = document.documentElement
const PALETTE = ['#ff5a3c', '#3d5afe', '#00a38d', '#8b5cf6', '#e2407e', '#e08a00']   // つくった回のジャケットの色
const CATS = ['最新', 'ビジネス', '財務', 'AI', '雑学'], RATES = [1, 1.15, 1.25, 1.5, 1.75, 2, .8]
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const icon = n => `<svg><use href="#i-${n}"/></svg>`, EQ = '<i class="eq"><b></b><b></b><b></b></i>'
const mmss = s => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const box = { get(k, d) { try { return JSON.parse(localStorage.getItem('mimimana.' + k)) ?? d } catch { return d } }, set(k, v) { try { localStorage.setItem('mimimana.' + k, JSON.stringify(v)) } catch {} } }
const put = (k, v) => $$(`[data-b="${k}"]`).forEach(x => { if (x.textContent !== v) x.textContent = v })

let eps = [], mine = box.get('mine', []), pos = box.get('pos', {})   // pos[id] = {t:秒, done:聴き終えた, at:更新時刻}
let cur = null, body = null, cat = 'すべて', saved = new Set(), cloud = null, loaded = false
let own = false, soundOn = false, waiting = false   // own: 音のボタンをClaude側が出す環境(スマホなど)
let voice = null, tts = null, claude = false   // claude: いまの回をClaudeの声で読んでいるか
let sleepAt = 0, sleepEnd = false, making = null, wantSeek = 0, lineNow = -1, loadNo = 0
const sw = 'serviceWorker' in navigator && !window.claude && location.protocol.startsWith('http')

// ---- 再生。claude なら Claudeの声(voice)、それ以外は音声ファイル(A) ----
let coming = false   // 次の回を読み込み中で、終わりしだい再生する。画面では再生中として扱う
const paused = () => coming ? false : claude ? (voice?.paused ?? true) : A.paused
const time = () => claude ? (voice?.time ?? 0) : (wantSeek || A.currentTime)
const total = () => !claude && isFinite(A.duration) && A.duration || cur?.sec || 0
const all = () => [...mine, ...eps], find = id => all().find(e => e.id === id)
let msgOff = 0
const say = t => { clearTimeout(msgOff); $('msg').textContent = t || ''; $('msg').classList.toggle('show', !!t); if (t) msgOff = setTimeout(() => $('msg').classList.remove('show'), 6000) }
const prefer = () => box.get('voice', matchMedia('(pointer:fine)').matches && !own ? 'claude' : 'file')   // パソコンではClaudeの声、スマホでは画面を消せる録音の声

async function load(ep, start) {
  if (!ep) return
  const no = ++loadNo
  keep(); voice?.stop(); A.pause()
  cur = ep; body = ep.live ? ep : null; lineNow = -1; say('')
  coming = !!start
  claude = !!ep.live || (!!voice && prefer() === 'claude' && !document.hidden)
  const p = pos[ep.id], t = p && !p.done && p.t < ep.sec - 8 ? p.t : 0
  box.set('last', ep.id); face(); media()
  if (claude) { A.removeAttribute('src'); wantSeek = 0 } else file(t)
  if (coming && !claude) play()
  draw()
  if (!ep.live) { const b = await words(ep); if (no !== loadNo) return; body = b }
  if (claude) {
    if (!body.lines.length) { claude = false; file(t) } else voice?.load({ ...ep, ...body }, t)
    if (coming) play()
  }
  script(); tick()
}
const cache = {}
async function words(ep) {
  if (ep.live) return ep
  try { return cache[ep.id] ??= await fetch(`data/${ep.id}.json`).then(r => { if (!r.ok) throw 0; return r.json() }) } catch { return { chapters: [], lines: [] } }
}
function file(t) { wantSeek = t; A.src = `audio/${cur.id}.mp3`; A.playbackRate = A.defaultPlaybackRate = +$('rate').value }
function play() {
  coming = false
  if (!cur) return
  if (claude) return voice ? (own && !soundOn ? (waiting = true, location.hash = 'playing', tts.soundButton($('sound')).catch(() => {}), say('画面のスピーカーのボタンを押すと、Claudeの声で始まります。')) : voice.play()) : say('この回は、Claudeの中で開くと声で聴けます。')
  A.play().catch(e => { if (e.name === 'NotAllowedError') say('再生ボタンを押すと始まります。'); else if (e.name !== 'AbortError') say('音声を読み込めませんでした。通信の状態を確かめて、もう一度押してください。') })
}
const pause = () => { const was = coming; coming = false; claude ? voice?.pause() : A.pause(); if (was) state() }
const toggle = () => cur ? paused() ? play() : pause() : load(next(), true)
function seek(t) {
  if (!cur) return
  t = Math.max(0, Math.min(t, total() - .5))
  if (claude) voice?.seek(t)
  else if (A.readyState) { wantSeek = 0; A.currentTime = t } else wantSeek = t
  tick()
}
function chapter(d) {
  const c = body?.chapters || [], t = time()
  if (d > 0) { const n = c.find(x => x.t > t + .5); return n ? seek(n.t) : go() }
  const b = c.filter(x => x.t < t - 3).pop()
  seek(b ? b.t : 0)
}
// 声の切り替え。同じセリフの頭から、もう一方の声で続ける。
function useVoice(on, keepPlaying = !paused()) {
  if (!cur || cur.live || on === claude) return
  let t = time(); const l = body?.lines.filter(x => x[0] <= t + .1).pop(); if (l) t = l[0]
  if (on) { A.pause(); A.removeAttribute('src'); claude = true; voice.load({ ...cur, ...body }, t) } else { voice?.stop(); claude = false; file(t) }
  if (keepPlaying) play()
  state(); tick()
}
// 次に流れる順番: いま選んでいるジャンルの、まだ聴き終えていない回。最後まで行ったら先頭に戻る。
const inCat = c => all().filter(e => c === 'すべて' || e.category === c || (c === '最新' && e.level === c))
function queue() { const q = inCat(cat), i = q.indexOf(cur); return [...q.slice(i + 1), ...q.slice(0, Math.max(0, i))].filter(e => !pos[e.id]?.done && e !== cur) }
const next = () => queue()[0]
function go() { const n = next(); if (n) load(n, true); return !!n }
function ended() {
  pos[cur.id] = { t: 0, done: true, at: Date.now() }; persist(); state(); draw()
  const rewind = t => { seek(0); say(t) }   // 次に再生を押したら、頭から始まるように
  if (sleepEnd) { sleepEnd = false; $('sleep').value = '0'; return rewind('おやすみタイマーで止めました。') }
  if (!$('auto').checked) return rewind('聴き終えました。覚えていることを、三つ言ってみましょう。')
  if (!go()) rewind('この棚は、最後まで聴き終えました。')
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

// ---- 部品 ----
const color = e => e.color || PALETTE[[...e.id].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length]
const mins = s => Math.max(1, Math.round(s / 60)) + '分'
const part = e => { const p = pos[e.id]; return p?.done ? 1 : p ? Math.min(1, p.t / e.sec) : 0 }
const left = e => { const f = part(e); return f === 1 ? '聴き終えた' : f > .02 ? `残り${mins(e.sec * (1 - f))}` : mins(e.sec) }
const kind = e => e.live ? 'つくった回' : e.level === '最新' ? `${e.category}・${+e.date.slice(5, 7)}/${+e.date.slice(8)}` : e.category === e.level ? e.category : `${e.category}・${e.level}`
const art = (e, bar = true) => { const f = part(e); return `<span class="art" style="--c:${color(e)}">${e.live ? `<span class="gen"><b>${esc(e.title)}</b></span>` : `<img src="covers/${esc(e.id)}.jpg" alt="" width="640" height="640" loading="lazy">`}${bar && f > .02 && f < 1 ? `<i class="pg" style="--f:${f * 100}%"></i>` : ''}</span>` }
const fab = e => `<button class="fab" data-play="${esc(e.id)}" aria-label="${esc(e.title)}を再生">${icon('play')}</button>`
const card = e => `<article class="card" data-id="${esc(e.id)}"><div class="box"><a href="#ep-${esc(e.id)}" tabindex="-1" aria-hidden="true">${art(e)}</a>${fab(e)}</div><a href="#ep-${esc(e.id)}"><h3>${esc(e.title)}</h3></a><p>${kind(e)}・${left(e)}</p></article>`
const row = e => `<div class="row" data-id="${esc(e.id)}"><a href="#ep-${esc(e.id)}">${art(e)}<span><strong>${esc(e.title)}</strong><small>${kind(e)}・${left(e)}</small></span></a>${fab(e)}</div>`
const shelf = (title, note, list) => list.length ? `<section class="shelf"><h2>${title}</h2>${note ? `<p>${note}</p>` : ''}<div class="rail" style="--n:${list.length}">${list.map(card).join('')}</div></section>` : ''
const rows = list => `<div class="rows">${list.map(row).join('')}</div>`

// ---- 画面 ----
const view = () => { const h = decodeURIComponent(location.hash.slice(1)); return h === 'playing' ? back : h || 'home' }
let back = 'home', shown = '', scrolls = {}
function route() {
  const h = decodeURIComponent(location.hash.slice(1)), open = h === 'playing' && !!cur
  $('now').hidden = !open; document.body.style.overflow = open ? 'hidden' : ''
  if (open) { lineNow = -1; tick(); return }
  if (h !== 'playing') back = h || 'home'
  const v = view()
  if (v !== shown) { scrolls[shown] = scrollY; shown = v; draw(); scrollTo(0, v.startsWith('ep-') ? 0 : scrolls[v] || 0) }
}
function close() { location.replace('#' + back) }
function draw() {
  const v = view(), page = v.startsWith('ep-') ? 'ep' : ['search', 'make', 'library'].includes(v) ? v : 'home'
  for (const p of ['home', 'search', 'make', 'library', 'ep']) $('v-' + p).hidden = p !== page
  $$('nav a').forEach(a => a.getAttribute('href') === '#' + page ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'))
  if (loaded) ({ home, search, make, library, ep: () => episode(find(v.slice(3))) })[page]()
  const rest = all().filter(e => !pos[e.id]?.done), m = Math.round(rest.reduce((a, e) => a + e.sec, 0) / 60)
  $('stat').textContent = rest.length ? `まだ聴いていない番組が${rest.length}本、${m}分あります` : '全部聴き終えました'
  if (!$('queue').hidden) $('queue').innerHTML = rows([...(cur ? [cur] : []), ...queue()])
  mark()
}
function home() {
  $('cats').innerHTML = ['すべて', ...CATS].map(c => `<button aria-pressed="${c === cat}">${c}</button>`).join('')
  if (cat !== 'すべて') { $('shelves').innerHTML = `<div class="grid">${inCat(cat).map(card).join('')}</div>`; return }
  const half = all().filter(e => { const f = part(e); return f > .02 && f < 1 }).sort((a, b) => pos[b.id].at - pos[a.id].at)
  const top = half[0] || all().find(e => !pos[e.id]?.done) || eps[0]; if (!top) return
  const lv = l => eps.filter(e => e.level === l)
  $('shelves').innerHTML = `<div class="hero" data-id="${esc(top.id)}" style="--c:${color(top)}"><div><p>${half[0] ? `続きから・${left(top)}` : `きょうの1本・${kind(top)}・${left(top)}`}</p><h2>${esc(top.title)}</h2><p class="sum">${esc(top.summary)}</p><button class="solid" data-play="${esc(top.id)}">${icon('play')}<span>再生</span></button></div><a href="#ep-${esc(top.id)}" aria-label="番組の内容">${art(top, false)}</a></div>`
    + shelf('つくった回', '', mine) + shelf('最新ニュース', '気になったら、番組のページから出典を開けます', lv('最新')) + shelf('今日から使う', 'すぐ試せる考え方と手順', lv('活用')) + shelf('基礎をかためる', '一度聴けば、ずっと役に立つ', lv('基礎')) + shelf('ひと息つく雑学', '誰かに話したくなる話', lv('雑学'))
}
function search() {
  const q = $('q').value.trim().toLowerCase()
  if (!q) { $('found').innerHTML = `<div class="tiles">${CATS.map(c => { const l = inCat(c), e = l[c === '最新' ? 1 : 0]; return e ? `<button data-cat="${c}" style="--c:${{ 最新: '#c8321c', ビジネス: '#c85a06', 財務: '#6a3df0', AI: '#2f4bff', 雑学: '#0b7f6c' }[c]}">${c}<small>${l.length}本</small><img src="covers/${esc((l.at(-1).live ? e : l.at(-1)).id)}.jpg" alt=""></button>` : '' }).join('')}</div>`; return }
  const hit = all().filter(e => q.split(/\s+/).every(w => [e.title, e.summary, e.category, e.level, ...e.points].join(' ').toLowerCase().includes(w)))
  $('found').innerHTML = hit.length ? rows(hit) : `<p class="empty">「${esc(q)}」に当てはまる番組はありません。${window.claude ? '「つくる」に入れると、新しい番組にできます。' : ''}</p>`
}
function make() { $('made').innerHTML = mine.length ? `<h2>つくった回</h2>${rows(mine)}` : '' }
function library() {
  const f = e => part(e), g = [['聴きかけ', all().filter(e => f(e) > .02 && f(e) < 1)], ['端末に保存した番組', eps.filter(e => saved.has(e.id))], ['つくった回', mine], ['まだ聴いていない', eps.filter(e => f(e) <= .02)], ['聴き終えた', all().filter(e => f(e) === 1)]]
  $('shelf').innerHTML = g.filter(x => x[1].length).map(([t, l]) => `<h2>${t}</h2>${rows(l)}`).join('')
}
async function episode(e) {
  const el = $('v-ep')
  if (!e) { el.innerHTML = '<p class="empty">この番組は見つかりませんでした。<a href="#home"><u>ホームへ</u></a></p>'; return }
  const done = !!pos[e.id]?.done, b = cache[e.id] || (e.live ? e : null)
  el.style.setProperty('--c', color(e)); el.dataset.id = e.id
  el.innerHTML = `<div class="top">${art(e)}<div><p>${kind(e)}・${left(e)}</p><h1>${esc(e.title)}</h1></div></div>
<div class="acts"><button class="solid" data-play="${esc(e.id)}">${icon('play')}<span>${part(e) > .02 && !done ? '続きから再生' : '再生'}</span></button>${sw && !e.live ? `<button data-do="save" aria-pressed="${saved.has(e.id)}">${icon(saved.has(e.id) ? 'check' : 'save')}${saved.has(e.id) ? '保存済み' : '端末に保存'}</button>` : ''}<button data-do="done" aria-pressed="${done}">${icon('check')}聴き終えた</button>${e.live ? `<button data-do="del">${icon('trash')}消す</button>` : ''}</div>
<div class="about"><p>${esc(e.summary)}</p>${e.points.length ? `<h2>要点</h2><ul>${e.points.map(x => `<li class="pt">${esc(x)}</li>`).join('')}</ul>` : ''}
<div data-ch>${b ? chapters(b) : ''}</div>${e.sources.length ? `<h2>出典</h2><ul class="src">${e.sources.map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a></li>`).join('')}</ul>` : ''}</div>`
  if (!b) { const w = await words(e), at = el.querySelector('[data-ch]'); if (at && el.dataset.id === e.id) at.innerHTML = chapters(w) }
}
const chapters = b => b.chapters.length ? `<h2>章</h2><ol>${b.chapters.map(c => `<li><button data-at="${c.t}"><span>${mmss(c.t)}</span>${esc(c.title)}</button></li>`).join('')}</ol>` : ''

function face() {
  root.style.setProperty('--c', color(cur)); $('bar').hidden = false
  put('title', cur.title); put('chapter', ''); put('kind', kind(cur))
  $('cover').innerHTML = art(cur, false); $('thumb').innerHTML = art(cur, false)
}
function state() {
  const p = paused()
  document.body.classList.toggle('playing', !p)
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = p ? 'paused' : 'playing'
  mark()
  if (p) { keep(); persist(true) }
}
function mark() {   // 再生中の印とボタンの形をそろえる
  const p = paused()
  $$('[data-act=toggle]').forEach(b => { b.setAttribute('aria-label', p ? '再生' : '一時停止'); b.querySelector('use').setAttribute('href', p ? '#i-play' : '#i-pause') })
  $$('[data-play]').forEach(b => { const on = b.dataset.play === cur?.id, run = on && !p; b.closest('[data-id]')?.classList.toggle('on', on && (run || time() > 0)); b.querySelector('use').setAttribute('href', run ? '#i-pause' : '#i-play'); const s = b.querySelector('span'); if (s) s.textContent = run ? '一時停止' : part({ ...find(b.dataset.play) }) > .02 && !pos[b.dataset.play]?.done ? '続きから再生' : '再生' })
  $('voices').hidden = !voice || !cur || cur.live
  $$('[data-voice]').forEach(b => b.setAttribute('aria-pressed', (b.dataset.voice === 'claude') === claude))
}
let kept = 0
function tick() {
  if (!cur) return
  const t = time(), T = total(), f = T ? Math.min(1, t / T) : 0
  if (!$$('.seek input[data-drag]').length) {
    put('t0', mmss(t)); put('t1', '−' + mmss(T - t))
    $$('.seek input').forEach(s => { s.max = Math.ceil(T); s.value = t; s.style.setProperty('--p', f * 100 + '%'); s.setAttribute('aria-valuetext', `${mmss(t)}、全体${mmss(T)}`) })
    $('bar').style.setProperty('--p', f * 100 + '%')
  }
  const c = body?.chapters.filter(x => x.t <= t + .3).pop() || body?.chapters[0]; if (c) put('chapter', c.title)
  let n = -1; body?.lines.forEach((l, i) => { if (l[0] <= t + .15) n = i })
  if (n !== lineNow && !$('now').hidden) {
    const S = $('script'); S.querySelector('[aria-current]')?.removeAttribute('aria-current')
    const el = S.querySelector(`[data-i="${n}"]`), jump = lineNow < 0; lineNow = n
    if (el) { el.setAttribute('aria-current', 'true'); S.scrollTo({ top: el.offsetTop - S.clientHeight * .3, behavior: jump ? 'auto' : 'smooth' }) }
  }
  if (Date.now() - kept > 5000 && !paused()) { kept = Date.now(); keep(); if ('mediaSession' in navigator && !claude && A.duration) try { navigator.mediaSession.setPositionState({ duration: A.duration, playbackRate: A.playbackRate, position: A.currentTime }) } catch {} }
  if (sleepAt && Date.now() > sleepAt) { sleepAt = 0; $('sleep').value = '0'; pause(); say('おやすみタイマーで止めました。') }
}
function script() {
  const T = cur.sec || 1
  $$('.ticks').forEach(x => { x.innerHTML = body.chapters.slice(1).map(c => `<i style="left:${c.t / T * 100}%"></i>`).join('') })
  $('script').innerHTML = body.lines.map(([t, w, s], i) => {
    const c = body.chapters.find(c => c.t === t)
    return `${c ? `<h3>${esc(c.title)}</h3>` : ''}<button data-i="${i}" class="${body.lines[i - 1]?.[1] !== w ? 'new' : ''}"><small>${esc(w)}</small>${esc(s)}</button>`
  }).join('') || '<p class="empty">台本を読み込めませんでした。</p>'
  lineNow = -1
}
function media() {
  if (!('mediaSession' in navigator)) return
  const m = navigator.mediaSession, src = cur.live ? 'icon-512.png' : `covers/${cur.id}.jpg`
  m.metadata = new MediaMetadata({ title: cur.title, artist: 'みみまな', album: cur.category, artwork: [{ src: new URL(src, location.href.split('#')[0]).href, sizes: cur.live ? '512x512' : '640x640', type: cur.live ? 'image/png' : 'image/jpeg' }] })
  const h = { play, pause, seekbackward: () => seek(time() - 15), seekforward: () => seek(time() + 15), previoustrack: () => chapter(-1), nexttrack: () => chapter(1), seekto: d => seek(d.seekTime) }
  for (const k in h) try { m.setActionHandler(k, h[k]) } catch {}
}

// ---- 操作 ----
function rate(v) {
  $('rate').value = String(v).replace(/^0/, ''); $('ratebtn').textContent = v + '倍'
  A.playbackRate = A.defaultPlaybackRate = +v; if (voice) voice.rate = +v; box.set('rate', String(v)); if (claude && v > 1.5) say('Claudeの声は1.5倍までです。')
}
const ACT = { toggle, close, back: () => seek(time() - 15), fwd: () => seek(time() + 15), prev: () => chapter(-1), next: () => chapter(1), rate: () => rate(RATES[(RATES.indexOf(+$('rate').value) + 1) % RATES.length]) }
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return
  const d = b.dataset
  if (d.act) return ACT[d.act]()
  if (d.play) { const ep = find(d.play); return ep === cur ? toggle() : load(ep, true) }
  if (d.i) { seek(body.lines[d.i][0]); if (paused()) play(); return }
  if (d.cat) { cat = d.cat; box.set('cat', cat); location.hash = 'home'; return draw() }
  if (d.voice) {
    const on = d.voice === 'claude'; box.set('voice', d.voice)
    if (on && own) { tts.soundButton($('sound')).catch(() => {}) } else if (own) tts.soundButton(null).catch(() => {})
    return useVoice(on)
  }
  if (d.tab) { $$('[data-tab]').forEach(x => x.setAttribute('aria-pressed', x === b)); $('script').hidden = d.tab !== 'script'; $('queue').hidden = d.tab === 'script'; lineNow = -1; tick(); return draw() }
  const ep = find($('v-ep').dataset.id)
  if (d.at && ep) { if (ep !== cur) { pos[ep.id] = { t: +d.at, done: false, at: Date.now() }; return load(ep, true) } seek(+d.at); return paused() && play() }
  if (d.do === 'done') { pos[ep.id] = { t: 0, done: !pos[ep.id]?.done, at: Date.now() }; persist(true); draw() }
  if (d.do === 'save') { b.lastChild.textContent = '処理しています'; await keepFile(ep); draw() }
  if (d.do === 'del') {
    if (!d.sure) { d.sure = 1; b.lastChild.textContent = 'もう一度押すと消えます'; return }
    mine = mine.filter(x => x !== ep); box.set('mine', mine); cloud?.del(ep.id).catch(() => {})
    if (ep === cur) await load(all()[0])
    location.replace('#library')
  }
})
$$('.seek input').forEach(s => {
  s.oninput = () => { s.dataset.drag = 1; s.style.setProperty('--p', s.value / s.max * 100 + '%'); put('t0', mmss(s.value)) }
  s.onchange = () => { delete s.dataset.drag; seek(+s.value) }
})
$('rate').onchange = e => rate(+e.target.value)
$('auto').onchange = e => box.set('auto', e.target.checked)
$('sleep').onchange = e => { const v = e.target.value; sleepEnd = v === 'end'; sleepAt = +v ? Date.now() + v * 60000 : 0; say(sleepEnd ? 'この回が終わったら止めます。' : sleepAt ? `${v}分後に止めます。` : '') }
$('cats').onclick = e => { const b = e.target.closest('button'); if (b) { cat = b.textContent; box.set('cat', cat); draw(); scrollTo(0, 0) } }
$('q').oninput = search
A.onplay = A.onpause = () => { if (!claude) state() }; A.ontimeupdate = () => { if (!claude) tick() }; A.onended = () => { if (!claude) ended() }
A.onloadedmetadata = () => { if (wantSeek) { A.currentTime = wantSeek; wantSeek = 0 } A.playbackRate = +$('rate').value; tick() }
A.onerror = () => { if (!claude && A.getAttribute('src')) say('音声を読み込めませんでした。通信の状態を確かめて、もう一度押してください。') }
setInterval(() => { if (!paused()) tick() }, 1000)
addEventListener('hashchange', route)
addEventListener('pagehide', () => { keep(); persist(true) })
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('now').hidden) { e.preventDefault(); return close() }   // 読み上げは止めずに画面だけ閉じる
  if (e.target.closest('input:not([type=range]):not([type=checkbox]),select,textarea') || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === ' ' && !e.target.closest('button,a,input')) { e.preventDefault(); toggle() }
  if (e.target.type !== 'range' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) seek(time() + (e.key === 'ArrowLeft' ? -15 : 15))
})

// ---- 端末への保存(ふつうのブラウザで開いたとき) ----
async function keepFile(ep) {
  const c = await caches.open('mimimana-audio'), u = [`audio/${ep.id}.mp3`, `data/${ep.id}.json`, `covers/${ep.id}.jpg`]
  if (saved.has(ep.id)) { await Promise.all(u.map(x => c.delete(x))); saved.delete(ep.id) }
  else try { await c.addAll(u.map(x => new Request(x, { cache: 'reload' }))); saved.add(ep.id) } catch { say('保存できませんでした。通信か、端末の空き容量を確かめてください。') }
  box.set('saved', eps.filter(e => saved.has(e.id)).map(e => [e.id, e.v]))
}

// ---- その場で番組を作る(Claudeの中で開いたとき) ----
const IDEAS = ['今日のビジネスニュース', '今週のAIニュースと使い道', '個人事業主のお金と税の最新情報', '今日話したくなる雑学', '小さな会社の値上げの成功例', '補助金の最新情報と申し込みの流れ']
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
  const show = t => { $('making').hidden = !t; $('making').children[1].textContent = t || ''; $('cancel').hidden = !making; $('making').firstElementChild.hidden = !making }
  show('準備しています')
  try {
    const ep = await Live.make(topic, +$('len').value, { signal: making.signal, onProgress: show })
    making = null; mine = [ep, ...mine]; box.set('mine', mine.slice(0, 40)); cat = 'すべて'
    cloud?.save(ep.id, { kind: 'program', ...ep, at: Date.now() }).catch(() => say('作った番組を同期できませんでした。この端末には残っています。'))
    show(''); $('topic').value = ''; box.set('topic', '')
    // 聴いている途中なら邪魔をしない
    if (paused()) load(ep, true); else { draw(); say(`「${ep.title}」ができました。「つくった回」にあります。`) }
  } catch (e) { const stop = making?.signal.aborted; making = null; show(stop ? '' : e.message) }
}

// ---- Claudeの中で開いたとき ----
async function connect() {
  if (!window.claude?.use) return
  $('navmake').hidden = false
  Live.use('tts').then(async t => {
    if (!t) return
    tts = t
    voice = Live.speaker(t, {
      time: () => claude && tick(), state: () => claude && state(), ended: () => claude && ended(),
      fail: (why, playing) => {
        if (!claude) return
        // 画面を離れた、使える量に達した、などで読めなくなったら、録音の声で同じところから続ける
        if (!cur.live && ['hidden', 'rate_limited', 'unavailable', 'upstream_error', 'not_granted', 'invalid_argument'].includes(why)) {
          useVoice(false, playing && why !== 'not_granted')
          return say(why === 'hidden' ? '画面を離れたので、録音の声で続けます。' : why === 'not_granted' ? 'Claudeの声が許可されていないので、録音の声に切り替えました。' : 'Claudeの声が今は使えないので、録音の声で続けます。')
        }
        const m = { hidden: '画面を離れたので止めました。再生を押すと続きから読みます。', rate_limited: 'Claudeの声の利用が集中しています。少し時間をおいてください。', not_granted: 'Claudeの声が許可されていません。', no_gesture: '再生ボタンを押すと始まります。', busy: 'マイクを使っている間は読み上げられません。' }[why]
        if (m || !['stopped', 'viewer_stopped', 'replaced', 'interrupted', 'time_limit'].includes(why)) say(m || '音声を再生できませんでした。もう一度、再生を押してください。')
      }
    })
    voice.rate = +$('rate').value
    t.onSound?.(s => { soundOn = s.on; if (s.drawn) own = true; if (s.on && waiting) { waiting = false; if (claude) voice.play() } })
    if (t.soundButton) { own = await t.soundButton($('sound')).catch(() => false); if (own && prefer() !== 'claude') t.soundButton(null).catch(() => {}) }
    if (cur?.live) { voice.load(cur, pos[cur.id]?.t || 0); say('') } else if (cur && body && paused() && prefer() === 'claude') useVoice(true, false)
    mark()
  })
  const s = await Live.store(); if (!s) return
  try {
    const got = await s.all(); cloud = s
    for (const r of got) {
      if (r.kind === 'progress') for (const [id, p] of Object.entries(r.pos || {})) { if (!pos[id] || p.at > pos[id].at) pos[id] = { ...p } }
      if (r.kind === 'program' && Array.isArray(r.lines) && !mine.some(m => m.id === r.key)) mine.push({ ...r, id: r.key, live: true, category: 'つくった回', level: r.level === '最新' ? '最新' : '基礎', color: undefined, points: [], sources: (r.sources || []).filter(s => /^https?:/.test(s.url)) })
    }
    mine.sort((a, b) => a.id < b.id ? 1 : -1)
    box.set('mine', mine.slice(0, 40)); box.set('pos', pos); draw()
    if (paused() && cur && time() < 3 && pos[cur.id]?.t > 3 && !pos[cur.id].done) seek(pos[cur.id].t)
  } catch {}
}

// ---- 起動 ----
async function start() {
  rate(+box.get('rate', '1') || 1); $('auto').checked = box.get('auto', true); cat = box.get('cat', 'すべて')
  if (![...CATS, 'すべて'].includes(cat)) cat = 'すべて'
  try {
    const r = await fetch('data/catalog.json', { cache: 'no-cache' }); if (!r.ok) throw 0
    const j = await r.json(), n = e => +(e.id.match(/-(\d+)$/)?.[1] || 0), o = ['AI', '財務', 'ビジネス', '雑学'], news = e => e.level === '最新' ? 1 : 0
    eps = j.episodes.sort((a, b) => news(b) - news(a) || (news(a) ? b.date.localeCompare(a.date) || a.id.localeCompare(b.id) : n(a) - n(b) || o.indexOf(a.category) - o.indexOf(b.category)))
    $('credit').textContent = j.credit
  } catch { $('shelves').innerHTML = '<p class="empty">番組を読み込めませんでした。通信を確かめて、開き直してください。</p>' }
  loaded = !!all().length; route(); if (!loaded) return
  if (sw) { navigator.serviceWorker.register('sw.js').catch(() => {}); saved = new Set(box.get('saved', []).map(x => x[0])) }
  await load(find(box.get('last')) || next() || eps[0])
  route(); connect()
  if (sw) { for (const [id, ver] of box.get('saved', [])) { const e = eps.find(x => x.id === id); if (e && e.v !== ver) { saved.delete(id); await keepFile(e) } } draw() }
}
start()
}
