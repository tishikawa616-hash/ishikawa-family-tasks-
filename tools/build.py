#!/usr/bin/env python3
"""台本(content/episodes/*.md)から、音声(public/audio)と番組データ(public/data)を作る。

  python3 tools/build.py            変更のあった回だけ作る
  python3 tools/build.py --kana     合成せず、全セリフの読みを表示して点検する
  python3 tools/build.py --only ID  その回だけ対象にする

必要なもの: ffmpeg と、起動済みの VOICEVOX ENGINE(tools/voicevox.py)。外部ライブラリは不要。
"""
import argparse, array, concurrent.futures as cf, hashlib, json, math, os, pathlib, re
import subprocess, sys, urllib.parse, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, AUDIO, DATA = ROOT / 'content/episodes', ROOT / 'public/audio', ROOT / 'public/data'
ENGINE = os.environ.get('VOICEVOX_URL', 'http://127.0.0.1:50021')
RATE = 24000
VOICES = {  # 表示名: (スタイルID, 話速, 抑揚, クレジット)
    '解説': (52, 1.0, 1.1, 'VOICEVOX:雀松朱司'),
    '聞き手': (8, 1.0, 1.0, 'VOICEVOX:春日部つむぎ'),
}
LOUD = 'volume=6.5dB,alimiter=limit=0.84:attack=2:release=60:level=false'  # 作業音の中でも聴こえる音量(約-17LUFS)
GAP_LINE, GAP_ASK, GAP_CHAPTER = 0.3, 0.18, 0.55  # セリフの後、質問の後、章の前
PAUSE = re.compile(r'[、。？！?!…]+[」』）]*')
VERSION = '2'  # 音の作り方を変えたら上げる(全話が作り直しになる)
ONE = ('id', 'title', 'category', 'level', 'date', 'summary')
COLOR = {'ビジネス': '#ff7a1a', '財務': '#e23b5a', 'AI': '#3d5afe', '雑学': '#00a38d'}  # ジャケットの地の色(台本の color: で変えられる)
CATEGORIES, LEVELS = ('ビジネス', '財務', 'AI', '雑学'), ('最新', '基礎', '活用', '雑学')


def parse(path):
    ep = {'points': [], 'sources': [], 'chapters': [], 'lines': []}
    for n, raw in enumerate(path.read_text('utf-8').splitlines(), 1):
        s = raw.strip()
        if not s:
            continue
        if s.startswith('# '):
            ep['chapters'].append({'title': s[2:], 'line': len(ep['lines'])})
            continue
        key, sep, val = s.partition(': ')
        if not sep:
            sys.exit(f'{path.name}:{n} 書式が読めません: {s[:30]}')
        if key in VOICES and ep['chapters']:
            ep['lines'].append((key, val))
        elif key in ONE or key == 'color':
            ep[key] = val
        elif key == 'point':
            ep['points'].append(val)
        elif key == 'source':
            name, _, url = val.rpartition(' | ')
            if not url.startswith('https://'):
                sys.exit(f'{path.name}:{n} 出典は「名前 | https://…」で書いてください')
            ep['sources'].append({'name': name, 'url': url})
        else:
            sys.exit(f'{path.name}:{n} 書式が読めません: {s[:30]}')
    missing = [k for k in ONE if not ep.get(k)]
    if missing or not ep['lines']:
        sys.exit(f'{path.name} 不足: {missing or "セリフ"}')
    if ep['id'] != path.stem or ep['category'] not in CATEGORIES or ep['level'] not in LEVELS:
        sys.exit(f'{path.name} id・category・level を確認してください')
    if not re.fullmatch(r'#[0-9a-f]{6}', ep.setdefault('color', COLOR[ep['category']])):
        sys.exit(f'{path.name} color は #rrggbb で書いてください')
    if ep['level'] == '最新' and not ep['sources']:
        sys.exit(f'{path.name} 最新の回には source が必要です')
    return ep


def readings():
    rows = (ROOT / 'content/readings.txt').read_text('utf-8').splitlines()
    pairs = [r.split('=', 1) for r in rows if '=' in r and not r.startswith('#')]
    return sorted(pairs, key=lambda p: -len(p[0]))


def spoken(text, table):
    text = re.sub(r'(?<=\d),(?=\d{3})', '', text)
    for a, b in table:
        text = text.replace(a, b)
    return text


def post(path, body=None, **q):
    req = urllib.request.Request(f'{ENGINE}{path}?{urllib.parse.urlencode(q)}',
                                 data=json.dumps(body).encode() if body else b'',
                                 headers={'Content-Type': 'application/json'})
    return urllib.request.urlopen(req, timeout=300).read()


def query(who, text):
    style, speed, tone, _ = VOICES[who]
    q = json.loads(post('/audio_query', text=text, speaker=style))
    q.update(speedScale=speed, intonationScale=tone, prePhonemeLength=0.05, postPhonemeLength=0.08,
             outputSamplingRate=RATE, outputStereo=False)
    breathe(text, q['accent_phrases'])
    return style, q


def breathe(text, phrases):
    """間を整える。そのままだと読点でも句点と同じだけ止まり、ぶつ切りに聞こえるため、読点は短く、句点は長くする。"""
    marks = [m.group() for m in PAUSE.finditer(text) if m.end() < len(text)]
    rests = [p['pause_mora'] for p in phrases if p.get('pause_mora')]
    for i, r in enumerate(rests):
        comma = marks[i].startswith('、') if len(marks) == len(rests) else True
        n = r['vowel_length']
        r['vowel_length'] = min(0.2, max(0.09, n * 0.45)) if comma else min(0.5, max(0.36, n * 1.15))


def voice(line):
    style, q = query(*line)
    pcm = array.array('h', post('/synthesis', q, speaker=style)[44:])
    loud = [x * x for x in pcm if abs(x) > 300]  # 無音を除いた音量で、二人の声の大きさをそろえる
    gain = min(3300 / math.sqrt(sum(loud) / len(loud)), 30000 / max(1, max(map(abs, pcm)))) if loud else 1
    return array.array('h', (int(x * gain) for x in pcm))


def chime(notes, sec=0.9, vol=2600):
    out = array.array('h', bytes(2 * int(RATE * sec)))
    for k, f in enumerate(notes):
        for i in range(int(k * 0.13 * RATE), len(out)):
            t = i / RATE - k * 0.13
            v = vol * min(1, t * 200) * math.exp(-5 * t) * (math.sin(2 * math.pi * f * t) + 0.25 * math.sin(4 * math.pi * f * t))
            out[i] = max(-32000, min(32000, out[i] + int(v)))
    return out


def build(ep, table, pool):
    pcm, out, starts = array.array('h'), [], {c['line']: c for c in ep['chapters']}
    hush = lambda s: array.array('h', bytes(2 * int(RATE * s)))
    pcm += chime([523.25, 659.25, 783.99, 1046.5], 1.5)
    for i, wav in enumerate(pool.map(voice, [(w, spoken(t, table)) for w, t in ep['lines']])):
        if i in starts and i:
            pcm += hush(GAP_CHAPTER) + chime([659.25, 783.99], 0.8, 1700)
        t = round(len(pcm) / RATE, 2)
        if i in starts:
            starts[i]['t'] = t
        out.append([t, ep['lines'][i][0], ep['lines'][i][1]])
        pcm += wav + hush(GAP_ASK if ep['lines'][i][1].endswith('？') else GAP_LINE)
    pcm += chime([783.99, 659.25, 523.25], 1.6)
    if sys.byteorder == 'big':
        pcm.byteswap()
    tmp = AUDIO / f'{ep["id"]}.tmp.mp3'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(RATE), '-ac', '1', '-i', '-',
                    '-af', LOUD, '-b:a', '64k', '-metadata', f'title={ep["title"]}', '-metadata', 'artist=みみまな',
                    '-metadata', 'comment=' + ' / '.join(v[3] for v in VOICES.values()), str(tmp)],
                   input=pcm.tobytes(), check=True)
    tmp.replace(AUDIO / f'{ep["id"]}.mp3')
    return round(len(pcm) / RATE, 1), out


def dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':')) + '\n', 'utf-8')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--kana', action='store_true')
    ap.add_argument('--only')
    a = ap.parse_args()
    table, eps = readings(), [parse(p) for p in sorted(SRC.glob('*.md'))]
    AUDIO.mkdir(parents=True, exist_ok=True), DATA.mkdir(parents=True, exist_ok=True)
    pool = cf.ThreadPoolExecutor(4)
    if a.kana:
        for ep in eps:
            if a.only in (None, ep['id']):
                print('##', ep['id'])
                said = pool.map(lambda l: query(l[0], spoken(l[1], table))[1]['kana'], ep['lines'])
                for (_, t), k in zip(ep['lines'], said):
                    print(t, '\n   ', re.sub(r"['_/]", '', k))
        return
    catalog = []
    for ep in eps:
        key = hashlib.sha256(json.dumps([VERSION, VOICES, ep['chapters'], [(w, spoken(t, table)) for w, t in ep['lines']]],
                                        ensure_ascii=False).encode()).hexdigest()[:12]
        meta, mp3 = DATA / f'{ep["id"]}.json', AUDIO / f'{ep["id"]}.mp3'
        old = json.loads(meta.read_text('utf-8')) if meta.exists() and mp3.exists() else {}
        if old.get('key') == key or (old and a.only not in (None, ep['id'])):
            sec, chapters = old['sec'], old['chapters']
        else:
            sec, lines = build(ep, table, pool)
            chapters = [{'t': c['t'], 'title': c['title']} for c in ep['chapters']]
            dump(meta, {'key': key, 'sec': sec, 'chapters': chapters, 'lines': lines})
            print(f'{ep["id"]}  {sec / 60:.1f}分', flush=True)
        catalog.append({k: ep[k] for k in ONE} | {'color': ep['color'], 'points': ep['points'], 'sources': ep['sources'], 'sec': sec, 'v': key})
    ids = {e['id'] for e in catalog}
    for f in [*AUDIO.glob('*.mp3'), *DATA.glob('*.json')]:
        if f.stem not in ids and f.name != 'catalog.json':
            f.unlink()
    dump(DATA / 'catalog.json', {'credit': ' / '.join(v[3] for v in VOICES.values()), 'episodes': catalog})
    print(f'全{len(catalog)}本 {sum(e["sec"] for e in catalog) / 60:.0f}分')


if __name__ == '__main__':
    main()
