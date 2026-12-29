# Cueproof

**Catch a missing line, a late subtitle or a word the speaker never said.**

[Download for Mac · Apple Silicon](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.0-dev/Cueproof-0.4.0-dev-macos-arm64.zip) · [Windows x64](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.0-dev/Cueproof-0.4.0-dev-windows-x64.zip) · [Linux x64](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.0-dev/Cueproof-0.4.0-dev-linux-x64.tar.gz) · [Linux ARM64](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.0-dev/Cueproof-0.4.0-dev-linux-arm64.tar.gz) · [Инструкция на русском](desktop/README.ru.md)

## Did the speaker really say that?

Cueproof listens to an English or Russian recording and compares it with your subtitles. Click a time to hear the line, fix the words or timing, and save a new SRT. Your video stays on your computer.

1. Extract the entire archive. Open **Cueproof.app** on Mac, **Cueproof.exe** on Windows or **Cueproof** on Linux. A browser tab opens.
2. Click **Try a sample**. Listen to the last line. Was it “radio” or “satellite”?
3. For your own recording, drop the video and its **.srt** subtitles into the window. Choose the spoken language and click **Check video**.

![Listen to the changed word in the Desktop sample](desktop/example.png)

[Desktop 0.4.0-dev](https://github.com/t3chn/cueproof/releases/tag/desktop-v0.4.0-dev) is a free preview. Both speech models work offline. Downloads have no publisher signatures or Apple notarization. Mac requires Apple Silicon and macOS 14 or later. [System requirements and first steps](desktop/README.md) · [Checksums](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.0-dev/SHA256SUMS)

**Play in order** plays the flagged clips. Ask Whisper for a second listen or [connect your own text model](desktop/CONNECTORS.md) after the offline check. [See what changed in the five-hour test](research/2026-12-29-listening.md).

## Compare two subtitle files

[Download Cueproof.html](https://github.com/t3chn/cueproof/releases/download/v0.3.1/Cueproof.html) for a quick check between two exports on Mac, Windows or Linux. This version compares text and timing only.

Double-click **Cueproof.html**. It opens in your browser and works offline. No account or installation required.

![Cueproof showing that the second subtitle appears 450 milliseconds late](docs/cueproof.png)

### Check your first export

1. Drop your earlier SRT or WhisperX transcript into **Original**.
2. Drop the new SRT into **Export**.
3. Choose **Compare files**. Open the marked times in your subtitle editor.

No files handy? Click **Try a sample**. The words match, but the second subtitle appears almost half a second late.

The black bar **A** shows the original timing. The orange bar **B** shows when the exported line appears. Each pair has its own scale.

## What should I fix?

| Result | Where to look |
| --- | --- |
| **Late by 450 ms** | Check the scene at the time shown. The subtitle starts and ends 450 ms later than the original. |
| **Whole track** | Check the export offset before moving individual lines. |
| **Timing unchecked** | Review the marked lines. Edits or repeated phrases can make the match uncertain. |
| **No issues found** | No differences requiring review at your chosen tolerance. |

The default tolerance is a quarter of a second. The downloadable HTML compares two files. If both copies have the same mistake, it can pass unnoticed.

## Privacy and file limits

The standalone page reads the files you choose and leaves them untouched. The page includes the comparison engine and runs it locally in a background worker. You can cancel a check or switch between English and Russian.

Use a current desktop browser with JavaScript and WebAssembly enabled. The page accepts up to 256 MiB per pair. Large transcripts and many differences can exhaust browser memory sooner. Use trusted UTF-8 files. [File requirements and limits](docs/guide.md#what-you-need).

## Automating a batch?

The [command-line tools](https://github.com/t3chn/cueproof/releases/tag/v0.3.1) compare subtitle exports using the same Rust engine as Cueproof.html. [Compare folders, save a report or set up CI](docs/guide.md).

[Verify a download](docs/guide.md#verify-a-download) · [MIT license](LICENSE)
