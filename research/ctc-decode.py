"""Ablate CTC output scoring on development data. References never enter the model."""
import json
from pathlib import Path
import sys
import numpy as np
import onnxruntime as ort

ort.disable_telemetry_events()
session=ort.SessionOptions()
session.intra_op_num_threads=4
session.inter_op_num_threads=1
session.log_severity_level=3
session.add_session_config_entry('session.intra_op.allow_spinning','0')
base=Path('target/desktop/build/release/resources')
cache=Path('target/corpus')
def load(name):
    return ort.InferenceSession(str(base/name),sess_options=session,providers=['CPUExecutionProvider'])

def collect(lang):
    name=lang+'-dev'
    audio=np.memmap(cache/(name+'.pcm'),mode='r',dtype='<i2')
    limit=16 if lang=='ru' else 22
    pad=3840 if lang=='ru' else 3200
    prep=load('prep.onnx')
    net=load('v4_ctc.int8.onnx')
    saved={}
    start=0
    for i,line in enumerate((cache/(name+'-cuts.jsonl')).read_text().splitlines()):
        end=round(json.loads(line)['through']*16000)
        # All development windows end in quiet gaps. Use the native cuts.
        assert 0<end-start<=limit*16000
        samples=audio[start:end].astype('f4')/32768
        samples*=min(32,max(1,.25/max(1e-5,np.max(np.abs(samples)))))
        x=np.pad(samples,(pad,pad))
        feat,lens=prep.run(None,{'waveforms':x[None,:],'waveforms_lens':np.array([len(x)],dtype=np.int64)})
        outputs=net.run(['raw_log_probs','e2e_log_probs'],{'features':feat,'feature_lengths':lens})
        for key,arr in zip(['raw','format'],outputs):
            saved[key+str(i)]=arr[0]
        start=end
    assert start==len(audio)
    np.savez(cache/(name+'-ctc.npz'),**saved)
    print('Collected',len(saved)//2,'windows',name,flush=True)

def decode(name):
    source=np.load(cache/(name+'-dev-ctc.npz'))
    settings=[(0,0,0),(-.3,0,0),(-.6,0,0),(-1,0,0),(.5,0,0),
        (0,.5,0),(0,1,0),(0,2,0),(0,0,1),(0,0,2),(0,0,4),(-.5,.5,1),(-.4,.6,2)]
    with (cache/(name+'-dev-scores.jsonl')).open('w') as f:
        for key,suffix in [('raw',''),('format','_e2e')]:
            vocab=[l.split()[0].replace('▁',' ') for l in (base/('v4_ctc'+suffix+'_vocab.txt')).read_text().splitlines()]
            assert vocab[0]==' ' and vocab[-1]=='<blk>'
            foreign=np.array([c.isalpha() and len(c)==1 and (c.isascii()==(name=='ru')) for c in vocab])
            blocks=[source[key+str(i)] for i in range(len(source.files)//2)]
            for blank,space,other in settings:
                bias=np.zeros(len(vocab),dtype='f4')
                bias[0]=space
                bias[-1]=blank
                bias[foreign]=-other
                pieces=[]
                for frames in blocks:
                    y=(frames+bias).argmax(axis=1)
                    y=y[np.r_[True,y[1:]!=y[:-1]]]
                    pieces.append(''.join(vocab[v] for v in y if v!=len(vocab)-1))
                print(json.dumps(dict(key=key,setting=[blank,space,other],words=' '.join(pieces)),ensure_ascii=False),file=f)
for lang in ['ru','en']:
    if '--collect' in sys.argv:collect(lang)
    decode(lang)
