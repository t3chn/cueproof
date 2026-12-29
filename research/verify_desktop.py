"""Audit the 0.4.0-dev receipt offline with Python 3.11+. Run from the repo root."""
import argparse
import hashlib
import json
from pathlib import Path


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def check_sources(data):
    for group in ('sourceFiles', 'researchSources'):
        for name, expected in data[group].items():
            path = Path(name)
            assert path.resolve().is_relative_to(Path.cwd()), name
            assert digest(path) == expected, f'{path} changed since the benchmark'
    manifest = ''.join(f'{value}  {key}\n' for key, value in sorted(data['sourceFiles'].items()))
    assert hashlib.sha256(manifest.encode()).hexdigest() == data['sourceManifestSha256']
    print('Source manifest', data['sourceManifestSha256'])


def check_archives(data, folder):
    expected = {row['name']: row['sha256'] for row in data['packages']}
    actual = {}
    for line in (folder / 'SHA256SUMS').read_text(encoding='utf8').splitlines():
        sha, name = line.split('  ', 1)
        assert name not in actual
        actual[name] = sha
    assert expected == actual and len(actual) == 4
    for row in data['packages']:
        name = row['name']
        assert Path(name).name == name
        p = folder / name
        assert p.stat().st_size == row['bytes'] and digest(p) == row['sha256'], name
        print('Archive verified', name)


def check_measurements(data):
    assert data['version'] == '0.4.0-dev'
    tests = [r for r in data['fleurs'] if r['key'].endswith('-test-ship')]
    assert len(tests) == 2 and sum(r['recordings'] for r in tests) == 1422
    for row in tests:
        score = row['scores']['display']
        rate = 100 * score['errors'] / score['words']
        assert abs(rate - score['wer']) < .0051
        print(row['key'], f'WER {rate:.2f}%')
    for stage in ('prior', 'stable'):
        runs = [group[stage] for group in data['videoClock'].values()]
        assert all(r['totals']['early'] == r['totals']['late'] and not r['totals']['unchanged'] for r in runs)
        print(stage, 'constant offsets suggested', sum(r['totals']['late'] for r in runs),
              'of', sum(r['clips'] for r in runs), 'unwanted', sum(r['unwanted'] for r in runs))
    for key, result in data['browser'].items():
        assert len(result['formats']) == 17
        assert all(r.get('matched') and not r.get('error') for r in result['formats']), key
        assert all(abs(ms - 2000) < 200 for ms in result['offsetMs'].values())
    demo = data['editedDemoSha256']
    assert len(demo) == 6 and all(set(hashes) == {'ru', 'en'} for hashes in demo.values())
    assert all(hashes == demo['macos-arm64-chrome'] for hashes in demo.values())
    print('Identical edited demo exports on', len(demo), 'configurations')
    run = data['stress']['voices-contrast']
    assert run['allocated'] >= run['bytes'] > 10_000_000_000
    assert run['duration'] > 5 * 3600 and run['archiveVerified']
    assert not run['newRequests'] and run['whisper']['finished']
    for checks in (run['landmarks'], run['whisper']['planted']):
        assert [item['index'] for item in checks] == [1, 921, 1842]
    ratio = run['duration'] / run['elapsed']
    assert abs(run['speedMultiple'] - ratio) < .0051
    print(f"First pass {run['elapsed']} s ({ratio:.1f}x), revised SRT {run['recheckMs']} ms, "
          f"optional Whisper {run['whisper']['seconds']} s")


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use Python without -O to enable assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=Path, help='also verify the four original local preview archives')
    args = parser.parse_args()
    receipt = json.loads(Path('research/2026-12-28-measurements.json').read_text(encoding='utf8'))
    check_sources(receipt)
    check_measurements(receipt)
    if args.dist:
        check_archives(receipt, args.dist)
