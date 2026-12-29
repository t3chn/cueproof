# Cueproof

**Catch a missing line, a late subtitle or a word the speaker never said.**

- **Have two subtitle files?** [Get the single HTML file](https://github.com/t3chn/cueproof/releases/download/v0.3.1/Cueproof.html). Check an export on Mac, Windows or Linux.
- **Have a video and subtitles?** [Cueproof Desktop](desktop/README.md) checks the sound in English or Russian. The preview is available [from source](desktop/BUILD.md). [Инструкция на русском](desktop/README.ru.md).

## Check an export in your browser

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

## Did the speaker really say that?

The [Desktop preview](desktop/README.md) checks English or Russian subtitles against the recording itself. Choose **Play in order** to hear the flagged clips, or click a time for the whole line. Ask Whisper for a second listen, fix the words or timing, and save a new SRT. Your video stays on your computer.

![Listen to the changed word in the Desktop sample](desktop/example.png)

In the sample, decide whether you heard “radio” or “satellite”. **Review text → Check offline** works without an account. When **Check short clips** appears, Whisper can double-check those passages on your device. **Listen again** gives you clips to play. **Set aside** explains which warnings may come from the recognizer. You can still hear every line.

For a second opinion, [connect your own model](desktop/CONNECTORS.md) and preview the exact text first. If you already use Codex with ChatGPT, try **Where Cueproof is unsure** after an offline review. [See what changed in the five-hour test](research/2026-12-29-listening.md).

## Privacy and file limits

The standalone page reads the files you choose and leaves them untouched. The page includes the comparison engine and runs it locally in a background worker. You can cancel a check or switch between English and Russian.

Use a current desktop browser with JavaScript and WebAssembly enabled. The page accepts up to 256 MiB per pair. Large transcripts and many differences can exhaust browser memory sooner. Use trusted UTF-8 files. [File requirements and limits](docs/guide.md#what-you-need).

## Automating a batch?

The [optional command-line tools](https://github.com/t3chn/cueproof/releases/latest) use the same Rust engine. [Compare folders, save a report or set up CI](docs/guide.md).

[Verify a download](docs/guide.md#verify-a-download) · [MIT license](LICENSE)
