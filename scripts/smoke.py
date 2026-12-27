import json
import pathlib
import subprocess
import sys

exe = str(pathlib.Path(sys.argv[1]).resolve())
version = subprocess.check_output([exe, '--version'], text=True).strip()
assert version == 'cueproof 0.1.0', version
for reference in ('examples/reference.srt', 'examples/reference.json'):
    for export, expected, issues in [('examples/reference.srt', 0, False), ('examples/shifted.srt', 1, True)]:
        result = subprocess.run([exe, '--tolerance-ms', '250', reference, export], text=True, capture_output=True)
        assert result.returncode == expected, (result.returncode, result.stdout, result.stderr)
        report = json.loads(result.stdout)
        if issues:
            assert any(x['code'] == 'drift' and x['start_delta_s'] == 0.45 for x in report['issues']), report
        else:
            assert report['issues'] == [], report
print('Version, match and 450 ms drift verified')
