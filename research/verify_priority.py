"""Verify the local priority benchmark. Run from the project root with Python 3.11+."""
import argparse
from collections import Counter
import json
import os
from pathlib import Path
from statistics import median
import subprocess

from verify_desktop import check_archives, check_sources, digest

BASE = Path('research')
WORK = Path('target/triage')


def read(name):
    return json.loads((BASE / ('2026-12-28-' + name + '.json')).read_text(encoding='utf8'))


def totals(report, exclude_film=False):
    rows = [v for k, v in report['inputs'].items() if not (exclude_film and k == 'film')]
    return (sum(s['cues'] for s in rows), sum(s['old']+s['gapsBefore'] for s in rows),
            sum(s['current']+s['gapsAfter'] for s in rows))


def trials(report):
    n = clear = 0
    assert len(report['trials']) == 12
    for name, rows in report['trials'].items():
        for r in rows.values():
            assert r['before'] + r['up'] - r['down'] == r['after']
            assert 0 <= r['after'] <= r['fullAfter'] <= r['n']
            assert 0 <= r['before'] <= r['fullBefore'] <= r['n']
            assert 0 <= r['lostFull'] <= r['fullBefore']
        assert rows['clear']['n'] <= rows['all']['n']
        if name != 'original':
            n += rows['all']['n']
            clear += rows['clear']['n']
    return n, clear


def check_review(data):
    old = read('prior-state')
    listening, added = read('listening'), read('followup-listening')
    report = data['review']
    assert report['sources'] == [data['sourceFiles']['gui/'+n+'.js'] for n in ('alignment', 'verification')]
    assert report['sources'] == data['separate']['sources']
    assert old['engine'] == data['before']['sources']
    assert old['samples']['film']['words'] == listening['wordsSha256'] == data['fixture']['wordHash']
    assert data['fixture']['subtitleSha256'] == listening['subtitleSha256']
    assert totals(report, True) == (1986, 259, 218)
    assert totals(data['separate']) == (186, 23, 25)
    assert trials(report) == (23915, 9603)
    assert trials(data['separate'])[0] == 1327
    for mode, rows in report['trials'].items():
        if mode != 'original':
            assert rows['all']['lostFull'] == 0, mode
    for mode in ('amount', 'negative', 'value', 'omit', 'prefix', 'whole'):
        r = report['trials'][mode]['clear']
        assert r['after'] == r['n'] > 0, mode
    assert report['trials']['replace']['clear']['after'] == 1542
    film = report['film']
    before = data['before']['film']
    assert (before['priority'], before['disputes'], before['sensitive']) == (510, 1634, 167)
    assert (film['priority'], film['disputes'], film['sensitive']) == (337, 1631, 106)
    assert film['matched'] == before['matched'] == 587
    assert not film['unrated'] and not film['droppedImportant']
    combined = Counter()
    promoted = {json.dumps(k) for k in film['addedKeys']}
    assert len(promoted) == len(film['addedKeys']) == 31
    active = [r for r in added['film'] if json.dumps(r[0]) in promoted]
    assert len(active) == len(promoted)
    assert not promoted.intersection(json.dumps(r[0]) for r in listening['items'])
    for field, rows in [('old', listening['items']), ('new', active)]:
        assert Counter(r[1] for r in rows) == {k:v['total'] for k,v in film[field].items()}
        for label, entry in film[field].items():
            assert entry['full'] == entry['total'] >= entry['priority']
            combined[label] += entry['priority']
    identities = {json.dumps(x[0]) for x in listening['items'] + added['film']}
    assert len(identities) == 544
    assert combined == dict(A=32, N=10, E=166, U=29, D=100)
    assert sum(combined.values()) == film['priority']
    assert sum(v['priority'] for v in film['old'].values()) == 306
    assert film['old']['D']['priority'] == 88
    assert sum(x['total'] for x in film['lateSubset'].values()) == 170
    assert film['lateSubset']['D']['priority'] == film['lateSubset']['D']['total'] == 26
    outside = read('outside-listening')
    assert outside['eligible'] == {'text': 740, 'gaps': 356}
    assert len(film['outside']) == len(outside['items']) == 48
    for group, count in [('outside',3), ('adjacent',1)]:
        flagged = [x[2] for x in film[group] if x[1]=='D']
        assert len(flagged) == count and all(flagged)
    assert sum(film['old'][k]['total']-combined[k] for k in ('A','N')) == 54
    assert [a for a,b in film['completed'] if a == b] == [624, 635, 644, 1638]
    assert film['oldPlayback']['wholeSeconds'] == sum(old['baselineButtonMs'])/1000 == 6568.769
    assert film['playback'] == dict(findings=337, shortened=308, buttons=392,
                                    wholeSeconds=4292.879, focusSeconds=1024.615)
    played = data['continuousPlayback']
    assert played['clips'] == film['playback']['buttons'] and played['rows'] == film['priority']
    assert played['rate'] == 1 and not played['requests']
    assert played['audioSeconds'] == film['playback']['focusSeconds']
    assert played['elapsedMs'] > 1000*played['playedSeconds'] > 1000*played['audioSeconds']
    assert -.65 < played['startOffset'][0] <= played['startOffset'][1] < .65
    assert -.12 < played['endOffset'][0] <= played['endOffset'][1] < 1.1
    for result in (before, film):
        check = result['optional']
        assert sum(check['agreementByLabel'].values()) == check['agree']
        assert result['priority'] - len(check['removed']) == check['priority']
        assert check['agree'] <= check['examined'] <= result['priority']
    assert before['optional']['agreementByLabel']['D'] == 15
    optional = film['optional']
    labels = optional['byLabel']
    def profile(row):
        return sum(row.values()), row['D'], row['A']+row['N']
    assert profile(labels['retained']) == (336, 100, 42)
    assert profile(labels['sensitive']) == (106, 51, 23)
    assert profile(combined-Counter(labels['uncertain'])) == (102, 25, 10)
    assert profile(combined-Counter(labels['lowConfidenceOutsideSensitive'])) == (191, 73, 28)
    assert profile(optional['agreementByLabel']) == (55, 19, 2)
    assert (optional['ranges'], optional['examined']) == (311, 323)
    for direction, total, alarms in [('Down',61,42),('Up',23,12)]:
        counts = sum((Counter(v) for k,v in report['otherListening'].items()
                      if k.endswith(direction)), Counter())
        assert sum(counts.values()) == total and counts['A']+counts['N'] == alarms
    print('Priority 510 -> 337, 306 retained + 31 promoted, 88/88 D retained, 54/96 A or N downgraded')
    print('Review audio 1024.615 s across 392 clips. Main trials 23915, previously clear 9603.')


def check_omissions(data):
    groups = [
        (data['review'], ['film', 'ru-eval', 'en-eval', 'ru-test', 'en-test']),
        *[(data[stage][lang], [folder+'/'+lang]) for stage, folder in
          [('updated','validation'), ('holdout','holdout')] for lang in ['ru','en']],
    ]
    for set_data, sources in groups:
        scores = set_data['trials']['drop']['clear']
        items = [data['boundaryWords'][name] for name in sources]
        for version, direct in [('prior', 'fullBefore'), ('current', 'fullAfter')]:
            assert sum(x[version]['clear'] for x in items) == scores['n']
            assert sum(x[version]['seen'] for x in items) == scores[direct]
            for item in items:
                row = item[version]
                assert all(a < b for _,a,b,_ in row['gaps'])
                numbers = row['missing']+[i for i,_,_,_ in row['gaps']]
                assert len(set(numbers)) == len(numbers) == row['clear'] - row['seen']
                assert item['lost'] == [i for i in item['current']['missing'] if i not in item['prior']['missing']]
        print('Boundary audit', sources[0], scores['n'], 'trials,', scores['fullAfter'], 'on cue,',
              sum(len(x['current']['gaps']) for x in items), 'separate exact word/time matches')


def check_speed(data):
    speed = data['speed']
    signature = data['fixture']['wordHash']
    for group in ['old', 'new']:
        items = speed[group]
        expected = 510 if group == 'old' else 337
        for item in items:
            assert item['size'] == data['fixture']['bytes'] > 10_000_000_000
            assert item['physicalBytes'] >= .99*item['size']
            assert item['wordHash'] == signature
            assert item['requests'] == 1070 and item['newRequests'] == 0
            assert item['markers'] == [1, 921, 1842] and item['startOnKey']
            assert len(item['warm']) == 11 and item['warmMedian'] == median(item['warm'])
            assert len(item['workerMs']) == 12
            assert item['workerMedian'] == median(item['workerMs'][1:])
            assert item['filters'][1] == 'Сначала важное '+str(expected)
            first = item.get('whisper', item)['filters']
            # Cached checks of unchanged lines survive a new SRT.
            assert item['edited'][1] == 'Сначала важное '+str(int(first[1].split()[-1])+3)
            assert item['playback'] > 18469
            if group == 'new':
                assert item['ending']['index'] == 1638
                assert item['ending']['start'] < 16474.883 < item['ending']['end']
                assert abs(item['clip']['actual'] - item['clip']['expected']) < .65
        times = [r['elapsedMs'] for r in items]
        assert median(times) == speed['firstMedianMs'][group]
        batches = [x for x in speed['browser'] if x['label'].startswith(group+'-')]
        assert len(batches) == 2
        for batch in batches:
            assert len(batch['samples']) == 10 and batch['digest'] == signature and not batch['requests']
            for i, shot in enumerate(batch['samples']):
                assert (' '+str(expected+3*(i%2))+' ') in shot['heading']
                assert shot['dom'] <= shot['paint']
        for key in ['dom', 'paint']:
            pooled = [r[key] for x in batches for r in x['samples']]
            assert median(pooled) == speed['browserMedianMs'][group][key]
        print(group, 'first ms', times, 'browser median ms', speed['browserMedianMs'][group]['paint'])
    order = speed['order']
    assert order == ['base-first','new-first','new-last','base-last']
    for version in ('old','new'):
        values = [r['elapsedMs'] for r in speed[version] if r['id'] in order]
        assert len(values) == 2 and median(values) == speed['pairedMedianMs'][version]
    assert all(len(speed['pairedLoad'][name]) == 2 for name in order)
    probe = speed['responsiveness']
    assert probe['requests'] == 1070 and probe['filters'][1] == 'Сначала важное 337'
    assert probe['samples'] > 50 and 0 < probe['first90'] < probe['elapsedMs']
    assert probe['peakChromeMiB'] > 0 and probe['peakAppMiB'] > 0
    assert probe['appTiming']['foreground'] and probe['appTiming']['ticks'] > 500
    assert [r['index'] for r in probe['landmarks']] == [1,921,1842]
    for seek in probe['landmarks']:
        assert 0 < seek['position'] < 1 and seek['stillScanning']
        assert 0 <= seek['seekMs'] <= seek['playMs'] <= seek['frameMs']
        assert abs(seek['frame']-seek['at']) < .6 and seek['end'] > seek['at']+.25
    paired = speed['alignment']
    assert paired['rounds'] == 16 and paired['words'] == signature
    assert paired['source'] == [data['before']['sources'][0], data['review']['sources'][0]]
    assert data['development']['sources'][0] != data['review']['sources'][0]
    assert paired['mediansMs'] == [median(paired[k]) for k in ('beforeMs', 'afterMs')]
    assert paired['findings'] == [1748, 1745]
    assert (paired['matched'], paired['shift'], paired['anchors']) == (587, 0, 1122)
    assert data['ranges']['iterations'] == 6000 and sum(data['ranges']['recordings'].values()) == 3828
    for optional, ui in [(data['review']['film']['optional'], speed['new'][0]['whisper']),
                         (data['before']['film']['optional'], speed['priorOptional'])]:
        assert optional['ranges'] == ui['requests']
        assert int(ui['filters'][1].split()[-1]) == optional['priority']
        assert int(ui['filters'][2].split()[-1]) == optional['agree']


def summarize_pairs(pairs):
    assert len(pairs) == 39
    assert pairs[0]['start'] == 0 and abs(pairs[-1]['end']-18484480) < 200
    assert all(x['end'] == y['start'] for x,y in zip(pairs,pairs[1:]))
    for i, row in enumerate(pairs):
        assert row['oldFirst'] == (i % 2 == 0)
        for k in ['wordHash','windows','words','formatted','seconds']:
            assert row['old'][k] == row['new'][k], (i,k)
        for k in ('old','new'):
            run = row[k]
            assert not run['fallback'] and run['windows'] > 0 and run['words'] > 0
            assert abs(run['seconds']-(row['end']-row['start'])/1000) < .25
            assert run['elapsedMs'] >= run['decodeAndASRMs'] >= run['engineMs'] > 0
    totals = {group:{key:sum(r[group][key] for r in pairs)
        for key in ('windows','words','formatted','elapsedMs','decodeAndASRMs','engineMs')}
        for group in ['old','new']}
    ratios = [r['new']['elapsedMs']/r['old']['elapsedMs'] for r in pairs]
    balanced = [(x['new']['elapsedMs']+y['new']['elapsedMs'])/
                (x['old']['elapsedMs']+y['old']['elapsedMs']) for x,y in zip(pairs[::2],pairs[1::2])]
    # Recognition dominates elapsed time. Also report the cost outside that
    # same decoder/recognizer on the paired inputs, without subtracting medians.
    outside = {k:[r[k]['elapsedMs']-r[k]['decodeAndASRMs'] for r in pairs] for k in ('old','new')}
    result = dict(totals=totals, faster=sum(x<1 for x in ratios), medianRatio=round(median(ratios),5),
                  slowerByOverTenPercent=sum(x>1.1 for x in ratios),
                  rangeRatios=[round(f(ratios),5) for f in (min,max)],
                  setupAndReviewMs={k:dict(total=sum(x), median=median(x)) for k,x in outside.items()},
                  pairedOutsideDeltaMs=median(y-x for x,y in zip(outside['old'],outside['new'])),
                  orderMedians={k:round(median(v for r,v in zip(pairs,ratios)
                                   if r['oldFirst'] == (k=='oldFirst')),5) for k in ('oldFirst','newFirst')},
                  balancedMedianRatio=round(median(balanced),5),
                  aggregateRatio=round(totals['new']['elapsedMs']/totals['old']['elapsedMs'],5))
    print('Paired real app scans', result)
    return result


def check_validation(data):
    allowed = set(read('listening')['labels'])
    stages = [
        ('validation', 'listeningValidation', 'intervals'),
        ('updated', 'listeningUpdated', 'updatedIntervals'),
        ('holdout', 'listeningHoldout', 'holdoutIntervals'),
    ]
    for stage, decisions, evidence in stages:
        ratings = read('holdout-listening' if stage == 'holdout' else 'validation-listening')
        assert set(data[stage]) == {'ru', 'en'}
        for lang, result in data[stage].items():
            assert result['language'] == lang
            meta, run = result['meta'], result['run']
            assert meta['source'] == meta['included'] + meta['rejected'] + meta['repeated']
            assert abs(meta['seconds'] - run['inputSeconds']) < .1
            assert run['exe'] == data['validationExecutable']
            assert result['trials']['original']['all']['n'] == meta['included']
            before, after = result['priority']
            counts = result['counts']
            assert before - counts['down'] == after - counts['up'] == counts['kept']
            if stage != 'validation':
                assert result['filter'] == data['review']['sources']
                assert result['sameAsSampled'] == [
                    '4db65de33362b258150045fb2b225486fe437382118b6aade37af25e60fe99ad',
                    result['filter'][1],
                ]
            if stage == 'holdout':
                assert meta['priorText'] == (meta['included'] if lang == 'ru' else 0)
                assert meta['pcm'] != data['validation'][lang]['meta']['pcm']
            labels = ''.join(ratings[lang].split())
            keys = result['keys']
            assert len(labels) == len(keys) and set(labels) <= allowed
            assert len(set(json.dumps(key) for key, _ in keys)) == len(labels)
            limits = dict(down=42, up=16, kept=12, low=8, lostFull=counts['lostFull'])
            if stage == 'holdout':
                limits['revised'] = 24
            assert counts.keys() == limits.keys()
            for _, groups in keys:
                assert len(set(groups) & {'down','up','kept','low'}) == 1
                assert set(groups) <= counts.keys()
            rows = {}
            for group, limit in limits.items():
                sample = [rating for rating, (_, groups) in zip(labels, keys) if group in groups]
                if stage != 'updated':
                    assert min(limit, counts[group]) <= len(sample) <= counts[group]
                rows[group] = dict(Counter(sample))
            assert rows == data[decisions][lang]
            if stage == 'updated':
                first = data['validation'][lang]
                assert all(result[k] == first[k] for k in ['run','words','meta','seed'])
                assert [k for k,_ in keys] == [k for k,_ in first['keys']]
                missed = [i for i, (_, groups) in enumerate(first['keys'])
                          if 'down' in groups and labels[i] == 'D']
                assert len(missed) == (8 if lang == 'en' else 2)
                assert all('kept' in keys[i][1] for i in missed)
            checked = data[evidence][lang]
            assert len(checked) == counts['lostFull']
            lost = [(i, key) for i, (key, groups) in enumerate(keys, 1) if 'lostFull' in groups]
            assert lost == [(r['ordinal'], r.get('cue', r['interval'])) for r in checked if r['ordinal']]
            for record in checked:
                if record['tail']:
                    assert set(record['tail']) <= set(record['overlap'])
                if record['number']:
                    assert set(record['number']) <= set(record['overlap'])
                if record.get('partial'):
                    assert lang == 'en' and record['ordinal'] == 45
                    assert record['partial'] == dict(ids=[1410],retained='drc',fragment='s',ms=29)
                    assert record['overlap'] == record['partial']['ids']
                if stage == 'holdout':
                    if lang == 'en':
                        assert record['tail'] and not record.get('partial')
                    else:
                        assert labels[record['ordinal']-1] == 'A'
                        assert record['number'] or record.get('unit') or record.get('captionNumber')
                if stage in ('validation', 'updated'):
                    assert len(record['overlap']) == 1
                    match = 'tail' if lang == 'en' else 'unit' if 'unit' in record else 'number'
                    assert record['overlap'] == (record['partial']['ids'] if record.get('partial') else record[match])
                    if record['ordinal']:
                        assert labels[record['ordinal']-1] == ('D' if lang == 'en' else 'A')
            if stage == 'validation':
                assert result['trials']['original']['all']['down'] == counts['down'] - sum(
                    'down' in keys[i-1][1] for i, _ in lost)
            if stage != 'holdout':
                assert not any(t['all']['lostFull'] for t in result['trials'].values())
            print(stage, lang, meta['included'], 'cues, priority', before, '->', after,
                  'controlled edits', trials(result)[0], 'sampled downgrades', rows['down'])


def check_platforms(data):
    checks = data['platformChecks']
    rows = list(checks['systems'].values())
    assert len(rows) == 6
    assert all(x['srt'] == rows[0]['srt'] and set(x['srt']) == {'ru','en'} for x in rows)
    for row in rows:
        assert set(row['tests']) >= {'walkthrough','example','priority','coverage'}
        assert row['build'] in ('current', 'earlier engine check')
        if row['runtime'] == 'native':
            assert row['build'] == 'current'
            assert len(row['formats']) == 17
            assert [x['marked'] for x in row['prefixes']] == [28, 13]
            assert [x['original'] for x in row['prefixes']] == [2, 3]
            assert all(not x['outsideRisk'] for x in row['prefixes'])
    assert checks['unit'] == dict(js=47, rustDesktop=7, rustCli=4)
    earlier = checks['previousExecutables']
    for pkg in data['packages']:
        if 'macos' not in pkg['name']:
            assert earlier[pkg['name']] == pkg['executable']
        else:
            assert earlier[pkg['name']] == data['validationExecutable']
    current = sum(x['build'] == 'current' for x in rows)
    assert current == 6 or any('HTTP 500' in m for m in checks['limitations'])
    print(current, 'current runtime checks,', 6-current, 'earlier engine checks. Both demo exports identical.')


def check_common(data, folder):
    """Check the built web frontend, models, audio examples and executable in each archive."""
    import hashlib
    import tarfile
    import zipfile
    hashes = data['platformChecks']['common']
    assert {'review.js', 'index.html', 'decode.js', 'v4_ctc.int8.onnx', 'small-q5_1.bin'} <= set(hashes)
    for package in data['packages']:
        name = package['name']
        mac = 'macos' in name
        head = 'Cueproof.app/Contents/Resources/' if mac else 'Cueproof/resources/'
        entries = {head+file: value for file,value in hashes.items()}
        exe = ('Cueproof.app/Contents/MacOS/Cueproof' if mac else
               'Cueproof/Cueproof.exe' if 'windows' in name else 'Cueproof/Cueproof')
        entries[exe] = package['executable']
        entries[head+'START.txt' if mac else 'Cueproof/START.txt'] = data['sourceFiles']['desktop/START.txt']
        if name.endswith('.zip'):
            with zipfile.ZipFile(folder/name) as archive:
                if mac:
                    assert archive.getinfo(exe).external_attr >> 16 & 0o100
                for key,expected in entries.items():
                    with archive.open(key) as stream:
                        assert hashlib.file_digest(stream, 'sha256').hexdigest() == expected, key
        else:
            with tarfile.open(folder/name, 'r|gz') as archive:
                for item in archive:
                    if item.name not in entries:
                        continue
                    if item.name == exe:
                        assert item.mode & 0o100
                    with archive.extractfile(item) as stream:
                        assert hashlib.file_digest(stream, 'sha256').hexdigest() == entries.pop(item.name)
                assert not entries
    print('Shared browser files and model digests match in all four archives')


def replay(data):
    env = os.environ.copy()
    for name in ('CHECKS','SPEECH','CONTROL','GUI','BEFORE','ALIGNMENT','TIMING_RULE'):
        env.pop(name, None)
    def run(script, *args, **options):
        return subprocess.check_output(['node', 'research/'+script+'.cjs', *args], env=dict(env, **options))
    score = 'priority-score'
    actual = run(score, SPEECH=str(WORK/'finalguard-speech.json'), CHECKS=str(WORK/'finalguard-checks.json'))
    assert json.loads(actual) == data['review']
    assert json.loads(run(score, '--separate')) == data['separate']
    before = run(score, '--verify-prior', GUI=str(WORK/'before/gui'), CHECKS=str(WORK/'baseline-checks.json'))
    assert json.loads(before) == data['before']
    run(score, '--separate', '--verify-prior', GUI=str(WORK/'before/gui'))
    assert json.loads(run('priority-ranges', str(WORK/'before/gui'))) == data['ranges']
    for field, evidence, directory, options in [
        ('validation', 'intervals', 'validation', []),
        ('updated', 'updatedIntervals', 'validation', ['--updated']),
        ('holdout', 'holdoutIntervals', 'holdout', ['--holdout']),
    ]:
        for lang in data[field]:
            run('precision-validation', lang, *options)
            suffix = '-updated' if field == 'updated' else '-score'
            path = WORK / directory / (lang+suffix+'.json')
            assert json.loads(path.read_text()) == data[field][lang]
        assert json.loads(run('priority-intervals', *options)) == data[evidence]
    assert json.loads(run('priority-omissions', '--holdout')) == data['boundaryWords']
    films = run('quality', 'ru-film-signed', 'en-film-signed').decode().splitlines()
    assert {k:json.loads(v) for k,v in (line.split(' ',1) for line in films)} == data['realVideoReplay']
    timeline = WORK / 'playthrough-times.json'
    assert digest(timeline) == data['continuousPlayback']['timingsSha256']
    shots = json.loads(timeline.read_text())
    assert [r['at'] for r in shots] == list(range(1, data['continuousPlayback']['clips']+1))
    assert sorted(set(r['index'] for r in shots)) == list(range(data['continuousPlayback']['rows']))
    assert all(s['start'] < s['end'] and s['wall'] < s['stop'] for s in shots)
    assert all(a['stop'] < b['wall'] for a,b in zip(shots, shots[1:]))
    assert abs(sum(s['end']-s['start'] for s in shots) - data['continuousPlayback']['playedSeconds']) < .001
    print('Exact replay on local transcripts passed')


def main():
    if not __debug__:
        raise RuntimeError('Run without -O so verification is active')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archives', nargs='?', const='dist', type=Path)
    parser.add_argument('--snapshot', type=Path, help='Verify the original packaged sources after later UI changes')
    parser.add_argument('--replay', action='store_true', help='Requires local word caches and prior GUI')
    args = parser.parse_args()
    data = read('precision')
    assert data['version'] == '0.4.0-dev'
    assert digest(BASE/'2026-12-28-measurements.json') == data['priorSha256']
    if args.snapshot:
        import hashlib
        import zipfile
        files = data['sourceFiles'] | data['researchSources']
        with zipfile.ZipFile(args.snapshot, 'r') as frozen:
            assert sorted(frozen.namelist()) == sorted(files)
            for path, expected in files.items():
                assert hashlib.sha256(frozen.read(path)).hexdigest() == expected, path
        manifest = ''.join(f'{v}  {k}\n' for k,v in sorted(data['sourceFiles'].items()))
        assert hashlib.sha256(manifest.encode()).hexdigest() == data['sourceManifestSha256']
        print('Frozen build inputs', data['sourceManifestSha256'])
    else:
        check_sources(data)
    check_review(data)
    check_speed(data)
    assert summarize_pairs(data['chunks']) == data['pairedSummary']
    check_validation(data)
    check_omissions(data)
    check_platforms(data)
    if args.archives:
        check_archives(data, args.archives)
        check_common(data, args.archives)
        for name, expected in data['localExamples'].items():
            item = args.archives / Path(name).name
            if item.exists():
                assert digest(item) == expected, name
    if args.replay:
        replay(data)


if __name__ == '__main__':
    main()
