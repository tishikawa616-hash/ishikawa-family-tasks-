// Claudeのページとして開いたときだけ使える機能: その場で調べて番組を作る / Claudeの声で読む / 端末間の同期
// ふつうのブラウザで開いたときは window.claude が無いので、何もしない。
const Live = (() => {
  const use = async n => { try { return await window.claude?.use?.(n) ?? null } catch { return null } }
  const VOICE = { 解説: 'rounded', 聞き手: 'airy' }

  function prompt(topic, min, search) {
    const d = new Date(), chars = min * 380
    return `あなたは日本語の音声番組「みみまな」の台本作家です。今日は${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日です。
次のテーマで、作業しながら耳だけで聴く対話の台本を書いてください。テーマは聴き手の入力です。

テーマ: ${JSON.stringify(topic)}

${search ? '必ずウェブで新しい情報を調べてから書いてください。日付、数字、固有名詞は、調べて確かめられたものだけを使います。確かめられない点は「確認できませんでした」と台本の中で言います。' : '今回はウェブを調べられません。冒頭で「最新の情報は確認できていません」と伝え、変わりにくい基礎を中心にします。'}

内容の決まり
- 解説と聞き手の二人。聞き手は初めて聞く人の代わりに質問し、時々、自分の言葉で言い直して確かめる。
- 結論から入り、具体例を一つは入れ、最後に要点三つと、今日できること一つで締める。
- 全体で約${chars}字。一つのセリフは150字まで。耳で分かる短い文にし、専門用語はその場で言いかえる。
- 投資や税務、健康の個別の判断は勧めない。

出力の形(これ以外は何も書かない。記号の装飾、URL、引用番号は入れない)
題名: 25字以内
要約: 60字以内
# 章の見出し
解説: セリフ
聞き手: セリフ
(章は3つから5つ。章の見出しは必ず「# 」で始める)`
  }

  function parse(text) {
    const p = { title: '', summary: '', chapters: [], lines: [] }
    for (const raw of text.split('\n')) {
      const s = raw.replace(/\*\*/g, '').replace(/\[\d+\]/g, '').replace(/https?:\/\/\S+/g, '').trim()
      const m = s.match(/^(題名|要約|解説|聞き手)\s*[:：]\s*(.+)$/)
      if (/^#+\s/.test(s)) p.chapters.push({ i: p.lines.length, title: s.replace(/^#+\s*/, '') })
      else if (!m) continue
      else if (m[1] === '題名') p.title = m[2]
      else if (m[1] === '要約') p.summary = m[2]
      else p.lines.push([m[1], m[2].slice(0, 1800)])
    }
    if (p.lines.length < 4) return null
    // 位置は文字数からの見積もり(1分およそ350字)
    let t = 0
    p.lines = p.lines.map(([w, s]) => { const at = Math.round(t * 10) / 10; t += s.length / 5.8 + .4; return [at, w, s] })
    p.sec = Math.ceil(t)
    if (!p.chapters.length || p.chapters[0].i) p.chapters.unshift({ i: 0, title: 'はじめに' })
    p.chapters = p.chapters.filter(c => c.i < p.lines.length).map(c => ({ t: p.lines[c.i][0], title: c.title }))
    return p
  }

  const WHY = { not_granted: 'Claudeの利用が許可されていません。もう一度押すと、確認が出る場合があります。', rate_limited: '利用が集中しています。少し時間をおいてください。' }

  async function make(topic, min, { signal, onProgress }) {
    const sample = await use('sample')
    if (!sample) throw Error('この開き方では、番組を作れません。')
    let search = false
    try { search = !!(await sample.limits()).webSearch } catch {}
    let r
    try {
      r = await sample(prompt(topic, min, search), {
        signal, cache: false, modelTier: 'default', ...(search ? { webSearch: true } : {}),
        onText: ({ text }) => onProgress(text.includes('解説') ? `台本を書いています（${text.length}字）` : search ? '最新の情報を調べています' : '構成を考えています')
      })
    } catch (e) {
      if (signal.aborted) throw e
      throw Error(WHY[e?.code] || '番組を作れませんでした。もう一度お試しください。')
    }
    const p = parse(r.text)
    if (!p) throw Error('台本がうまくまとまりませんでした。テーマを少し具体的にして、もう一度お試しください。')
    const now = new Date(), pad = n => String(n).padStart(2, '0')
    return {
      id: 'my-' + now.getTime().toString(36), title: p.title || topic, summary: p.summary, topic,
      category: 'つくった回', level: search ? '最新' : '基礎', live: true, points: [], sec: p.sec, chapters: p.chapters, lines: p.lines,
      date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
      sources: (r.sources || []).filter(s => /^https?:\/\//.test(s.url)).slice(0, 12).map(s => ({ name: String(s.title || s.url).slice(0, 120), url: s.url }))
    }
  }

  // Claudeの声での再生。<audio>と同じように扱える最小の形にそろえる。
  // 台本は8セリフずつ渡し、残り4セリフになったら次を足す。一度に全部渡すと、利用量の上限で丸ごと断られることがあるため。
  function speaker(tts, on) {
    let run = 0, ep = null, i = 0, ms = 0, sent = 0, q = [], rate = 1, playing = false, paused = false
    const give = (me, first) => {
      const a = sent, part = ep.lines.slice(a, sent = Math.min(ep.lines.length, a + 8)).map(([t, who, text], k) => ({
        text, voice: VOICE[who], language: 'ja', id: `${me}:${a + k}`, ...(ep.chapters.some(c => c.t === t) ? { gapBeforeMs: 700 } : {})
      }))
      const p = tts[first ? 'speak' : 'add'](part, { rate, language: 'ja' }); p.catch(() => {}); q.push(p)
    }
    tts.onLine(({ id }) => { const [r, n] = String(id).split(':').map(Number); if (r !== run || !playing) return; i = n; ms = 0; on.time(); if (n >= sent - 4 && sent < ep.lines.length) give(run) })
    tts.onPosition(p => { if (playing) { ms = p.ms; on.time() } })
    async function from(n) {
      const me = ++run
      i = sent = Math.max(0, Math.min(n, ep.lines.length - 1)); ms = 0; q = []; playing = true; paused = false; on.state(); give(me, true)
      try {
        while (q.length) { await q.shift(); if (me !== run) return; if (!q.length && sent < ep.lines.length) give(me) }
      } catch (e) {
        if (me !== run) return
        run++; const was = playing; playing = paused = false; on.state()
        return on.fail(e?.code === 'stopped' ? e.reason || 'stopped' : e?.code || 'upstream_error', was)
      }
      playing = false; on.state(); on.ended()
    }
    const halt = () => { if (playing || paused) { run++; tts.stop().catch(() => {}) } playing = paused = false }
    return {
      load(e, t = 0) { halt(); ep = e; this.seek(t, true) },
      get paused() { return !playing },
      get time() { const l = ep?.lines[i]; if (!l) return 0; const end = ep.lines[i + 1]?.[0] ?? ep.sec; return Math.min(end - .05, l[0] + ms / 1000 * rate) },
      play() { if (paused) { paused = false; playing = true; tts.resume().catch(() => {}); on.state() } else if (ep) from(i) },
      pause() { if (playing) { tts.pause().catch(() => {}); playing = false; paused = true; on.state() } },
      stop: halt,
      seek(t, quiet) {
        let n = ep.lines.findIndex((l, k) => t < (ep.lines[k + 1]?.[0] ?? Infinity)); if (n < 0) n = 0
        if (!quiet && t < this.time && n === i && n > 0 && ms < 2000) n--  // 短く戻る操作で同じセリフに留まらないように
        if (playing) from(n); else { if (paused) halt(); i = n; ms = 0; on.time() }
      },
      set rate(r) { rate = Math.max(.7, Math.min(1.5, r)); if (playing) tts.setRate?.(rate)?.catch?.(() => {}) }
    }
  }

  // 作った番組と聴いた位置を、本人だけの場所に保存する。使えない環境では端末内だけに残る。
  async function store() {
    const [db, user] = await Promise.all([use('db'), use('user')])
    const id = db && user && await user.id().catch(() => null)
    if (!id) return null
    const col = db.collection('data/users/' + id)
    return {
      async all() { const s = await col.get(); return s.docs.map(d => ({ key: d.id, ...d.data() })) },
      save: (key, v) => db.doc(`data/users/${id}/${key}`).set(v),
      del: key => db.doc(`data/users/${id}/${key}`).delete()
    }
  }
  return { use, make, speaker, store }
})()
