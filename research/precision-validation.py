"""Prepare a fresh evaluation of the frozen priority filter. Python 3.11+.

Use --fetch for the named, versioned public corpora only. No server is
needed for preparation, transcription or replay. All inputs stay in target.
"""
import argparse
import hashlib
import json
from pathlib import Path

import corpora

ORIGINAL = Path('target/triage/validation')
ROOT = ORIGINAL
TRAIN = (corpora.VOX + 'en/train-00000-of-00030.parquet', 3233431440,
         '1b8c8c36caabc4796f42017ed10b78669369f4dce44a3df23f0bedd7b5c5051a')
FILES = {
    'en.parquet': (corpora.VOX + 'en/validation-00000-of-00001.parquet', 928462005,
                   'bc8bbe5fe23aba60c3e02e6f6239943bc92abc0aa327c926bd3a2d61e44d646b'),
    'ru.tsv': (corpora.FLEURS + 'ru_ru/train.tsv', 2358557, 'ad3fbc79df6727f4a168b5bd71ed14eb92cc264d'),
    'ru.tar.gz': (corpora.FLEURS + 'ru_ru/audio/train.tar.gz', 1427743798,
                  '1966e34c17d612317f03916fb45159c793947de77e1988fe76b3b53cf6c40b44')
}
FROZEN = {
    'target/triage/tuning/try/alignment.js': '4db65de33362b258150045fb2b225486fe437382118b6aade37af25e60fe99ad',
    'gui/alignment.js': '823bc7b837ff958d4c23ce0197014143136697d8c6ee2fe11397b222cb03f30d',
    'gui/verification.js': '4e2ded86e68fdfbde2b0ed1f038d741226935d1c75090bf275912f1340b1cbb4',
    'research/priority-trials.cjs': 'd63150a6456803f628b284d1c7973ad7cdb6c9c3463f9dd05883fe8c15d69d11',
}


def verify():
    for name, value in FROZEN.items():
        if hashlib.sha256(Path(name).read_bytes()).hexdigest() != value:
            raise ValueError('Frozen input changed: '+name)


def fetch():
    import shutil
    ROOT.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(ROOT).free < 12_000_000_000:
        raise RuntimeError('Not enough room for the validation set')
    corpora.STORE = ROOT
    for name, (url, size, sha) in FILES.items():
        if name.startswith('ru.'):
            ORIGINAL.mkdir(parents=True, exist_ok=True)
            corpora.STORE = ORIGINAL
        corpora.download(url, name, size, sha)



def digest(path):
    with path.open('rb') as raw:
        return hashlib.file_digest(raw, 'sha256').hexdigest()


def english():
    import io
    import pyarrow.parquet as pq
    import soundfile as sf

    fields = ['audio', 'normalized_text', 'is_gold_transcript']
    source = pq.ParquetFile(ROOT / 'en.parquet', memory_map=True)
    for batch in source.iter_batches(batch_size=8, columns=fields, use_threads=False):
        for row in batch.to_pylist():
            data, rate = sf.read(io.BytesIO(row['audio']['bytes']), dtype='float32')
            assert data.ndim == 1 and rate == 16000
            yield data, row['normalized_text'] or '', row['is_gold_transcript']


def russian():
    import io
    import tarfile
    import soundfile as sf

    known = {r['id'] for split in ('dev', 'eval', 'test')
             for r in json.loads(Path('target/corpus/ru-'+split+'.json').read_text())}
    rows = {}
    for line in (ORIGINAL / 'ru.tsv').read_text().splitlines():
        ident, file, original, _, _, samples, _ = line.split('\t')
        assert file not in rows
        rows[file] = (original, int(samples), ident not in known)
    with tarfile.open(ORIGINAL / 'ru.tar.gz', 'r|gz') as archive:
        for item in archive:
            if not item.isfile() or not item.name.endswith('.wav'):
                continue
            name = Path(item.name).name
            if name not in rows:
                continue
            text, length, fresh = rows.pop(name)
            with archive.extractfile(item) as stream:
                data, rate = sf.read(io.BytesIO(stream.read()), dtype='float32')
            assert rate == 16000 and data.ndim == 1 and len(data) == length
            yield data, text, fresh
    assert not rows, len(rows)


def prepare(lang):
    import re
    import numpy as np
    import soundfile as sf

    for name, (_, size, sha) in FILES.items():
        if name.startswith(lang+'.'):
            path = (ORIGINAL if lang == 'ru' else ROOT) / name
            assert path.stat().st_size == size
            if len(sha) == 40:
                assert hashlib.sha1(f'blob {size}\0'.encode()+path.read_bytes()).hexdigest() == sha
            else:
                assert digest(path) == sha

    def key(line):
        return re.sub(r'\W+', ' ', line.casefold().replace('ё', 'е')).strip()

    seen = set()
    for group in ['dev', 'eval', 'test']+(['vox'] if lang == 'en' else []):
        for x in json.loads(Path(f'target/corpus/{lang}-{group}.json').read_text()):
            seen.update(key(t) for t in [x.get('text'), x.get('original'), x.get('normalized')] if t)
    # On the second pass reserve a new text set in English and a different
    # rendering of the same text in Russian. Never count this as new RU text.
    second = ROOT != ORIGINAL
    known = set()
    if second:
        known.update(key(x['text']) for x in json.loads((ORIGINAL / (lang+'.json')).read_text()))
        if lang == 'en':
            seen.update(known)
    first_reading = {}
    stats = dict(source=0, rejected=0, repeated=0, quiet=0, numpy=np.__version__, soundfile=sf.__version__)
    records = []
    pcm = ROOT / (lang+'.pcm')
    caption = ROOT / (lang+'.json')
    meta = ROOT / (lang+'-stats.json')
    if any(p.exists() for p in [pcm, caption, meta]):
        raise FileExistsError('Validation fixture already exists')
    # Stream only, never unpack an archive into the filesystem.
    draft = pcm.with_suffix('.building')
    with draft.open('wb') as out:
        for data, original, accept in (english() if lang == 'en' else russian()):
            stats['source'] += 1
            text = original.strip()
            normalized = key(text)
            if not accept or not normalized:
                stats['rejected'] += 1
                continue
            if normalized in seen:
                stats['repeated'] += 1
                continue
            if second and lang == 'ru':
                if normalized not in known:
                    stats['rejected'] += 1
                    continue
                fingerprint = hashlib.sha256(data.tobytes()).digest()
                if normalized not in first_reading:
                    first_reading[normalized] = fingerprint
                    stats['repeated'] += 1
                    continue
                if first_reading[normalized] == fingerprint:
                    stats['repeated'] += 1
                    continue
            seen.add(normalized)
            assert np.isfinite(data).all()
            samples = np.clip(np.rint(data*32768), -32768, 32767).astype('<i2')
            begin = out.tell()/32000
            start, end = begin, begin + len(samples)/16000
            if lang == 'ru':
                # Use the same activity boundaries as the development corpus.
                rms = np.mean(samples[:len(samples)//320*320].astype('f4').reshape(-1, 320)**2, axis=1)
                active = np.flatnonzero(rms > max(30**2, np.percentile(rms, 95)*.006))
                if len(active):
                    start += max(0, (active[0]-2)*.020)
                    end = begin + min(len(samples)/16000, (active[-1]+3)*.020)
                else:
                    stats['quiet'] += 1
            assert end > start
            out.write(samples.tobytes())
            out.write(bytes(12800))
            records.append(dict(index=len(records)+1, start=round(float(start)*1000),
                                end=round(float(end)*1000), text=text))
    assert len(records) > 400
    if second:
        stats['priorText'] = sum(key(x['text']) in known for x in records)
        assert stats['priorText'] == (len(records) if lang == 'ru' else 0)
    draft.rename(pcm)
    caption.write_text(json.dumps(records, ensure_ascii=False))
    stats.update(included=len(records), seconds=pcm.stat().st_size/32000,
                 pcm=digest(pcm), cues=digest(caption))
    meta.write_text(json.dumps(stats, indent=2)+'\n')
    print(lang, stats)


def transcribe(lang, exe):
    import subprocess
    import time
    app = Path(exe).resolve(strict=True)
    stats = json.loads((ROOT / (lang+'-stats.json')).read_text())
    pcm = ROOT / (lang+'.pcm')
    assert digest(pcm) == stats['pcm']
    log = ROOT / (lang+'.jsonl')
    info = ROOT / (lang+'-speech.json')
    if info.exists() or log.exists():
        raise FileExistsError('Existing validation run')
    draft = log.with_suffix('.incomplete')
    before = time.monotonic()
    with draft.open('wb') as out, pcm.open('rb') as sound:
        subprocess.run([app, '--transcribe', lang, '--events'], stdout=out, stdin=sound, check=True)
    elapsed = round(time.monotonic()-before, 3)
    through = 0
    blocks = 0
    with draft.open() as events:
        for line in events:
            row = json.loads(line)
            assert row['through'] >= through
            through = row['through']
            blocks += 1
    assert abs(through-stats['seconds']) < .1
    draft.rename(log)
    receipt = dict(inputSeconds=through, seconds=elapsed, blocks=blocks, exe=digest(app), events=digest(log))
    info.write_text(json.dumps(receipt, indent=2)+'\n')
    print(lang, receipt)


def samples(lang):
    """Export review material locally in the blinded order, without source IDs."""
    import wave

    pcm = ROOT / (lang+'.pcm')
    assert digest(pcm) == json.loads((ROOT / (lang+'-stats.json')).read_text())['pcm']
    rows = json.loads((ROOT / (lang+'-blind.json')).read_text())
    clips = json.loads((ROOT / (lang+'-spans.json')).read_text())
    out = ROOT / (lang+'-excerpts')
    out.mkdir()
    with pcm.open('rb') as source, (out/'captions.txt').open('x', encoding='utf8') as index:
        for n, (row, regions) in enumerate(zip(rows, clips, strict=True), 1):
            assert n == row['n']
            index.write(f"{n:03d}\nSRT  {row['text']}\nASR  {row['heard']}\n\n")
            with wave.open(str(out/f'{n:03d}.wav'), 'wb') as wavefile:
                wavefile.setparams((1, 2, 16000, 0, 'NONE', 'not compressed'))
                for a, b in regions:
                    assert row['start'] <= a < b <= row['end']
                    source.seek(a*32)
                    wavefile.writeframes(source.read((b-a)*32))
                    wavefile.writeframes(bytes(6400))
    print(len(rows), 'blinded listening excerpts in', out)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fetch', action='store_true')
    parser.add_argument('--holdout', action='store_true')
    parser.add_argument('--samples', choices=['ru', 'en'])
    parser.add_argument('--prepare', choices=['ru', 'en'])
    parser.add_argument('--transcribe', choices=['ru', 'en'])
    parser.add_argument('--exe', type=Path, default=Path('dist/Cueproof.app/Contents/MacOS/Cueproof'))
    args = parser.parse_args()
    verify()
    if args.holdout:
        FILES['en.parquet'] = TRAIN
        ROOT = ORIGINAL.with_name('holdout')
        ROOT.mkdir(parents=True, exist_ok=True)
    if args.fetch:
        fetch()
    if args.prepare:
        prepare(args.prepare)
    if args.transcribe:
        transcribe(args.transcribe, args.exe)
    if args.samples:
        samples(args.samples)
