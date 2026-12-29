"""Controlled perturbations of 48 distinct test prompts per language.

Keep the speech real, vary one channel condition at a time. The background
speaker is part of the stress test, never part of the scoring reference.
"""
from pathlib import Path
import json
import subprocess
import sys
import time
import numpy as np

root = Path('target/corpus')
ff = next(Path('target/qa-tools/imageio_ffmpeg/binaries').glob('ffmpeg-*'))
exe = Path(sys.argv[1]).resolve(strict=True)


def process(pcm, spec):
    return subprocess.check_output([
        ff, '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 's16le',
        '-ar', '16000', '-ac', '1', '-i', 'pipe:0', '-af', spec, '-f', 's16le',
        '-ar', '16000', '-ac', '1', 'pipe:1'
    ], input=pcm)


def samples(x):
    return np.clip(np.rint(x), -32768, 32767).astype('<i2').tobytes()


def add(x, noise, db):
    energy = np.mean(x*x)
    floor = np.mean(noise*noise)
    gain = np.sqrt(energy / floor) * 10 ** (-db/20)
    return samples(x + gain*noise)


for language in ('ru', 'en'):
    base = root / (language + '-test')
    rows = json.loads(base.with_suffix('.json').read_text())
    selected, used = [], set()
    with base.with_suffix('.pcm').open('rb') as f:
        for row in rows:
            if row['id'] in used:
                continue
            used.add(row['id'])
            f.seek(round(row['begin'] * 32000))
            selected.append(f.read(round((row['finish']+.4-row['begin']) * 32000)))
            if len(selected) == 48:
                break
    raw = b''.join(selected)
    x = np.frombuffer(raw, dtype='<i2').astype('f4')
    # A reproducible broadband noise floor, then a quieter, unrelated
    # reading. SNR refers to mean power over the entire set including gaps.
    background = np.roll(x, sum(map(len, selected[:17])) // 2 + 3600)
    noise = np.random.default_rng(20261228).standard_normal(len(x), dtype='f4')
    cases = {
        'original': lambda:raw, 'quiet':lambda:samples(x/32),
        'phone':lambda:process(raw,'highpass=f=300,lowpass=f=3300,aresample=8000'),
        'faster':lambda:process(raw,'atempo=1.35'),
        'noise15':lambda:add(x,noise,15), 'noise5':lambda:add(x,noise,5),
        'overlap10':lambda:add(x,background,10)
    }
    for name, make in cases.items():
        audio = make()
        start = time.perf_counter()
        result = subprocess.check_output([exe,'--transcribe',language,'--events'],input=audio)
        elapsed = time.perf_counter()-start
        assert result and b'"fallback":true' not in result
        key = language+'-condition-'+name
        (root / (key+'.jsonl')).write_bytes(result)
        print(json.dumps(dict(id=key,clips=len(used),duration=round(len(audio)/32000,3),
                              elapsed=round(elapsed,3))),flush=True)
