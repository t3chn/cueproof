"""Package one prebuilt desktop executable without fetching dependencies."""
import argparse
import gzip
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tarfile
import tempfile
import tomllib
import zipfile

from desktop_assets import MANIFEST, assemble, sha256

OUTPUT = Path('dist')
WORK = Path('target/desktop')
VERSION = tomllib.loads(Path('desktop/Cargo.toml').read_text())['package']['version']


def rust_notices(dest):
    packages = {}
    for manifest in ['Cargo.toml', 'desktop/Cargo.toml']:
        env = os.environ.copy()
        # A separate cache can be specified for the desktop build.
        if manifest.startswith('desktop/') and env.get('DESKTOP_CARGO_HOME'):
            env['CARGO_HOME'] = env['DESKTOP_CARGO_HOME']
        data = subprocess.check_output(
            ['cargo', 'metadata', '--offline', '--locked', '--format-version', '1',
             '--manifest-path', manifest], env=env)
        for dep in json.loads(data)['packages']:
            if dep['source']:
                packages[(dep['name'], dep['version'])] = dep
    with (dest / 'rust.txt').open('w', encoding='utf-8', newline='\n') as out:
        print('Locked dependencies, including build tools and platform variants.', file=out)
        for (name, version), dep in sorted(packages.items()):
            print(f'\n--- {name} {version} · {dep["license"]} ---', file=out)
            print(f'https://crates.io/crates/{name}/{version}', file=out)
            root = Path(dep['manifest_path']).parent
            for path in sorted(root.iterdir()):
                if path.name.lower().startswith(('license', 'copying', 'unlicense', 'notice')):
                    files = [path] if path.is_file() else sorted(path.rglob('*'))
                    for file in files:
                        if file.is_file():
                            print(file.read_text(encoding='utf-8'), file=out)
            if name == 'whisper-rs-sys':
                shutil.copyfile(root / 'whisper.cpp/LICENSE', dest / 'whisper.cpp.txt')
    if not (dest / 'whisper.cpp.txt').is_file():
        raise ValueError('Missing whisper.cpp notice')
    shutil.copyfile('desktop/examples/README.md', dest / 'samples.md')
    shutil.copyfile('desktop/TEXT-MODELS.md', dest / 'text-models.md')


def bundle(root, platform, binary):
    mac = platform.startswith('macos-')
    win = platform.startswith('windows-')
    app = root / ('Cueproof.app' if mac else 'Cueproof')
    assets = app / ('Contents/Resources' if mac else 'resources')
    exe = app / ('Contents/MacOS/Cueproof' if mac else 'Cueproof.exe' if win else 'Cueproof')
    exe.parent.mkdir(parents=True)
    shutil.copyfile(binary, exe)
    exe.chmod(0o755)
    assemble(assets, platform)
    rust_notices(assets / 'licenses')
    subprocess.run([sys.executable, 'scripts/desktop_ui.py', str(assets)], check=True)
    shutil.copyfile('desktop/START.txt', (assets if mac else app) / 'START.txt')
    if mac:
        shutil.copyfile(WORK / 'Cueproof.icns', assets / 'Cueproof.icns')
        info = {
            'CFBundleName': 'Cueproof', 'CFBundleDisplayName': 'Cueproof',
            'CFBundlePackageType': 'APPL', 'CFBundleExecutable': 'Cueproof',
            'CFBundleIdentifier': 'io.github.t3chn.cueproof', 'CFBundleIconFile': 'Cueproof.icns',
            'CFBundleVersion': VERSION.split('-')[0], 'CFBundleShortVersionString': VERSION.split('-')[0],
            'LSMinimumSystemVersion': '14.0', 'LSUIElement': True,
            'NSHighResolutionCapable': True,
        }
        (app / 'Contents/Info.plist').write_bytes(plistlib.dumps(info))
        subprocess.run(['codesign', '--force', '--sign', '-', '--timestamp=none', app], check=True)
        subprocess.run(['codesign', '--verify', '--deep', '--strict', app], check=True)
    else:
        shutil.copyfile('desktop/mark.svg', assets / 'Cueproof.svg')
    return app


def pack(app, output, linux):
    files = sorted(x for x in app.rglob('*') if x.is_file())
    if linux:
        with output.open('wb') as raw, gzip.GzipFile(filename='', mode='wb', fileobj=raw,
                                                      mtime=0, compresslevel=1) as stream:
            with tarfile.open(fileobj=stream, mode='w|') as archive:
                for f in files:
                    i = archive.gettarinfo(str(f), f.relative_to(app.parent).as_posix())
                    i.uid = i.gid = i.mtime = 0
                    i.uname = i.gname = ''
                    with f.open('rb') as src:
                        archive.addfile(i, src)
    else:
        with zipfile.ZipFile(output, 'w') as archive:
            for f in files:
                info = zipfile.ZipInfo(f.relative_to(app.parent).as_posix())
                info.create_system = 3
                info.external_attr = f.stat().st_mode << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                with f.open('rb') as src, archive.open(info, 'w') as dst:
                    shutil.copyfileobj(src, dst, 1024 * 1024)


def package(platform, binary):
    OUTPUT.mkdir(exist_ok=True)
    linux = platform.startswith('linux-')
    filename = f'Cueproof-{VERSION}-{platform}'+('.tar.gz' if linux else '.zip')
    with tempfile.TemporaryDirectory(dir=WORK) as path:
        root = Path(path)
        app = bundle(root, platform, binary)
        pack(app, root / filename, linux)
        (root / filename).replace(OUTPUT / filename)
    archives = sorted(p for p in OUTPUT.glob(f'Cueproof-{VERSION}-*')
                      if p.is_file() and p.name.endswith(('.zip', '.tar.gz')))
    sums = [sha256(p) + '  ' + p.name + '\n' for p in archives]
    (OUTPUT / 'SHA256SUMS').write_text(''.join(sums), encoding='utf-8', newline='\n')
    print(filename, (OUTPUT / filename).stat().st_size, 'bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('platform', choices=sorted(k[4:-4] for k in MANIFEST if k.startswith('ort-')))
    parser.add_argument('binary', type=Path)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    OUTPUT = args.output
    package(args.platform, args.binary)
