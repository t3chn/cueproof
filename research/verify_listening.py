"""Recount the published decision log offline. Does not listen to the recordings."""
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import statistics
import sys

HERE = Path(__file__).resolve().parent
PREVIOUS = HERE / '2026-12-29-codex.json'
CURRENT = HERE / '2026-12-29-listening.json'


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def counts(rows):
    labels = Counter(r['tag'] for r in rows)
    assert set(labels) <= set('DANEU')
    result = {'count': len(rows), **{k: labels[k] for k in 'DANEU'},
              'falseAlarms': labels['A'] + labels['N']}
    if all(r.get('audioUs') for r in rows):
        result['audioMs'] = (sum(r['audioUs'] for r in rows) + 500) // 1000
    return result


def compare(name, data, expected, votes, evidence):
    rows = data['items']
    assert [r['id'] for r in rows] == [r['id'] for r in expected]
    assert len({r['id'] for r in rows}) == len(rows)
    reasons = {None, 'evidence', 'fragment', 'abbreviation', 'numberSign', 'name', 'format', 'whisper', 'spacing', 'heard'}
    keys = ['all', 'oldOffline', 'oldBoth', 'offline', 'localAudio', 'both', 'withAudio']
    if name == 'film':
        keys.extend(['ui', 'uiWithAudio'])
        local, replay, live = evidence['local'], evidence['replay'], evidence['live']['summary']
        eligible = data['eligible']
        assert len(set(eligible)) == len(eligible) <= 24
        for run in (local, replay, live):
            assert len(set(run['confirmed'])) == len(run['confirmed'])
            assert set(run['confirmed']) <= set(eligible)
            assert len(eligible) == len(run['checks']) and set(run['checks']) == {'verify'}
            assert run['elapsed'] > 0
        assert not local['requested'] and local['mode'] == 'local'
        assert live['mode'] == 'live' and replay['mode'] == 'audio'
        lookup = [{key: verdict for g in batch for key, verdict in zip(g['ids'], g['verdicts'], strict=True)}
                  for batch in (evidence['votes'], evidence['live']['votes'])]
    else:
        assert data['cases'] - data['skipped'] == 218 and data['joins'] == 1
        assert data['totalMs'] >= sum(r['audio']['ms'] for r in rows if r.get('audio'))
    for row, old in zip(rows, expected, strict=True):
        assert row['tag'] == old['tag'] and row['why'] in reasons
        assert row['oldOffline'] == (old['local'] == 'check')
        assert row['oldBoth'] == (row['oldOffline'] or votes.get(old['id']) == 'check')
        assert all(type(row[k]) is bool for k in keys[1:])
        if name == 'film':
            assert row['audioUs'] > 0
            key = json.loads(row['id'].removeprefix('track/'))
            for base, more, run in (('offline', 'localAudio', local), ('both', 'withAudio', replay),
                                    ('ui', 'uiWithAudio', live)):
                held = isinstance(key, int) and key in run['confirmed']
                assert row[more] == (row[base] and not held)
                if held:
                    assert row[base] and row['tag'] != 'D'
            for flag, reason, ext in [('both', 'why', lookup[0]), ('ui', 'uiWhy', lookup[1])]:
                why = row[reason]
                assert why in reasons
                proposed = row['oldOffline'] or ext.get(row['id']) == 'check'
                assert row[flag] == (proposed if not why else why == 'evidence')
        else:
            assert row['both'] == (row['oldBoth'] if not row['why'] else row['why'] in ('evidence', 'name'))
            clip = row.get('audio')
            if clip:
                assert clip['why'] in (None, 'corroborated', 'spelling', 'reading', 'continuation')
                assert clip['ms'] > 0 and len(clip['digest']) == 64
            for base, checked in [('offline', 'localAudio'), ('both', 'withAudio')]:
                assert row[checked] == (row[base] if not clip or not clip['why'] else clip['why'] != 'reading')
    report = {}
    for key in keys:
        selected = [r for r in rows if key == 'all' or r[key]]
        metrics = counts(selected)
        if key not in ('all', 'oldOffline', 'oldBoth'):
            prior = 'oldOffline' if key in ('offline', 'localAudio') else 'oldBoth'
            lost = [r for r in rows if r[prior] and not r[key]]
            gained = [r for r in rows if not r[prior] and r[key]]
            assert not any(r['tag'] == 'D' for r in lost), (name, key, 'lost a known change')
            metrics.update(removed=counts(lost), added=counts(gained))
        report[key] = metrics
        print(f"{name:10s} {key:10s} {len(selected):3d} lines   "
              f"{metrics['D']:3d} important   {metrics['falseAlarms']:3d} false alarms")
    assert report == data['report']
    return report


def check_timings(perf, baseline, paired=False):
    assert perf['digest'] == baseline['digest'] and perf['subtitle'] == baseline['subtitle']
    order = ['previous', 'current', 'current', 'previous']
    assert [b['version'] for b in perf['blocks']] == order * (12 if paired else 1)
    if paired:
        assert all(len(b['timings']) == 1 for b in perf['blocks'])
        deltas = []
        for i in range(0, len(perf['blocks']), 2):
            pair = {b['version']: b['timings'][0]['total'] for b in perf['blocks'][i:i+2]}
            deltas.append(pair['current'] - pair['previous'])
        assert statistics.median(deltas) == perf['pairedMedianMs']
        print('Median change in 24 adjacent pairs', perf['pairedMedianMs'], 'ms')
    for version in ('previous', 'current'):
        blocks = [b for b in perf['blocks'] if b['version'] == version]
        assert len({b['executable'] for b in blocks}) == 1
        if paired:
            assert len({b['ui'] for b in blocks}) == 1
        rows = [r for b in blocks for r in b['timings']]
        assert len(rows) == 24
        for row in rows:
            assert row['total'] == row['report'] + row['preview'] + row['local']
        for key in ('report', 'preview', 'local', 'total'):
            times = sorted(r[key] for r in rows)
            assert times[0] > 0
            assert statistics.median(times) == perf['median'][version][key]
            assert times[math.ceil(.95 * len(times)) - 1] == perf['p95'][version][key]
        print(version, len(rows), 'offline UI runs, median', perf['median'][version]['total'], 'ms')


def check_edits(edits):
    assert {(row['language'], row['set']) for row in edits} == {
        (lang, part) for lang in ['ru', 'en'] for part in ['validation', 'holdout']}
    assert len(edits) == 4
    total = Counter()
    for row in edits:
        assert len(row['source']) == 64
        sample = row['natural']
        assert len({r['id'] for r in sample}) == len(sample)
        before, after = [r for r in sample if r['prior']], [r for r in sample if r['current']]
        for name, subset in [('before', before), ('after', after), ('lost', [r for r in before if not r['current']]),
                             ('added', [r for r in after if not r['prior']])]:
            c = Counter(r['label'] for r in subset)
            assert row['summary'][name] == dict(n=len(subset), **{k: c[k] for k in 'DANEU'})
        assert row['summary']['lost']['D'] == 0
        assert set(row['checks']) == set('amount negative value omit prefix replace drop contrast extra'.split())
        for groups in row['checks'].values():
            assert set(groups) == {'clean', 'noisy'}
            for g in groups.values():
                assert all(type(n) is int and n >= 0 for n in g.values())
                assert g['current'] == g['local'] + g['added'] - g['lost']
                assert g['current'] <= g['words'] <= g['edits']
                assert g['lost'] == g['lostBackup'] == g['deferrals'] == g['clipLosses'] == 0
                total.update(g)
    assert total['clips'] > 0
    print('Modified captions', total['edits'], 'local classifier', total['local'],
          'now flagged', total['current'], 'lost', total['lost'])


def check_boundaries(secondary, edits):
    record = json.loads((HERE / '2026-12-29-boundaries.json').read_text(encoding='utf-8'))
    rows = {r['id']: r for r in secondary['items']}
    seen, summaries = set(), {}
    for dataset in record['sets']:
        ids = dataset['ids']
        assert len(ids) == len(set(ids)) and not (set(ids) & seen)
        seen.update(ids)
        assert all(rows[i]['lang'] == dataset['lang'] for i in ids)
        assert dataset['durationMs'] > len(ids) * 1400
        assert len(dataset['pcmSha256']) == len(dataset['srtSha256']) == 64
        for version in ('previous', 'current'):
            run = dataset[version]
            assert run['scanMs'] > 0 and run['quickMs'] > 0
            assert run['scans'] > 0 and 0 < run['checks'] <= 24
            for mode in ('offline', 'withAudio'):
                indices = run[mode]
                assert indices == sorted(set(indices)) and all(1 <= i <= len(ids) for i in indices)
                subset = [rows[ids[i - 1]] for i in indices]
                summaries.setdefault((version, mode), []).extend(subset)
            lost = set(run['offline']) - set(run['withAudio'])
            assert not any(rows[ids[i - 1]]['tag'] == 'D' for i in lost)
    assert len(seen) == 27
    assert counts([rows[i] for i in seen])['D'] == 5
    for key, selected in summaries.items():
        c = counts(selected)
        print(*key, 'recut', c['D'], 'important', c['falseAlarms'], 'false alarms')
    assert counts(summaries['current', 'withAudio'])['D'] == 5
    paired = record['paired']
    totals = Counter()
    for part in edits:
        for group in part['checks'].values():
            for counts_by_kind in group.values():
                totals.update(counts_by_kind)
    assert paired['total'] == totals['edits']
    assert len(paired['runs']) == 3
    assert paired['runs'][1]['revision'] == record['source']
    for run in paired['runs']:
        assert len(run['source']) == len(run['idsSha256']) == 64
        assert not run['lost'] and run['flags'] + run['added'] == totals['current']
    print('Matched changed rows across revisions', *(r['flags'] for r in paired['runs']))


def main():
    if not __debug__:
        sys.exit('Run without -O so the verification checks are enabled.')
    data = json.loads(CURRENT.read_text(encoding='utf-8'))
    assert data['baselineSha256'] == digest(PREVIOUS)
    previous = json.loads(PREVIOUS.read_text(encoding='utf-8'))
    runs = previous['runs']
    prior = runs['doubts']['results']
    votes, replay = data['votes'], data['replay']
    batches = (votes, data['live']['votes'])
    for group, run in zip(batches, [replay, data['live']['summary']], strict=True):
        assert len(group) == len(prior) == len(run['requested']) == 6 and run['selected'] == 47
        for i, (a, b) in enumerate(zip(prior, group, strict=True)):
            assert set(a) == set(b)
            for key in ('digest', 'ids', 'model', 'mode', 'code'):
                assert a[key] == b[key]
            assert b['digest'] == run['requested'][i]
            assert len(b['verdicts']) == len(a['ids'])
            assert type(b['ms']) is int and b['ms'] > 0
            assert set(b['verdicts']) <= {'check', 'match', 'asr', 'uncertain'}
        assert sum(len(g['ids']) for g in group) == 47
        assert int(run['held'].split()[-1]) == len(run['heldIds'])
        assert [int(x['id']) for x in run['heldIds'] if x['audio']] == run['confirmed']
    print('Same 47 lines, six batches, service times in ms', *[sum(g['ms'] for g in v) for v in (prior, *batches)])
    film = [x for x in runs['film']['replay'] if x['important']]
    sample = [x for x in runs['sample']['replay'] if x.get('local')]
    assert len(film) == 337 and len(sample) == 310
    old = {x['id']: x['v'] for x in runs['doubts']['replay']}
    assert list(old) == [key for g in votes for key in g['ids']]
    assert set(old) == {x['id'] for x in film if x['local'] == 'uncertain'}
    results = compare('film', data['outcomes']['film'], film, old, data)
    assert results['oldOffline']['falseAlarms'] == 33
    assert results['oldBoth']['falseAlarms'] == 38
    for key, run in [('withAudio', replay), ('localAudio', data['local']), ('uiWithAudio', data['live']['summary'])]:
        assert results[key]['D'] == results['all']['D'] == 100
        assert results[key]['falseAlarms'] < 33
        assert int(run['conclusion'].split()[-1]) == results[key]['count']
    compare('secondary', data['outcomes']['secondary'], sample, {r['id']: r['v'] for r in sample}, data)
    check_edits(data['edits'])
    check_boundaries(data['outcomes']['secondary'], data['edits'])
    check_timings(data['performance'], previous['timing'])
    paired = data['alternating']
    check_timings(paired, previous['timing'], paired=True)
    assert len({b['ui'] for b in paired['blocks']}) == 2
    assert {(b['version'], b['executable']) for b in paired['blocks']} == {
        (b['version'], b['executable']) for b in data['performance']['blocks']}
    print('Checked the archived decisions. No provider, media or account access.')


if __name__ == '__main__':
    main()
