"""Compare local transducers on the very same audio windows as the Rust pass."""
import os,sys,json,math,time
from pathlib import Path
import onnxruntime as ort
ort.disable_telemetry_events()
import onnx_asr
import numpy as np

models={
    'rnnt':('gigaam-v4-rnnt','rnnt'),
    'rnntfmt':('gigaam-v4-e2e-rnnt','rnnt'),
    'parakeet':('nemo-parakeet-tdt-0.6b-v3','parakeet'),
}

def words(x,base,step):
    out=[]
    current=''
    first=last=None
    conf=[]
    def push():
        if current and any(c.isalnum() for c in current):
            out.append(dict(word=current,start=round(base+first,3),end=round(base+last,3),
                            conf=round(sum(conf)/len(conf),3)))
    for i,(s,t) in enumerate(zip(x.tokens,x.timestamps)):
        if s.startswith(' '):
            push()
            current=''
            conf=[]
        if not s.strip():continue
        if not current:first=t
        current+=s.strip()
        conf.append(math.exp(x.logprobs[i]) if x.logprobs else 1.)
        last=max(t+step,x.end_timestamps[i] if x.end_timestamps else 0)
    push()
    return out

def benchmark(tag):
    spec,folder=models[tag]
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=4
    opts.inter_op_num_threads=1
    opts.log_severity_level=3
    opts.add_session_config_entry('session.intra_op.allow_spinning','0')
    t0=time.perf_counter()
    model=onnx_asr.load_model(spec,path='target/asr/'+folder,quantization='int8',sess_options=opts,
                               providers=['CPUExecutionProvider']).with_timestamps()
    print(tag,'load',time.perf_counter()-t0,flush=True)
    for lang in os.environ.get('CORPUS','en-dev,ru-dev').split(','):
        root='target/corpus/'+lang
        samples=np.memmap(root+'.pcm',dtype='<i2',mode='r')
        blocks=[json.loads(s) for s in Path(root+'-scan.jsonl').read_text().splitlines()]
        start=0
        t0=time.perf_counter()
        with open(root+'-'+tag+'.jsonl','w') as out:
            for chunk in blocks:
                end=round(chunk['through']*16000)
                before=time.perf_counter()
                result=model.recognize(samples[start:end].astype(np.float32)/32768)
                piece=words(result,start/16000,.08 if tag=='parakeet' else .04)
                elapsed=round((time.perf_counter()-before)*1000)
                row=dict(through=end/16000,result=dict(words=piece,elapsed_ms=elapsed))
                if start==0:print('example',result.text[:110],piece[:2],flush=True)
                print(json.dumps(row,ensure_ascii=False),file=out,flush=True)
                start=end
        print(tag,lang,time.perf_counter()-t0,flush=True)
for tag in sys.argv[1:]:
    benchmark(tag)
