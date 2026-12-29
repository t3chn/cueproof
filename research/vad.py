"""Audit approximate cue edges with a separate Silero VAD 6.3 model (MIT).
Usage from the repo root: target/asr/.venv/bin/python research/vad.py ru-dev en-dev
"""
import hashlib
import json
from pathlib import Path
import sys
import time
import zipfile

import numpy as np
import onnxruntime as ort

root = Path('target/corpus')
wheel = Path('target/asr/silero.whl')
assert hashlib.sha256(wheel.read_bytes()).hexdigest() == '4ac390372ab796e13051684f3f61bb87e2ee49ed947626285f4d55a19e6a3b90'
ort.disable_telemetry_events()
options = ort.SessionOptions()
options.intra_op_num_threads = options.inter_op_num_threads = 1
options.log_severity_level = 3
with zipfile.ZipFile(wheel) as archive:
    model = archive.read('silero_vad/data/silero_vad_16k_sequence.onnx')
session = ort.InferenceSession(model, sess_options=options, providers=['CPUExecutionProvider'])


def probabilities(x):
    h = c = np.zeros((1, 1, 128), dtype=np.float32)
    padded = np.pad(x, (64, -len(x) % 512))
    windows = np.lib.stride_tricks.sliding_window_view(padded, 576)[::512]
    out = []
    for i in range(0, len(windows), 512):
        y, h, c = session.run(None, {'input': np.ascontiguousarray(windows[i:i+512]), 'h': h, 'c': c})
        out.append(y)
    return np.concatenate(out)


def run(name):
    lang = name[:2]
    filename = 'ru-90' if lang=='ru' else 'en-42'
    film = name.endswith('-film')
    media = Path('target/desktop', filename+'.pcm') if film else root/(name+'.pcm')
    samples = np.fromfile(media, dtype='<i2').astype('f4')/32768
    t = time.perf_counter()
    # Keep the original signal, including all the pauses between utterances.
    scores = probabilities(samples)
    elapsed = time.perf_counter()-t
    np.save(root/(name+'-vad.npy'), scores)
    ratios = {}
    if not film:
        rows = json.loads((root/(name+'.json')).read_text())
        for threshold in [.35,.55,.75]:
            independent = []
            for cue in rows:
                lo = round(cue['begin']/.032)
                hi = round(cue['finish']/.032)
                active = np.flatnonzero(scores[lo:hi] > threshold)
                if len(active)<5:
                    continue
                # Eliminate an isolated positive frame. Keep trailing consonants.
                contiguous = np.flatnonzero(np.diff(active)==1)
                if not len(contiguous):
                    continue
                start = round((lo+int(active[contiguous[0]]))*32)
                end = round((lo+int(active[contiguous[-1]+1])+1)*32)
                independent.append(dict(cue,start=start,end=end))
            ratios[threshold] = len(independent)
            (root/f'{name}-vad{round(threshold*100)}.json').write_text(json.dumps(independent))
    print(json.dumps(dict(name=name, duration=len(samples)/16000, seconds=round(elapsed,3),
                          activity=round(float(np.mean(scores>.55)),3), covered=ratios)),flush=True)


for name in sys.argv[1:]:
    run(name)
