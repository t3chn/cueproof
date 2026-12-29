"""Bundle offline speech recognition into a single HTML file. No CDN at runtime."""
import base64
import hashlib
import html
import io
import re
import tarfile
import zipfile
from pathlib import Path

deps = Path('target/speech/node_modules')
vosk = (deps / 'vosk-browser/dist/vosk.js').read_text(encoding='utf-8')
# The stock loader persists every unique blob URL in IndexedDB. Keep only a
# temporary in-memory filesystem for the lifetime of this recognition worker.
encoded = max(re.findall('[a-zA-Z0-9+/=]{5000,}', vosk), key=len)
worker = base64.b64decode(encoded).decode()
for statement in ['this.Vosk.FS.mount(this.Vosk.IDBFS, {}, storagePath);',
                  'return this.Vosk.syncFilesystem(true);',
                  'return this.Vosk.syncFilesystem(false);']:
    assert statement in worker
    worker = worker.replace(statement, '')
for before, after in [
    (r'modelUrl.replace(/[\W]/g, "_")', '"local"'),
    ('new URL(modelUrl, location.href.replace(/^blob:/, ""))','modelUrl'),
    ('fullModelUrl.toString()', 'fullModelUrl'),
    ('yield fetch(url)', 'new Response(url,{headers:{"Content-Length":String(url.size)}})'),
]:
    assert before in worker
    worker = worker.replace(before,after)
vosk = vosk.replace(encoded, base64.b64encode(worker.encode()).decode())
media=(deps/'mediabunny/dist/bundles/mediabunny.min.cjs').read_text(encoding='utf-8')
models=[]
pins={'en':'30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498',
      'ru':'961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4'}
for lang, name in [('en','en-us-0.15'),('ru','ru-0.22')]:
    src = Path('target', name+'.zip')
    if hashlib.sha256(src.read_bytes()).hexdigest()!=pins[lang]:
        raise ValueError('Unexpected model digest: '+name)
    buf = io.BytesIO()
    with zipfile.ZipFile(src) as z, tarfile.open(fileobj=buf,mode='w:gz',compresslevel=2) as tar:
        folders=set()
        for item in z.infolist():
            if item.is_dir():
                continue
            path = item.filename.split('/',1)[1]
            assert not path.startswith('/') and '..' not in path.split('/')
            for folder in reversed(Path('model/'+path).parents):
                if str(folder)=='.' or folder in folders:
                    continue
                folders.add(folder)
                info=tarfile.TarInfo(str(folder)+'/')
                info.type=tarfile.DIRTYPE
                info.mode=0o755
                tar.addfile(info)
            info = tarfile.TarInfo('model/'+path)
            info.size = item.file_size
            with z.open(item) as f:
                tar.addfile(info,f)
    models.append(f'<script type="application/octet-stream" id="pack-{lang}">'+base64.b64encode(buf.getvalue()).decode()+'</script>')
page = Path('target/Cueproof.html').read_text(encoding='utf-8').replace('<title>Cueproof</title>','<title>Cueproof Video</title>')
page = re.sub(r'<span>v[0-9.]+</span>', '<span>VIDEO PREVIEW</span>', page)
page = page.replace("'wasm-unsafe-eval'", "'unsafe-eval'; media-src blob:")
page = page.replace('</style>',Path('gui/video.css').read_text(encoding='utf-8')+'</style>')
page = page.replace('<section class="panel">', '<div id="fileMode"><section class="panel">').replace('<footer>','</div><footer>')
# Insert the video inputs after the original inputs in DOM order.
page = page.replace('<footer>',Path('gui/video.html').read_text(encoding='utf-8')+'<footer>')
page = page.replace("querySelectorAll('.drop')","querySelectorAll('#fileMode .drop')")
licenses = [
    Path('speech/NOTICE.txt'),Path('speech/Apache-2.0.txt'),
    deps/'mediabunny/LICENSE',deps/'uuid/LICENSE.md', Path('LICENSE'),
]
notice = '<details><summary>Licenses</summary><pre style="white-space:pre-wrap">'+html.escape(
    '\n\n'.join(p.read_text(encoding='utf-8') for p in licenses))+'</pre></details>'
page=page.replace('</main>',notice+'</main>')
scripts=''
for js in [media,vosk]+[Path('gui',name+'.js').read_text(encoding='utf-8') for name in ('alignment','verification','speech','video')]:
    assert '</script' not in js.lower()
    scripts+='<script>'+js+'</script>\n'
Path('target/Cueproof-Video.html').write_text(page.replace('</html>',scripts+''.join(models)+'</html>'), encoding='utf8')
