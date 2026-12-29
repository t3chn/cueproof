"""LaunchServices smoke check. The local session key never leaves a private directory."""
from http.client import HTTPConnection
from pathlib import Path
import os
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit

with tempfile.TemporaryDirectory(dir='target/desktop') as tmp:
    private = Path(tmp).resolve()
    stdout, stderr = private/'session', private/'stderr'
    stdout.touch(0o600)
    stderr.touch(0o600)
    process = subprocess.Popen(['/usr/bin/open', '-W', '-n', '-g', '--stdout', stdout, '--stderr', stderr,
                                Path(sys.argv[1] if len(sys.argv)>1 else os.environ.get('CUEPROOF_VERIFIED_APP', 'dist/Cueproof.app')).resolve(), '--args', '--listen'])
    for _ in range(160):
        if stdout.stat().st_size or process.poll() is not None:
            break
        time.sleep(.1)
    url = urlsplit(stdout.read_text().strip())
    assert url.hostname == '127.0.0.1' and len(url.fragment) == 64, 'No local session created'
    http = HTTPConnection('127.0.0.1', url.port, timeout=5)
    try:
        http.request('GET', '/')
        page = http.getresponse()
        assert page.status == 200 and b'id="hearDemo"' in page.read()
    finally:
        http.request('POST', '/close', headers={'Origin': 'http://'+url.netloc, 'X-Cueproof': url.fragment})
        assert http.getresponse().status == 204
        http.close()
        assert process.wait(20) == 0
    print('LaunchServices opened the app, served the local page and closed cleanly.')
