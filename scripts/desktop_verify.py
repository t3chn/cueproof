"""Extract and inspect the local desktop archives. Never launch foreign executables."""
from pathlib import Path
import argparse
import hashlib
import json
import plistlib
import struct
import sys
import tarfile
import zipfile

sys.dont_write_bytecode = True
from desktop_assets import MANIFEST, PREP_SHA, RUNTIMES, require, sha256
from desktop_package import VERSION

root = Path('dist')
dest = Path('target/desktop/checked')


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


def verify(name, checksum):
    package = root / name
    assert sha256(package) == checksum
    platform = name.removeprefix('Cueproof-'+VERSION+'-').removesuffix('.zip').removesuffix('.tar.gz')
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
    for module in ('connectors.js', 'text-review.js', 'listening.js', 'text-weights.js', 'pickers.js', 'studio.js', 'studio.css'):
        assert (Path('gui')/module).read_bytes() in (resources/'index.html').read_bytes()
    start = (resources if mac else app) / 'START.txt'
    assert sha256(start) == sha256(Path('desktop/START.txt'))
    assert b'/Users/' not in (resources/'licenses/rust.txt').read_bytes()
    assert not any(p.name == '.github-account' for p in app.rglob('*'))
    print(json.dumps(dict(name=name, bytes=package.stat().st_size, sha256=checksum,
                          executable=sha256(exe), files=sum(f.is_file() for f in app.rglob('*')))), flush=True)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run with Python assertions enabled')
    parser = argparse.ArgumentParser()
    parser.add_argument('destination', type=Path, nargs='?', default=dest)
    parser.add_argument('--source', type=Path, default=root)
    args = parser.parse_args()
    root, dest = args.source, args.destination
    entries = (root/'SHA256SUMS').read_text().splitlines()
    assert entries
    for line in entries:
        digest, filename = line.split('  ', 1)
        assert filename == Path(filename).name
        verify(filename, digest)
