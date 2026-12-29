"""Exercise verifier ownership and cleanup without a model download or a build."""
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/'scripts'))
import desktop_verify as checker


class StageTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.stage = self.root/'scratch'
        name = next(iter(checker.NAMES))
        (self.root/'SHA256SUMS').write_text(f'{"0"*64}  {name}\n')
        self.args = SimpleNamespace(source=self.root, platform=None, destination=None,
                                    receipt=self.root/'result.json', then=None)
        self.enterContext(patch.dict(os.environ, PRAXIS_SCRATCH=str(self.stage)))
        self.enterContext(patch.object(checker, 'verify', self.unpack))

    def unpack(self, root, dest, name, digest):
        app = dest/'app'
        app.mkdir(parents=True, exist_ok=False)
        exe = app/'cli'
        exe.write_text('example')
        return {'ok': True}, app, exe

    def consume(self, code):
        self.args.then = [sys.executable, '-B', '-c', (
            'import os, pathlib, sys\n'
            'p = pathlib.Path(os.environ["CUEPROOF_VERIFIED_EXE"])\n'
            'assert p.read_text() == "example"\n'
            'assert p.parent == pathlib.Path(os.environ["CUEPROOF_VERIFIED_APP"])\n'
            f'sys.exit({code})')]
        checker.run(self.args)

    def test_success(self):
        self.consume(0)
        self.assertEqual(list(self.stage.iterdir()), [])
        self.assertEqual(json.loads(self.args.receipt.read_text()), [{'ok': True}])
        with self.assertRaises(FileExistsError):
            self.consume(0)

    def test_failure(self):
        with self.assertRaises(subprocess.CalledProcessError) as caught:
            self.consume(57)
        self.assertEqual(caught.exception.returncode, 57)
        self.assertEqual(list(self.stage.iterdir()), [])
        self.assertFalse(self.args.receipt.exists())

    def test_explicit_destination_is_retained(self):
        self.args.destination = self.root/'keep'
        with self.assertRaises(subprocess.CalledProcessError):
            self.consume(57)
        self.assertEqual((self.args.destination/'app/cli').read_text(), 'example')

    def test_unsafe_receipt(self):
        self.args.receipt = self.stage/'receipt'
        with self.assertRaises(ValueError):
            self.consume(0)


if __name__ == '__main__':
    unittest.main()
