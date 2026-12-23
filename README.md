# みみまな

作業しながら、耳で学ぶ音声番組。ビジネス・財務・AI・雑学を、二人の対話で数分ずつ聴けます。

- 再生速度、15秒送り、章送り、おやすみタイマー、続けて再生、続きから再生
- 番組ごとのジャケット、歌詞のように流れる台本(押したセリフから再生)、出典つき
- ホーム画面に追加してアプリのように使え、番組を端末に保存すれば電波のない場所でも聴ける
- Claude のページとして開くと、Claudeの声で聴けて、入れたテーマをその場で調べて番組にする機能も使える

## しくみ

| 場所 | 役割 |
|---|---|
| `content/episodes/*.md` | 台本。1ファイルが1本 |
| `content/readings.txt` | 読み間違いを直す辞書 |
| `tools/voicevox.py` | 音声合成エンジン(VOICEVOX)の用意と起動 |
| `tools/build.py` | 台本から音声と番組データを作る |
| `tools/covers.mjs` | ジャケット画像とアイコンを作る |
| `public/` | 公開される中身(ビルド不要の静的サイト) |

`public/` をそのまま配信します。Vercel の設定は `vercel.json` にあります。

## 番組を増やす

```bash
python3 tools/voicevox.py            # 別の端末で起動したままにする(初回は約2GB取得)
python3 tools/build.py --kana --only fin-04   # 読みの点検
python3 tools/build.py               # 変わった回だけ音声を作る
node tools/covers.mjs                # まだ無いジャケットを作る
python3 -m http.server -d public     # http://localhost:8000 で確認
```

台本の書き方は `CLAUDE.md` にあります。Claude Code に「〇〇の回を作って」と頼めば、調べるところから音声までできます。

## クレジット

音声: VOICEVOX:雀松朱司 / VOICEVOX:春日部つむぎ
