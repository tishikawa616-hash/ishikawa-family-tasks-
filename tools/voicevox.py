#!/usr/bin/env python3
"""VOICEVOX ENGINE を用意して起動する(Linux x86_64)。止めるまで動き続ける。

公式のDockerイメージから本体だけを取り出すので、Docker自体は不要。初回は約2GBを取得する。
すでに Docker がある環境なら、これの代わりに次でもよい:
  docker run --rm -p 50021:50021 voicevox/voicevox_engine:cpu-0.25.2
"""
import hashlib, json, os, pathlib, shutil, subprocess, sys, urllib.request

REPO, TAG = 'voicevox/voicevox_engine', os.environ.get('VOICEVOX_TAG', 'cpu-latest')
HOME = pathlib.Path(os.environ.get('VOICEVOX_HOME', pathlib.Path.home() / '.cache/voicevox'))
RUN = HOME / 'root/opt/voicevox_engine/run'


class DropAuth(urllib.request.HTTPRedirectHandler):  # 転送先の倉庫に認証情報を渡さない
    def redirect_request(self, *a):
        r = super().redirect_request(*a)
        r.headers.pop('Authorization', None)
        return r


def fetch():
    web = urllib.request.build_opener(DropAuth)
    token = json.load(web.open(f'https://auth.docker.io/token?service=registry.docker.io&scope=repository:{REPO}:pull'))['token']
    kinds = ('application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, '
             'application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json')
    get = lambda p: web.open(urllib.request.Request(f'https://registry-1.docker.io/v2/{REPO}/{p}',
                                                    headers={'Authorization': 'Bearer ' + token, 'Accept': kinds}))
    m = json.load(get(f'manifests/{TAG}'))
    if 'manifests' in m:
        m = json.load(get('manifests/' + next(x['digest'] for x in m['manifests'] if x['platform']['architecture'] == 'amd64')))
    layer = max(m['layers'], key=lambda x: x['size'])
    print(f'取得しています({layer["size"] / 1e9:.1f}GB)', flush=True)
    HOME.mkdir(parents=True, exist_ok=True)
    tgz = HOME / 'layer.tgz'
    with get('blobs/' + layer['digest']) as r, open(tgz, 'wb') as f:
        shutil.copyfileobj(r, f, 1 << 22)
    with open(tgz, 'rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != layer['digest'].split(':')[1]:
            sys.exit('取得したファイルが壊れています。もう一度実行してください。')
    (HOME / 'root').mkdir(exist_ok=True)
    subprocess.run(['tar', 'xzf', str(tgz), '-C', str(HOME / 'root'), '--no-same-owner'], check=True)
    tgz.unlink()


if not RUN.exists():
    fetch()
os.chdir(RUN.parent)
os.execv(RUN, [str(RUN), '--host', '127.0.0.1', '--port', '50021', '--cpu_num_threads', str(os.cpu_count() or 4)])
