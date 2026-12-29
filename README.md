# Cueproof

**Did your subtitles survive the export?** Find missing lines and timing changes before you publish.

### [Download Cueproof.html](https://github.com/t3chn/cueproof/releases/latest/download/Cueproof.html)

One file for **Mac, Windows and Linux**. Double-click it to open in your browser. No installation, account or internet connection needed after download.

![Cueproof showing that the second subtitle appears 450 milliseconds late](docs/cueproof.png)

## Check your first export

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

Try **Review text → Check offline** to compare the words without an account. In the sample, decide whether you heard “radio” or “satellite”. You can also [connect a model of your choice](desktop/CONNECTORS.md) and preview the selected text before sharing it. Already signed in to the Codex CLI with ChatGPT? Open **Text model → ChatGPT via Codex → Find Codex**. [See how it did on the same examples](research/2026-12-29-codex.md).

Desktop is a local development build. The public v0.3.1 download above still compares files only. [Инструкция на русском с примером](desktop/README.ru.md)

## Your files stay on your computer

Cueproof reads the files you choose and leaves them untouched. The page includes the comparison engine and runs it locally in a background worker. You can cancel a check or switch between English and Russian.

Use a current desktop browser with JavaScript and WebAssembly enabled. The page accepts up to 256 MiB per pair. Large transcripts and many differences can exhaust browser memory sooner. Use trusted UTF-8 files. [File requirements and limits](docs/guide.md#what-you-need).

## Automating a batch?

The [optional command-line tools](https://github.com/t3chn/cueproof/releases/latest) use the same Rust engine. [Compare folders, save a report or set up CI](docs/guide.md).

[Verify a download](docs/guide.md#verify-a-download) · [MIT license](LICENSE)
