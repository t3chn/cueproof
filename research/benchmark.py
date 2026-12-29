"""Run the native speech benchmark against prepared, project-local fixtures.

Usage: python3 research/benchmark.py path/to/Cueproof --label rerun --check
Prepare PCM and references with corpora.py, fleurs.py, vox.py and vad.py first.
No external services. Outputs stay under target/corpus.
"""
import argparse
import os
from pathlib import Path
import re
import subprocess
import time

ROOT = Path('target/corpus')


def command(args, dest, **kwargs):
    print('Running', *args, flush=True)
    with dest.open('wb') as out:
        subprocess.run(args, stdout=out, check=True, **kwargs)


def score(exe, label, items, verify):
    for key in items:
        lang, group = key.split('-')
        ident = key + '-' + label
        pcm = ROOT / (key + '.pcm')
        if group == 'film':
            pcm = Path('target/desktop') / ('ru-90.pcm' if lang == 'ru' else 'en-42.pcm')
        with pcm.open('rb') as sound:
            before = time.perf_counter()
            command([exe, '--transcribe', lang, '--events'], ROOT / (ident + '.jsonl'), stdin=sound)
            elapsed = time.perf_counter() - before
        (ROOT / (ident + '.time')).write_text(f'real {elapsed:.3f}\n')
        print(f'{pcm.stat().st_size / 32000:.2f}s of input in {elapsed:.3f}s', flush=True)
        if group in {'vox', 'subset'}:
            command(['node', 'research/vox-score.cjs', ident], ROOT / (ident + '-score.jsonl'))
        elif group != 'film':
            command(['node', 'research/fleurs-score.cjs', ident], ROOT / (ident + '-score.txt'))

    groups = [key + '-' + label for key in items if key.split('-')[1] in {'test', 'eval', 'dev'}]
    if groups:
        command(['node', 'research/triage.cjs', *groups], ROOT / f'triage-{label}.jsonl')
        if all((ROOT / (key.removesuffix('-'+label)+'-vad55.json')).exists() for key in groups):
            command(['node', 'research/edges.cjs', *groups], ROOT / f'edges-{label}.jsonl')
            command(['node', 'research/drift.cjs', *groups], ROOT / f'drift-{label}.jsonl')
    films = [key+'-'+label for key in items if key.endswith('-film')]
    if films:
        command(['node', 'research/quality.cjs', *films], ROOT / f'film-{label}.txt')
        command(['node', 'research/drift.cjs', *films], ROOT / f'drift-film-{label}.jsonl')
    if verify:
        for group in ('eval', 'test'):
            keys = [f'{lang}-{group}' for lang in ('ru','en')]
            if not all(key in items for key in keys):
                continue
            env = dict(os.environ, EXE=str(exe), LABEL=label, PASS=label, TRIAL='1', TRIAL_SPLIT=group)
            prefix = f'checker-{group}-{label}'
            command(['node', 'research/recheck.cjs', *(key+'-'+label for key in keys)],
                    ROOT / (prefix+'.log'), env=env)
            command(['node', 'research/trial.cjs'], ROOT / (prefix+'.jsonl'), env=env)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('exe', type=Path)
    parser.add_argument('--label', required=True, help='New experiment identifier')
    parser.add_argument('--check', action='store_true', help='Run optional independent Whisper checks')
    options = [f'{lang}-{group}' for group in ('test', 'eval', 'dev', 'film') for lang in ('ru','en')]
    parser.add_argument('--sets', nargs='+', default=options[:6], choices=options+['en-subset','en-vox'])
    args = parser.parse_args()
    if not re.fullmatch('[a-z][a-z0-9]{0,24}', args.label):
        parser.error('Use lowercase letters and digits')
    if len(set(args.sets)) != len(args.sets) or any((ROOT / f'{key}-{args.label}.jsonl').exists() for key in args.sets):
        parser.error('Duplicate set or label already used')
    score(args.exe.resolve(strict=True), args.label, args.sets, args.check)
