"""CPU CTC benchmark. Run inside target/asr after checking model digests."""
import hashlib
import json
import sys
import time
import wave
from pathlib import Path

import numpy as np
import onnxruntime as rt

rt.disable_telemetry_events()
opts = rt.SessionOptions()
opts.intra_op_num_threads = 4
opts.log_severity_level = 3
hashes = {
    'v3': 'ceb61454e2e1a2dec5872cbac1de0fe0a4271d1148f6b26b5bda53ff30a12acd',
    'v4': '5e186aac1fdd2e3a0e6e94a7f80d3ba827b1c28f3a4a68d7aad96f0cf6a1fef9',
}


def session(path):
    return rt.InferenceSession(str(path), sess_options=opts, providers=['CPUExecutionProvider'])


def decode(scores, vocab):
    words = []
    last = -1
    new = True
    for i, idx in enumerate(scores.argmax(axis=-1)):
        if idx != last and idx != len(vocab)-1:
            token = vocab[idx]
            if token == '▁':
                new = True
            else:
                if new:
                    words.append(dict(start=i*.04, word='', conf=1))
                    new = False
                words[-1]['word'] += token
                words[-1]['end'] = (i+1)*.04
        last = idx
    return words


for v in sys.argv[1:]:
    model = Path(v, v+'_ctc.int8.onnx')
    assert hashlib.sha256(model.read_bytes()).hexdigest() == hashes[v]
    vocab = [line.split()[0] for line in Path(v, v+('_ctc' if v=='v4' else '')+'_vocab.txt').read_text().splitlines()]
    for lang, duration in [('ru',90), ('en',42)]:
        if lang=='en' and v=='v3':
            continue
        start = time.perf_counter()
        prep = session('prep.onnx')
        net = session(model)
        load = time.perf_counter()-start
        with wave.open(f'{lang}-{duration}.wav') as fp:
            data = np.frombuffer(fp.readframes(fp.getnframes()), dtype='<i2').astype(np.float32)/32768
        features, lens = prep.run(None,dict(waveforms=data[None,:],waveforms_lens=np.array([len(data)],dtype=np.int64)))
        name = 'raw_log_probs' if v=='v4' else 'log_probs'
        scores = net.run([name],dict(features=features,feature_lengths=lens))[0][0]
        assert scores.shape[-1] == len(vocab), (scores.shape,len(vocab))
        words = decode(scores, vocab)
        elapsed = time.perf_counter()-start
        print(v,lang,load,elapsed,len(words),words[:3], flush=True)
        Path(f'{lang}-{v}.json').write_text(json.dumps(dict(words=words,elapsed=elapsed,load=load)))
        del net, prep
