"""Build a single offline page without a local server or external assets."""
from base64 import b64encode
from pathlib import Path

wasm = Path('target/wasm32-unknown-unknown/release/cueproof.wasm').read_bytes()
page = Path('gui/index.html').read_text(encoding='utf8')
scene = Path('docs/timing.svg').read_text().split('<rect x="396"')[0]
scene = scene.replace('1080 458', '1080 250').replace('height="458"', 'height="250"')
scene = scene.replace('translate(226 74)', 'translate(500 74)') + '</g></svg>'
scene = scene.replace('<svg ', '<svg preserveAspectRatio="xMidYMid slice" aria-hidden="true" ')
for key, value in {
    'SCENE': scene,
    'CSS': Path('gui/style.css').read_text(encoding='utf8'),
    'APP': Path('gui/app.js').read_text(encoding='utf8'),
    'WASM': b64encode(wasm).decode(),
}.items():
    assert page.count('@@' + key) == 1
    page = page.replace('@@' + key, value)
Path('target/Cueproof.html').write_text(page, encoding='utf8', newline='\n')
