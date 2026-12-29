"""Run against facebook/voxpopuli 42f01879c780b4a2e90ec0b4f616c2ece526e4f1, en/test, CC0.
No names or speaker identifiers are written into the benchmark output.
"""
import hashlib
import io
import json
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import soundfile as sf

root = Path('target/corpus')
source = root / 'vox-en.parquet'
with source.open('rb') as raw:
    assert hashlib.file_digest(raw, 'sha256').hexdigest() == '02cc7290425ddb95beeabda1d1e81e5e068cd7a25380bcf1fb69071b62610ffa'

columns = ['audio', 'raw_text', 'normalized_text', 'is_gold_transcript', 'speaker_id']
samples, speech, seen, written = [], 0, set(), 0
with (root / 'en-vox.pcm').open('wb') as out:
    for batch in pq.ParquetFile(source, memory_map=True).iter_batches(batch_size=8, columns=columns, use_threads=False):
        for row in batch.to_pylist():
            data, rate = sf.read(io.BytesIO(row['audio']['bytes']), dtype='float32')
            assert np.isfinite(data).all()
            # libsndfile converts FLOAT to integer without rescaling by default.
            data = np.clip(np.rint(data * 32768), -32768, 32767).astype('<i2')
            if not samples:
                assert data.std() > 300
            assert rate == 16000 and data.ndim == 1
            text = (row['normalized_text'] or '').strip()
            if not text:
                continue
            start = out.tell()/32000
            out.write(data.astype('<i2', copy=False).tobytes())
            finish = out.tell()/32000
            out.write(bytes(12800))
            samples.append(dict(begin=start, finish=finish, index=len(samples)+1, text=text,
                                gold=row['is_gold_transcript'], original=row['raw_text']))
            seen.add(row['speaker_id'])
            speech += len(data)
            if not written and finish >= 600:
                written = len(samples)
                print('Comparison subset', written, 'first clips', flush=True)
        if len(samples) % 200 == 0:
            print('Prepared', len(samples), flush=True)

(root / 'en-vox.json').write_text(json.dumps(samples, ensure_ascii=False))
(root / 'en-subset.json').write_text(json.dumps(samples[:written], ensure_ascii=False))
with (root / 'en-vox.pcm').open('rb') as stream:
    (root / 'en-subset.pcm').write_bytes(stream.read(round((samples[written-1]['finish']+.4)*32000)))
print(len(samples), 'recordings,', len(seen), 'speaker ids,', speech/16000, 'audio seconds,',
      (root / 'en-vox.pcm').stat().st_size / 32000, 'with gaps')
