"""Assemble the offline ASR resources from a checksum-pinned input set.

Run from the repository root. Downloads require an explicit --fetch. The desktop
executable never calls this builder and has no download path.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import zipfile

MANIFEST = json.loads(Path('desktop/assets.json').read_text(encoding='utf-8'))
CACHE = Path('target/desktop/downloads')
PREP_SHA = '9cb47584aaa19fcf87d3cb2e6cfe1a089af90f7afedfc01f4b3b90e32d1abae6'
RUNTIMES = {
    'macos': ('libonnxruntime.1.32.0.dylib', 'libonnxruntime.dylib'),
    'linux': ('libonnxruntime.so.1.32.0', 'libonnxruntime.so'),
    'windows': ('onnxruntime.dll', 'onnxruntime.dll'),
}


def sha256(path):
    with path.open('rb') as src:
        return hashlib.file_digest(src, 'sha256').hexdigest()


def require(name, fetch):
    expected = MANIFEST[name]['sha256']
    dst = CACHE / name
    if dst.is_file() and sha256(dst) == expected:
        return dst
    if not fetch:
        raise SystemExit(f'{name} missing or corrupt. Rebuild with --fetch.')
    CACHE.mkdir(parents=True, exist_ok=True)
    tmp = CACHE / (name + '.download')
    subprocess.run(['curl', '-q', '--fail', '--location', '--silent', '--show-error', '--retry', '2',
                    '--proto', '=https', '--proto-redir', '=https', '--max-time', '2400',
                    '--output', str(tmp), MANIFEST[name]['url']], check=True)
    if sha256(tmp) != expected:
        raise ValueError(f'Unexpected SHA-256 for {name}')
    tmp.replace(dst)
    return dst


def assemble(dest, platform, fetch=False):
    os_name = platform.split('-')[0]
    library, local_name = RUNTIMES[os_name]
    wheel = require('ort-' + platform + '.whl', fetch)
    frontend = require('onnx-asr.whl', fetch)
    dest.mkdir(parents=True, exist_ok=True)
    notices = dest / 'licenses'
    notices.mkdir(exist_ok=True)
    for name in MANIFEST:
        if name.endswith('.whl'):
            continue
        folder = notices if name.endswith(('license.txt', '.tgz', '.tar.gz')) else dest
        shutil.copyfile(require(name, fetch), folder / name)
    with tarfile.open(notices / 'mediabunny-ac3.tgz') as archive:
        for source, target in [
            ('licenses/ffmpeg/COPYING.LGPLv2.1', 'FFmpeg-LGPL-2.1.txt'),
            ('licenses/ffmpeg/LICENSE.md', 'FFmpeg-LICENSE.md'),
        ]:
            (notices / target).write_bytes(archive.extractfile('package/' + source).read())
    for codec in ('ac3', 'dts'):
        with tarfile.open(notices / f'mediabunny-{codec}.tgz') as archive:
            (notices / f'{codec}-build.md').write_bytes(archive.extractfile('package/README.md').read())
            (notices / f'{codec}-license.txt').write_bytes(archive.extractfile('package/LICENSE').read())
    with zipfile.ZipFile(wheel) as archive:
        path = 'onnxruntime/capi/' + library
        (dest / local_name).write_bytes(archive.read(path))
        for file in ('LICENSE', 'ThirdPartyNotices.txt', 'Privacy.md'):
            (notices / ('onnxruntime-' + file)).write_bytes(archive.read('onnxruntime/' + file))
    with zipfile.ZipFile(frontend) as archive:
        prep = archive.read('onnx_asr/preprocessors/data/gigaam_v4_conv.onnx')
        if hashlib.sha256(prep).hexdigest() != PREP_SHA:
            raise ValueError('Unexpected audio preprocessor')
        (dest / 'prep.onnx').write_bytes(prep)
        (notices / 'onnx-asr.txt').write_bytes(archive.read('onnx_asr-0.13.0.dist-info/licenses/LICENSE'))
    shutil.copyfile('LICENSE', notices / 'Cueproof.txt')
    shutil.copyfile('target/speech/node_modules/mediabunny/LICENSE', notices / 'mediabunny.txt')
    # Only include the sources actually used for this platform.
    selection = {k:v for k,v in MANIFEST.items() if not k.startswith('ort-') or k == wheel.name}
    (notices / 'sources.json').write_text(json.dumps(selection, indent=2) + '\n', encoding='utf-8')
    (notices / 'sources.txt').write_text(
        'GigaAM v4 CTC INT8 from istupakov/gigaam-v4-onnx, base model ai-sage/GigaAM-v4.\n'
        'Whisper Small Q5_1 from ggerganov/whisper.cpp, base model openai/whisper-small.\n'
        'The audio preprocessor is from onnx-asr 0.13.0. ONNX Runtime 1.32.0 is from PyPI.\n'
        'Mediabunny 1.66.8 is distributed unmodified under MPL 2.0. Source code is available at\n'
        'https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz\n'
        'The browser worker appends Cueproof code to that bundle. See the Cueproof sources\n'
        'in gui/decode.js and scripts/desktop_ui.py for the boundary and build instructions.\n'
        'The standalone ac3.js and dts.js plugins are unmodified @mediabunny/ac3 and\n'
        '@mediabunny/dts 1.66.8 bundles, licensed under MPL 2.0. They include FFmpeg\n'
        'under LGPL 2.1 or later. Both source packages, C bridges, the upstream FFmpeg\n'
        'source (60a2818f76dcd1fee3155b1791304af104a0fc1b), notices, the AC-3 build\n'
        'patch and rebuild commands are in this directory. To replace these plugins,\n'
        'follow ac3-build.md or dts-build.md with the supplied sources, then substitute\n'
        'the corresponding dist/bundles/mediabunny-*.min.js file in the resources directory.\n'
        'On macOS rebuild the app signature after changing resources.\n',
        encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('platform', choices=sorted(k[4:-4] for k in MANIFEST if k.startswith('ort-')))
    parser.add_argument('dest', type=Path, nargs='?')
    parser.add_argument('--cache-only', action='store_true',
                        help='Check the required inputs without copying models to another folder')
    parser.add_argument('--fetch', action='store_true')
    args = parser.parse_args()
    if args.cache_only:
        if args.dest:
            parser.error('Omit the destination with --cache-only')
        for asset in MANIFEST:
            if not asset.startswith('ort-') or asset == f'ort-{args.platform}.whl':
                require(asset, args.fetch)
        print('Verified cached inputs for', args.platform)
    elif args.dest:
        assemble(args.dest, args.platform, args.fetch)
    else:
        parser.error('Choose a destination or --cache-only')
