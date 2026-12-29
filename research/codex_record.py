"""Assemble this evaluation from local, sanitized measurement logs. No new requests."""
import json
from pathlib import Path
import re
import struct
import subprocess
import zipfile

from verify_codex import (
    BASENAME, BROWSERS, FINAL_CHECKS, GUEST, GUEST_TESTS, MAC_CHECKS, MODEL, RECEIPT,
    check_app, check_queues, check_scores, digest, reference, render,
)
from verify_desktop import digest as file_hash

WORK = Path('target/session-29')
FULL = WORK / 'final'
APP = WORK / 'candidate'


def lines(path):
    return path.read_text(encoding='utf8', errors='replace').splitlines()


def load(path):
    return json.loads(path.read_bytes())


def journal(path):
    return [json.loads(line) for line in lines(path) if line]


def signature(paths):
    result = {}
    for name in sorted(paths):
        path = Path(name)
        assert path.is_file() and path.resolve().is_relative_to(Path.cwd()) and not path.is_symlink()
        assert not path.is_absolute() and path.parts[0] not in ('.git', 'target', 'dist', '.github-account')
        result[name] = file_hash(path)
    return result


def before_signature(exe):
    # Compare the packaged executable up to LC_CODE_SIGNATURE. Resource
    # changes legitimately replace the ad hoc signature at the end.
    b = exe.read_bytes()
    assert b[:4] == bytes.fromhex('cffaedfe')
    n, = struct.unpack_from('<I', b, 16)
    offset = 32
    for _ in range(n):
        code, size = struct.unpack_from('<II', b, offset)
        if code == 0x1d:
            start, length = struct.unpack_from('<II', b, offset+8)
            assert start + length == len(b)
            return digest(b[:start])
        offset += size
    raise ValueError('No code signature')


def app_exe(folder):
    return folder / 'unpacked/macos-arm64/Cueproof.app/Contents/MacOS/Cueproof'


def packages():
    executables = [WORK/'bench/frozen/webm-signed', app_exe(FULL), app_exe(APP)]
    prior = next(r for r in journal(WORK/'bench/archives.jsonl') if 'macos' in r['name'])
    assert file_hash(executables[0]) == prior['executable']
    native = [before_signature(p) for p in executables]
    assert len(set(native)) == 1
    assert file_hash(executables[-1]) == file_hash(Path('dist/Cueproof.app/Contents/MacOS/Cueproof'))
    info = dict(commonBytesBeforeSignatureSha256=native[0], liveWebmSha256=file_hash(executables[0]),
                finalSha256=file_hash(executables[-1]), sampleEngine=file_hash(WORK/'bench/frozen/cueproof-desktop'),
                mainEngine=file_hash(Path('target/desktop/build/release/cueproof-desktop')))
    changed = {}
    for platform in (*GUEST, 'macos-arm64'):
        name = 'Cueproof.app' if platform == 'macos-arm64' else 'Cueproof'
        a, b = (f / 'unpacked' / platform / name for f in (FULL, APP))
        versions = []
        for folder in (a, b):
            versions.append({str(p.relative_to(folder)): file_hash(p)
                             for p in folder.rglob('*') if p.is_file()})
        old, new = versions
        assert set(old) == set(new)
        changed[platform] = sorted(k for k in old if old[k] != new[k])
        assert len(changed[platform]) == (3 if platform == 'macos-arm64' else 1)
    return dict(mac=info, changes=changed, full=journal(FULL/'bench/archives.jsonl'),
                final=journal(APP/'bench/archives.jsonl'))


def dry_log(path, family):
    log = lines(path)
    assert f'Reference {family}' in log and log[-1] == 'OK dry run'
    rows = {line.split(' ', 1)[0]: json.loads(line.split(' ', 1)[1]) for line in log
            if line.split(' ', 1)[0] in ('ru-restore', 'en-restore')}
    assert len(rows) == 2
    return rows


def suite(folder, expected):
    outcomes = lines(folder/'logs/suite')
    if folder == FULL:
        # Retain the original failed cross-browser assertion. Its strict rerun
        # uses the WebKit reference recorded the previous day.
        assert outcomes[:-1] == ['Passed ' + name for name in expected[:-1]]
        assert outcomes[-1] == 'Failed webm-dry'
        assert lines(FULL/'suite/webm-dry.log')[-1] == 'Stopped AssertionError ERR_ASSERTION 112'
        dry_log(FULL/'suite/webm-dry-webkit.log', 'webkit')
    else:
        assert outcomes == ['Passed ' + name for name in expected]
    assert all((folder/'suite'/(key+'.log')).stat().st_size > 0 for key in expected)
    return list(expected)


def test_counts():
    tests = {}
    for key, file in [('desktop', 'desktop-test'), ('cli', 'core')]:
        log = (WORK / 'logs'/file).read_text()
        assert 'test result: ok.' in log and not re.search(r'\b[1-9]\d* failed;', log)
        tests[key] = sum(int(n) for n in re.findall(r'test result: ok\. (\d+) passed', log))
    log = (WORK / 'logs/js').read_text()
    assert 'fail 0' in log and 'skipped 0' in log
    tests['js'] = int(re.search(r'pass (\d+)', log)[1])
    assert (WORK / 'logs/fmt').stat().st_size == 0
    assert 'Finished' in (WORK / 'logs/desktop-clippy').read_text()
    return tests


def guest_tests():
    log = lines(WORK/'guest/candidate.log')
    assert 'Verified 45 files in the guest' in log and 'Checks complete' in log and 'Guest done' in log
    assert sum('3 edited, 3 matching after export, no additional ASR' in s for s in log) == 6
    guest = {}
    for platform, exe in zip(GUEST, ['/apps/linux-arm64/Cueproof', '/tmp/x64', '/tmp/windows'], strict=True):
        guest[platform] = [x.split()[-1] for x in log if x.startswith('Passed ' + exe + ' ')]
        assert guest[platform] == GUEST_TESTS
    return guest


def build():
    old = reference('connectors')
    sources = set(old['sourceFiles']) | {
        'gui/pickers.js', 'gui/studio.css', 'gui/studio.js', 'desktop/src/connectors/codex.rs',
    }
    research = set(old['researchSources']) | {
        'research/2026-12-28-connectors.json', 'research/2026-12-28-connectors.md',
        'research/2026-12-29-codex.html', 'research/2026-12-29-codex.md',
        'research/verify_codex.py', 'research/codex_view.py', 'research/codex_record.py',
        'desktop/tests/pickers.cjs', 'desktop/tests/model-state.cjs',
    }
    for pattern in ('research/codex-*.cjs', 'desktop/*.png'):
        research.update(str(p) for p in Path().glob(pattern))
    research.difference_update(sources)
    tree = signature(sources)
    manifest = ''.join(f'{sha}  {name}\n' for name, sha in tree.items())
    meta = packages()
    view = {}
    for browser in BROWSERS:
        chart = (FULL / 'logs' / f'{browser}-chart').read_text().strip()
        assert chart == f'PASS {browser} 4 queues, 3 language views, 9 widths, local only'
        view[browser] = chart
    qa = dict(mac=suite(FULL, MAC_CHECKS), macFinal=suite(APP, FINAL_CHECKS),
              guest=guest_tests(), guestFiles=45, tests=test_counts(), view=view,
              fullSuitePackages=meta['full'], changedFiles=meta['changes'],
              environment='Mac arm64 native. Linux arm64 VM. Linux x64 uses QEMU. Windows x64 uses QEMU and Wine. Guest browsers and account fixtures run locally.')
    qa['previousFailure'] = dict(case='webm-dry', browser='webkit', expectedByWrongReference='10 / 17',
        correction='Use the recorded pre-run WebKit reference (11 / 17). No thresholds changed.',
        rerun=dry_log(FULL/'suite/webm-dry-webkit.log', 'webkit'))
    qa['roundTrips'] = {b: dry_log(APP/'suite'/('webm-dry.log' if b == 'webkit' else f'webm-dry-{b}.log'), b)
                        for b in BROWSERS}
    replay = {}
    for name in BROWSERS:
        data = load(WORK / 'bench' / f'replay-{name}.json')
        receipt = (APP/'suite'/f'{name}-codex-replay.log').read_text()
        assert f"PASS {name} {data['elapsed']} ms of UI replay, 47 selected" in receipt
        replay[name] = data
    ui = dict(liveWebm=journal(WORK/'bench/webm.jsonl'), installedCatalog=load(FULL/'bench/catalog.json'),
              macExecutable=meta['mac'], replay=replay,
              scope='Live public WebM pairs on the first packaged Mac build. Same native code verified up to the ad hoc signature. Final browser replay uses stored decisions and intercepts every model call. CLI catalog on installed Mac build is real.')
    runs = {label: load(WORK / 'bench' / f'{label}-scored.json') for label in ('sample', 'film', 'doubts')}
    data = dict(version='0.4.0-dev', dateMoscow='2026-12-29', model=MODEL, cli='0.178.0',
                effort='low', host=old['host'], status='Local preview only. No new public release.',
                baseCommit=subprocess.check_output(['git','rev-parse','HEAD'], text=True).strip(),
                sourceFiles=tree, researchSources=signature(research),
                sourceManifestSha256=digest(manifest.encode()), packages=meta['final'],
                runs=runs, queues=load(WORK/'bench/audio.json'),
                timing=load(APP/'bench/paired.json'), ui=ui, verification=qa,
                audioFollowup=load(APP/'bench/whisper.json'), splits=load(APP/'bench/split.json'),
                provenance='All observations retained. One duplicated pair in sample. Film and sample partly overlap. Only public inputs. Earlier ratings are from a single AI listening pass. Timings are milliseconds except queues.duration in seconds.')
    check_scores(data)
    check_queues(data)
    check_app(data)
    assert render(data) == RECEIPT.with_suffix('.html').read_text(encoding='utf8')
    serialized = json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n'
    assert not re.search(r'/Users/|@|bearer |https?://|sk-[A-Za-z0-9]{18}', serialized, re.I)
    with zipfile.ZipFile(APP / 'inputs.zip', 'w', compression=zipfile.ZIP_DEFLATED) as zf:
        for src in sorted(sources | research):
            zf.write(src)
    RECEIPT.write_text(serialized, encoding='utf8')
    print('Verified and recorded', len(tree), 'build inputs and', len(research), 'supporting files.')


if __name__ == '__main__':
    build()
