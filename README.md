# Cueproof

Catch dropped lines and timing shifts before you publish subtitles or index a transcript. Compare a WhisperX JSON transcript or a reference SRT against an exported SRT. Cueproof runs offline and never rewrites either input.

## Prebuilt binaries

Download an archive and `SHA256SUMS` from [Releases](https://github.com/t3chn/cueproof/releases). The v0.1.0 builds target macOS Intel, Linux x86_64 (glibc), and Windows x86_64. Apple Silicon can use the Intel macOS build with Rosetta 2; a native Apple Silicon build is not included. Extract the archive and run `cueproof` (`cueproof.exe` on Windows) from a terminal.

Verify the downloaded archive against `SHA256SUMS`: on Linux run `sha256sum -c SHA256SUMS`; on macOS use `shasum -a 256 -c SHA256SUMS`. These commands require all listed archives in the same directory; alternatively compare the individual archive hash with its line in the file. In PowerShell use `Get-FileHash .\<archive-name> -Algorithm SHA256` and compare it with the corresponding line. Checksums detect corruption but do not authenticate the publisher.

Binaries are unsigned; the macOS build is not notarized. Operating systems may display security warnings or block execution. Builds use Rust 1.88.0 and the committed lockfile; hosted runner images and packaging timestamps can change, so byte-for-byte reproducibility is not guaranteed.

## Try a 450 ms slip

Use a recent stable Rust toolchain with Cargo. From the repository root run

```sh
cargo build --release --locked
./target/release/cueproof --tolerance-ms 250 examples/reference.srt examples/shifted.srt
```

The second line starts and ends 450 ms late. The example intentionally exits with status 1.

```json
{"file":"reference","issues":[{"code":"drift","cue":2,"end_delta_s":0.45,"segment":2,"start_delta_s":0.45}]}
```

To install the command locally and try a matching transcript, run

```sh
cargo install --locked --path .
cueproof examples/reference.json examples/reference.srt
```

## Batch review and CI

```sh
cueproof --redact --tolerance-ms 250 ./pairs > report.jsonl
```

Use a dedicated folder containing matching lowercase extensions such as talk.json and talk.srt. The scan is nonrecursive. Use two explicit paths for SRT versus SRT. Output is one JSON object per pair. The default file field is the reference stem. Use --redact to replace it with a 1-based position in sorted order. The report omits transcript text.

| Exit | Meaning |
| --- | --- |
| 0 | No issues detected |
| 1 | Review the report, including missing or unreadable files |
| 2 | Invalid command or no usable input directory |

## Reading a report

- **export_text** marks the first text difference. A negative delta_chars indicates a shorter export. Comparison ignores whitespace and normalizes Unicode to NFC. Timing comparisons stop for that pair if the text differs.
- **disjoint_time** means a reference segment has no overlap with its corresponding cue range. This check runs by default.
- **drift** requires --tolerance-ms. The start or end changed by more than the threshold. It applies when the text boundaries of a segment match the outer boundaries of its corresponding cues. Positive seconds mean later. Inner boundaries of merged cues cannot be measured reliably.
- **no_words**, **word_text**, **word_time**, **word_disjoint** and **flat_index** point to incomplete or inconsistent word alignment.
- **segment_time**, **cue_time** and **overlap_review** flag invalid intervals or overlapping cues. Simultaneous speakers may legitimately overlap.

Positions start at 1 and refer to file order. A segment is a reference JSON segment or reference SRT cue. A cue refers to the export unless the report specifies the reference side.

## Limits

Use trusted UTF-8 files. Each pair is read into memory. Plain SRT needs numbered blocks, blank separators and HH:MM:SS,mmm timestamps. JSON needs a segments array with text, start and end in seconds. Word checks use words with word, start and end. A top-level word_segments list is optional. See the [sample](examples/reference.json).

Translations, markup, speaker labels and intentional edits can trigger a mismatch. Both files may share the same timing error. Cueproof cannot verify speech against audio. Check flagged lines before making edits.

## Contributing

Run `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked`. For bug reports include synthetic inputs, expected behavior, actual output and the version from `cueproof --version`. Keep private recordings, transcripts and identifying filenames out of issues.

[MIT license](LICENSE)
