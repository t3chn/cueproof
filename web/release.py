"""Rebuild the pinned public beta on Linux and stage only verified bytes in its draft."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

sys.path.insert(0, str(Path('scripts').resolve()))
from desktop_assets import require, sha256 as digest
from test_desktop_download import unpack, verified_archive
from sources import package

OWNER = 't3chn'
REPO = OWNER + '/cueproof'
BASE = f'https://github.com/{REPO}/releases/download/'
BETA = json.loads(Path('web/release.json').read_bytes())
TAG = 'web-v' + BETA['version']
PINS = Path('web/releases', BETA['version'] + '.sha256')
DEP = Path('target/web-deps')
UI = DEP / 'reference/Cueproof/resources'
ORT = DEP / 'onnxruntime-web-1.23.2.tgz'
NOTICES = DEP / 'onnxruntime-web-1.23.2-ThirdPartyNotices.txt'
MODULES = Path('target/wasm32-unknown-unknown/release')
OUT = Path('target/web-release')


def ensure(ok, message):
    if not ok:
        raise ValueError(message)


def run(*args):
    subprocess.run(args, check=True)


def fetch(url, dest):
    print('Download', dest.name, flush=True)
    run('curl', '-q', '--fail', '--silent', '--show-error', '--location',
        '--proto', '=https', '--proto-redir', '=https', '--connect-timeout', '20',
        '--max-time', '360', '--retry', '2', '--output', dest, url)


def prepare():
    ensure(sys.platform == 'linux', 'Use a clean Linux builder')
    DEP.mkdir(parents=True, exist_ok=False)
    for name in ('SHA256SUMS', 'Cueproof-0.4.2-linux-x64.tar.gz'):
        fetch(BASE + 'desktop-v0.4.2/' + name, DEP / name)
    archive = verified_archive(DEP, 'linux-x64', '0.4.2')
    unpack(archive, DEP / 'reference')
    cache = Path('target/desktop/downloads')
    cache.mkdir(parents=True, exist_ok=True)
    for source in (UI / 'licenses/mediabunny-ac3.tgz', UI / 'licenses/mediabunny-dts.tgz',
                   UI / 'v4_ctc_vocab.txt', UI / 'v4_ctc_e2e_vocab.txt'):
        with (cache / source.name).open('xb') as dest, source.open('rb') as src:
            shutil.copyfileobj(src, dest)
        require(source.name, False)
    fetch('https://registry.npmjs.org/onnxruntime-web/-/' + ORT.name, ORT)
    fetch('https://raw.githubusercontent.com/microsoft/onnxruntime/v1.23.2/ThirdPartyNotices.txt', NOTICES)
    fetch(BASE + 'v0.3.1/Cueproof.html', DEP / 'text-031.html')
    run(sys.executable, '-B', 'web/text_module.py', DEP / 'text-031.html', MODULES / 'cueproof.wasm')


def pinned():
    sums = PINS.read_bytes()
    files = {}
    for line in sums.decode('ascii').splitlines():
        value, name = line.split('  ')
        ensure(name not in files and re.fullmatch('[a-f0-9]{64}', value), 'Invalid pin')
        files[name] = value
    ensure(set(files) == {'Cueproof-Web.html', 'Cueproof-Duel.html', 'Cueproof-Web-sources.zip'}
           and files[BETA['file']] == BETA['sha256'], 'Inconsistent release manifest')
    files['SHA256SUMS'] = sha256(sums).hexdigest()
    return files


def verified():
    result = {}
    for name, value in pinned().items():
        path = OUT / name
        ensure(path.is_file() and not path.is_symlink() and digest(path) == value, 'Wrong bytes in ' + name)
        result[name] = (path.stat().st_size, 'sha256:' + value)
        print(name, *result[name], flush=True)
    ensure(result[BETA['file']][0] == BETA['bytes'], 'Wrong HTML size')
    return result


def build():
    for name, expected in BETA['modules'].items():
        source = (MODULES if name.startswith('cueproof') else Path('target/web-kernels')) / name
        ensure(digest(source) == expected, f'Unexpected module {name}')
    OUT.mkdir(parents=True, exist_ok=False)
    package(UI / 'licenses', NOTICES, OUT / 'Cueproof-Web-sources.zip')
    run(sys.executable, '-B', 'web/package.py', '--assets', UI, '--runtime', ORT,
        '--output', OUT / BETA['file'])
    run(sys.executable, '-B', 'landing/build.py', '--output', OUT / 'Cueproof-Duel.html')
    shutil.copyfile(PINS, OUT / 'SHA256SUMS')
    verified()


def inspect(release, draft, revision, expected):
    ensure(release['id'] == draft and release['author']['login'] == OWNER
           and release['tag_name'] == TAG and release['target_commitish'] == revision
           and release['draft'] is True and release['prerelease'] is True,
           'Wrong owner, draft, beta version, or target revision')
    seen = set()
    for asset in release['assets']:
        name = asset['name']
        ensure(name in expected and name not in seen and asset['state'] == 'uploaded'
               and (asset['size'], asset['digest']) == expected[name],
               'Unexpected or mismatched asset in draft')
        seen.add(name)
    return seen


def stage():
    env = dict(GITHUB_REPOSITORY=REPO, GITHUB_EVENT_NAME='workflow_dispatch',
               GITHUB_REF='refs/heads/main', GITHUB_ACTOR=OWNER, GITHUB_TRIGGERING_ACTOR=OWNER)
    ensure(all(os.getenv(k) == v for k, v in env.items()), 'Owner dispatch on main required')
    revision = os.environ['GITHUB_SHA']
    ensure(re.fullmatch('[a-f0-9]{40}', revision) and
           subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip() == revision,
           'Wrong checkout')
    draft = int(os.environ['DRAFT_ID'])
    ensure(draft > 0, 'Invalid draft ID')
    expected = verified()

    def present():
        data = subprocess.check_output(['gh', 'api', f'repos/{REPO}/releases/{draft}'], timeout=90)
        return inspect(json.loads(data), draft, revision, expected)

    for name in expected:
        if name not in present():
            subprocess.run(['gh', 'release', 'upload', TAG, '-R', REPO, OUT / name],
                           check=True, timeout=900)
    ensure(present() == set(expected), 'Incomplete draft')
    print('Verified all four files in the unpublished beta draft', draft)


if __name__ == '__main__':
    actions = {'prepare': prepare, 'build': build, 'verify': verified, 'stage': stage}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=actions)
    actions[parser.parse_args().action]()
