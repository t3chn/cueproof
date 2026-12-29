"""Build a standalone local listening sheet for the owner from public benchmark excerpts.

The generated HTML is a local audit aid outside all application archives.
No audio leaves the workstation. Run from the Cueproof repository root.
"""
import base64
import io
import json
import struct
import wave
from pathlib import Path

root = Path('target/corpus')
dest = Path('dist/Cueproof-Listen-RU.html')
sheet = Path('research/priority-examples.html').read_text(encoding='utf8')


def excerpt(name, index, offset, length):
    rows = json.loads((root / (name+'.json')).read_text(encoding='utf8'))
    record = rows[index-1]
    assert record['index'] == index and offset >= 0
    start = round((record['begin']+offset)*16000)
    end = min(start+round(length*16000), round(record['finish']*16000))
    with (root / (name+'.pcm')).open('rb') as source:
        source.seek(start*2)
        samples = source.read((end-start)*2)
    assert len(samples) == (end-start)*2
    values = [abs(x[0]) for x in struct.iter_unpack('<h', samples)]
    peaks = [max(values[i*len(values)//86:(i+1)*len(values)//86]) for i in range(86)]
    bars = [round(2 + 29*(x/max(peaks))**.65) for x in peaks]
    buf = io.BytesIO()
    with wave.open(buf,'wb') as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(16000)
        wav.writeframes(samples)
    return dict(audio=base64.b64encode(buf.getvalue()).decode('ascii'),
                duration=round((end-start)/16000,4), bars=bars)


items = [excerpt('ru-test',157,4.50,2.64), excerpt('en-vox',37,0,3),
         excerpt('en-vox',1638,0,3), excerpt('en-vox',12,10.19,3)]
assert sheet.count('/*SAMPLES*/[]') == 1
page = sheet.replace('/*SAMPLES*/[]',json.dumps(items,separators=(',',':')))
dest.write_text(page,encoding='utf8')
print(dest, dest.stat().st_size, 'bytes,', round(sum(i['duration'] for i in items),2), 's of speech')
