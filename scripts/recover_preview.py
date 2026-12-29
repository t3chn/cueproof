"""Restore a pinned preview without executing any bytes from the release."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tempfile
import zipfile
import zlib

from desktop_assets import MANIFEST, RUNTIMES, require, sha256
from desktop_package import VERSION, pack

REPO = 't3chn/cueproof'
ID = 502356111
NODE = 'RE_kwDOWj9AIc4d8ViP'
TAG = 'desktop-v0.4.0-dev'
SOURCE = '7bbff22b972f0cf95f05aac9206b95ff3f5469ac'
CARRIER = 'preview-0354d86b5868.zip'
HASH = '0354d86b58684eef019dfa6d295e6baf34f43e5ea0df92d759d32b43208fcaed'
SUMS = Path('desktop/releases/0.4.0-dev.sha256')
PIN = '11aa0a929637c23440c24bc8038ea77e29c33416c69cff428a1a66d1a543b9a9'
SIZES = {'macos-arm64': 408668478, 'windows-x64': 407433529,
         'linux-x64': 419424494, 'linux-arm64': 416364826}
PUBLIC = {'small-q5_1.bin', 'v4_ctc.int8.onnx', 'mediabunny-ac3.tgz',
          'mediabunny-dts.tgz', 'ffmpeg-src.tar.gz'}
MODES = ('verify', 'remaining', 'resume')


def check(ok, reason):
    if not ok:
        raise SystemExit(reason)


def names():
    check(VERSION == '0.4.0-dev' and sha256(SUMS) == PIN, 'Wrong version or manifest')
    entries = {name: digest for digest, name in
               (line.split('  ') for line in SUMS.read_text(encoding='ascii').splitlines())}
    result = {}
    for platform in SIZES:
        suffix = '.tar.gz' if platform.startswith('linux') else '.zip'
        name = f'Cueproof-{VERSION}-{platform}' + suffix
        result[platform] = name, entries[name]
    return result


def verified_assets(release):
    expected = {
        'id': ID, 'node_id': NODE, 'tag_name': TAG,
        'target_commitish': SOURCE, 'draft': True, 'prerelease': True,
    }
    check(all(release.get(k) == v for k, v in expected.items()), 'Wrong or published release')
    check(release['author']['login'] == 't3chn', 'Unexpected owner')
    wanted = {'SHA256SUMS': (PIN, SUMS.stat().st_size), CARRIER: (HASH, 14288867)}
    wanted.update({name: (digest, SIZES[key]) for key, (name, digest) in names().items()})
    seen = {}
    for item in release['assets']:
        name = item['name']
        check(name not in seen and name in wanted, 'Unexpected or repeated asset')
        checksum, size = wanted[name]
        check(item['state'] == 'uploaded' and item['size'] == size, 'Asset not ready')
        check(item['digest'] == 'sha256:' + checksum, 'Unexpected remote digest')
        seen[name] = item['id']
    check(seen.get('SHA256SUMS') == 964973001, 'Expected the original manifest')
    check(CARRIER in seen, 'Missing reconstruction input')
    return seen


def status():
    response = subprocess.check_output(['gh', 'api', f'repos/{REPO}/releases/{ID}'], timeout=90)
    return verified_assets(json.loads(response))


def assemble(archive, app, files, platform, fetch):
    resources = app.name + ('/Contents/Resources/' if platform == 'macos-arm64' else '/resources/')
    library, runtime = RUNTIMES[platform.split('-')[0]]
    assets = {resources + ('licenses/' if n.endswith('.tgz') or n.endswith('.tar.gz') else '') + n: n
              for n in PUBLIC}
    assets[resources + runtime] = 'ort-' + platform + '.whl'
    check(35 <= len(files) <= 50 and set(assets) <= files.keys(), 'Unexpected layout')
    for key, (mode, token) in files.items():
        path = PurePosixPath(key)
        check(key.startswith(app.name + '/') and str(path) == key and
              '\\' not in key and ':' not in key and not any(p.startswith('.') for p in path.parts)
              and mode in (0o644, 0o755), 'Unexpected archive path or mode')
        out = app.parent / key
        out.parent.mkdir(parents=True, exist_ok=True)
        with out.open('xb') as dst:
            if key in assets:
                name = assets[key]
                check(token is None and name in MANIFEST, 'Expected pinned upstream bytes')
                original = require(name, fetch)
                if name.endswith('.whl'):
                    with zipfile.ZipFile(original) as wheel, wheel.open('onnxruntime/capi/' + library) as src:
                        shutil.copyfileobj(src, dst)
                else:
                    with original.open('rb') as src:
                        shutil.copyfileobj(src, dst)
            else:
                check(len(token) == 64 and archive.getinfo(token).file_size <= 24 * 1024**2,
                      'Unexpected payload size')
                value = archive.read(token)
                check(hashlib.sha256(value).hexdigest() == token, 'Incorrect payload')
                dst.write(value)
        out.chmod(mode)


def reconstruct(path, incoming, selected, fetch):
    check(sha256(path) == HASH, 'Wrong input bytes')
    print('Input verified', HASH, 'zlib', zlib.ZLIB_RUNTIME_VERSION, flush=True)
    expected = names()
    with zipfile.ZipFile(path) as archive:
        check(archive.getinfo('files.json').file_size < 128 * 1024, 'Unexpected index size')
        index = json.loads(archive.read('files.json'))
        check(set(index) == set(SIZES), 'Wrong platform set')
        for platform in selected:
            name, digest = expected[platform]
            with tempfile.TemporaryDirectory(dir=incoming) as folder:
                app = Path(folder) / ('Cueproof.app' if platform == 'macos-arm64' else 'Cueproof')
                assemble(archive, app, index[platform], platform, fetch)
                out = incoming / name
                pack(app, out, platform.startswith('linux'))
                actual = sha256(out)
                print(name, out.stat().st_size, actual, flush=True)
                check(digest == actual and out.stat().st_size == SIZES[platform], 'Unexpected output')


def run(mode):
    check(mode in MODES and os.environ.get('GITHUB_REPOSITORY') == REPO and
          os.environ.get('GITHUB_REF') == 'refs/heads/main' and
          os.environ.get('GITHUB_ACTOR') == 't3chn' and
          os.environ.get('GITHUB_TRIGGERING_ACTOR') == 't3chn' and
          os.environ.get('GITHUB_EVENT_NAME') == 'workflow_dispatch' and
          os.environ.get('RUNNER_OS') == 'macOS', 'Expected an owner dispatch on main')
    expected = names()
    used = status()
    selected = [key for key, (name, _) in expected.items() if name not in used]
    mac = expected['macos-arm64'][0]
    if mode == 'verify':
        selected = list(expected)
    if mode == 'remaining':
        # Only when the separate Mac transfer is still running.
        check(mac not in used, 'Mac transfer changed state')
        selected.remove('macos-arm64')
    print('Mode', mode, 'platforms', selected, flush=True)
    if not selected:
        return
    with tempfile.TemporaryDirectory() as scratch:
        incoming = Path(scratch)
        path = incoming / CARRIER
        with path.open('xb') as output:
            subprocess.run(['gh', 'api', f'repos/{REPO}/releases/assets/{used[CARRIER]}',
                            '-H', 'Accept: application/octet-stream'],
                           check=True, timeout=180, stdout=output)
        # Dependency requests receive no repository credential.
        key = os.environ.pop('GH_TOKEN')
        reconstruct(path, incoming, selected, True)
        if mode == 'verify':
            print('All four archives match. No assets changed.')
            return
        os.environ['GH_TOKEN'] = key
        for platform in selected:
            name, digest = expected[platform]
            item = incoming / name
            check(sha256(item) == digest and item.stat().st_size == SIZES[platform], 'Wrong output')
            assets = status()
            check(assets[CARRIER] == used[CARRIER], 'Reconstruction input changed')
            check(mode != 'remaining' or mac not in assets, 'Mac transfer changed state')
            if name in assets:
                continue
            subprocess.run(['gh', 'release', 'upload', TAG, '-R', REPO, str(item)],
                           check=True, timeout=600)
            check(name in status(), 'Asset was not accepted')
            print('Verified remote bytes for', name, digest, flush=True)
        result = status()
        check(all(expected[k][0] in result for k in selected), 'Incomplete transfer')
        print('Selected archives verified. The release remains a draft.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=MODES)
    run(parser.parse_args().mode)
