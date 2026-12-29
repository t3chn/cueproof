"""Check the local Codex evaluation offline. Python 3.11+, from the project root."""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import re
from statistics import median
import subprocess
import zipfile

from codex_view import BASENAME, RESEARCH, render
from verify_desktop import check_archives, check_sources

RECEIPT = RESEARCH / (BASENAME + '.json')
MODEL = 'gpt-6.2-sol'
BROWSERS = ('chrome', 'firefox', 'webkit')
GUEST = ('linux-arm64', 'linux-x64', 'windows-x64')
GUEST_TESTS = 'pickers model-state text-review connectors plan-ui walkthrough example'.split()
FINAL_WEB = GUEST_TESTS + ['real-text', 'text-browser', 'codex-replay']
FINAL_CHECKS = (['launch'] + [f'{browser}-{name}' for browser in BROWSERS for name in FINAL_WEB]
                + ['webm-dry'])
WEB_TESTS = [test for test in GUEST_TESTS if test != 'model-state'] + (
    'real-text priority coverage prefix modes channels codecs edge navigation recheck formats '
    'priority-browser text-browser codex-replay'
).split()
MAC_CHECKS = (['launch', 'wav-interruption', 'mp4-interruption'] +
              [f'{browser}-{name}' for browser in BROWSERS for name in WEB_TESTS] +
              ['webm-dry'])


def digest(payload):
    return hashlib.sha256(payload).hexdigest()


def canonical(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode('utf8')


def stats(rows):
    times = sorted(r['ms'] for r in rows)
    return dict(requests=len(times), lines=sum(len(r['ids']) for r in rows),
                ms=sum(times), p50=times[math.ceil(.5*len(times))-1],
                p95=times[math.ceil(.95*len(times))-1], max=times[-1])


def reference(name, archive=None):
    path = 'research/2026-12-28-' + name + '.json'
    return json.loads(archive.read(path) if archive else Path(path).read_bytes())


def previous_labels(archive=None):
    sample = {}
    hold = reference('holdout-listening', archive)
    for lang in ('en', 'ru'):
        for i in range(1, 13):
            sample[f'{lang}/control-{i}'] = 'D' if i % 2 or i == 12 else 'N'
        for i, tag in enumerate(''.join(hold[lang].split()), 1):
            if tag in 'AND':
                sample[f'{lang}/hold-{i}'] = tag
    blind = reference('text-listening', archive)
    for prefix in ('film-en', 'holdout-ru', 'holdout-en', 'follow'):
        doc = reference('contribution-listening', archive) if prefix == 'follow' else blind[prefix]
        for i, tag in enumerate(''.join(doc['ratings'].split()), 1):
            sample[f'{prefix}/{i}'] = tag
    assert len(sample) == 358
    old = reference('listening', archive)['items']
    film = {}
    for rows in (old, reference('followup-listening', archive)['film'],
                 reference('outside-listening', archive)['items']):
        for key, tag, *_ in rows:
            film['track/' + canonical(key).decode()] = tag
    initial = {'track/' + canonical(key).decode() for key, *_ in old}
    return sample, film, initial


def count(items):
    labels = Counter(row['tag'] for row in items)
    return dict(D=labels['D'], AN=labels['A']+labels['N'], E=labels['E'], U=labels['U'])


def compare(rows, expected):
    assert count(rows) == expected['total']
    for verdict in ('check', 'uncertain', 'asr', 'match'):
        assert count(x for x in rows if x['v'] == verdict) == expected[verdict]
    low = ('asr', 'match')
    assert count(x for x in rows if x['v'] in low) == expected['low']
    if rows[0]['q']:
        assert count(x for x in rows if x['q'] == 'check') == expected['qwenCheck']
        assert count(x for x in rows if x['q'] in low) == expected['qwenLow']
    paired = [x for x in rows if 'local' in x]
    if not paired:
        return
    rules = {
        'paired': lambda x: True,
        'local': lambda x: x['local'] == 'check',
        'priority': lambda x: x['important'],
        'bothLocal': lambda x: x['important'] or x['local'] == 'check',
        'localOrCodex': lambda x: 'check' in (x['local'], x['v']),
        'codexOnly': lambda x: not x['important'] and x['local'] != 'check' and x['v'] == 'check',
        'uiLow': lambda x: x['v'] in low and x['local'] in low and x['solo'] and not x['sensitive'],
    }
    for key, rule in rules.items():
        assert count(x for x in paired if rule(x)) == expected[key], key


def check_scores(data, archive=None):
    sample, film, initial = previous_labels(archive)
    qwen = [r for r in reference('llama', archive)['measurements'] if r['mode'] in ('eight', 'follow')]
    all_runs = data['runs']
    assert data['model'] == MODEL
    for name, size, requests in [('sample', 358, 82), ('film', 541, 69), ('doubts', 47, 6)]:
        run = all_runs[name]
        assert run['model'] == MODEL
        items = run['replay']
        assert len({r['id'] for r in items}) == len(items) == size
        assert digest(canonical(items)) == run['decisions']
        batches = run['results']
        assert len(batches) == requests
        assert run['timing']['all'] == stats(batches)
        assert run['timing']['full'] == stats([r for r in batches if len(r['ids']) == 8])
        i = 0
        for j, b in enumerate(batches):
            assert b['model'] == MODEL and re.fullmatch('[0-9a-f]{64}', b['digest'])
            assert 0 < len(b['ids']) == len(b['verdicts']) <= 8 and b['ms'] > 0
            if name == 'sample':
                assert all(b[k] == qwen[j][k] for k in ('mode', 'code', 'ids'))
            for k, key in enumerate(b['ids']):
                x = items[i]
                assert x['id'] == key and x['v'] == b['verdicts'][k]
                assert x['v'] in ('match', 'asr', 'check', 'uncertain')
                if name == 'sample':
                    assert x['tag'] == sample[key] and x['q'] == qwen[j]['verdicts'][k]
                    assert x['lang'] == b['code'][-2:]
                else:
                    assert x['tag'] == film[key] and x['earlier'] == (key in initial)
                    assert x['lang'] == 'en'
                i += 1
        assert i == size
        if name == 'sample':
            groups = {'control': [], 'hold': [], 'added': [], 'follow': [],
                      'real': [], 'ru': [], 'en': []}
            for j, row in enumerate(batches):
                prefix = row['code'].split('-')[0]
                groups[prefix if prefix in ('control', 'hold', 'follow') else 'added'].append(j)
                if prefix != 'control':
                    groups['real'].append(j)
                    groups[row['code'][-2:]].append(j)
            by_id = {x['id']: x for x in items}
            for key, indices in groups.items():
                subset = [batches[j] for j in indices]
                compare([by_id[r] for b in subset for r in b['ids']], run['metrics'][key])
                assert run['timing'][key] == stats(subset)
                assert run['timing'][key+'Qwen'] == stats([qwen[j] for j in indices])
            assert run['distinct'] == 357
        elif name == 'film':
            assert {x['id'] for x in items if x['earlier']} == initial
            compare([x for x in items if x['earlier']], run['metrics']['old'])
            compare([x for x in items if x['important']], run['metrics']['primary'])
            compare(items, run['metrics']['union'])
            main = [b for b in batches if b['code'] == 'primary']
            assert [i for b in main for i in b['ids']] == [x['id'] for x in items if x['important']]
            assert run['timing']['primary'] == stats(main)
        else:
            compare(items, run['metrics']['doubts'])
    print('Matched 358 observations to the earlier labels and Qwen batches, 541 playlist entries and 47 repeated entries.')


def check_queues(data):
    runs = data['runs']
    primary = [x for x in runs['film']['replay'] if x['important']]
    choices = runs['doubts']['replay']
    selected = [x for x in primary if x['local'] == 'uncertain']
    assert [x['id'] for x in choices] == [x['id'] for x in selected]
    changed = sum(x['v'] != y['v'] for x, y in zip(choices, selected, strict=True))
    assert changed == data['queues']['changed'] == 8
    local = [x for x in primary if x['local'] == 'check']
    queues = dict(
        unfiltered=primary, offline=local, focused=local+[x for x in choices if x['v'] == 'check'],
        combined=[x for x in primary if 'check' in (x['local'], x['v'])],
        codexOnly=[x for x in primary if x['v'] == 'check'],
        agreementOnly=[x for x in local if x['v'] == 'check'],
    )
    for name, entries in queues.items():
        queue = data['queues'][name]
        assert queue['items'] == len(entries) == len({x['id'] for x in entries})
        assert queue['groups'] == Counter(x['tag'] for x in entries)
        assert queue['audioMs'] > 0 and queue['clips'] >= queue['items']
    print('Queues', {name: len(rows) for name, rows in queues.items()})
    audio = data['audioFollowup']
    assert audio['external'] == 0 and audio['ranges'] == 44
    assert audio['requests'] == 45 and audio['uiCalls'] == 1
    assert [x['id'] for x in choices] == ['track/' + str(x['index']) for x in audio['heard']]
    tally = Counter()
    for prior, current in zip(choices, audio['heard'], strict=True):
        tally[prior['tag'] + '-' + current['decision']] += 1
        assert 'text' not in current and re.fullmatch('[0-9a-f]{64}', current['heardSha256'])
        assert current['after'] == 'uncertain' and current['key']
    assert tally == audio['groups']
    assert tally['D-unclear'] == 5 and tally['E-speech'] == 6
    assert sum(v for k, v in tally.items() if k.endswith('-unclear')) == 38
    too_long = [x['index'] for x in audio['heard'] if x['decision']=='tooLong']
    split = data['splits']
    assert too_long == [1041, 1224, 1238] and split['outbound'] == 0
    assert split['calls'] == sum(q['count'] for q in split['rows'])
    assert len(split['rows']) == 6 and not any(r['verdict'] != 'unclear' for r in split['rows'])
    for size, total, ms in ((20, 84, 12170), (12, 95, 14349)):
        rows = [r for r in split['rows'] if r['size'] == size]
        assert [r['id'] for r in rows] == too_long
        assert sum(r['before'] for r in rows) == 76 and sum(r['after'] for r in rows) == total
        assert sum(r['ms'] for r in rows) == ms
    print('Verified the Whisper follow-up, 44 eligible clips, one individual check and two split lengths.')


def check_app(data, archive=None):
    ui = data['ui']
    old = reference('connectors', archive)['continuous']['chrome']['edits']
    trace = {r['key']: r for r in ui['liveWebm']}
    assert len(trace) == 5
    assert trace['probe']['verdicts'] == ['check', 'match']
    assert trace['probe']['model'] == MODEL
    assert ui['installedCatalog']['selected'] == MODEL
    assert ui['installedCatalog']['routes'] == ['providers', 'models']
    assert ui['installedCatalog']['choices'] == trace['probe']['size'] == 12
    for lang, ids in [('ru', [3, 11, 12]), ('en', [5, 6, 11])]:
        review, restore = (trace[lang + suffix] for suffix in ('-review', '-restore'))
        assert review['ids'] == ids == old[lang]['checked']
        assert review['verdicts'] == ['check']*3
        assert review['ms'] > 0 and review['scanMs'] > 0
        for key in ('fixed', 'baseline', 'edited'):
            assert restore[key] == old[lang][key]
        assert not restore['repeat'] and restore['requests'] > 0
    assert set(ui['replay']) == set(BROWSERS)
    for browser, replay in ui['replay'].items():
        assert replay['family'] == browser
        assert replay['requested'] == [b['digest'] for b in data['runs']['doubts']['results']]
        assert replay['selected'] == 47 and replay['rawSpeechRequests'] == 0
    qa = data['verification']
    assert qa['mac'] == MAC_CHECKS and len(MAC_CHECKS) == 64
    assert qa['macFinal'] == FINAL_CHECKS and len(FINAL_CHECKS) == 32
    assert {row['name'] for row in qa['fullSuitePackages']} == {row['name'] for row in data['packages']}
    assert set(qa['changedFiles']) == set(GUEST) | {'macos-arm64'}
    for name, changed in qa['changedFiles'].items():
        assert changed == (['Contents/MacOS/Cueproof', 'Contents/Resources/index.html',
                            'Contents/_CodeSignature/CodeResources'] if name == 'macos-arm64'
                           else ['resources/index.html']), name
    assert qa['guest'] == {name: GUEST_TESTS for name in GUEST} and qa['guestFiles'] == 45
    baseline = reference('connectors', archive)['continuous']
    for family in BROWSERS:
        for lang in ('ru', 'en'):
            restored = qa['roundTrips'][family][lang+'-restore']
            assert restored['repeat'] == 0
            for key in ('fixed', 'baseline', 'edited'):
                assert restored[key] == baseline[family]['edits'][lang][key]
    assert qa['previousFailure']['rerun'] == qa['roundTrips']['webkit']
    assert qa['tests'] == {'desktop': 22, 'cli': 4, 'js': 62}
    assert set(qa['view']) == set(BROWSERS)
    assert len(data['packages']) == 4
    for build in data['packages']:
        if 'macos' in build['name']:
            assert ui['macExecutable']['finalSha256'] == build['executable']
            assert re.fullmatch(r'[a-f0-9]{64}', ui['macExecutable']['commonBytesBeforeSignatureSha256'])
    pairs = data['timing']
    assert [s['version'] for s in pairs['blocks']] == ['previous', 'current', 'current', 'previous']
    assert pairs['digest'] == reference('listening', archive)['wordsSha256']
    for version, source in [('current', data), ('previous', reference('connectors', archive))]:
        mac = next(x for x in source['packages'] if 'macos' in x['name'])
        blocks = [b for b in pairs['blocks'] if b['version'] == version]
        assert all(b['executable'] == mac['executable'] for b in blocks)
        timings = [s for b in blocks for s in b['timings']]
        assert len(timings) == 16
        for key in ('report', 'preview', 'local'):
            assert median(t[key] for t in timings) == pairs['median'][version][key]
    print('Two WebM round trips, 6 seeded lines, 3 replays, 64 broad checks plus 32 Mac and 21 guest checks on the final packages.')


def check_snapshot(data, path):
    with zipfile.ZipFile(path) as archive:
        expected = data['sourceFiles'] | data['researchSources']
        assert sorted(archive.namelist()) == sorted(expected)
        for name, sha in expected.items():
            assert digest(archive.read(name)) == sha, name
        sources = ''.join(f'{sha}  {name}\n' for name, sha in sorted(data['sourceFiles'].items()))
        assert digest(sources.encode()) == data['sourceManifestSha256']
        check_scores(data, archive)
        check_app(data, archive)
    print('Frozen inputs', path)


def check_cache(path):
    # Reconstruct the requests and audio intervals solely from the public
    # recording cache. A new model evaluation is deliberately unavailable.
    script = """
const data=JSON.parse(require('node:fs').readFileSync(process.argv[1],'utf8'));
const assert=require('node:assert/strict');
const {analysis}=require('./research/codex-queues.cjs');
const {report,read}=require('./research/codex-score.cjs');
for(const [name,run] of Object.entries(data.runs)){
  const {results,...score}=run;
  assert.deepEqual(results,read(name));
  assert.deepEqual(report(name,results),score);
}
assert.deepEqual(analysis(data.runs.film,data.runs.doubts),data.queues);
console.log('Rebuilt all text payload hashes, counts, decisions and audio durations from the local cache.');
"""
    subprocess.run(['node', '-e', script, str(path)], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--snapshot', type=Path, help='Verify frozen sources in place of the working files')
    parser.add_argument('--dist', type=Path, help='Re-hash all four local archives')
    parser.add_argument('--cache', action='store_true', help='Also rebuild scores from the retained local recordings')
    args = parser.parse_args()
    if not __debug__:
        parser.error('Use normal Python assertions')
    if args.cache and args.snapshot:
        parser.error('Cache replay needs the matching working files')
    data = json.loads(RECEIPT.read_bytes())
    if args.snapshot:
        check_snapshot(data, args.snapshot)
    else:
        check_sources(data)
        check_scores(data)
        check_app(data)
        assert render(data) == RECEIPT.with_suffix('.html').read_text(encoding='utf8')
    check_queues(data)
    if args.dist:
        check_archives(data, args.dist)
    if args.cache:
        check_cache(RECEIPT)
    print('Verified offline. No provider or account request.')


if __name__ == '__main__':
    main()
