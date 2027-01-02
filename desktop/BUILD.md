# Build and check Cueproof Desktop

The app is a local Rust executable with a browser interface. The browser reads a selected file in a worker. It sends mono samples from the selected track to a local process. A second worker compares the transcript to captions. The root Cargo project builds the file comparison CLI and its WebAssembly counterpart. The separate [desktop crate](Cargo.toml) supplies audio recognition, the launcher, the local server and the [optional text connectors](CONNECTORS.md).

These instructions are for maintainers. To use the app, [open an extracted build](README.md).

## Desktop releases

Desktop 0.4.2 is the stable native version. The archived download check pins its final verification checkout (including its historical quiz). The current game, [Web beta release](../web/README.md) and [live site test](../.github/workflows/web-downloads.yml) have their own manifests. Do not update the old tag or its assets when releasing Web. The source checkout on main includes later shared speech and editor work. For a rebuild of the original native app use the [Desktop release tag](https://github.com/t3chn/cueproof/tree/desktop-v0.4.2).

Use [Build and release](../.github/workflows/release.yml) on the public repository's main branch. The desktop crate has its own version and a `desktop-v` tag. The root Cargo version and `v*` tags belong to the standalone file comparer.

1. Run the normal checks on the exact commit. Prepare an unpublished draft for `desktop-v<version>` targeting that full commit SHA.
2. In **Run workflow**, choose main and enter the numeric draft ID in **desktop_draft**. The default blank input only runs tests. The owner-only release job builds on macOS Apple Silicon, Windows x64, Linux x64 and Linux ARM64. It fetches the checksum-pinned runtimes, models and codec sources. Each runner packs its own executable.
3. Before uploading, each runner unpacks the archive, checks the resources and runs both languages in a real browser. Two short WebM recordings exercise creation, playback, cached review, export and re-import. A silent MP4 tests extraction of timed text. The WAV samples exercise correction of a timing shift, missing phrase and changed word. The credits test intercepts the optional external link locally and checks both keyboard and pointer activation. The usage test intercepts both website tabs before network access. It compares the preview to the fragment, checks cancellation, demo isolation, consent, retry and reload, and verifies that neither tab gets an opener or referrer. The upload step checks the draft owner, ID, commit, version and file digest. It never replaces an asset or publishes the draft.
4. Compare all four staged sizes and hashes with the verified runner outputs. Put the sizes in [archives.json](../landing/archives.json), [build the bilingual game](../landing/README.md) and test the game with the same version. Include the four archives and `Cueproof-Duel.html` in `SHA256SUMS`. Keep the exact manifest in `desktop/releases/<version>.sha256`. Verify all six assets in the draft against the accepted files.
5. Keep the release tag on the binary build commit. Commit the landing sources, updated guides and final checksums on main. When publishing a future Desktop version, update the verification checkout to its reviewed revision, then run [Check Desktop downloads](../.github/workflows/desktop-downloads.yml) on main. It downloads the native archives, game and sums anonymously, checks the digests, rebuilds the HTML for comparison and exercises the actual downloads.

GitHub-hosted release builds use Rust 1.101.0, Python 3.13, Node 24, the locked npm dependencies and the hosted C++ toolchain. The Windows runner uses MSVC. Linux packages use glibc. This workflow checks each set of release bytes and does not guarantee identical output across changes to hosted runner images.

## Native build

Run commands from the Cueproof repository root. The local preview was built with Rust 1.101 on Apple Silicon, Node 26, Python 3.14, CMake 3.31 or later and a C++17 toolchain. Have libclang, the Rust wasm32-unknown-unknown target, curl and npm available. The native example below targets an Apple Silicon Mac using Bash. Install Rust 1.88.0 with its wasm32-unknown-unknown target and Rust 1.101.0 with Clippy before going offline. Use 1.101.0 as the active native toolchain. Building the Mac icon also requires Chrome and iconutil. The Mac package uses an ad hoc signature.

Use a clean checkout and keep the build cache under `target/`. Python 3.11 or later with the tarfile data filter is required. Run the blocks in order in the same shell. Skip the cross-compilation section for a native Mac build. Fetching the dependencies and preparing resources need network access once. The installed app has no downloader.

```sh
set -eu
unset CARGO_TARGET_DIR
export CARGO_HOME="$PWD/target/desktop/cargo"
export npm_config_cache="$PWD/target/desktop/npm-cache"
export PYTHONDONTWRITEBYTECODE=1
mkdir -p target/speech target/gui-tools "$CARGO_HOME"
cp speech/package.json speech/package-lock.json target/speech/
npm ci --prefix target/speech --omit=dev --ignore-scripts --no-audit --no-fund
npm install --prefix target/gui-tools --ignore-scripts --no-audit --no-fund playwright-core@1.56.1
cargo fetch --locked
cargo fetch --locked --manifest-path desktop/Cargo.toml

export RUSTFLAGS="--remap-path-prefix=$HOME=/build --remap-path-prefix=$PWD=/src"
export CFLAGS="-ffile-prefix-map=$HOME=/build -ffile-prefix-map=$PWD=/src"
export CXXFLAGS="$CFLAGS"
cargo +1.88.0 build --offline --locked --lib --release --target wasm32-unknown-unknown
python3 scripts/gui.py
export CARGO_TARGET_DIR="$PWD/target/desktop/build"
export CARGO_BUILD_JOBS=4 GGML_NATIVE=OFF
cargo build --offline --locked --release --manifest-path desktop/Cargo.toml
cargo test --offline --locked --release --manifest-path desktop/Cargo.toml

platform=macos-arm64
out=target/desktop/build/release
python3 scripts/desktop_assets.py "$platform" "$out/resources" --fetch
python3 scripts/desktop_ui.py
"$out/cueproof-desktop" --version
```

If using different Cargo toolchains for Wasm and the desktop crate, ensure both are installed beforehand. The original Wasm build used Rust 1.88. For a fully local rebuild omit `--fetch` and use the populated caches. A missing or mismatched model stops the packaging step. When using a separate Cargo home for only the desktop crate, point `DESKTOP_CARGO_HOME` at it before packaging. The packager obtains license texts for both locked Cargo graphs.

## Packages

```sh
node scripts/desktop-icon.cjs
python3 scripts/desktop_package.py macos-arm64 target/desktop/build/release/cueproof-desktop
python3 -B scripts/desktop_verify.py --platform macos-arm64 \
  --receipt target/desktop/mac-check-01.json --then python3 -B desktop/tests/launch.py
(cd dist && shasum -a 256 -c SHA256SUMS)
```

The verifier unpacks one platform at a time in a private directory under `target/desktop` or `PRAXIS_SCRATCH` when set. It removes that copy after the last check returns, including on a normal error. The ZIP stays in `dist`. Choose a new receipt path outside the temporary directory for each run. The verifier writes it only after all selected checks pass and cleanup has finished.

Use `--then` last for a synchronous check. It receives `CUEPROOF_PLATFORM`, `CUEPROOF_VERIFIED_APP` and `CUEPROOF_VERIFIED_EXE` in its environment. The Mac example waits for LaunchServices and the app to close. For manual inspection or an asynchronous consumer, supply a fresh explicit destination, such as `python3 -B scripts/desktop_verify.py target/desktop/keep-01`. These directories are always caller-owned, including on failure. A forced termination may leave a temporary directory. Inspect it before any manual cleanup.

Use the icon command on macOS only. For the other builds, match the platform to the actual executable. Leave `--fetch` off the packaging command. Each archive includes its own resources and notices. The verifier checks all archives listed in `dist/SHA256SUMS`, creates a new extraction directory per platform, checks binary headers, GUI subsystem on Windows, version, bundled UI, model digests and runtime bytes. Use the packager's `--output` and the verifier's `--source` to stage archives outside `dist`. Run behavior checks only on the matching host.

| Platform | Rust target | Output |
| --- | --- | --- |
| `macos-arm64` | `aarch64-apple-darwin` | ZIP with Cueproof.app |
| `linux-arm64` | `aarch64-unknown-linux-gnu` | tar.gz with Cueproof and resources |
| `linux-x64` | `x86_64-unknown-linux-gnu` | tar.gz with Cueproof and resources |
| `windows-x64` | `x86_64-pc-windows-gnu` for the tested cross-build | ZIP with Cueproof.exe and resources |

This revision cross-builds Linux arm64, Linux x64 and Windows x64 with cargo-zigbuild 0.20.1 and Zig 0.14.1. Install the three Rust targets in the build toolchain before going offline. Use an empty `target/cross/manifest` and a fresh copy of the dependency. [The AArch64 wrapper](../scripts/desktop-aarch64-link.py) passes rustc’s Cortex-A53 843419 workaround to Zig’s bundled LLD. It verifies the selected driver, target and temporary output before producing the binary. Use the same Cargo home and shell variables as in the native build. The Mac host needs a target-aware build script for whisper-rs-sys 0.15.0. [The included patch](whisper-cross.patch) only changes that build script, including target header selection, archive names and optional macOS BLAS linkage. It does not change Whisper decoding. Keep the registry cache intact.

```sh
mkdir -p target/cross/manifest target/cross/bin
src=$(find "$CARGO_HOME/registry/src" -type d -name whisper-rs-sys-0.15.0 -print -quit)
test -f "$src/build.rs"
cp -R "$src" target/cross/whisper-rs-sys
patch -d target/cross/whisper-rs-sys -p1 <desktop/whisper-cross.patch
cp desktop/Cargo.toml desktop/Cargo.lock target/cross/manifest/
ln -s "$PWD/desktop/src" target/cross/manifest/src
printf '\n[patch.crates-io]\nwhisper-rs-sys = { path = "../whisper-rs-sys" }\n' >>target/cross/manifest/Cargo.toml
export CARGO_TARGET_DIR="$PWD/target/cross/build"
export ZIG_GLOBAL_CACHE_DIR="$PWD/target/cross/global"
export ZIG_LOCAL_CACHE_DIR="$PWD/target/cross/local"
export CARGO_ZIGBUILD_CACHE_DIR="$PWD/target/cross/zigbuild"
export GGML_NATIVE=OFF GGML_AVX=OFF GGML_AVX2=OFF GGML_BMI2=OFF GGML_FMA=OFF GGML_F16C=OFF
export PATH="$PWD/target/cross/bin:$PATH"
printf '#!/bin/sh\nexec zig dlltool "$@"\n' >target/cross/bin/x86_64-w64-mingw32-dlltool
chmod u+x target/cross/bin/x86_64-w64-mingw32-dlltool
manifest=target/cross/manifest/Cargo.toml
cargo update --offline --manifest-path "$manifest" -p whisper-rs-sys
WHISPER_DONT_GENERATE_BINDINGS=1 cargo zigbuild --manifest-path "$manifest" \
  --target x86_64-unknown-linux-gnu.2.28 --release --offline --locked
chmod u+x scripts/desktop-aarch64-link.py
WHISPER_DONT_GENERATE_BINDINGS=1 RUSTC_WORKSPACE_WRAPPER="$PWD/scripts/desktop-aarch64-link.py" \
  cargo zigbuild --manifest-path "$manifest" --target aarch64-unknown-linux-gnu.2.28 --release --offline --locked
unset WHISPER_DONT_GENERATE_BINDINGS
export CP_ZIG_LIB=$(zig env | python3 -c 'import json,sys,pathlib; print(pathlib.Path(json.load(sys.stdin)["lib_dir"]).resolve())')
export BINDGEN_EXTRA_CLANG_ARGS_x86_64_pc_windows_gnu="--target=x86_64-w64-windows-gnu -nostdinc -isystem $CP_ZIG_LIB/include -isystem $CP_ZIG_LIB/libc/include/any-windows-any"
cargo zigbuild --manifest-path "$manifest" --target x86_64-pc-windows-gnu --release --offline --locked
```

The Windows ABI requires regenerated bindings. Do not reuse Linux bindings. For cross-packaging, fetch each missing runtime once. The packager assembles its own temporary resource directory per platform. The cache check avoids generating a second resource directory for each target. After building the Mac ZIP in the same checkout, expect four archives in the checksum file.

```sh
for platform in linux-arm64 linux-x64 windows-x64
do
  case "$platform" in
    linux-arm64) binary=aarch64-unknown-linux-gnu/release/cueproof-desktop ;;
    linux-x64) binary=x86_64-unknown-linux-gnu/release/cueproof-desktop ;;
    windows-x64) binary=x86_64-pc-windows-gnu/release/cueproof-desktop.exe ;;
  esac
  python3 scripts/desktop_assets.py "$platform" --cache-only --fetch
  python3 scripts/desktop_package.py "$platform" "target/cross/build/$binary"
done
python3 -B scripts/desktop_verify.py --receipt target/desktop/package-check-02.json
(cd dist && shasum -a 256 -c SHA256SUMS)
```

Build inputs and archive ordering are pinned. Compiler output, signing bytes and performance can vary with toolchain and hardware. The checksums identify a particular build.

## Runtime and automation

Opening Cueproof without arguments starts a private session in the default browser. The app binds only to IPv4 loopback. A per-launch random key in the fragment is removed from the address bar. Requests to the local engine need the matching Host, Origin and session header. Treat the URL printed by `--listen` as private. Each tab holds a streaming lease. The last disconnect starts a short grace period for reloads. A headless client without a tab has an inactivity timeout.

For automated transcription, send signed little-endian mono PCM at 16 kHz to the desktop executable. These commands use the two recordings shipped in this repository. Run from the project root after the native build. Strip the WAV headers before sending samples to standard input.

```sh
exe=target/desktop/build/release/cueproof-desktop
python3 -B - <<'PY'
from pathlib import Path
import wave
for lang in ('ru', 'en'):
    with wave.open(f'desktop/examples/satellite-{lang}.wav') as src:
        assert (src.getframerate(), src.getsampwidth(), src.getnchannels()) == (16000, 2, 1)
        Path(f'target/desktop/sample-{lang}.pcm').write_bytes(src.readframes(src.getnframes()))
PY
"$exe" --transcribe ru --events <target/desktop/sample-ru.pcm >target/desktop/events.jsonl
"$exe" --transcribe en <target/desktop/sample-en.pcm >target/desktop/words.json
"$exe" --transcribe en --verify --events <target/desktop/sample-en.pcm >target/desktop/verify.jsonl
```

`--events` emits each processed window with absolute word times in seconds, cumulative audio position, elapsed inference milliseconds and a fallback flag. The fast model emits a raw text stream and an optional formatted stream. Without `--events` the output is a JSON object with segments and words. `--verify` selects the independent Whisper model. CPU workers default to up to six with headroom for media decoding. `CUEPROOF_THREADS` accepts an integer from 1 to 16, limited by available CPUs. The existing root `cueproof` executable still compares two files and is independent of the models.

## Tests

Run these from the repository root with the native build and Chrome available. Set up the preview package first for the last check on macOS. These tests use the bundled recordings and local test doubles. No credentials are needed.

```sh
exe=target/desktop/build/release/cueproof-desktop
export CARGO_TARGET_DIR="$PWD/target/desktop/build"
node --test desktop/tests/alignment.cjs desktop/tests/text-rules.cjs desktop/tests/listening.cjs desktop/tests/drafting.cjs
python3 -B desktop/tests/verify-stage.py
python3 -B research/verify_listening.py
cargo clippy --offline --locked --release --manifest-path desktop/Cargo.toml --all-targets -- -D warnings
for test in credits pickers model-state connectors plan-ui text-review example walkthrough
do
  node "desktop/tests/$test.cjs" "$exe"
done
python3 -B scripts/desktop_verify.py --platform macos-arm64 --then python3 -B desktop/tests/launch.py
```

The two menu tests exercise the visible controls, model switching, double clicks and keyboard confirmation without signing in. The [listening comparison](../research/2026-12-29-listening.md) describes the offline decision log and its limits. The [original Codex evaluation](../research/2026-12-29-codex.md) refers to the earlier revision.

The connector tests use loopback stubs, synthetic account data and the bundled recordings. They need no credentials or paid account. The [measurement notes](../research/2026-12-28-connectors.md) cover optional tests with real local models. The example runs entirely from the bundled recordings. The launch test is Mac-only and opens the freshly verified app in the temporary directory. The full suite also uses local media. On Mac, install imageio-ffmpeg 0.6.0 into `target/qa-tools` with a project-local Python. Use the Milena and Samantha voices for the synthetic clips. Prepare the two [public video excerpts and audio files](../research/2026-12-27-asr.md) as `target/asr/ru-90.{webm,wav}` and `target/asr/en-42.{webm,wav}`. WAV files must be signed mono PCM at 16 kHz.

```sh
python3 scripts/video-fixtures.py
python3 scripts/desktop-fixtures.py
python3 research/media.py
for test in example walkthrough modes channels codecs edge navigation recheck formats priority coverage
do
  node "desktop/tests/$test.cjs" "$exe"
done
```

To test a full subtitle round trip on the two continuous videos, use the `target/asr/{ru,en}-real.srt` files from `scripts/desktop-fixtures.py`. The first test injects six changes, checks the local suggestions, fixes the text, exports it and compares the result to the input captions. The second reads the two videos twice and checks the decoded audio alongside the same speech in uncompressed WAV. Set the same browser variables as for the other UI tests.

```sh
mkdir -p target/connectors
node desktop/tests/real-text.cjs "$exe"
node research/connector-media.cjs "$exe"
```

### Subtitle creation

With the same local FFmpeg and media fixtures, use a new directory for each attempt. The fixture generator refuses to replace an existing directory. Omit `--real` to use just the bundled samples and generated files. Building the native app first ensures the UI resources and decoder worker match the checkout.

```sh
trial=target/desktop/create-01
mkdir "$trial"
python3 -B scripts/desktop-subtitle-fixtures.py "$trial/fixtures"
node desktop/tests/create.cjs "$exe" "$trial/fixtures" "$trial/results" --real
```

The test opens the real editor, exports UTF-8 SRT, reads it back and checks the audio request count. It also opens embedded subtitles from two containers, a clip without audio and an unsupported text format. Timings for the two public clips use only identical, unique lines from the independent caption files. See the [measurement notes](../research/2026-12-29-create.md) for scope and limitations.

With the five-hour MP4 and cached corpora from the [precision study](../research/2026-12-28-precision.md) and [listening comparison](../research/2026-12-29-listening.md) available locally, run the optional extended checks. The first command decodes the entire recording. Add `--replay` to test only the editor with stored words. The second command uses stored speech and reads the reference text after drafting.

```sh
node research/create-long.cjs "$exe" "$trial/long"
node research/draft-quality.cjs
```

To test 64-bit MP4 offsets on a local sparse volume, use the same small FFmpeg fixture and a new output directory. The [layout script](../research/create-offset.py) first checks physical allocation after a 64 MiB hole. It runs the local browser and FFmpeg synchronously and removes its temporary movie at exit. Do not synchronize, upload or copy the sparse file. A copy could expand it to 10 GiB.

```sh
python3 -B research/create-offset.py "$exe" "$trial/fixtures" "$trial/offsets"
```

### Other playback checks

The `priority` scenario checks both ends of a long line, clip playback, stopping and restoring dismissed findings. The `coverage` case checks a valid file whose audio ends before the picture. In Chrome, run `node desktop/tests/interruption.cjs "$exe"` to interrupt a temporary copy of a long WAV and verify recovery. For the MP4 variant, set `INTERRUPT_MP4` to a local MP4 with the same RU audio and more than 8 MiB of data. Both variants truncate only their own temporary copy. The [precision report](../research/2026-12-28-precision.md) includes a five-hour run, paired replay and keyboard checks.

The optional `node desktop/tests/prefix.cjs "$exe"` check needs the two FLEURS test sets prepared as described in [the benchmark notes](../research/2026-12-28-desktop-quality.md). It changes words in the captions only, then plays a flagged excerpt from the original recording.

The default harness uses locally available Chrome. Set `FAMILY=webkit` or `FAMILY=firefox` and `PLAYWRIGHT_BROWSERS_PATH` to a matching local browser directory. The Firefox and WebKit checks used `PW_CURRENT=1` with playwright-core 1.66.1 under `target/desktop/pw-new`. The fallback test runs against a **separate** test folder with the executable, UI and Whisper model, without ONNX Runtime. Never remove a file from an installed app for that test.

## Sources

The [text model notice](TEXT-MODELS.md) documents how the offline coefficients were fitted. They are embedded in the page and included in the source manifest. The [asset manifest](assets.json) pins exact sources and hashes for GigaAM v4 CTC INT8, the two vocabularies, Whisper Small Q5_1, the onnx-asr preprocessor, ONNX Runtime and optional audio decoders. Only the matching runtime library is taken from a Python wheel. Python is a build tool. Mediabunny 1.66.8 is locked in [speech/package-lock.json](../speech/package-lock.json). The Vosk dependency from the early browser experiment is excluded from the Desktop bundle.

The AC-3 and DTS extensions are unchanged MPL 2.0 packages. Their FFmpeg components are LGPL 2.1 or later. The archives include upstream FFmpeg source at `60a2818f76dcd1fee3155b1791304af104a0fc1b`, both extension source packages, notices and replacement instructions in `resources/licenses` or `Contents/Resources/licenses`. See [sample attribution](examples/README.md) and [measurement protocol](../research/2026-12-28-desktop-quality.md) for corpus sources and limits.
