"""Run inside target/asr, after building whisper.cpp and preparing WAV inputs."""
import hashlib
import json
from pathlib import Path
import statistics
import subprocess
import time

for model in ['base-q5_1', 'small-q5_1']:
    path = Path(model + '.bin')
    record = next(f for f in json.loads(Path('hf.json').read_text())['siblings']
                  if f['rfilename'] == 'ggml-' + path.name)
    assert hashlib.sha256(path.read_bytes()).hexdigest() == record['lfs']['sha256']
    for beam in [1, 5]:
        for lang, duration in [('ru',90), ('en',42)]:
            name = lang + '-' + model + ('-beam' if beam == 5 else '')
            cmd = ['build/bin/whisper-cli', '-m', str(path), '-l', lang,
                   '-f', f'{lang}-{duration}.wav', '-t', '4', '-bs', str(beam),
                   '-bo', str(beam), *(['-nf'] if beam == 1 else []),
                   '-sow', '-ml', '1', '-oj', '-of', name]
            times, outputs = [], set()
            for run in range(3):
                with open(name+'.log', 'w') as log:
                    start = time.monotonic()
                    subprocess.run(cmd, check=True, stdout=log, stderr=log)
                    times.append(time.monotonic()-start)
                outputs.add(Path(name+'.json').read_bytes())
            print(name, times, 'variants', len(outputs), flush=True)
            Path(name+'.time').write_text(str(statistics.median(times)))
            Path(name+'.samples').write_text(json.dumps(times))
