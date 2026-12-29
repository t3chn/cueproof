"""Test cut conditions and level changes on development recordings only."""
from pathlib import Path
import sys,json,time
import numpy as np
import onnxruntime as ort

ort.disable_telemetry_events()
opt=ort.SessionOptions()
opt.intra_op_num_threads=4
opt.inter_op_num_threads=1
opt.log_severity_level=3
opt.add_session_config_entry('session.intra_op.allow_spinning','0')
def model(name):
    return ort.InferenceSession('target/asr/'+name,sess_options=opt,providers=['CPUExecutionProvider'])
prep=model('prep.onnx')
net=model('v4/v4_ctc.int8.onnx')
vocabs=[[l.split()[0] for l in open('target/asr/v4/v4_ctc'+suffix+'_vocab.txt')] for suffix in ('','_e2e')]

def words(scores,vocab,t0):
    prev=None
    out=[]
    token=''
    ps=[]
    for i,c in enumerate(scores.argmax(-1)):
        if c==prev:continue
        prev=c
        if c==len(vocab)-1:continue
        if c==0:
            if token and any(k.isalnum() for k in token):out.append(dict(word=token,start=a,end=b,conf=float(np.mean(ps))))
            token=''
            ps=[]
        else:
            if not token:a=t0+.04*i
            token+=vocab[c]
            b=t0+.04*(i+1)
            ps.append(np.exp(scores[i,c]))
    if token and any(k.isalnum() for k in token):out.append(dict(word=token,start=a,end=b,conf=float(np.mean(ps))))
    return out

def level(x):
    # Compress very different recording levels with a smoothed, limited RMS gain.
    rms=np.mean(np.pad(x*x,(0,-len(x)%800)).reshape(-1,800),axis=1)
    env=np.maximum.reduce([np.pad(rms,(6,6),mode='edge')[i:i+len(rms)] for i in range(13)])
    gains=np.clip(.15/np.sqrt(env+1e-8),.25,40.)
    smoothed=np.convolve(np.pad(gains,(3,3),mode='edge'),np.ones(7)/7,mode='valid')
    return (x*np.interp(np.arange(len(x)),np.arange(len(rms))*800,smoothed)).clip(-1,1).astype(np.float32)

def run(x,config,prefix):
    duration,pad,gain,context=config
    if gain:x=level(x)
    a=0
    t=time.perf_counter()
    count=0
    whole=[]
    with open(prefix+'.jsonl','w') as f:
        while a<len(x):
            if len(x)-a<=duration*16000:b=len(x)
            else:
                lo=a+int(duration*.63)*16000
                hi=a+(duration-1)*16000
                frames=(x[lo:hi]**2).reshape(-1,320).mean(axis=1)
                power=np.convolve(frames,np.ones(14)/14,mode='valid')
                b=lo+(np.argmin(power-np.arange(len(power))*1e-10)+7)*320
            before=time.perf_counter()
            side=int(context*16000)
            start=max(a-side,0)
            cut=x[start:b+side]
            length=int(pad*16000)
            y=np.pad(cut,(length,length))
            features,lens=prep.run(None,{'waveforms':y[None,:],'waveforms_lens':np.array([len(y)],dtype=np.int64)})
            r=net.run(['raw_log_probs','e2e_log_probs'],{'features':features,'feature_lengths':lens})
            result={}
            for name,arr,vocab in zip(['words','formatted'],r,vocabs):
                result[name]=[w for w in words(arr[0],vocab,start/16000-pad) if a/16000<=(w['start']+w['end'])*.5<b/16000]
            count+=len(result['words'])
            whole.extend(w['word'] for w in result['words'])
            result['elapsed_ms']=round((time.perf_counter()-before)*1000)
            print(json.dumps(dict(through=b/16000,result=result),ensure_ascii=False),file=f)
            a=b
    print(prefix,round(time.perf_counter()-t,2),count, ' '.join(whole[28:39]) if 'real' in prefix else '',flush=True)

configs={'pad':(28,.48,False,0),'short':(16,.24,False,0),'gain':(28,.48,True,0),
         'context':(28,0,False,2),'long':(48,.24,False,0),'mid':(22,.2,False,0),
         'midgain':(22,.2,True,0),'shortgain':(16,.24,True,0),'balanced':(19,.24,True,0)}
for tag in sys.argv[1:]:
    for lang in ('real','en','ru'):
        filename='target/desktop/ru-90.pcm' if lang=='real' else f'target/corpus/{lang}-dev.pcm'
        x=np.fromfile(filename,dtype='<i2').astype('float32')/32768
        run(x,configs[tag],f'target/corpus/{lang}-dev-{tag}')
