# Cueproof Web 0.5.0-beta.1

[**Download the HTML**](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/Cueproof-Web.html) · [User guide](guide.md) · [Инструкция](guide.ru.md) · [Source notices](NOTICES.md)

This is the developer guide. The footer in this release says **Cueproof Web · Preview**.

Open **Cueproof-Web.html** in a recent desktop browser. We recommend Chrome. The file contains the editor, the speech model, and the audio decoders. There is no installer or account. The first model run takes longer than subsequent runs.

1. For a recording alone, choose **Create subtitles**, pick the recording and its spoken language, then start recognition. Listen to uncertain words, edit the draft and save a new UTF-8 SRT.
2. If the recording already has an SRT, choose **Check subtitles**, select both files and check. Listen to flagged passages, make the changes you want and check the new SRT before saving.
3. A supported MP4 or Matroska text track can also be extracted directly. No recognition runs in that case.

Keep the original recording and subtitles. Results live in the tab until exported. A fresh check of the same recording reuses the transcript. Cancellation stops the job. A failed read must never produce a partial report.

## Scope

This public beta is separate from stable [Desktop 0.4.2](../desktop/README.md). Web runs the GigaAM v4 INT8 first pass, with Russian and English speech, using ONNX Runtime Web on the CPU. It shares Rust windowing, resampling, CTC decoding and timing with Desktop. The text comparison mode embeds the unchanged WebAssembly module from the public text-only 0.3.1 release. No additional download is needed to use the editor. Browser and native inference can produce different words even on identical input.

Whisper fallback, second listening, text providers and usage summaries are absent. Recognition does not submit recordings, SRTs or metadata to a service. The document denies outbound HTTP connections by policy. Opening an external credit is an explicit visit. Save a file before closing the tab. A successful browser download is separate from the app offering the export.

The HTML opens with ordinary `file:` permissions. It needs no local server, cross-origin isolation, browser flags or shared memory. The editor can appear before the final model chunk arrives. A truncated file must display an error. Decompression checks eight independent gzip members, with bounded parallelism and a serial fallback. The graph has an [in-memory view](external.py) of the original 250,327,515-byte ONNX file. The name `weights.bin` is a key inside the runtime. There is no second file to download.

The speech workers run one inference thread each. [CPU kernel selection](kernels/README.md) compares the original ONNX multiplication and three exact SIMD implementations on synthetic matrices on first use. The browser keeps the choice in memory for this tab. Only the offline worker receives a speech window. The pool limits concurrent windows according to recording length, reported RAM and logical cores. A free worker may take another window while earlier results are being committed in chronological order. On a long file, a machine reporting 16 GB of memory and four logical CPUs can use four workers. The cap is five. The largest pool can prepare three more windows without loading more models. Initialization passes one transferable weights buffer from worker to worker. A failed secondary instance can retry its window on the first. Cancellation clears pending work. After a successful scan the first instance stays warm for 90 seconds. Extra instances are released at the end or after a short grace period on higher-memory devices.

The recording is read in ranges up to 1 MiB. Media size, subtitle size and peak runtime memory are different limits. SRT import is capped at 32 MiB and 250,000 cues. Track support depends on the decoder and container. A browser can decode the soundtrack for transcription even if it cannot play the picture.

## Reproduce the public distribution

The [release manifest](release.json) identifies the one HTML file, its six WebAssembly inputs, four test inputs and eight expected exports. The [checksums](releases/0.5.0-beta.1.sha256) cover the application, offline game and corresponding media sources. Downloading the HTML is enough to use the app.

1. Use the [Linux workflow](../.github/workflows/web-release.yml) in a clean checkout. Its preparation step verifies the public Desktop 0.4.2 Linux x64 archive before reusing model data, two vocabularies and decoder sources. It also restores the text module from the verified 0.3.1 HTML and the matching ONNX Runtime Web input and notices.
2. Follow the workflow's exact compiler settings. After preparing the inputs and compiling the modules, `python -B web/release.py build` creates `target/web-release` and verifies the published pins. The release uses Python 3.13 on Linux, Rust 1.97.1 and Node 24. The independent local build below can reuse existing resources.
3. Before staging a new version, review the actual HTML offline, verify both languages, validate all four inputs and eight exports, and test the complete distribution on each intended platform. Never replace a published release with a different file under the same name and version.
4. The owner-only workflow takes the ID of an unpublished pre-release draft for the exact main commit. It refuses unexpected files or mismatched bytes. The release tag is `web-v0.5.0-beta.1`. Publication is separate and keeps the Desktop release as latest stable.
5. After switching the site, use [Check downloads from the live bilingual site](../.github/workflows/web-downloads.yml) with the expected digest of the complete hosted page. It uses clean browser profiles, downloads the selected files, checks the pins, then exercises the Web editor offline. Native packages are also tested where available. This does not simulate publisher trust on end-user systems.

## Rebuild from pinned local inputs

Use the project root, Python 3.11 or later, Node 24 or later with npm, and Rust 1.97.1 with `wasm32-unknown-unknown`. The commands below use an existing checked Desktop resource directory. On macOS it is the app bundle's `Contents/Resources`. The model and vocabulary hashes are pinned in [desktop/assets.json](../desktop/assets.json) and the feature extractor hash is in [desktop_assets.py](../scripts/desktop_assets.py). The packaging step reads the files without changing the app. It neither builds nor signs a native binary.

The one-time dependency preparation needs registry access. Skip it with an existing verified cache. Use a fresh project-local dependency directory when preparing from scratch.

```sh
set -eu
export CARGO_HOME="$PWD/target/desktop/cargo" CARGO_TARGET_DIR="$PWD/target"
export npm_config_cache="$PWD/target/desktop/npm-cache"
export CUEPROOF_ASSETS="$PWD/dist/Cueproof.app/Contents/Resources"
mkdir -p target/web-deps target/speech "$CARGO_HOME"
cp speech/package.json speech/package-lock.json target/speech/
npm ci --prefix target/speech --omit=dev --ignore-scripts --no-audit --no-fund
npm pack --pack-destination target/web-deps --ignore-scripts onnxruntime-web@1.23.2
curl -q --fail --proto '=https' --output target/web-deps/onnxruntime-web-1.23.2-ThirdPartyNotices.txt \
  https://raw.githubusercontent.com/microsoft/onnxruntime/v1.23.2/ThirdPartyNotices.txt
python3 -B - <<'PY'
import sys
sys.path.insert(0,'scripts')
from desktop_assets import require
for codec in ['ac3','dts']:
    require('mediabunny-'+codec+'.tgz',True)
PY
curl -q --fail --location --proto '=https' --proto-redir '=https' \
  --output target/web-deps/text-031.html \
  https://github.com/t3chn/cueproof/releases/download/v0.3.1/Cueproof.html
cargo +1.97.1 fetch --locked --manifest-path web/Cargo.toml
```

The pinned editor is a build input. [text_module.py](text_module.py) checks the original file and its single extracted WebAssembly module against separate SHA-256 values. Building this particular WebAssembly module from Rust on macOS and Linux gave different hashes even with the same flags. The speech bridge and all four worker routines are compiled from source. Use a fresh module directory for each run to avoid overwriting a different editor.

Keep both vocabularies in `CUEPROOF_ASSETS` when building the bridge. Use the workstation's disk gate for the entire synchronous build where configured. Keep the source path remapping, single code generation unit, full LTO and locked versions for cross-host reproducibility. Verify the resulting HTML hash separately on each host.

```sh
export CARGO_PROFILE_RELEASE_LTO=fat CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1
export RUSTFLAGS="--remap-path-prefix=$HOME=/build --remap-path-prefix=$PWD=/src"
modules=$(mktemp -d "$PWD/target/web-deps/modules.XXXXXXXX")
python3 -B web/text_module.py target/web-deps/text-031.html "$modules/cueproof.wasm"
cargo +1.97.1 build --offline --locked --lib --release --target wasm32-unknown-unknown --manifest-path web/Cargo.toml
cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/cueproof_web.wasm" "$modules/"
python3 -B web/kernels/build.py
python3 -B web/package.py --assets "$CUEPROOF_ASSETS" --modules "$modules" \
  --runtime target/web-deps/onnxruntime-web-1.23.2.tgz --output "target/Cueproof-Web.html"
```

The builder verifies the runtime archive, [matching third-party notices](https://github.com/microsoft/onnxruntime/blob/v1.23.2/ThirdPartyNotices.txt) and model assets, then atomically replaces the chosen HTML. The notices belong next to the runtime archive. Use `--runtime-notices` to point to an existing local copy. The adjacent JSON receipt contains its hash, uncompressed sizes and embedded sizes. The user needs only the HTML. Validate that a delivery path preserves the exact bytes. Before any public distribution, review notices and source availability for the exact web runtime, model and bundled decoders.

## Local checks

```sh
npm install --prefix target/desktop/pw-new --ignore-scripts --no-audit --no-fund playwright-core@1.66.1
export CUEPROOF_WEB="$PWD/target/Cueproof-Web.html" FAMILY=chrome PW_CURRENT=1
node web/tests/portable.cjs "$CUEPROOF_WEB" "$(node -p "require('./web/release.json').sha256")" chrome web/release.json
export CUEPROOF_QA_DIR="$PWD/target/web-qa/chrome"
node --test desktop/tests/{alignment,drafting,listening,text-rules}.cjs
node web/tests/windows.cjs
node web/tests/kernels.cjs target/web-kernels
node web/tests/pool.cjs
python3 -B web/tests/runtime.py target/web-deps/onnxruntime-web-1.23.2.tgz target/web-kernels
node web/tests/numeric.cjs
node web/tests/open.cjs
node web/tests/download.cjs
node desktop/tests/release.cjs --web
node desktop/tests/walkthrough.cjs --web
node web/tests/bench.cjs
node web/tests/loading.cjs
node web/tests/safety.cjs
node web/tests/recovery.cjs
```

`download.cjs` temporarily serves the single file and a link on loopback, verifies the received hash, closes the listener and opens the saved file offline. It requires the package receipt alongside the test source. That rehearsal cannot certify how a public Internet download is classified by macOS.

The explicit `--web` switch runs the same create, audit, repair, extract and re-import journeys against the packaged browser file. The default test mode continues to use Desktop and checks local HTTP responses and the voluntary usage preview. The file variant expects completed inference workers and the absence of any usage form. The interruption test can also check a Matroska text track when `EMBEDDED_MKV` points to a file with the same text and timestamps as the MP4 fixture.

For Firefox and WebKit use Playwright's matching test browser builds, with `PLAYWRIGHT_BROWSERS_PATH` in the local QA directory. Set `FAMILY` to `firefox` or `webkit` and use a distinct output folder per run. The default browser tests open the file in an offline profile, check the actual UI and fail on an HTTP request, blocked connection or page error. WebKit under Playwright is a different test from opening the file in Safari.

### Check a second host without rebuilding

The portable check runs inside this checkout. It needs a local Playwright installation as above, the fixture files and the selected browser. End users only need the HTML. Copy the exact HTML and the first host's small `portable.json` receipt. Supply the agreed SHA-256 separately. The following example uses Chrome and works with Node in a POSIX shell or PowerShell.

```text
node web/tests/portable.cjs "Cueproof-Web.html" SHA256 chrome
node web/tests/portable.cjs "Cueproof-Web.html" SHA256 chrome portable.json
```

Replace `SHA256` with the 64 lowercase hexadecimal characters. The first command records the baseline and prints the new directory under `target/web-qa`. The second is for the new host. The checker stops before launch on the wrong HTML or input hashes. It runs the actual editor in three offline sessions, checks new speech results, repair, cached review, embedded track extraction, invalid files, cancellation and recovery. It compares eight SRT exports byte for byte when given a baseline. The receipt records the runtime platform and browser, with no hostname or media. Keep each host's own result. A browser on macOS cannot qualify a Windows or Linux machine. The separate `windows.cjs` test covers audio windows and sample rates.

On a Firefox test runner with no audio device, use `CUEPROOF_PLAYER_SINK=capture` only for that test. The recorder reads the fixture player's audio stream. It checks that playback advances and that the decoded waveform contains a signal after each seek. It never accesses system audio or a microphone. This qualifies the browser audio path up to the captured stream. Retain a separate unmodified playback check on a host with an audio output.

To compare packaged Desktop, the automatic browser selection and the stock runtime, point `DESKTOP_042` to an existing verified executable, supply the expected hash and choose a fresh directory.

```sh
python3 -B web/tests/cross.py "$CUEPROOF_WEB" "$SHA256" "$DESKTOP_042" target/web-qa/paired
```

For a second, end-to-end control, pass `--previous "/path/to/earlier.html" --previous-sha256 "$PREVIOUS_SHA256"`. Obtain the digest from the earlier trusted receipt. The comparison will also check the earlier scheduling and packaging against the optimized build.

The optional cross-platform sampler records overall peak summed RSS and approximate CPU time for the two longer inputs. It samples the test process and its descendants every 200 ms. Shared memory can count more than once. Short spikes and processes that exit between samples may be missed. This test dependency stays outside the HTML. For Python 3.12 or 3.13 on x64 Linux or Windows and Apple Silicon macOS, install only the pinned wheel in the local test directory. Use a fresh output directory per run.

```sh
python3 -m pip install --no-deps --only-binary=:all: --require-hashes --target target/ci/process-tools -r web/tests/resources.txt
PYTHONPATH="$PWD/target/ci/process-tools" CUEPROOF_BENCH_SAMPLE=1 python3 -B web/tests/cross.py "$CUEPROOF_WEB" "$SHA256" "$DESKTOP_042" target/web-qa/metered
```

The large-offset test below uses a temporary sparse 10 GiB WebM with a short speech sample near its end. It reads from beyond 9 GiB, saves the SRT, compares it with the original short WebM and checks the same transcript again. It requires a filesystem supporting sparse files. On Windows the test sets the sparse flag only on its newly created temporary file. A 32 MiB probe checks allocation before extending the file. This test covers positions and bounded reads. For sustained inference over the entire duration use the separate dense test.

```sh
CUEPROOF_QA_DIR="$PWD/target/web-qa/offset" CUEPROOF_WEB="$CUEPROOF_WEB" FAMILY=chrome python3 -B web/tests/offset.py
```

The longer inputs here repeat the two public examples with varying gaps. Each variant reads the same recordings. The test requires matching words, word timing, formatted output and exported SRT between automatic and stock Web. It reports any differences from Desktop separately. The first run includes model setup.

### Same-input comparison

Use the pinned [Google FLEURS](../desktop/examples/README.md) development sets and a project-local FFmpeg executable. Results from the first eight prompts overlap the longer set. Count only the long set when reporting word errors. The generated videos have real recorded speech and a plain synthetic image.

```sh
python3 -B research/corpora.py ru-dev en-dev
export MEDIA="$PWD/target/web-qa/media"
python3 -B web/tests/recordings.py target/corpus "$MEDIA" ru en
for lang in ru en; do
  "$FFMPEG" -nostdin -loglevel error -n -i "$MEDIA/$lang-long.wav" \
    -f lavfi -i color=c=0x12121a:s=640x360:r=2 -map 1:v:0 -map 0:a:0 \
    -c:v libx264 -preset veryfast -threads 2 -pix_fmt yuv420p \
    -c:a aac -ar 48000 -b:a 96k -shortest -movflags +faststart "$MEDIA/$lang-long.mp4"
done
export PLAN="ru.webm en.webm ru-minute.wav en-minute.wav ru-long.mp4 en-long.mp4" AUDIT=1
export REFERENCE="$PWD/target/web-qa/desktop"
export CUEPROOF_QA_DIR="$REFERENCE"
NATIVE="$DESKTOP_042" node web/tests/bench.cjs
export CUEPROOF_QA_DIR="$PWD/target/web-qa/comparison"
node web/tests/bench.cjs
python3 -B web/tests/compare.py "$MEDIA" "$REFERENCE" "$CUEPROOF_QA_DIR"
node web/tests/imports.cjs
web_drafts="$CUEPROOF_QA_DIR"
CUEPROOF_QA_DIR="$PWD/target/web-qa/sync-desktop-source" node web/tests/sync.cjs
REFERENCE="$web_drafts" CUEPROOF_QA_DIR="$PWD/target/web-qa/sync-web-source" node web/tests/sync.cjs
REFERENCE="$CUEPROOF_QA_DIR" node web/tests/cancel.cjs
```

`DESKTOP_042` points to an existing verified executable with its matching resources. For timing repair, use the same SRT source for both versions under comparison. The two sync directories above test different subtitle sources on purpose. Check that their `sync-inputs.json` files match the corresponding files from the other run before comparing findings. This receipt covers the video, the original SRT and the shifted SRT passed to the app. The model failure test corrupts the graph and a compressed member in the browser, checks that no draft is offered and compares recovery against the previously saved browser SRT. Leave the reference folder intact. Bundled audio preview tests read three short Matroska files and observe Web Audio playback for each.

```sh
for codec in ac3 eac3 dca; do
  "$FFMPEG" -nostdin -loglevel error -n -i desktop/examples/satellite-ru.wav \
    -ac 2 -ar 48000 -c:a "$codec" -strict -2 "$MEDIA/ru-$codec.mka"
done
node web/tests/playback.cjs
REFERENCE="$CUEPROOF_QA_DIR" node web/tests/failure.cjs
```

Run `imports.cjs` and `sync.cjs` with `NATIVE` set in separate output directories for the corresponding native checks. On macOS, prefix the browser test command with `python3 -B web/tests/measure.py` to sample the process tree every 200 ms. XPC helpers outside the process tree are invisible to the sampler.

`cancel.cjs` stops after completed windows of real audio, confirms worker shutdown and checks that a subsequent English export in the same tab matches the reference. `imports.cjs` uses the human prompt texts and artificial edits. It reports pre-existing disagreements separately from new errors. Prompt boundaries include silence and cannot establish exact speech timing. `sync.cjs` shifts an exported track by a known 1.5 seconds and checks the timing and text after a real save and re-import. `sparse.py` creates a temporary five-hour MP4 on a sparse filesystem with 64-bit media offsets beyond 8 GiB. It exercises range reads and long clocks. Its three short readings are unsuitable for measuring dense ASR throughput.

### Larger checks

Use `--holdout` for the next 96 distinct prompts per language. The two WAVs contain no overlapping prompt IDs or recording filenames with the first 48 in the same language. Compare them in the two editors using `PLAN="ru-holdout.wav en-holdout.wav"` and separate output directories as above. This is a fixed split within the development set.

```sh
python3 -B web/tests/recordings.py target/corpus "$MEDIA" ru en --holdout
export DESKTOP_042 FFMPEG MEDIA
export CUEPROOF_QA_DIR="$PWD/target/web-qa/wide-smoke"
DENSE_SECONDS=120 python3 -B web/tests/dense.py
```

`dense.py` uses a sparse 10 GiB MP4, 16 distributed groups of real samples and 64-bit chunk offsets. It feeds the exact same file to the existing Desktop executable and the Web file before discarding the generated movie. The 120-second smoke checks the fixture and harness. Set `DENSE_SECONDS=18000` and use a fresh results directory for the five-hour stress run. The audio is repeated Russian speech with a synthetic picture. The sparse holes deliberately add no decoding work. For a direct comparison, set `CUEPROOF_CONTROL` to the full path of a verified earlier Web file. The same temporary movie is passed to all three variants. The two browser runs must agree on the transcript including times, progress through every window, hints, review totals and every exported SRT byte. This measures long-run behavior, timing, bounded reads and editor latency. It cannot measure sustained reads of ten physical gigabytes or recognition of five hours of unique content.

To limit concurrent disk use across projects, you can also run a long comparison in three separate foreground stages. Set the same `CUEPROOF_QA_DIR`, `DENSE_SECONDS`, `MEDIA`, `FFMPEG`, `DESKTOP_042`, `CUEPROOF_WEB` and `CUEPROOF_CONTROL` for all three. Use a new directory, reserve disk separately before each stage, and keep the source files and browser unchanged throughout.

```sh
DENSE_STAGE=native python3 -B web/tests/dense.py
DENSE_STAGE=file python3 -B web/tests/dense.py
DENSE_STAGE=control python3 -B web/tests/dense.py
```

Each call generates its own temporary movie and removes the compact input before opening a browser. Each later call checks the whole encoded file hash, the relocated media and index hashes, the offsets, duration and hashes of earlier results. A successful first or second stage is only a capture. The final stage compares both Web transcripts and exports. Use a fresh output directory if a failed capture left an incomplete stage.

### Reading the measurements

Use the final five other prompt IDs per language for a short additional check after calibrating any rule on the first two sets. Neither the longer split nor this short check is a substitute for independently captioned movies.

```sh
python3 -B web/tests/recordings.py target/corpus "$MEDIA" ru en --remaining
export PLAN="ru-remaining.wav en-remaining.wav" AUDIT=1
export CUEPROOF_QA_DIR="$PWD/target/web-qa/remaining-desktop"
NATIVE="$DESKTOP_042" node web/tests/bench.cjs
export CUEPROOF_QA_DIR="$PWD/target/web-qa/remaining-file"
node web/tests/bench.cjs
python3 -B web/tests/compare.py "$MEDIA" "$PWD/target/web-qa/remaining-desktop" "$CUEPROOF_QA_DIR"
```

- A successful self-check means the draft is consistent with its transcript. Verify accuracy against an independent reference. Changing the phrasing or the grouping can change both the number of cues and the count of matches.
- `open.cjs` reports the form, the second animation frame and the last model chunk separately. A fresh profile may still use the OS file cache. These timings exclude browser startup. To measure initial recognition separately, use the first short recording from a fresh session. For steady-state latency repeat both short recordings eleven times in `PLAN`, discard the first pair and take nearest-rank percentiles of the remaining twenty jobs.
- A video track can outlast its audio. For an audio real-time factor, divide the editor's creation time by the duration of the input audio, including deliberate gaps. The logged player duration can include trailing video frames. The progress log ends at the last decoded sample. Success requires a valid exported track and a complete scan.
- The process sampler on macOS sums each observed process's physical footprint. Sampled peaks can miss short spikes. The interval between progress messages is distinct from UI response time. A cached review must complete without a second scan.

[Release checks](../.github/workflows/web-release.yml) and [public download runs](https://github.com/t3chn/cueproof/actions/workflows/web-downloads.yml) cover specific devices and inputs. The previous notes on synthetic stress tests describe test methods, not universal performance guarantees.
