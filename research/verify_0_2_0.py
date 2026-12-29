import json, pathlib, subprocess, statistics, tempfile, time
P = pathlib.Path
exe = 'target/release/cueproof'
ref = P('examples/reference.srt').read_text()
shift = P('examples/shifted.srt').read_text()
src = json.loads(P('examples/reference.json').read_text())
with tempfile.TemporaryDirectory(dir='target') as tmp:
    d = P(tmp)
    a,b = d/'a.json',d/'a.srt'
    for name, data in [
        ('match',ref),('default shift',shift),('shift',shift),
        ('missing space',ref.replace('The ferry','Theferry')),
        ('merge', '1\n00:00:01,500 --> 00:00:05,500\nFirst light The ferry leaves.\n'),
        ('text and shift',shift.replace('light','lights')),
        ('two edits',ref.replace('light','night').replace('ferry','berry')),
        ('word outside',ref),('reversed words',ref),('missing text',ref.split('\n\n')[0])]:
        s=json.loads(json.dumps(src))
        w=s['segments'][0]['words']
        if name=='word outside': w[0]['start']=0
        if name=='reversed words': w[0].update(start=1.6,end=2);w[1].update(start=1,end=1.4)
        a.write_text(json.dumps(s)); b.write_text(data)
        args=[] if name=='default shift' else ['--tolerance-ms','250']
        r=subprocess.run([exe,*args,a,b],capture_output=True,text=True)
        print(name,r.returncode,[i['code'] for i in json.loads(r.stdout)['issues']])
    a.unlink(); b.unlink()
    rows=[]; segments=[]
    def ts(t):
        return f'{t//3600:02}:{t//60%60:02}:{t%60:02},000'
    for i in range(1000):
        t=i*3
        rows.append(f'{i+1}\n{ts(t)} --> {ts(t+2)}\nFirst light\n')
        segments.append(dict(start=t,end=t+2,text='First light',words=[dict(word='First',start=t,end=t+1),dict(word='light',start=t+1,end=t+2)]))
    raw=json.dumps(dict(segments=segments))
    for i in range(50):
        (d/f'{i}.json').write_text(raw)
        (d/f'{i}.srt').write_text('\n'.join(rows).replace('00:00:00,000','00:00:00,450',int(i<5)))
    times=[]
    for _ in range(5):
        start=time.perf_counter()
        r=subprocess.run([exe,'--redact','--tolerance-ms','250',d],capture_output=True,text=True)
        times.append(round(1000*(time.perf_counter()-start)))
        reports=list(map(json.loads,r.stdout.splitlines()))
        assert len(reports)==50 and r.returncode==1
        for stem,x in zip(sorted(map(str,range(50))),reports):
            assert x['timing']['checked_edges']==2000 and x['timing']['unchecked_edges']==0
            assert x['issues']==([dict(code='drift',cue=1,segment=1,at_ms=450,start_delta_s=.45,end_delta_s=0)] if int(stem)<5 else [])
    print(times,statistics.median(times),len(r.stdout),sum(f.stat().st_size for f in d.iterdir()))
