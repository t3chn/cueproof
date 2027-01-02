# Cueproof Desktop 0.4.2

[**On Mac? Start with Web**](../web/guide.md) · [Download Web for Mac, Windows or Linux](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/Cueproof-Web.html)

**Only have a recording?** [Create timed subtitles](#create-subtitles-from-one-recording) from video or audio. **Already have an SRT?** [Check it against the recording](#check-your-own-recording) and save a corrected copy.

[Инструкция на русском](README.ru.md) · [Play Ear vs Subs](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/Cueproof-Duel.html)

## Download Cueproof Desktop

- [**Mac** · 409 MB](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-macos-arm64.zip) for Apple Silicon, macOS 14 or later. Unzip and open **Cueproof.app**.
- [**Windows** · 406 MB](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-windows-x64.zip) for Windows 10 or 11 on Intel or AMD. Choose **Extract All** and open **Cueproof.exe** in the extracted folder.
- [**Linux** · 419 MB](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-linux-x64.tar.gz) for Intel or AMD, or [**Linux ARM64** · 416 MB](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/Cueproof-0.4.2-linux-arm64.tar.gz). Extract the entire folder and open **Cueproof**.

The app opens a browser tab on your computer. Your recording stays on the device. Both speech models are included. You can create and check subtitles offline without an account or subscription.

[Desktop 0.4.2](https://github.com/t3chn/cueproof/releases/tag/desktop-v0.4.2) has no publisher signature or Apple notarization. Your system may warn or block launch. Intel Macs are not supported. [System requirements](#what-to-expect) · [Checksums](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.2/SHA256SUMS)

**Mac won’t open the app?** Check the alert against [Apple’s guide](https://support.apple.com/en-us/102445). If you are unsure where the file came from, close the alert. The walkthrough below shows the three edits without running the app. On an Intel Mac or if macOS blocks the app, [open Web in Chrome](../web/guide.md). You can leave security settings unchanged.

**Listen before you download the app.** Download the [single HTML game](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/Cueproof-Duel.html), open it in your browser and click **Try an example** (**Example** on small screens). Does the speaker say “radio” or “satellite”? Click **RU** for a different set of recordings.

## Create subtitles from one recording

Open **Cueproof**. A browser tab opens on your computer. You can work offline without a terminal, extension or account.

1. Choose **Create subtitles** and drop a recording into the window. Or choose **Try a sample**.
2. Pick the spoken language. Click **Create subtitles** below the recording. **Cancel** stops the job without exporting a partial file.
3. Click a time to hear the line or an underlined word to play it in context. Choose **Edit** to change its words, start or end. Click **Apply**.
4. Click **Download SRT** before closing the tab. The new UTF-8 file leaves your originals untouched.

![Draft subtitle editor with playback, editing and download](create-en.png)

**Two phrases in one line?** Choose **Edit**, put the cursor between words and click **Split at cursor**. Listen to the result to check the estimated boundary. You can also merge short neighbors or remove a stray line. Choose **Undo last change** before the next edit or download to reverse the last structural change.

**Subtitles already inside the video?** Select a text track and choose **Extract track**. This copies text and timestamps without listening, even in a silent video. Supported tracks include basic tx3g in non-fragmented MP4, M4V and MOV files and timed UTF-8 text in MKV. The SRT omits fonts, colors and positioning. Image subtitles, styled tracks and tracks without usable timing may be unavailable. If there is audio, try creating subtitles from speech.

**What to check.** Listen for names, numbers and negatives, especially when people speak over each other. **Ask Whisper** offers a second reading of one passage with context. It leaves the line unchanged. **Fast** shows lines that may be hard to read in time. In a long list, **Start here** highlights a subset of uncertain lines. **All** keeps every line. Search for a phrase or click the waveform to jump through a long recording.

**Check against speech** reuses the transcript. Matching that transcript cannot establish its accuracy. Checking an extracted track listens to the audio on the first run. Click **All subtitles** to return to the editor. Downloads include every line regardless of filters or search.

## Try the six-second sample

![Drop a recording and an SRT together, or open the sample](start.png)

Choose **Check subtitles → Try a sample**. Click a black time button to hear the line, or an underlined word to hear just that word.

![The sample report shows a line that appears early, a missing phrase and a changed word](example.png)

| What you hear | What to click |
| --- | --- |
| The first subtitle appears before the speaker starts | **Edit → Use speech times** |
| “Who is thousands of miles away” is missing | **Add subtitle** |
| The speaker says “satellite” and the subtitle says “radio” | **Edit → Use heard text** |

Click **Apply** after each edit. Choose **Check my edits**. You should see **After edits · 3 / 3**. Click **Save new SRT** to keep the corrected copy.

## Check your own recording

1. Choose **Check subtitles**. Drop a video or audio file and its UTF-8 SRT onto the page. Choose English or Russian **speech**, then **Check video** or **Check audio**. A file with multiple audio tracks offers a track selector. If the two sides of a stereo recording carry different voices, open **Settings** and pick the left or right channel.
2. Open **Key differences → Play in order**. Cueproof skips reviewed passages and stops for edits. Press **Pause** or **Esc** to stop, then **Resume** to replay the current clip. For a single passage, choose **Clip** or click the time for the full line. With a clip selected, use **↑** and **↓** for adjacent clips and **Enter** to replay. Playback never marks a line as reviewed.
3. Listen to the line. If in doubt, choose **Check again**. To focus on amounts and negatives, filter the report before using **Check again with Whisper**. Completed second checks survive cancellation in the same session. Choose **Key differences heard twice** for important passages where the two models heard the same wording. The complete list still includes smaller disagreements and uncertain results. Two models can make the same mistake.
4. Edit or add a line. Use **Check my edits** to check the draft without listening to the entire file again. **Save new SRT** downloads a separate file. You can undo edits until you clear the page. Save before closing the tab.

**Hear the important parts in one click.** On a five-hour test video, **Play in order** took less than 20 minutes at normal speed, including pauses. The short list caught all three numbers we changed at the beginning, middle and end. You can try another SRT without waiting for speech recognition again. [See the tests and their limits](../research/2026-12-28-connectors.md).

## What comes first

Suppose the speaker says “five milligrams”. A caption reading “5 mg” can stay in **All**. A caption reading “5 kg” deserves a listen. The short list also highlights negatives, missing phrases and word changes that could affect the meaning. If the line cuts off mid-sentence, use **Edit** to add the missing ending to the same subtitle. **Show full line** restores unchanged text. Editing always opens the whole line.

The test combined 1,842 English speech recordings with a generated picture in a 10.68 GB file. The short list went from 510 to 337 findings on the original captions, including 31 newly highlighted passages. The estimate above the list covers about 17 minutes of audio. One finding can have several clips. We played all 392 clips with transitions in [19 min 39 s](../research/2026-12-28-precision.md) and [19 min 37 s](../research/2026-12-28-connectors.md) in two tests. Allow extra time for reading and corrections. Names, small edits and recognition errors can still slip through. For verbatim work, check **Words** too. For sync, open **Timing**. If the selected audio ends before the picture, check the remaining captions manually or try a longer audio track.

A consistent offset across the recording can be corrected in one step. Check the beginning and end before saving. If an offset would move captions outside the recording, the app leaves them in place.

For two subtitle exports or a WhisperX reference, choose **Compare files**. That comparison is also available in the [public v0.3.1 release](https://github.com/t3chn/cueproof/releases/tag/v0.3.1). Use **Desktop 0.4.2** to create or check subtitles from a recording.

## Check the wording

Choose **Review text → Check offline**. The built-in English and Russian models compare selected subtitles with the transcript. Use **Ask a model** beside a single line if you only have one doubt.

![Cueproof suggests listening for radio versus satellite and a phrase missing from the captions](text.png)

If **Check short clips** appears, click it to have Whisper listen to a few uncertain passages offline. The button shows how many clips it will check, up to 24 at a time. Stop at any point and resume with the remaining clips.

Open **Listen again → Play in order** to hear the suggested passages. **Clip** plays the disputed words in context. The time button plays from the start of the line.

Open **Set aside** to see what could explain a warning. For example, a number missing from the first transcript may match the subtitle on a second listen. Each line has a reason and a playback button. **All** keeps the original findings. Your SRT stays untouched.

For names and exact wording, open **Key differences** after the built-in check and choose **Check remaining phrases offline**. Switch to **Words** and click **Check short clips** if it appears. For a cut-off line, Whisper can listen across the break into the next subtitle. Open **Beyond the short list** to hear any extra suggestions.

A text model can miss a change or misread a name. It has no sound. Choose **Check again with Whisper** for a longer pass over all suitable clips in the current list.

### Bring your own model

![Find a connection by name and choose which service may see your text](providers.png)

1. Open **Text model**. If you already use the Codex CLI with a ChatGPT sign-in, search for **ChatGPT via Codex**, choose **Find Codex**, pick a model and click **Done**. The list comes from your installed CLI. Access depends on your plan.
2. **ChatGPT in browser** offers a separate browser sign-in. **Gemini**, **OpenRouter**, **OpenAI API** and **Anthropic Claude** each need their own API key. Check API pricing even if you already pay for a chat subscription.
3. For a running **Ollama** or **LM Studio** server, choose **List models**. For another compatible service, pick **Other server** and enter the API base URL, format and authentication method.
4. **Test the model** sends two made-up examples. See whether it catches a missing “not” and recognizes equivalent text. The test can use credits.
5. Back in the report, choose **Review text**. Check the selected lines, destination and request count before clicking **Send text**. The report keeps both opinions when the model and Cueproof disagree. Only your edits affect the new SRT.

### Send only the undecided lines to Codex

1. In a long report, open **Key differences → Review text**. Choose **Built in · offline** under **Connection**, then **Check offline**.
2. Reopen **Review text** in the same list. Choose **ChatGPT via Codex → Find Codex**, pick a model and click **Choose lines**. If a model is ready, go straight to the list.
3. Click **Where Cueproof is unsure**. This appears when the offline pass has undecided lines. Review the checkboxes and request count, then click **Send text**.

For multiple requests with eligible clips, **Check clips on this device while Codex replies** lets Whisper listen to up to 24 short clips from the offline report. No extra text or audio leaves your device. The report opens as soon as the replies arrive. Unfinished checks stay on the listening list.

Codex only sees the lines you send. **Where Cueproof is unsure** can add new suggestions. To ask about an existing warning, choose **Ask a model** beside that line. The report shows how many suggestions came from your computer and how many the second opinion added. [See the five-hour comparison and limitations](../research/2026-12-29-listening.md).

**Lower risk** appears when both text checks see little risk and the line passes timing, reading speed and other safeguards. All findings remain available.

For one line, choose **Ask a model** next to it. The service receives the selected readings and instructions. Audio and video stay on this computer. **Stop** keeps completed replies and cancels later requests. A request already sent can still count toward usage.

[Connection formats, privacy and verification](CONNECTORS.md) · [Live Codex results](../research/2026-12-29-codex.md) · [Local model results](../research/2026-12-28-connectors.md)

## Feedback and privacy

Choose **Talk to us** to report a problem, ask a question or suggest a change. A form opens on the website. The app attaches no files or diagnostic report.

**Share usage summary** opens a local preview. You can close it and keep working offline.

- Each action appears once for this window. Trying a built-in example is listed separately. Saving means you asked the app to save a copy. The app cannot tell if your browser finished writing the file.
- The preview shows the version and platform. You choose whether to tell us where you heard about Cueproof and whether you have used it before.
- Expand **Exact data and one-time report ID** to see every field. It contains no filenames, subtitles, recordings, error messages or device ID.
- To share, allow the website to open, then confirm there. If the tab did not open, retry from the same app window. The same one-time number prevents double counting. After a reload, finish in the website tab if it is still open.

## What to expect

- The local recognizer listens to the audio. It cannot read words in the picture. Use captions in the same language. Translations, condensed dialogue, names, accents, music, overlapping speakers and clipped words can cause false matches or unnecessary warnings. Even two recognizers can make the same mistake. Listen before accepting a change.
- Timing is an estimate. A speaker's first and last sounds can land between word timestamps. The initial tolerance is 500 ms. Shorter settings increase warnings.
- Check a supported local media file in an up-to-date browser. Chrome on macOS has the widest test coverage here. Container, audio codec and picture playback are separate capabilities. A time button can play an audio excerpt when the picture is unavailable. AC-3, E-AC-3 and DTS have bundled decoders. For FLAC use a current browser. An older WebKit build advertised support but could not decode the test file. Encrypted media and some codec combinations are unsupported.
- Speech review reads media in pieces. Video size has no fixed byte limit in Cueproof. The transcript and report still grow with the number of words. One audio track at a time, constant sample rate 8–192 kHz, up to 32 MiB of UTF-8 SRT, 250,000 cues and 600,000 comparison tokens per stream. Available memory and browser limits still apply.
- The timecode under **About & licenses** opens a website in a new tab only when you activate it. The link includes no recording, subtitles or session details.
- Keep the app folder together. The browser sends short mono samples to the local engine. Speech recognition stays on your computer. Optional external text review sends selected subtitles and transcript readings to the chosen service. A local server can forward them elsewhere. API keys and suggestions last only for this tab. Sign out of the browser connection in the model settings. Its device registration is kept for your next sign-in. The CLI connection uses the separate session managed by Codex. The server listens on IPv4 loopback only. Closing the last tab normally stops it within seconds. A headless client without a browser lease expires after 30 minutes of inactivity following recognition.

| Package | Requirements |
| --- | --- |
| macOS arm64 | Apple Silicon, macOS 14 or newer. Local ad hoc signature, no Apple notarization. |
| Windows x64 | Windows 10 or 11, extract the ZIP, then open Cueproof.exe. No publisher signature. The fast runtime can need Microsoft's Visual C++ runtime. |
| Linux x64 / arm64 | Desktop Linux with glibc, a modern browser and xdg-open. Tested on Ubuntu 24.04. Extract the tar.gz with executable permissions preserved. No distribution signature. |

If the fast runtime cannot load, the bundled Whisper model takes over. Expect slower checks, approximate timing, no whole-track correction and no independent second listen. Operating systems may warn about software without a verified publisher. Only run a build whose origin you trust.

[See the four download and launch checks](https://github.com/t3chn/cueproof/actions/workflows/desktop-downloads.yml) · [Build and test locally](BUILD.md) · [Speech samples and attribution](examples/README.md) · [Measurements and limits](../research/2026-12-28-desktop-quality.md)
