"""Partition the existing test MP4 for interleaved end-to-end tests, without re-encoding."""
import csv
import json
from pathlib import Path
import subprocess

from stress import ff, stamp

base = Path('target/triage')
out = base / 'chunks'
rows = json.loads(Path('target/corpus/en-vox.json').read_text())
assert len(rows) == 1842
assert (base/'small.mp4').is_file()
out.mkdir()
subprocess.run([ff.resolve(), '-nostdin', '-loglevel', 'error', '-n', '-i', '../small.mp4',
                '-map','0:v:0','-map','0:a:0','-c','copy','-f','segment','-segment_time','480',
                '-segment_list','parts.csv','-reset_timestamps','1','%02d.mp4'],cwd=out,check=True)
items = []
with (out/'parts.csv').open() as source:
    for i, (name, a, b) in enumerate(csv.reader(source)):
        assert name == f'{i:02}.mp4'
        start, end = round(float(a)*1000), round(float(b)*1000)
        found = []
        for row in rows:
            x = max(0,round(row['begin']*1000)-start)
            y = min(end,round(row['finish']*1000))-start
            if y-x > 100:
                found.append(f"{len(found)+1}\n{stamp(x)} --> {stamp(y)}\n{row['text']}\n\n")
        assert found and 0 < end-start < 485000
        (out/f'{i:02}.srt').write_text(''.join(found),encoding='utf8')
        items.append(dict(id=f'{i:02}',start=start,end=end,rows=len(found)))
assert len(items) == 39 and abs(items[-1]['end']-18484480)<200
assert all(x['end']==y['start'] for x,y in zip(items,items[1:]))
(out/'join.txt').write_text(''.join(f"file '{x['id']}.mp4'\n" for x in items))
result=subprocess.check_output([ff.resolve(),'-nostdin','-loglevel','error','-f','concat','-safe','1',
        '-i','join.txt','-map','0:a:0','-c:a','copy','-f','hash','-hash','sha256','-'],cwd=out,text=True)
print(result, 'parts', len(items), 'milliseconds', items[-1]['end'])
assert result.strip().split('=')[-1]=='378a6d35f578091c9c813bd4ed1d93a2463458404546929ff268ae46c233d15f'
(out/'parts.json').write_text(json.dumps(items)+'\n')
