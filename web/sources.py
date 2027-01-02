"""Package the corresponding media sources and notices without fetching anything."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import tomllib
from zipfile import ZipFile, ZipInfo


def rust_notices(path):
    required = set()
    for lock in ('Cargo.lock', 'web/Cargo.lock'):
        for crate in tomllib.loads(Path(lock).read_text(encoding='utf-8'))['package']:
            if 'source' in crate:
                required.add((crate['name'], crate['version']))
    sections = re.split(r'(?m)(?=^--- \S+ \S+ · )', path.read_text(encoding='utf-8'))[1:]
    selected = []
    for section in sections:
        key = tuple(section.split(None, 3)[1:3])
        if key in required:
            required.remove(key)
            selected.append(section.rstrip())
    if required:
        raise ValueError(f'Missing crate notices: {sorted(required)}')
    return ('\n\n'.join(sorted(selected)) + '\n').encode()


def package(licenses, notices, out):
    assets = json.loads(Path('desktop/assets.json').read_bytes())
    bunny = Path('target/speech/node_modules/mediabunny')
    files = {'README.md': Path('web/NOTICES.md'), 'Cueproof.txt': Path('LICENSE'),
             'samples.md': Path('desktop/examples/README.md'),
             'onnxruntime-web-1.23.2-ThirdPartyNotices.txt': notices}
    for name in ('FFmpeg-LGPL-2.1.txt', 'FFmpeg-LICENSE.md', 'ffmpeg-src.tar.gz',
                 'gigaam-license.txt', 'onnx-asr.txt', 'onnxruntime-LICENSE'):
        files[name] = licenses / name
    for codec in ('ac3', 'dts'):
        for name in (f'mediabunny-{codec}.tgz', f'{codec}-build.md', f'{codec}-license.txt'):
            files[name] = licenses / name
    for file in [bunny / name for name in ('LICENSE', 'package.json', 'README.md')] + list(
            (bunny / 'src').rglob('*')):
        if file.is_file():
            files['mediabunny/' + file.relative_to(bunny).as_posix()] = file
    if 'mediabunny/src/index.ts' not in files:
        raise ValueError('Missing Mediabunny sources')
    out.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(out, 'x') as archive:
        for name, path in sorted(files.items()):
            data = path.read_bytes()
            if name in assets and sha256(data).hexdigest() != assets[name]['sha256']:
                raise ValueError(f'Incorrect source bytes for {name}')
            archive.writestr(ZipInfo(name, (2027, 1, 1, 0, 0, 0)), data)
        archive.writestr(ZipInfo('rust.txt', (2027, 1, 1, 0, 0, 0)),
                         rust_notices(licenses / 'rust.txt'))
    with ZipFile(out) as archive:
        if archive.testzip() is not None:
            raise ValueError('Failed to read the packaged sources')
    print(out.name, out.stat().st_size, sha256(out.read_bytes()).hexdigest())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('licenses', type=Path)
    parser.add_argument('notices', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    package(args.licenses, args.notices, args.output)
