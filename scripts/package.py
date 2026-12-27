import pathlib
import sys
import tarfile
import zipfile

name, executable = sys.argv[1:]
files = [(pathlib.Path("target/Cueproof.html"), "Cueproof.html"), (pathlib.Path(executable), pathlib.Path(executable).name), (pathlib.Path('README.md'), 'README.md'), (pathlib.Path('LICENSE'), 'LICENSE')]
for doc in ('docs/cueproof.png', 'docs/timing.svg', 'docs/guide.md'):
    files.append((pathlib.Path(doc), doc))
for sample in sorted(pathlib.Path('examples').glob('*')):
    if sample.is_file():
        files.append((sample, sample.as_posix()))
if name.endswith('.zip'):
    with zipfile.ZipFile(name, 'w', zipfile.ZIP_DEFLATED) as archive:
        for path, arcname in files:
            archive.write(path, arcname)
else:
    with tarfile.open(name, 'w:gz') as archive:
        for path, arcname in files:
            archive.add(path, arcname=arcname)
