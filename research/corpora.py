"""Download only named public test sets into target/corpus. Python 3.11+, curl."""
import argparse
import hashlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import shutil
import subprocess

FLEURS = 'https://huggingface.co/datasets/google/fleurs/resolve/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/'
VOX = 'https://huggingface.co/datasets/facebook/voxpopuli/resolve/42f01879c780b4a2e90ec0b4f616c2ece526e4f1/'
STORE = Path('target/corpus')
SOURCES = {
    'en-dev': ('en_us', 171250900, '2658fda72f199e12676ecac9415094667a4e14e149b146e568ea00b2a2f0954c', 213065, '4fca22b561c05159f76a7249d653c3e7677103cf'),
    'ru-dev': ('ru_ru', 187377526, '4dc533cd0f312f749bd6d0fe968f3183288d938e07ed97dc141d9f10570457f9', 316328, '8e6be8c301fcdf2df3a99219c9c6ab643cf10e36'),
    'en-test': ('en_us', 289851356, 'd9c2e37b41aacd41bc283554a0a82b5476b36887049774ecb2819dcaaa55a356', 367864, 'bcd7e3e4ecb8ad2a4d9754fc6be14dd6d3364b54'),
    'ru-test': ('ru_ru', 433142634, '8a0d6a0d23c3421f50c575bcf65d875cd19dadae2f7cabb415024f81b65178b1', 735258, '1b1b37112dcbc6089433084255785f03f9fce445'),
}


def download(url, name, size, expected):
    output = STORE / name

    def verify(path):
        if path.stat().st_size != size:
            raise ValueError(f'Unexpected size for {path}')
        if len(expected) == 40:
            raw = path.read_bytes()
            digest = hashlib.sha1(f'blob {size}\0'.encode() + raw).hexdigest()
        else:
            with path.open('rb') as f:
                digest = hashlib.file_digest(f, 'sha256').hexdigest()
        if digest != expected:
            raise ValueError(f'Unexpected digest for {path}')
        print(name, size, digest, flush=True)

    if output.exists():
        return verify(output)
    step = 32*1024**2

    def piece(a):
        b = min(size, a+step)
        part = STORE / f'{name}.{a}.part'
        if part.is_file() and part.stat().st_size == b-a:
            return part
        cmd = ['curl', '-qfsSL', '--proto', '=https', '--proto-redir', '=https', '--retry', '2',
               '--connect-timeout', '20', '--max-time', '750', '--max-filesize', str(b-a), '-o', str(part),
               '-w', '%{http_code}']
        if size > step:
            cmd += ['--range', f'{a}-{b-1}']
        status = subprocess.check_output(cmd + [url])
        if status != (b'206' if size > step else b'200') or part.stat().st_size != b-a:
            raise ValueError(f'Invalid HTTP response for {part}')
        print(name, a, b, flush=True)
        return part

    with ThreadPoolExecutor(max_workers=3) as pool:
        parts = list(pool.map(piece, range(0, size, step)))
    tmp = STORE / (name + '.tmp')
    with tmp.open('wb') as dest:
        for part in parts:
            with part.open('rb') as src:
                shutil.copyfileobj(src, dest)
    verify(tmp)
    tmp.replace(output)
    for part in parts:
        part.unlink()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('sets', nargs='+', choices=list(SOURCES)+['en-vox'])
    STORE.mkdir(parents=True, exist_ok=True)
    for dataset in parser.parse_args().sets:
        if dataset == 'en-vox':
            download(VOX + 'en/test-00000-of-00001.parquet', 'vox-en.parquet', 936355804,
                     '02cc7290425ddb95beeabda1d1e81e5e068cd7a25380bcf1fb69071b62610ffa')
        else:
            lang, size, sha, n, blob = SOURCES[dataset]
            split = dataset.split('-')[1]
            download(FLEURS + f'{lang}/{split}.tsv', f'{lang}-{split}.tsv', n, blob)
            download(FLEURS + f'{lang}/audio/{split}.tar.gz', f'{lang}-{split}.tar.gz', size, sha)
