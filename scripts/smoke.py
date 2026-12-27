import json
import pathlib
import subprocess
import sys

exe = str(pathlib.Path(sys.argv[1]).resolve())
version = subprocess.check_output([exe, '--version'], text=True).strip()
assert version == 'cueproof ' + sys.argv[2], version
for path in ['LICENSE', 'README.md', 'examples/reference.json', 'examples/reference.srt', 'examples/shifted.srt']:
    assert (pathlib.Path(exe).parent / path).is_file()
for reference in ('examples/reference.srt', 'examples/reference.json'):
    for export, expected, issues in [('examples/reference.srt', 0, False), ('examples/shifted.srt', 1, True)]:
        result = subprocess.run([exe, '--human', reference, export], cwd=pathlib.Path(exe).parent, text=True, capture_output=True)
        assert result.returncode == expected, (result.returncode, result.stdout, result.stderr)
        report = json.loads(result.stdout)
        if issues:
            assert len(report['issues']) == 1
            issue = report['issues'][0]
            assert (issue['code'], issue['cue'], issue['start_delta_s'], issue['end_delta_s']) == ('drift', 2, .45, .45)
            assert '+450 ms' in result.stderr
        else:
            assert report['issues'] == [], report
print('Version, match and 450 ms drift verified')
