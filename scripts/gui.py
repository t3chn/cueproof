"""Build a single offline page without a local server or external assets."""
from base64 import b64encode
from pathlib import Path

wasm = Path('target/wasm32-unknown-unknown/release/cueproof.wasm').read_bytes()
page = Path('gui/index.html').read_text(encoding='utf8')
for key, value in {
    'VERSION': next(line.split('"')[1] for line in Path('Cargo.toml').read_text().splitlines() if line.startswith('version = ')),
    'CSS': Path('gui/style.css').read_text(encoding='utf8'),
    'APP': Path('gui/app.js').read_text(encoding='utf8'),
    'WASM': b64encode(wasm).decode(),
}.items():
    assert page.count('@@' + key) == 1
    page = page.replace('@@' + key, value)
Path('target/Cueproof.html').write_text(page, encoding='utf8', newline='\n')
