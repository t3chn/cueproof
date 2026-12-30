# Cueproof

**Turn a recording into subtitles. Catch the words that came out wrong.**

[Download for Mac · Apple Silicon](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-macos-arm64.zip) · [Windows x64](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-windows-x64.zip) · [Linux x64](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-linux-x64.tar.gz) · [Linux ARM64](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-linux-arm64.tar.gz) · [Инструкция на русском](desktop/README.ru.md)

Cueproof listens to English and Russian speech on your computer. Both models come with the app. No account, upload or terminal needed.

Extract the whole archive. Open **Cueproof.app** on Mac, **Cueproof.exe** on Windows or **Cueproof** on Linux. A tab opens in your browser. Choose either mode and click **Try a sample** to start without a file.

## What do you have?

**Just a recording?** Open **Create subtitles**. Drop in the video or audio, choose the spoken language and start. Click any time to hear the line. Edit the words or the timing, then **Download SRT**.

![A recording turned into editable English subtitles with timing and a highlighted uncertain word](desktop/create-en.png)

**Already have subtitles?** Open **Check subtitles**. Add your recording and its SRT. Cueproof points you to likely mistakes. Listen to the flagged lines, make your edits and **Save new SRT**. The original stays untouched.

![The speaker says “satellite” but the subtitles say “radio”](desktop/example.png)

## Can you hear the difference?

[![Ear vs Subs, an audio quiz in English and Russian](landing/ear-vs-subs.png)](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-Duel.html)

[**Play Ear vs Subs in English or Russian**](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-Duel.html) · [**Сыграть в «Ухо против титров»**](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-Duel.html)

Download one HTML file and open it in your browser. Three voices, two subtitles per round. Did the speaker say the Moon is covered in dust or ducks? Switch **EN / RU** for a different set of recordings. Try the example to hear one clip and download the original and corrected subtitles.

## About Desktop 0.4.2

Mac requires Apple Silicon and macOS 14 or later. The downloads have no verified publisher signature or Apple notarization. [First steps and system requirements](desktop/README.md) · [Release notes](https://github.com/t3chn/cueproof/releases/tag/desktop-v0.4.2) · [Checksums](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/SHA256SUMS)

Speech recognition can miss words. Check names, numbers and negatives by ear. **Play in order** skips to flagged clips. Ask Whisper for a second listen or [connect your own text model](desktop/CONNECTORS.md) after the offline check. [Five-hour review test](research/2026-12-29-listening.md) · [Subtitle creation tests](research/2026-12-29-create.md)

Have an idea or found a bug? Choose **Talk to us** at the bottom of the app. **Share usage summary** is separate and optional. [See exactly what it includes](desktop/README.md#feedback-and-privacy).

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

### What should I fix?

| Result | Where to look |
| --- | --- |
| **Late by 450 ms** | Check the scene at the time shown. The subtitle starts and ends 450 ms later than the original. |
| **Whole track** | Check the export offset before moving individual lines. |
| **Timing unchecked** | Review the marked lines. Edits or repeated phrases can make the match uncertain. |
| **No issues found** | No differences requiring review at your chosen tolerance. |

The default tolerance is a quarter of a second. The downloadable HTML compares two files. If both copies have the same mistake, it can pass unnoticed.

### Privacy and limits for the standalone page

The standalone page reads the files you choose and leaves them untouched. The page includes the comparison engine and runs it locally in a background worker. You can cancel a check or switch between English and Russian.

Use a current desktop browser with JavaScript and WebAssembly enabled. The page accepts up to 256 MiB per pair. Large transcripts and many differences can exhaust browser memory sooner. Use trusted UTF-8 files. [File requirements and limits](docs/guide.md#what-you-need).

## Automating a batch?

The [command-line tools](https://github.com/t3chn/cueproof/releases/tag/v0.3.1) compare subtitle exports using the same Rust engine as Cueproof.html. [Compare folders, save a report or set up CI](docs/guide.md).

[Verify a download](docs/guide.md#verify-a-download) · [MIT license](LICENSE)
