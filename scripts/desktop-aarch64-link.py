#!/usr/bin/env python3
"""Preserve rustc's Cortex-A53 843419 workaround on Zig 0.14 Linux ARM builds.

The Zig compiler driver rejects both the GCC flag and the -Wl spelling.
Use that driver's exact sysroot and CRT selection, then pass the workaround
to its bundled LLD. Only the corrected link can produce the final executable.
"""

import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile


def rustc(args):
    if ('--crate-name' in args and args[args.index('--crate-name') + 1] == 'cueproof_desktop'
            and '--target' in args and args[args.index('--target') + 1] == 'aarch64-unknown-linux-gnu'):
        linkers = [a.removeprefix('-C').split('=', 1)[1] for a in args
                   if a.removeprefix('-C').startswith('linker=')]
        if not linkers or not Path(linkers[-1]).name.startswith('zigcc-aarch64-unknown-linux-gnu'):
            raise SystemExit('Expected the cargo-zigbuild AArch64 driver')
        os.environ['CP_AARCH64_LINK'] = linkers[-1]
        args.extend(['-C', 'linker=' + str(Path(__file__).resolve())])
    os.execvp(args[0], args)


def link(args):
    driver = os.environ['CP_AARCH64_LINK']
    option = '-mfix-cortex-a53-843419'
    if option not in args:
        os.execvp(driver, [driver, *args])
    args.remove(option)
    if args.count('-o') != 1:
        raise SystemExit('Missing exact output path in rustc linker arguments')
    output = args[args.index('-o') + 1]
    with tempfile.TemporaryDirectory(dir=Path(output).parent) as temp:
        scratch = str(Path(temp) / 'preview')
        args[args.index('-o') + 1] = scratch
        result = subprocess.run([driver, '-v', *args], capture_output=True, text=True)
        if result.returncode:
            sys.stderr.write(result.stderr)
            raise SystemExit(result.returncode)
        commands = [shlex.split(line) for line in (result.stdout + '\n' + result.stderr).splitlines()
                    if line.startswith('ld.lld ')]
        if len(commands) != 1 or commands[0].count('-o') != 1 or 'aarch64linux' not in commands[0]:
            raise SystemExit('Could not identify the AArch64 LLD invocation')
        invocation = commands[0]
        position = invocation.index('-o') + 1
        if invocation[position] != scratch:
            raise SystemExit('LLD selected an unexpected output path')
        invocation[position] = output
        print('Forwarding --fix-cortex-a53-843419 to ld.lld', file=sys.stderr)
        subprocess.run(['zig', 'ld.lld', '--fix-cortex-a53-843419', *invocation[1:]], check=True)


if __name__ == '__main__':
    arguments = sys.argv[1:]
    if Path(arguments[0]).name == 'rustc':
        rustc(arguments)
    else:
        link(arguments)
