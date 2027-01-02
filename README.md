# Cueproof

**You said “satellite”. The subtitles say “radio”.** Cueproof plays the exact line so you can hear the difference, fix it and save a new SRT. If you only have a recording, it can write the first draft too.

[**Download Web beta · 262 MB**](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/Cueproof-Web.html) · [**Choose your version**](https://cueproof.heurema.dev/?lang=en&download=1) · [По-русски](README.ru.md)

## One file for Mac, Windows and Linux

1. Download **Cueproof-Web.html**. Open it in Chrome on your computer. You can go offline now.
2. Select **Check subtitles → Try a sample**. Click the time by “radio” to hear what was said. Or drop in your own video and SRT.
3. Choose **Edit → Use heard text → Apply**. Click **Save new SRT** and check your Downloads folder.

![The Web example flags a timing problem, a missing sentence and radio instead of satellite](web/check-en.png)

**Starting with just a video or audio file?** Choose **Create subtitles**, add the recording and choose English or Russian. Click **Create subtitles** below the recording. Select any time to listen, edit the words or timing, then click **Download SRT**.

[Step-by-step Web guide](web/guide.md) · [Web beta release](https://github.com/t3chn/cueproof/releases/tag/web-v0.5.0-beta.1) · [Checksums](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/SHA256SUMS)

The speech model runs on your computer. No account, upload, extension, server or terminal needed. The footer says **Cueproof Web · Preview**. Download your work before closing the tab. Check names, numbers and negatives by ear. Performance and audio support depend on the recording and browser.

## Which version should I use?

| If you want to… | Choose |
| --- | --- |
| Start on a Mac, including Intel, or use one offline file on any supported computer | [Web 0.5.0-beta.1](web/guide.md) with local GigaAM speech recognition |
| Get a second listen from Whisper or connect your own text model | [Desktop 0.4.2](desktop/README.md) |
| Check two subtitle exports without audio | **Compare files** in Web or the [standalone comparison tool](#compare-two-subtitle-files) |
| Check a folder of files in a script | [CLI 0.3.1](docs/guide.md) |

### Desktop 0.4.2 is still available

[Windows x64](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-windows-x64.zip) · [Linux x64](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-linux-x64.tar.gz) · [Linux ARM64](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-linux-arm64.tar.gz) · [Mac · Apple Silicon](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-macos-arm64.zip)

Extract the whole archive. Open **Cueproof.exe** on Windows, **Cueproof** on Linux or **Cueproof.app** on macOS 14+ with Apple Silicon. A browser tab opens. The downloads lack a verified publisher signature and Apple notarization. macOS may block the app. **Web is the default on Mac.** You can use it without changing security settings.

[Desktop setup](desktop/README.md) · [Second opinions and connectors](desktop/CONNECTORS.md) · [Desktop checksums](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/SHA256SUMS) · [Desktop privacy](desktop/README.md#feedback-and-privacy)

## Can you hear the difference?

[![Ear vs Subs, an audio quiz in English and Russian](landing/ear-vs-subs.png)](https://cueproof.heurema.dev/?lang=en)

[**Play in English**](https://cueproof.heurema.dev/?lang=en) · [**Сыграть на русском**](https://cueproof.heurema.dev/?lang=ru) · [Download the offline game](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/Cueproof-Duel.html)

Three voices, two subtitles per round. Is the Moon covered in dust or ducks? Switch **EN / RU** for different recordings. The quiz also includes a sample with the original and corrected SRT.

[Send feedback](https://cueproof.heurema.dev/?lang=en#feedback) · [Web source and checks](web/README.md) · [Desktop listening study](research/2026-12-29-listening.md) · [Creation tests](research/2026-12-29-create.md)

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

The default tolerance is a quarter of a second. This smaller Cueproof.html download compares two files. If both copies have the same mistake, it can pass unnoticed.

### Privacy and limits for the standalone page

The standalone Cueproof.html page reads the files you choose and leaves them untouched. The page includes the comparison engine and runs it locally in a background worker. You can cancel a check or switch between English and Russian.

Use a current desktop browser with JavaScript and WebAssembly enabled. The page accepts up to 256 MiB per pair. Large transcripts and many differences can exhaust browser memory sooner. Use trusted UTF-8 files. [File requirements and limits](docs/guide.md#what-you-need).

## Automating a batch?

The [command-line tools](https://github.com/t3chn/cueproof/releases/tag/v0.3.1) compare subtitle exports using the same Rust engine as Cueproof.html. [Compare folders, save a report or set up CI](docs/guide.md).

[Verify a CLI download](docs/guide.md#verify-a-download) · [MIT license](LICENSE)
