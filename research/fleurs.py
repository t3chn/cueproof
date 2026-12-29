"""Build offline audio tests from google/fleurs dev and test, revision 70bb2e84b976b7e960aa89f1c648e09c59f894dd (CC BY 4.0)."""
from pathlib import Path
from corpora import SOURCES
import hashlib
import json
import random
import struct
import tarfile
import sys
import numpy as np

root=Path("target/corpus")


def stamp(n):
    h,n=divmod(round(n*1000),3600000)
    m,n=divmod(n,60000)
    s,ms=divmod(n,1000)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"

def load(lang,split='dev'):
    files={}
    path=root/(lang+'-'+split+'.tar.gz')
    with path.open('rb') as f:
        assert hashlib.file_digest(f,'sha256').hexdigest()==SOURCES[lang[:2]+'-'+split][2]
    with tarfile.open(path,'r|gz') as archive:
        for member in archive:
            if not member.isfile() or not member.name.endswith('.wav'):continue
            wav=archive.extractfile(member).read()
            assert wav[8:12]==b'WAVE' and struct.unpack_from('<HHI',wav,20)==(3,1,16000)
            offset=wav.index(b'data')+8
            count=struct.unpack_from('<I',wav,offset-4)[0]//4
            x=np.frombuffer(wav,dtype='<f4',offset=offset,count=count)
            files[Path(member.name).name]=np.clip(x*32768,-32768,32767).round().astype('<i2')
    ref=[s.split('\t') for s in (root/(lang+'-'+split+'.tsv')).read_text().splitlines()]
    random.Random(20261227).shuffle(ref)
    # Split by prompt identifier to keep all readings of a sentence together.
    for test in ([None] if split=='test' else [False,True]):
        rows=[]
        prefix=lang[:2]+('-test' if test is None else '-eval' if test else '-dev')
        with (root/(prefix+'.pcm')).open('wb') as f:
            for ident,name,original,text,_,samples,gender in ref:
                if test is not None and (int(ident)%4!=0)!=test: continue
                x=files[name]
                assert len(x)==int(samples)
                # Estimate audible bounds independently of any recognizer for test subtitles.
                rms=np.mean(x[:len(x)//320*320].astype('f4').reshape(-1,320)**2,axis=1)
                active=np.flatnonzero(rms>max(30**2,np.percentile(rms,95)*.006))
                if not len(active):
                    print("Very quiet",name,np.max(np.abs(x)),flush=True)
                    active=np.array([0,len(rms)-1])
                i=f.tell()/32000
                start=i+max(0,(active[0]-2)*.020)
                end=i+min(len(x)/16000,(active[-1]+3)*.020)
                rows.append(dict(index=len(rows)+1,id=ident,name=name,start=round(float(start)*1000),
                                 end=round(float(end)*1000),text=original,normalized=text,
                                 begin=i,finish=i+len(x)/16000))
                f.write(x.tobytes())
                f.write(b'\0'*12800)
        (root/(prefix+'.json')).write_text(json.dumps(rows,ensure_ascii=False))
        (root/(prefix+'.srt')).write_text(''.join(f"{r['index']}\n{stamp(r['start']/1000)} --> {stamp(r['end']/1000)}\n{r['text']}\n\n" for r in rows))
        print(prefix,len(rows),len({r['id'] for r in rows}),sum(len(r['normalized'].split()) for r in rows),rows[-1]['finish'],flush=True)

if __name__=='__main__':
    for code in [arg for arg in sys.argv[1:] if arg!='--test'] or ['en_us','ru_ru']:
        load(code,'test' if '--test' in sys.argv else 'dev')

