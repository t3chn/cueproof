"""Build the complete offline game with embedded recordings and public download links."""
import argparse
from base64 import b64encode
import hashlib
import html
import json
from pathlib import Path
import re
import tomllib

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
ASSETS = HERE / 'assets'
REPO = 'https://github.com/t3chn/cueproof'
FONTS = {'Oswald': 700, 'Golos Text': 500, 'Unbounded': 900}
TARGETS = ('macos-arm64', 'windows-x64', 'linux-x64', 'linux-arm64')
CLIPS = ('orbit', 'speech', 'time', 'dust', 'treasure', 'clock')


def read(path):
    return path.read_text(encoding='utf-8')


def data(kind, path):
    return 'data:' + kind + ';base64,' + b64encode(path.read_bytes()).decode('ascii')


def to_js(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')


def fonts():
    for family, weight in FONTS.items():
        key = family.lower().replace(' ', '')
        for subset, codes in [('latin', 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+2000-206F,U+20AC,U+2190-2193'),
                              ('cyrillic', 'U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116')]:
            url = data('font/woff2', ASSETS / f'{key}-{subset}.woff2')
            yield (f"@font-face{{font-family:'{family}';font-weight:{weight};font-display:swap;"
                   f"src:url({url}) format('woff2');unicode-range:{codes}}}")


def render():
    version = tomllib.loads(read(ROOT / 'desktop/Cargo.toml'))['package']['version']
    archives = json.loads(read(HERE / 'archives.json'))
    if set(archives) != set(TARGETS) or any(type(n) is not int or n < 1 for n in archives.values()):
        raise ValueError('Provide one archive size in bytes for each Desktop platform')
    tag = 'desktop-v' + version
    links = {}
    for platform in TARGETS:
        ext = 'tar.gz' if platform.startswith('linux-') else 'zip'
        name = f'Cueproof-{version}-{platform}.{ext}'
        links[platform] = dict(file=name, mb=round(archives[platform] / 1e6),
                               href=f'{REPO}/releases/download/{tag}/{name}')
    web = json.loads(read(ROOT / 'web/release.json'))
    file = web['file']
    href = f"{REPO}/releases/download/web-v{web['version']}/{file}"
    links['web'] = dict(file=file, mb=round(web['bytes'] / 1e6), href=href)
    guides = {key: {lang: REPO + '/blob/main/' + path + suffix
                    for lang, suffix in [('en', '.md'), ('ru', '.ru.md')]}
              for key, path in [('desktop', 'desktop/README'), ('web', 'web/guide')]}
    examples = {}
    for locale in ['en', 'ru']:
        stem = 'satellite-' + locale
        examples[locale] = dict(wav=data('audio/wav', ROOT / 'desktop/examples' / (stem + '.wav')),
                                before=read(ASSETS / (stem + '-before.srt')),
                                after=read(ASSETS / (stem + '-fixed.srt')))
    mapping = {
        'FONTS': '\n'.join(fonts()),
        'CSS': '\n'.join(read(HERE / name) for name in ['fight.css', 'finish.css', 'duel.css']),
        'BOXER': data('image/png', ASSETS / 'boxer.png'),
        'CREDITS': html.escape(read(ASSETS / 'recordings.txt')),
        'LICENSES': html.escape('\n\n'.join(read(f) for f in sorted(ASSETS.glob('*-OFL.txt')))),
        'RELEASE': f'{REPO}/releases/tag/{tag}',
        'WEBLINK': href,
        'DESKTOP': to_js(dict(version=version, webVersion=web['version'], downloads=links, guides=guides)),
        'SOUND': to_js({key: data('audio/wav', ASSETS / (key + '.wav')) for key in CLIPS}),
        'EXAMPLES': to_js(examples),
        'SCRIPTS': '\n'.join(read(HERE / name) for name in ['copy.js', 'game.js', 'install.js', 'demo.js'])
    }
    return re.sub(r'@@([A-Z]+)@@', lambda match: mapping[match[1]], read(HERE / 'index.html')).encode('utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'target/Cueproof-Duel.html')
    parser.add_argument('--check', action='store_true', help='Verify an existing file against source and SHA256SUMS')
    args = parser.parse_args()
    page = render()
    digest = hashlib.sha256(page).hexdigest()
    if args.check:
        if args.output.read_bytes() != page:
            raise SystemExit('Downloaded page differs from the local build')
        line = digest + '  Cueproof-Duel.html'
        if read(args.output.with_name('SHA256SUMS')).splitlines().count(line) != 1:
            raise SystemExit('Incorrect game checksum')
    else:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_bytes(page)
    print('Cueproof-Duel.html', len(page), digest)
