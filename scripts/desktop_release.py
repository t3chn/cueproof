"""Package on a native host, test an unpacked copy and stage a verified file in a draft."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

from desktop_assets import sha256
from desktop_package import VERSION, package
from test_desktop_download import exercise, native_platform

REPO = 't3chn/cueproof'
OWNER = 't3chn'
TAG = f'desktop-v{VERSION}'
PLATFORMS = ('macos-arm64', 'windows-x64', 'linux-x64', 'linux-arm64')
WORK = Path('target/desktop')
RECEIPT = WORK / 'package-check.json'


def ensure(condition, reason):
    if not condition:
        raise ValueError(reason)


def filename(platform):
    ensure(platform in PLATFORMS, 'Unsupported host')
    return f'Cueproof-{VERSION}-{platform}' + ('.tar.gz' if platform.startswith('linux-') else '.zip')


def build():
    host = native_platform()
    binary = 'cueproof-desktop.exe' if sys.platform == 'win32' else 'cueproof-desktop'
    ensure(not Path('dist').exists(), 'Start from a fresh checkout')
    ensure(not RECEIPT.exists(), 'Existing package verification receipt')
    for script, *args in [('desktop_assets.py', host, '--cache-only', '--fetch'), ('desktop_ui.py',)]:
        subprocess.run([sys.executable, '-B', 'scripts/' + script, *args], check=True)
    package(host, WORK / 'build/release' / binary)
    subprocess.run([sys.executable, '-B', 'scripts/desktop_verify.py', '--platform', host,
                    '--receipt', RECEIPT, '--then', sys.executable, '-B', __file__, 'exercise'], check=True)


def test():
    ensure(os.environ['CUEPROOF_PLATFORM'] == native_platform(), 'Wrong test runner')
    if sys.platform == 'darwin':
        subprocess.run(['codesign', '--verify', '--deep', '--strict',
                        os.environ['CUEPROOF_VERIFIED_APP']], check=True)
    with tempfile.TemporaryDirectory(dir=WORK) as directory:
        exercise(Path(os.environ['CUEPROOF_VERIFIED_EXE']), VERSION, Path(directory))


def inspect(release, draft_id, revision, name, size, digest):
    ensure(release['id'] == draft_id and release['author']['login'] == OWNER,
           'Unexpected draft or author')
    ensure(release['tag_name'] == TAG and release['target_commitish'] == revision and
           release['draft'] is True, 'Expected the unpublished Desktop release for this commit')
    seen = set()
    for asset in release['assets']:
        key = asset['name']
        ensure(key not in seen and key in {filename(p) for p in PLATFORMS}, 'Unexpected asset')
        seen.add(key)
        if key == name:
            ensure(asset['state'] == 'uploaded' and asset['size'] == size and
                   asset['digest'] == 'sha256:' + digest, 'Never overwrite a different package')
    return name in seen


def stage():
    expected = dict(GITHUB_REPOSITORY=REPO, GITHUB_REF='refs/heads/main',
                    GITHUB_EVENT_NAME='workflow_dispatch', GITHUB_ACTOR=OWNER,
                    GITHUB_TRIGGERING_ACTOR=OWNER)
    ensure(all(os.getenv(k) == v for k, v in expected.items()), 'Owner dispatch on main required')
    revision = os.environ['GITHUB_SHA']
    ensure(re.fullmatch(r'[a-f0-9]{40}', revision) and
           subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip() == revision,
           'Wrong checkout')
    draft_id = int(os.environ['DRAFT_ID'])
    ensure(draft_id > 0, 'Invalid draft ID')
    name = filename(native_platform())
    archive = Path('dist') / name
    record, = json.loads(RECEIPT.read_text(encoding='utf8'))
    digest = sha256(archive)
    size = archive.stat().st_size
    ensure(record['name'] == name and record['bytes'] == size and record['sha256'] == digest,
           'Archive changed since native test')

    def present():
        data = subprocess.check_output(['gh', 'api', f'repos/{REPO}/releases/{draft_id}'], timeout=90)
        return inspect(json.loads(data), draft_id, revision, name, size, digest)

    if not present():
        subprocess.run(['gh', 'release', 'upload', TAG, '-R', REPO, str(archive)],
                       check=True, timeout=900)
    ensure(present(), 'Remote upload was not accepted')
    print('Checked draft', name, size, digest)


if __name__ == '__main__':
    actions = {'build': build, 'exercise': test, 'stage': stage}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=actions)
    actions[parser.parse_args().action]()
