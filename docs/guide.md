# Cueproof CLI and standalone text comparison · 0.3.1

To create or check subtitles from a recording, start with [Cueproof Web](../web/guide.md) or [Desktop](../desktop/README.md). This guide covers the text-only command line and Cueproof.html.

[Back to Cueproof](../README.md)

## Command-line tools

Download the archive matching your system from [CLI v0.3.1](https://github.com/t3chn/cueproof/releases/tag/v0.3.1). Choose aarch64-apple-darwin for Apple Silicon, x86_64-apple-darwin for Intel Mac, x86_64-pc-windows-msvc for Windows or x86_64-unknown-linux-gnu for Linux with glibc. CLI executables have no publisher signatures or Apple notarization. After extraction run this in the archive folder (use .\cueproof.exe in PowerShell).

```sh
./cueproof --human examples/reference.srt examples/shifted.srt > report.jsonl
```

The example exits 1 because cue 2 is late. The standalone HTML needs none of these commands.

## Check a batch

Compare two folders of SRT files by relative path, including subfolders. A file on only one side gets a review entry. Use lowercase extensions and directories without symlinks.

```sh
./cueproof --human originals/ exports/ > report.jsonl
```

For WhisperX, put pairs such as `lecture.json` and `lecture.srt` together in one folder. This mode scans only the top level. Use `--redact` to replace filenames with sorted positions in both outputs.

```sh
./cueproof --human --redact --tolerance-ms 100 pairs/ > report.jsonl
```

The terminal summary goes to stderr. Standard output contains one JSON object per pair, without transcript text. A uniform nonzero shift across every start and end of at least two fully matched cues appears once in the summary as `Whole track`. JSON retains individual violations. A small uniform offset can be informational within tolerance.

| Exit | Meaning |
| --- | --- |
| 0 | All pairs checked without issues at the chosen tolerance |
| 1 | Review differences, incomplete checks or input errors |
| 2 | Invalid arguments, unreadable directory or no usable files |

## Upgrade from 0.1

**Timing checks now default to 250 ms.** A difference exactly at the limit passes unless intervals are disjoint. Use `--tolerance-ms 0` for exact timing. Incomplete comparisons now exit 1. JSON adds `timing` and `tolerance_ms`. Read all issues, since one pair may have several.

- `drift` and `disjoint_time` give signed deltas in seconds. Positive means later. Positions start at 1 in file order. `at_ms` points to the export start, or the reference for a deletion.
- `internal_unchecked` marks a split or merge. Cueproof checks the outer edges when the normalized text matches. Review internal timing manually.
- `export_text` marks a changed or unmatched region. `delta_chars` compares normalized character counts. A missing side has null positions. With text changes, timing resumes at unique matching cues in order. Repeated or reordered lines can be ambiguous (`ambiguous_unchecked`). Locations inside gaps are candidates.
- `checked_edges` counts measured start/end comparisons. `unchecked_edges` counts internal boundaries by side and two edges per unmatched position in the longer side of each gap. A null timing report means the pair could not be read or parsed.
- `cue_time`, `segment_time` and `overlap_review` flag interval problems. Check simultaneous speakers before editing. Word checks flag missing alignment, text mismatches, reversed starts, invalid or disjoint times, excursions beyond a segment by more than 250 ms and inconsistent `word_segments`.

## What you need

Use trusted UTF-8 files in the same language. SRT needs numbered blocks, blank separators and HH:MM:SS,mmm timestamps. WhisperX JSON needs a `segments` array with text, start and end in seconds. Word alignment uses `words` with word, start and end. See the [sample](../examples/reference.json).

Text uses Unicode NFC and collapses whitespace. Line and cue breaks count as spaces. Missing spaces, markup, word highlighting, intentional edits and reflow in scripts without spaces can trigger review. Each pair is read into memory. Cueproof cannot check speech against audio or detect errors shared by both files.

## Verify a download

For the [Web beta](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/SHA256SUMS) or [Desktop 0.4.2](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/SHA256SUMS), choose the checksums for that edition and compare the exact filename.

Compare the file hash with its line in [CLI v0.3.1 checksums](https://github.com/t3chn/cueproof/releases/download/v0.3.1/SHA256SUMS). Replace FILE with the downloaded file path. Use `shasum -a 256 FILE` on macOS, `sha256sum FILE` on Linux or `Get-FileHash FILE -Algorithm SHA256` in PowerShell. This checks integrity only.

## Build and contribute

Run `cargo build --release --locked` with Rust 1.88 or newer. Check changes with `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked`. Build the offline page with Python 3.10+ and Rust 1.88.

```sh
rustup target add wasm32-unknown-unknown
cargo build --release --lib --locked --target wasm32-unknown-unknown
python3 scripts/gui.py
```

Open target/Cueproof.html directly. Main builds the page once and tests the same file from all four archives. Pushing a matching `vX.Y.Z` tag publishes after native tests and extracted CLI checks. Runner images and timestamps may change archive bytes.

Report problems with synthetic files, expected behavior and `cueproof --version`. Keep private transcripts and filenames out of issues.

[MIT license](../LICENSE)
