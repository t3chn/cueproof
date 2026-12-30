"""Exercise one native Desktop download on a fresh GitHub runner."""
import argparse
import hashlib
import os
from pathlib import Path
import platform
import subprocess
import sys
import tarfile
import tempfile
import tomllib
import zipfile


def native_platform():
    os_name = {'darwin': 'macos', 'win32': 'windows', 'linux': 'linux'}[sys.platform]
    arch = {'amd64': 'x64', 'x86_64': 'x64', 'arm64': 'arm64',
            'aarch64': 'arm64'}[platform.machine().lower()]
    return f'{os_name}-{arch}'


def verified_archive(folder, target, version):
    """A release that replaces both an archive and its sums must still fail."""
    pins = Path(f'desktop/releases/{version}.sha256').read_text(encoding='ascii')
    published = (folder / 'SHA256SUMS').read_text(encoding='ascii')
    if published != pins:
        raise ValueError('Published checksums differ from the reviewed manifest')
    suffix = 'tar.gz' if target.startswith('linux-') else 'zip'
    name = f'Cueproof-{version}-{target}.{suffix}'
    entries = [line.split('  ') for line in pins.splitlines()]
    expected, = [digest for digest, file in entries if file == name]
    archive = folder / name
    with archive.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    if digest != expected:
        raise ValueError(f'SHA-256 mismatch for {name}')
    print(f'Checked {name} {digest}', flush=True)
    return archive


def unpack(archive, dest):
    dest.mkdir(parents=True, exist_ok=False)
    if sys.platform == 'darwin':
        subprocess.run(['ditto', '-x', '-k', archive, dest], check=True)
        app = dest / 'Cueproof.app'
        subprocess.run(['codesign', '--verify', '--strict', '--deep', app], check=True)
        return app / 'Contents/MacOS/Cueproof'
    if sys.platform == 'win32':
        with zipfile.ZipFile(archive) as zipped:
            zipped.extractall(dest)
        return dest / 'Cueproof/Cueproof.exe'
    with tarfile.open(archive, 'r:gz') as tar:
        tar.extractall(dest, filter='data')
    return dest / 'Cueproof/Cueproof'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--checksums-only', action='store_true')
    args = parser.parse_args()
    version = tomllib.loads(Path('desktop/Cargo.toml').read_text(encoding='utf8'))['package']['version']
    archive = verified_archive(args.directory, native_platform(), version)
    if args.checksums_only:
        return
    base = Path(os.environ.get('PRAXIS_SCRATCH', 'target/desktop'))
    base.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='preview-', dir=base) as folder:
        exe = unpack(archive, Path(folder)/'package')
        exercise(exe, version, Path(folder))


def exercise(exe, version, output):
    result = subprocess.run([exe, '--version'], capture_output=True, check=True, timeout=30)
    if result.stdout.strip() != f'Cueproof Desktop {version}'.encode():
        raise ValueError('Unexpected desktop executable version')
    print(result.stdout.decode().strip(), flush=True)
    env = {**os.environ, 'PYTHONUTF8': '1', 'CUEPROOF_QA_DIR': str(output)}
    for test in ('credits.cjs', 'usage.cjs', 'release.cjs', 'walkthrough.cjs'):
        subprocess.run(['node', 'desktop/tests/' + test, exe], env=env,
                       check=True, timeout=300)


if __name__ == '__main__':
    main()
