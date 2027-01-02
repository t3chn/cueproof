"""Compare packaged file:// recognition and the installed 0.4.2 reference.

Uses the checked-in redistributable examples with varying pauses. Repetition
is a throughput probe, not a new benchmark for language accuracy.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import wave


def digest(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def make(directory, seconds):
    paths = []
    for lang in ['ru', 'en']:
        src = Path(f'desktop/examples/satellite-{lang}.wav')
        dst = directory / f'{lang}-speech.wav'
        with wave.open(str(src), 'rb') as f:
            params = f.getparams()
            assert params[:3] == (1, 2, 16000)
            audio = f.readframes(f.getnframes())
        with wave.open(str(dst), 'wb') as f:
            f.setparams(params)
            i = 0
            while f.tell() < seconds * 16000:
                f.writeframes(audio)
                f.writeframes(bytes(((i * 721) % 7600 + 1600) * 2))
                i += 1
        paths.append(dst)
    return paths


def run(folder, name, html, exe, plan, extra):
    out = folder / name
    out.mkdir()
    env = dict(os.environ, CUEPROOF_WEB=str(html), CUEPROOF_QA_DIR=str(out),
               MEDIA=str(folder), PLAN=' '.join(plan), TIMEOUT='780000',
               AUDIT='1', PW_CURRENT='1', PERF='1', FAMILY='chrome')
    env.pop('NATIVE', None)
    env.pop('ALLOW_ERRORS', None)
    if exe:
        env['NATIVE'] = str(exe)
    env.update(extra)
    command = ['node', 'web/tests/bench.cjs']
    if env.get('CUEPROOF_BENCH_SAMPLE') == '1':
        command = [sys.executable, '-B', 'web/tests/resources.py']
    elif platform.system() == 'Darwin':
        command = [sys.executable, '-B', 'web/tests/measure.py', *command]
    subprocess.run(command, check=True, env=env)
    data = json.loads((out / 'metrics.json').read_bytes())
    assert len(data['tests']) == len(plan) and data['desktop'] == bool(exe)
    if not exe:
        session = json.loads((out / 'bench.json').read_bytes())
        assert session['success'] and session['env']['offline']
        kernels = session.get('kernels', [])
        if name != 'previous':
            fast = name == 'file'
            if not kernels or any(
                k.get('fast') != fast or k['bytes'] != 250327515 or k['inputBytes'] != 250327515
                for k in kernels
            ):
                raise ValueError('Expected kernel mode did not run: ' + str(kernels))
            names = {k['kernel'] for k in kernels}
            assert len(names) == 1
            if fast:
                assert names <= {'gemm', 'narrow', 'wide', 'mlas'}
            else:
                assert names == {'stock'}
            print('QA KERNELS', name, len(kernels), sorted(names), session['env'], flush=True)
        else:
            assert not any(k.get('fast') for k in kernels)
            print('QA KERNELS', name, session['env'], flush=True)
    for row in data['tests']:
        assert row['windows'] and row['words'] and row['cues'] and row['auditMs'] >= 0
        assert row['srt'] == digest(out / (row['id'] + '.srt'))
        if row['file'].endswith('-speech.wav'):
            assert row['windows'] > 3 and row['words'] > 40
    return data


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('html', type=Path)
    ap.add_argument('sha256')
    ap.add_argument('desktop', type=Path)
    ap.add_argument('output', type=Path)
    ap.add_argument('--seconds', type=int, default=180)
    ap.add_argument('--previous', type=Path, help='Optional earlier Web build as an independent control')
    ap.add_argument('--previous-sha256')
    args = ap.parse_args()
    root = args.output.resolve()
    html, desktop = args.html.resolve(), args.desktop.resolve()
    assert digest(html) == args.sha256
    if args.previous or args.previous_sha256:
        assert args.previous and digest(args.previous) == args.previous_sha256 != args.sha256
    version = subprocess.check_output([desktop, '--version']).decode().strip()
    assert version == 'Cueproof Desktop 0.4.2'
    root.mkdir(parents=True, exist_ok=False)
    paths = make(root, args.seconds)
    plan = ['ru.webm', 'en.webm', *[p.name for p in paths]]
    print('QA', sys.platform, platform.machine(), os.cpu_count(), version, args.sha256, flush=True)
    runs = {}
    for name, exe, env in [('desktop', desktop, {}), ('file', None, {}),
                           ('stock', None, {'CUEPROOF_TEST_STOCK': '1'})]:
        runs[name] = run(root, name, html, exe, plan, env)
        assert digest(html) == args.sha256
    if args.previous:
        previous = run(root, 'previous', args.previous.resolve(), None, plan, {})
        assert digest(args.previous) == args.previous_sha256
    summary = []
    for ix, item in enumerate(plan):
        d, w, ref = [v['tests'][ix] for v in runs.values()]
        assert w['sha256'] == d['sha256'] == ref['sha256']
        assert w['windows'] == ref['windows']
        if not ix:
            assert w['modelStarts'] == ref['modelStarts'] == 1
        assert w['srt'] == ref['srt']
        modes = ['file', 'stock']
        if args.previous:
            old = previous['tests'][ix]
            assert old['sha256'] == w['sha256'] and old['srt'] == w['srt']
            modes.append('previous')
        for name in modes:
            data = json.loads((root / name / (w['id'] + '.json')).read_bytes())
            content = {k: data[k] for k in ['words', 'formatted', 'duration', 'fallback', 'windows']}
            if name == 'file':
                seen = content
            else:
                assert seen == content
        row = dict(file=item, duration=round(w['duration'], 2), input=w['sha256'],
                   desktopMs=d['elapsed'], webMs=w['elapsed'], stockMs=ref['elapsed'],
                   speedup=round(ref['elapsed']/w['elapsed'], 3),
                   webOverDesktop=round(w['elapsed']/d['elapsed'], 3),
                   words=w['words'], cues=w['cues'], windows=w['windows'],
                   srt=w['srt'], nativeSrtEqual=w['srt']==d['srt'],
                   stockExact=True, webWorkersStarted=w['modelStarts'])
        if args.previous:
            row.update(previousMs=old['elapsed'], previousWorkersStarted=old['modelStarts'],
                       previousExact=True, previousSHA=args.previous_sha256,
                       previousSpeedup=round(old['elapsed']/w['elapsed'], 3))
        print('QA RESULT', json.dumps(row), flush=True)
        summary.append(row)
    print('Browser', runs['file']['browser'], 'SHA256', digest(html))
    (root / 'comparison.json').write_text(json.dumps(summary, indent=2) + '\n')


if __name__ == '__main__':
    main()
