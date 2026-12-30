"""Extract and inspect the local desktop archives. Never launch foreign executables."""
from contextlib import nullcontext
from pathlib import Path
import argparse
import hashlib
import json
import os
import plistlib
import struct
import subprocess
import sys
import tarfile
import tempfile
import zipfile

sys.dont_write_bytecode = True
from desktop_assets import MANIFEST, PREP_SHA, RUNTIMES, require, sha256
from desktop_package import VERSION

OUTPUT = Path('dist')
PLATFORMS = tuple(sorted(k[4:-4] for k in MANIFEST if k.startswith('ort-')))
NAMES = {f'Cueproof-{VERSION}-{key}'+('.tar.gz' if key.startswith('linux-') else '.zip'): key
         for key in PLATFORMS}


def verify_ui(resources):
    modules = {
        'index.html': ('connectors.js', 'text-review.js', 'listening.js', 'text-weights.js',
                       'pickers.js', 'usage.js', 'usage.css', 'usage.html', 'native.js',
                       'studio.js', 'studio.css', 'video.js', 'video.html', 'draft-edit.js'),
        'decode.js': ('embedded.js', 'decode.js'),
        'review.js': ('alignment.js', 'subtitles.js', 'review.js'),
    }
    for asset, sources in modules.items():
        compiled = (resources / asset).read_text(encoding='utf8')
        for name in sources:
            if (Path('gui') / name).read_text(encoding='utf8') not in compiled:
                raise ValueError(f'{asset} is missing the current {name}')


def verify_arch(exe, platform):
    b = exe.read_bytes()
    assert b'/Users/' not in b
    assert VERSION.encode() in b
    if platform == 'macos-arm64':
        assert exe.stat().st_mode & 0o100
        assert struct.unpack_from('<II', b) == (0xfeedfacf, 0x100000c)
        with (exe.parents[1] / 'Info.plist').open('rb') as f:
            app = plistlib.load(f)
        assert app['CFBundleExecutable'] == exe.name
        assert app['CFBundleShortVersionString'] == VERSION.split('-')[0]
    elif platform.startswith('linux-'):
        assert b[:6] == b'\x7fELF\x02\x01'
        assert struct.unpack_from('<H', b, 18)[0] == (183 if platform.endswith('arm64') else 62)
        assert exe.stat().st_mode & 0o100
    elif platform == 'windows-x64':
        assert b[:2] == b'MZ'
        pos = struct.unpack_from('<I', b, 60)[0]
        assert b[pos:pos+4] == b'PE\0\0'
        assert struct.unpack_from('<H', b, pos+4)[0] == 0x8664
        assert struct.unpack_from('<H', b, pos+24+68)[0] == 2
    else:
        raise ValueError(platform)


def verify(root, dest, name, checksum):
    package = root / name
    assert sha256(package) == checksum
    platform = NAMES[name]
    mac = platform.startswith('macos-')
    folder = dest / platform
    folder.mkdir(parents=True, exist_ok=False)
    if name.endswith('.zip'):
        with zipfile.ZipFile(package) as z:
            assert len(z.namelist()) == len(set(z.namelist()))
            assert all(not Path(n).is_absolute() and '..' not in Path(n).parts for n in z.namelist())
            if mac:
                entry = z.getinfo('Cueproof.app/Contents/MacOS/Cueproof')
                assert (entry.external_attr >> 16) & 0o100
            z.extractall(folder)
            if mac:
                # Python's zipfile ignores Unix permissions. Match Finder's extraction.
                (folder / entry.filename).chmod((entry.external_attr >> 16) & 0o755)
    else:
        with tarfile.open(package, 'r:gz') as tar:
            tar.extractall(folder, filter='data')
    app = folder / ('Cueproof.app' if mac else 'Cueproof')
    resources = app / ('Contents/Resources' if mac else 'resources')
    exe = app / ('Contents/MacOS/Cueproof' if mac else 'Cueproof.exe' if platform.startswith('windows') else 'Cueproof')
    verify_arch(exe, platform)
    assert 'Desktop '+VERSION in (resources / 'index.html').read_text(encoding='utf8')
    expected = Path('target/desktop/build/release/resources')
    for asset in ('index.html', 'decode.js', 'review.js', 'satellite-ru.wav', 'satellite-en.wav', 'ac3.js', 'dts.js'):
        assert sha256(expected/asset) == sha256(resources/asset), asset
    for path, info in MANIFEST.items():
        if path.endswith('.whl'):
            continue
        base = resources / 'licenses' if path.endswith(('license.txt','.tgz','.tar.gz')) else resources
        assert sha256(base/path) == info['sha256'], path
    library, local = RUNTIMES[platform.split('-')[0]]
    with zipfile.ZipFile(require('ort-'+platform+'.whl', False)) as wheel:
        assert hashlib.sha256(wheel.read('onnxruntime/capi/'+library)).hexdigest() == sha256(resources/local)
    assert sha256(resources/'prep.onnx') == PREP_SHA
    assert (resources/'licenses/rust.txt').stat().st_size > 1000
    assert sha256(resources/'licenses/samples.md') == sha256(Path('desktop/examples/README.md'))
    assert sha256(resources/'licenses/text-models.md') == sha256(Path('desktop/TEXT-MODELS.md'))
    verify_ui(resources)
    start = (resources if mac else app) / 'START.txt'
    assert sha256(start) == sha256(Path('desktop/START.txt'))
    assert b'/Users/' not in (resources/'licenses/rust.txt').read_bytes()
    assert not any(p.name == '.github-account' for p in app.rglob('*'))
    result = dict(name=name, bytes=package.stat().st_size, sha256=checksum,
                  executable=sha256(exe), files=sum(f.is_file() for f in app.rglob('*')))
    return result, app, exe


def run(args):
    root = args.source
    packages = {}
    seen = set()
    for line in (root/'SHA256SUMS').read_text(encoding='utf8').splitlines():
        digest, name = line.split('  ', 1)
        if name not in NAMES or name in seen:
            raise ValueError('Unexpected package in SHA256SUMS')
        seen.add(name)
        if not args.platform or args.platform == NAMES[name]:
            packages[name] = digest
    if not packages:
        raise ValueError('No matching package')
    stage = Path(os.environ.get('PRAXIS_SCRATCH', 'target/desktop'))
    if args.receipt:
        receipt = args.receipt.resolve()
        if 'PRAXIS_SCRATCH' in os.environ and receipt.is_relative_to(stage.resolve()):
            raise ValueError('The receipt must be outside the temporary stage')
        if receipt.exists():
            raise FileExistsError(receipt)
    results = []
    for name, digest in packages.items():
        # Named destinations are caller-owned. Only the private default
        # extraction is removed after its final synchronous reader exits.
        if args.destination is None:
            stage.mkdir(parents=True, exist_ok=True)
            work = tempfile.TemporaryDirectory(prefix='verify-', dir=stage)
        else:
            work = nullcontext(args.destination)
        with work as path:
            result, app, exe = verify(root, Path(path), name, digest)
            if args.then:
                env = dict(os.environ, CUEPROOF_VERIFIED_APP=str(app.resolve()),
                           CUEPROOF_VERIFIED_EXE=str(exe.resolve()), CUEPROOF_PLATFORM=NAMES[name])
                subprocess.run(args.then, env=env, check=True)
        results.append(result)
        print(json.dumps(result), flush=True)
    if args.receipt:
        receipt.parent.mkdir(parents=True, exist_ok=True)
        with receipt.open('x', encoding='utf8') as out:
            json.dump(results, out, indent=2)
            out.write('\n')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run with Python assertions enabled')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path, nargs='?',
                        help='Keep extracted packages in this directory instead of automatic cleanup')
    parser.add_argument('--source', type=Path, default=OUTPUT)
    parser.add_argument('--platform', choices=PLATFORMS)
    parser.add_argument('--receipt', type=Path, help='Write a new verification record after success')
    parser.add_argument('--then', nargs=argparse.REMAINDER, help='Run a synchronous check for each package')
    options = parser.parse_args()
    if options.then == []:
        parser.error('--then requires a command')
    run(options)
