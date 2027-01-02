"""Build the offline preview from pinned local inputs. Run in the project root."""
import argparse
import io
import gzip
import base64
import hashlib
import html
import json
import re
import tarfile
import tempfile
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path('scripts').resolve()))
import desktop_assets
from external import external_graph
from kernels.link import link

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--assets', required=True, type=Path)
parser.add_argument('--runtime', required=True, type=Path)
parser.add_argument('--runtime-notices', type=Path, help='ThirdPartyNotices.txt for the exact ONNX Runtime Web tag')
parser.add_argument('--output', type=Path, default=Path('target/Cueproof Web.html'))
parser.add_argument('--workers', type=int, choices=range(1, 6), help='Cap worker count for local benchmarks')
parser.add_argument('--modules', type=Path, default=Path('target/wasm32-unknown-unknown/release'))
parser.add_argument('--kernels', type=Path, default=Path('target/web-kernels'))
parser.add_argument('--stock', action='store_true', help='Omit optional acceleration for testing')
parser.add_argument('--level', type=int, choices=range(10), default=4, help='Gzip compression, zero disables compression')
parser.add_argument('--blocks', type=int, choices=(1,4,8,16), default=8, help='Independent gzip members for model loading')
parser.add_argument('--chunk', type=int, default=6144, help="KiB per HTML data block")
args = parser.parse_args()
assert 96 <= args.chunk <= 12288 and args.chunk % 3 == 0
q=Path('web')
ui=args.assets
licenses=ui/'licenses'
deps=Path('target/speech/node_modules/mediabunny')
target=args.modules
assert json.loads((deps/'package.json').read_bytes())['version']=='1.66.8'
for name in ('prep.onnx','v4_ctc.int8.onnx','v4_ctc_vocab.txt','v4_ctc_e2e_vocab.txt'):
    expected = desktop_assets.PREP_SHA if name=='prep.onnx' else desktop_assets.MANIFEST[name]['sha256']
    if desktop_assets.sha256(ui/name)!=expected:
        raise ValueError(f'Corrupt model input: {name}')

RUNTIMES={
    '1.23.2': 'T09JUtMn+CZLk3mFwqiH0lgQf+4S7+oYHHtk6uhaYAAJI95bTcKi5bOOZYwORXfS/RLZCjDDEXGWIuOCAFlEjg==',
    '1.31.1': '5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw==',
}
# Pin the Web distribution's own notice file, independently of the native
# runtime used by Desktop. Never fall back to a different release's list.
NOTICE_HASHES={
    '1.23.2': 'e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc',
    '1.31.1': '143764b952fdb1a7c69ce653bfba74a7744d6a8a573bfb73e235fba356c83de3',
}
with args.runtime.open('rb') as src:
    integrity=base64.b64encode(hashlib.file_digest(src,'sha512').digest()).decode()
version=next((v for v,digest in RUNTIMES.items() if digest==integrity),None)
if version is None:
    raise ValueError('Unexpected onnxruntime-web package')
runtime_notices=args.runtime_notices or args.runtime.with_name(f'onnxruntime-web-{version}-ThirdPartyNotices.txt')
if not runtime_notices.is_file() or desktop_assets.sha256(runtime_notices)!=NOTICE_HASHES[version]:
    raise ValueError(f'Expected ThirdPartyNotices.txt for ONNX Runtime Web {version} at {runtime_notices}')
with tarfile.open(args.runtime) as tgz:
    def ort_part(name):
        return tgz.extractfile('package/dist/'+name).read()
    backend='wasm'
    module=ort_part('ort.wasm.bundle.min.mjs').decode()
    wasm_name=re.search(r'"(ort-wasm-simd-threaded[.\w]*\.wasm)"',module)[1]
    binary=ort_part(wasm_name)
overlay = None
if version == '1.23.2' and not args.stock:
    overlay = {name: link(binary, args.kernels, name) for name in ('gemm', 'narrow', 'wide', 'mlas')}
# Keep the self-contained official runtime in one classic worker. From file:
# a nested dynamic import is not portable. Use the worker's actual blob URL.
# Emscripten computes its .wasm path even with wasmBinary supplied. A blob
# has no relative path, so give only that arithmetic a hierarchical base.
module,n=re.subn(r'new URL\(("ort-wasm-[^"]+\.wasm"),import\.meta\.url\)',r'new URL(\1,"file:///cueproof-runtime.mjs")',module)
assert n>=1
module=module.replace('import.meta.url','self.location.href')
default=re.search(r'(\w+) as default[,}]',module)[1]
module,count=re.subn(r'export\{[^}]+\};',f'return {default};',module)
assert count==1
module='const ort=(()=>{\n'+module+'\n})();'
def codec(name):
    path=desktop_assets.require('mediabunny-'+name+'.tgz',False)
    with tarfile.open(path) as tgz:
        base=f'package/dist/bundles/mediabunny-{name}'
        bundle=tgz.extractfile(base+'.min.js').read().decode()
        entry=tgz.extractfile(base+'.worker.js').read().decode()
    # The pinned client includes a serialized copy of the same worker.
    # Replace just the worker constructor and payload with a static function.
    # Do not evaluate scripts at runtime or rewrite the FFmpeg module.
    factory=re.compile(r'\b[\w$]+=\(\)=>(?:[\w$]+)\(`var [\s\S]+?\n`,[\w$]+,"@mediabunny/'+name+r':workerUrl"\)')
    matches=list(factory.finditer(bundle))
    if len(matches)!=1 or not all(piece in entry for piece in ('self.addEventListener("message"', 'self.postMessage(')):
        raise ValueError('Unsupported Mediabunny worker format')
    start,end=matches[0].span()
    original=matches[0][0]
    if '`'+entry[:48] not in original or original.count(':workerUrl')!=1:
        raise ValueError('Mismatched codec entry')
    replacement=original.split('=',1)[0]+'=()=>localCodec(function(self){\n'+entry+'\n})'
    return bundle[:start]+replacement+bundle[end:]
def swap(source,old,new):
    assert source.count(old)==1,old[:64]
    return source.replace(old,new)
def read(name):return Path(name).read_text(encoding='utf-8')
bundle=read('gui/index.html')
for key,value in [('CSS',read('gui/style.css')),('WASM',base64.b64encode((target/'cueproof.wasm').read_bytes()).decode()),('APP',read('gui/app.js')),('VERSION','0.4.2')]:
    bundle=swap(bundle,'@@'+key,value)
policy="""<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src blob: data:; media-src blob: data:; img-src data: blob:; font-src data:; object-src 'none'; base-uri 'none'; form-action 'none'">"""
bundle=re.sub('<meta http-equiv="Content-Security-Policy" [^>]+>',policy,bundle)
bundle=swap(bundle,'<title>Cueproof</title>','<link rel="icon" href="data:,"><title>Cueproof · Web Preview</title>')
bundle=swap(bundle,'</style>',''.join(read('gui/'+s+'.css') for s in ['video','studio'])+"""
#boot {position:fixed;inset:0;display:grid;place-content:center;gap:18px;background:var(--surface,#f8f6ee);z-index:5000;padding:32px}
#cuePackTitle {font:750 clamp(24px,5vw,42px)/1.18 system-ui;letter-spacing:-.05em}
#cuePackState {font:16px/1.4 system-ui}
#cuePackProgress {display:block;width:100%;accent-color:#ff5a2a;height:8px}
#boot:not(.reading)~main {visibility:hidden}
#boot.reading {inset:0 0 auto;display:block;padding:0;pointer-events:none}
#boot.reading>#cuePackProgress {height:3px}
#boot.reading>:not(progress) {display:none}
#boot [aria-hidden] {height:14px;display:block;width:54px;background:#ff5a2a;transform:skewX(-18deg);box-shadow:15px 19px #232220;margin:0 0 18px 5px}
#verify,#askText,#modelOptions,.lineWhisper,.textQuery{display:none!important}
.credits pre {overflow-wrap:anywhere;white-space:pre-wrap}
</style>""")
bundle=swap(bundle,'<section class="panel">','<div id="fileMode"><section class="panel">')
bundle=swap(bundle,'<footer>','</div>'+read('gui/video.html')+'<footer>')
bundle=swap(bundle,"querySelectorAll('.drop')","querySelectorAll('#fileMode .drop')")
bundle=re.sub(r'<span>v[0-9.]+</span>',r'<span>Cueproof Web · Preview</span>',bundle)
about=f"""Cueproof · Browser preview
Local GigaAM v4 in WebAssembly. AC-3, E-AC-3 and DTS via Mediabunny 1.66.8 and FFmpeg (LGPL 2.1+). No Whisper second pass or external providers. Try a short recording first.
Локальная версия для браузера. Работает без интернета. Дополнительные декодеры AC-3, E-AC-3 и DTS. Для начала попробуйте короткую запись. Повторная проверка Whisper и внешние модели здесь недоступны.

GigaAM v4 CTC int8 · ai-sage/GigaAM-v4, istupakov/gigaam-v4-onnx
ONNX Runtime Web {version} · Microsoft Corporation · MIT
Includes Cueproof’s optional CPU kernels for integer matrix multiplication and Gather. See web/kernels for modifications.
Mediabunny AC-3 and DTS clients adapted for local MessageChannel transport. The original worker code runs in the decoder. See web/codecs.js and web/package.py.
Mediabunny 1.66.8 · MPL-2.0 · https://github.com/Vanilagy/mediabunny/tree/v1.66.8
"""
notices=['LICENSE','desktop/examples/README.md',licenses/'FFmpeg-LGPL-2.1.txt',licenses/'FFmpeg-LICENSE.md',licenses/'ac3-license.txt',licenses/'dts-license.txt',licenses/'gigaam-license.txt',licenses/'onnx-asr.txt',licenses/'onnxruntime-LICENSE',runtime_notices,deps/'LICENSE']
about+='\n\n'.join(read(f) for f in notices)
bundle=swap(bundle,'</main>','<details class="credits"><summary>About</summary><pre>'+html.escape(about)+'</pre></details></main>')

seconds={k.lower():int(v) for k,v in re.findall(r'pub const (RU|EN)_SECONDS: usize = (\d+);',read('desktop/src/audio.rs'))}
assert set(seconds)=={'ru','en'}
runtime=swap(read(q/'runtime.js'),'__CUEPROOF_KERNELS__',json.dumps(overlay,separators=(',',':')))
model='\n'.join([module,runtime,read(q/'model.js')])
worker='\n;\n'.join(['{',
    read(deps/'dist/bundles/mediabunny.min.cjs'),'self.Mediabunny=Mediabunny',
    read(q/'codecs.js'),codec('ac3'),codec('dts'),'const SCAN_SECONDS='+json.dumps(seconds),read('gui/embedded.js'),
    read(q/'asr.js'),read('gui/decode.js'),'}'])
review='\n'.join(read('gui/'+name+'.js') for name in ['alignment','subtitles','review'])
assets={
    'model':model.encode(),'decode':worker.encode(),'review':review.encode(),'bridge':(target/'cueproof_web.wasm').read_bytes(),
    'ort':binary,'prep':(ui/'prep.onnx').read_bytes(),'graph':external_graph(ui/'v4_ctc.int8.onnx'),
    'ru':Path('desktop/examples/satellite-ru.wav').read_bytes(),
    'en':Path('desktop/examples/satellite-en.wav').read_bytes(),'giga':ui/'v4_ctc.int8.onnx'
}
sizes={k:len(v) if isinstance(v,bytes) else v.stat().st_size for k,v in assets.items()}
loader='''<div id="boot" role="status"><i aria-hidden="true"></i><b id="cuePackTitle">Cueproof</b><progress id="cuePackProgress" value="0" max="%d"></progress><span id="cuePackState"></span></div>
<script>'''+read(q/'loader.js')+'</script>\n'
prefix,rest=bundle.split('<main>',1)
page='<script>cueBundle.prepare();</script><main>'+rest
for item in ['alignment','verification','pool','local','listening','pickers','studio','draft-edit','video']:
    code=read((q if item in ('pool','local') else Path('gui'))/(item+'.js'))
    if item=='pool' and args.workers:
        code=swap(code,'const cap=5;',f'const cap={args.workers};')
    assert '</script' not in code.lower()
    page=swap(page,'</html>','<script>'+code+'</script>\n</html>')
page=swap(page,'</html>',"""<script>cueBundle.ready()</script>""")
if list(assets)[-1]!='giga':
    raise ValueError("The model must be the last asset")

filename=args.output
filename.parent.mkdir(parents=True,exist_ok=True)
with tempfile.TemporaryDirectory(dir=filename.parent) as tmp:
    package=Path(tmp)/filename.name
    manifest={}
    for key,data in assets.items():
        compressed=args.level>0 and key in ('giga','ort','graph')
        blocks=[]
        if compressed:
            archive=Path(tmp)/(key+'.gz')
            with (io.BytesIO(data) if isinstance(data,bytes) else data.open('rb')) as f:
                count=args.blocks if key=='giga' else 1
                with archive.open('xb') as dest:
                    for i in range(count):
                        offset=dest.tell()
                        left=(i+1)*sizes[key]//count-i*sizes[key]//count
                        length=left
                        with gzip.GzipFile(filename='', mode='wb', compresslevel=args.level,
                                           fileobj=dest, mtime=0) as gz:
                            while left>0:
                                chunk=f.read(min(left,1024*1024))
                                if not chunk:
                                    raise ValueError('Truncated asset')
                                gz.write(chunk)
                                left-=len(chunk)
                        blocks.append((dest.tell()-offset,length))
                    if f.read(1):
                        raise ValueError('Unexpected asset size')
            assets[key]=archive
        manifest[key]={'size':sizes[key],'stored':archive.stat().st_size if compressed else sizes[key],'gzip':compressed}
        if len(blocks)>1:
            manifest[key]['blocks']=blocks
    total=sum(row['stored'] for row in manifest.values())
    loader=swap(loader,'%d',str(total))
    loader=swap(loader,'__PAYLOAD__',json.dumps(manifest))
    with package.open('xb') as out:
        out.write((prefix+loader).encode())
        for key,data in assets.items():
            if key=='giga':
                out.write(page.encode())
            with (io.BytesIO(data) if isinstance(data,bytes) else data.open('rb')) as f:
                while part:=f.read(args.chunk*1024):
                    out.write(b'<!--')
                    out.write(base64.b64encode(part))
                    out.write(("--><script>cueBundle.chunk('"+key+"')</script>\n").encode())
        out.write(b'<script>cueBundle.finish()</script></html>')
    digest=desktop_assets.sha256(package)
    package.replace(filename)
receipt={'file':filename.name,'bytes':filename.stat().st_size,'sha256':digest,'backend':backend,'runtime':version,'overlay_sha256':{key:value['fast'] for key,value in overlay.items()} if overlay else None,'runtime_notices_sha256':NOTICE_HASHES[version],'level':args.level,'payload':manifest}
filename.with_suffix('.json').write_text(json.dumps(receipt,indent=2)+'\n')
print('Pack complete',filename.name,filename.stat().st_size,digest)
