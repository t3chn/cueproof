# Cueproof

**Catch missing lines and late subtitles before you upload.**

An export can keep every word and still bring a subtitle in half a second late. Cueproof compares your exported SRT with an earlier SRT or a WhisperX JSON transcript. It tells you which cue to open, where to seek and how far the timing moved.

Runs offline. No audio, account or API key required. Your files stay untouched.

[Download Cueproof](https://github.com/t3chn/cueproof/releases/latest) · [Check a batch](#check-a-batch) · [Upgrade from 0.1](#upgrade-from-01)

## Find a late subtitle

Pick the archive for your machine. Each includes the executable, license and sample files.

| Machine | Archive ending |
| --- | --- |
| Mac with Apple Silicon | `aarch64-apple-darwin.tar.gz` |
| Mac with Intel | `x86_64-apple-darwin.tar.gz` |
| Linux x86_64 with glibc (built on Ubuntu 24.04) | `x86_64-unknown-linux-gnu.tar.gz` |
| Windows x86_64 | `x86_64-pc-windows-msvc.zip` |

Compare the archive's hash with its line in `SHA256SUMS` using `shasum -a 256 FILE` on macOS, `sha256sum FILE` on Linux or `Get-FileHash FILE -Algorithm SHA256` in PowerShell. This checks integrity only. There is no publisher signature or Apple notarization. Your OS may warn or block execution.

Extract the archive. Open a terminal in the extracted folder and run this on macOS or Linux.

```sh
./cueproof --human examples/reference.srt examples/shifted.srt > report.jsonl
```

On Windows, use PowerShell.

```powershell
.\cueproof.exe --human examples/reference.srt examples/shifted.srt > report.jsonl
```

```text
"reference"  00:00:03.450  segment 2 cue 2 Start +450 ms, end +450 ms. Check sync.
Pairs checked: 1. Review: 1. Tolerance: 250 ms.
```

Seek to **00:00:03.450**. The second cue appears 450 ms late and disappears 450 ms late. Exit 1 is expected here. Replace the two paths with `examples/reference.json examples/reference.srt` for a clean check.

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

Use trusted UTF-8 files in the same language. SRT needs numbered blocks, blank separators and HH:MM:SS,mmm timestamps. WhisperX JSON needs a `segments` array with text, start and end in seconds. Word alignment uses `words` with word, start and end. See the [sample](examples/reference.json).

Text uses Unicode NFC and collapses whitespace. Line and cue breaks count as spaces. Missing spaces, markup, word highlighting, intentional edits and reflow in scripts without spaces can trigger review. Each pair is read into memory. Cueproof cannot check speech against audio or detect errors shared by both files.

## Build and contribute

Run `cargo build --release --locked` with Rust 1.88 or newer. Check changes with `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked`. Main builds all four archives. Pushing a matching `vX.Y.Z` tag publishes after native tests and extracted CLI checks. Runner images and timestamps may change archive bytes.

Report problems with synthetic files, expected behavior and `cueproof --version`. Keep private transcripts and filenames out of issues.

[MIT license](LICENSE)
