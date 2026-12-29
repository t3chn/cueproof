"""Test variation in input gain separately from noise at a known local SNR."""
from pathlib import Path
import json
import sys
import time
import subprocess
import numpy as np

root = Path('target/corpus')
exe = Path(sys.argv[1]).resolve(strict=True)
n = 48
label = sys.argv[2] if len(sys.argv) > 2 else 'channel'
skip = int(sys.argv[3]) if len(sys.argv) > 3 else 0


def as_pcm(x):
    return np.clip(np.rint(x), -32768, 32767).astype('<i2').tobytes()


def reduce_noise(y):
    # Offline screening only. Estimate a nearby noise floor in each frequency
    # bin. Use overlapped Hann windows at the original sample rate.
    block, hop = 512, 128
    window = np.hanning(block).astype('f4')
    buff = np.pad(y, (block, block))
    frames = np.lib.stride_tricks.sliding_window_view(buff, block)[::hop]
    spectrum = np.fft.rfft(frames * window)
    p = np.abs(spectrum)**2
    for start in range(0, len(p), 125):
        noise = np.quantile(p[max(0, start-125):start+250], .15, axis=0) / .16252
        noise = np.convolve(noise, [.25, .5, .25], mode='same')
        ratio = noise / (p[start:start+125] + 1e-8)
        gain = np.maximum(.1, (1-1.6*ratio).clip(min=0))
        spectrum[start:start+125] *= gain
    x = np.fft.irfft(spectrum)*window
    out = np.zeros_like(buff)
    for j in range(4):
        row = x[j::4].ravel()
        out[j*hop:j*hop+len(row)] += row
    return out[block:-block] / 1.497


for language in ('en', 'ru'):
    src = root / (language + '-test')
    items = json.loads(src.with_suffix('.json').read_text())
    selected, used = [], set()
    with src.with_suffix('.pcm').open('rb') as f:
        for row in items:
            if row['id'] in used:
                continue
            used.add(row['id'])
            if len(used) <= skip:
                continue
            f.seek(round(row['begin'] * 32000))
            selected.append(np.frombuffer(f.read(round((row['finish']+.4-row['begin']) * 32000)), dtype='<i2').astype('f4'))
            if len(selected) == n:
                break
    rng = np.random.default_rng(20261228+skip)
    x = np.concatenate(selected)
    noise = rng.standard_normal(len(x), dtype='f4')
    noise /= np.sqrt(np.mean(noise*noise))
    # Each clip retains its original level. Scale the *noise* for each
    # recording. No gain or noise metadata is passed to either recognizer.
    local = np.concatenate([np.full_like(y, np.sqrt(np.mean(y*y))) for y in selected])
    global_level = np.sqrt(np.mean(x*x))
    db = 20*np.log10(local/global_level + 1e-12)
    levels = np.percentile(db,[10,50,90]).round(1).tolist()
    attenuated = np.rint(x/32)
    scaled = x/local*1500
    cases = {
        'original': lambda: x,
        'quiet': lambda: attenuated,
        'quietrestore': lambda: attenuated*32,
        'balanced': lambda: scaled,
        'local15': lambda: x+noise*local*10**(-15/20),
        'local5': lambda: x+noise*local*10**(-5/20),
        'denoise15': lambda: reduce_noise(x+noise*local*10**(-15/20)),
        'denoise5': lambda: reduce_noise(x+noise*local*10**(-5/20)),
        'denoise': lambda: reduce_noise(x),
        'global15': lambda: reduce_noise(x+noise*global_level*10**(-15/20)),
    }
    wanted = set(sys.argv[4:])
    for name, make in cases.items():
        if (wanted and name not in wanted) or (not wanted and name in ('original', 'quiet')):
            continue
        audio = as_pcm(make())
        start = time.perf_counter()
        result = subprocess.check_output([exe,'--transcribe',language,'--events'],input=audio)
        elapsed = time.perf_counter()-start
        assert result and b'"fallback":true' not in result
        key = language+'-'+label+'-'+name
        (root / (key+'.jsonl')).write_bytes(result)
        print(json.dumps(dict(id=key,clips=len(selected),skip=skip,levelPercentiles=levels,
              duration=round(len(audio)/32000,3),elapsed=round(elapsed,3))),flush=True)
