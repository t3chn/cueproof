"""Compare small prefix beams on cached development logits from ctc-decode.py."""
import json
import math
from pathlib import Path
import numpy as np

base=Path('target/desktop/build/release/resources')
cache=Path('target/corpus')

def beam(frames,vocab,width,penalty):
    blank=len(vocab)-1
    # Each prefix has a probability of ending in blank and in a symbol.
    paths={'':(1.,0.)}
    likelihood=np.exp(frames)
    likelihood[:,blank]*=math.exp(penalty)
    for row in likelihood:
        indices=np.flatnonzero(row>row.max()*.002)
        choices=[(vocab[i],float(row[i])) for i in indices if i!=blank]
        silence=float(row[blank])
        next_paths={}
        for prefix,(b,s) in paths.items():
            a,c=next_paths.get(prefix,(0.,0.))
            next_paths[prefix]=(a+(b+s)*silence,c)
            for char,p in choices:
                repeated=prefix.endswith(char)
                if repeated:
                    a,c=next_paths[prefix]
                    next_paths[prefix]=(a,c+s*p)
                extended=prefix+char
                a,c=next_paths.get(extended,(0.,0.))
                next_paths[extended]=(a,c+(b if repeated else b+s)*p)
        best=sorted(next_paths.items(),key=lambda kv:-sum(kv[1]))[:width]
        top=sum(best[0][1])
        paths={k:(a/top,b/top) for k,(a,b) in best if a+b>.0005*top}
    return next(iter(paths))

for lang in ['ru','en']:
    archive=np.load(cache/(lang+'-dev-ctc.npz'))
    with (cache/(lang+'-dev-beam.jsonl')).open('w') as f:
        for key,suffix in [('raw',''),('format','_e2e')]:
            vocab=[l.split()[0].replace('▁',' ') for l in (base/('v4_ctc'+suffix+'_vocab.txt')).read_text().splitlines()]
            blocks=[archive[key+str(i)] for i in range(len(archive.files)//2)]
            for width,penalty in [(4,0),(4,-.3),(4,-.6),(12,0)]:
                text=' '.join(beam(block,vocab,width,penalty) for block in blocks)
                print(json.dumps(dict(key=key,setting=[width,penalty],words=text),ensure_ascii=False),file=f,flush=True)
                print(lang,key,width,penalty,flush=True)
