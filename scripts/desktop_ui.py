"""Prepare local interface files. Does not download dependencies."""
import html
import json
from pathlib import Path
import re
import shutil
import sys
import tarfile

sys.dont_write_bytecode = True
from desktop_assets import require

dest=Path(sys.argv[1]) if len(sys.argv)>1 else Path('target/desktop/build/release/resources')
dest.mkdir(parents=True,exist_ok=True)
def text(name):
    return Path(name).read_text(encoding='utf8')

for codec in ['ac3', 'dts']:
    with tarfile.open(require(f'mediabunny-{codec}.tgz', False)) as tgz:
        bundle=tgz.extractfile(f'package/dist/bundles/mediabunny-{codec}.min.js').read()
        (dest/f'{codec}.js').write_bytes(bundle)
deps=Path('target/speech/node_modules/mediabunny')
page=text('target/Cueproof.html')
version=re.search(r'^version = "(.*)"',text('desktop/Cargo.toml'),re.M)[1]
page=re.sub(r'<span>v[0-9.]+</span>',f'<span>Desktop {version}</span>',page)
page=page.replace('<meta http-equiv="Content-Security-Policy" content=', '<meta name="unused" content=')
page=re.sub('<meta name="unused" [^>]+>','',page)
page=page.replace('<title>', '<link rel="icon" href="data:,"><title>')
page=page.replace('</style>',text('gui/video.css')+text('gui/connectors.css')+text('gui/studio.css')+text('gui/usage.css')+'</style>')
page=page.replace('<section class="panel">','<div id="fileMode"><section class="panel">').replace('<footer>','</div><footer>')
page=page.replace('<footer>',text('gui/video.html')+'<footer>')
page=page.replace("querySelectorAll('.drop')","querySelectorAll('#fileMode .drop')")
for locale in ('ru','en'):
    shutil.copyfile(f'desktop/examples/satellite-{locale}.wav',dest/f'satellite-{locale}.wav')
notice=('The AC-3, E-AC-3 and DTS decoders use @mediabunny/ac3 and @mediabunny/dts '
        '1.66.8 (MPL 2.0), with FFmpeg (LGPL 2.1 or later). See licenses/ in the app '
        'resources for complete sources, notices and rebuild instructions.\n\n')
notice+='\n\n'.join(text(p) for p in ['desktop/examples/README.md','desktop/TEXT-MODELS.md','LICENSE',deps/'LICENSE'])
page=page.replace('</main>',text('gui/usage.html')+'<details class="credits"><summary>Licenses</summary><pre style="white-space:pre-wrap">'+html.escape(notice)+'</pre></details></main>')
for name in ['alignment','verification','native','text-weights','text-review','listening','connectors','pickers','usage','studio','draft-edit','video']:
    script=text('gui/'+name+'.js')
    assert '</script' not in script.lower()
    page=page.replace('</html>','<script>'+script+'</script>\n</html>')
lengths={lang.lower():int(seconds) for lang,seconds in re.findall(r'pub const (RU|EN)_SECONDS: usize = (\d+);',text('desktop/src/audio.rs'))}
assert lengths.keys()=={'ru','en'}
scan='const SCAN_SECONDS = '+json.dumps(lengths)+';\n'
for name,content in [
    ('index.html',page),
    ('decode.js',text(deps/'dist/bundles/mediabunny.min.cjs')+'\n;\n'+scan+text('gui/native-asr.js')+'\n'+text('gui/embedded.js')+'\n'+text('gui/decode.js')),
    ('review.js',text('gui/alignment.js')+'\n'+text('gui/subtitles.js')+'\n'+text('gui/review.js'))
]:
    (dest/name).write_text(content,encoding='utf8',newline='\n')
