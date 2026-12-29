"""Exercise Desktop draft identity, file ownership, and the no-overwrite rule offline."""
from pathlib import Path
from unittest.mock import patch
import os
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
import desktop_release as release


class ReleaseCheck(unittest.TestCase):
    def setUp(self):
        self.name = release.filename('windows-x64')
        self.data = dict(id=72, tag_name=release.TAG, target_commitish='a'*40, draft=True,
                         author={'login': release.OWNER}, assets=[])
        self.item = dict(name=self.name, digest='sha256:'+'1'*64, size=17, state='uploaded')

    def check(self):
        return release.inspect(self.data, 72, 'a'*40, self.name, 17, '1'*64)

    def test_partial_and_complete(self):
        self.assertFalse(self.check())
        self.data['assets'] = [dict(self.item, name=release.filename('macos-arm64'))]
        self.assertFalse(self.check())
        self.data['assets'].append(self.item)
        self.assertTrue(self.check())

    def test_matching_draft(self):
        for key, value in [('id', 73), ('tag_name', 'v0.3.1'), ('target_commitish', 'main'),
                           ('draft', False), ('author', {'login': 'other'})]:
            with self.subTest(key=key), patch.dict(self.data, {key: value}):
                self.assertRaises(ValueError, self.check)

    def test_do_not_overwrite(self):
        for key, value in [('digest', 'bad'), ('name', 'other'), ('state', 'starter'), ('size', 18)]:
            self.data['assets'] = [dict(self.item, **{key: value})]
            self.assertRaises(ValueError, self.check)
        self.data['assets'] = [self.item, self.item]
        self.assertRaises(ValueError, self.check)

    def test_unknown_runner(self):
        self.assertRaises(ValueError, release.filename, 'other')

    def test_no_local_upload(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(
                release.subprocess, 'check_output', side_effect=AssertionError('Unexpected request')):
            self.assertRaises(ValueError, release.stage)


if __name__ == '__main__':
    unittest.main()
