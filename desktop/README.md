# Check subtitles against the sound

The speaker says **satellite**. The subtitle says **radio**. Click the time, hear the line, then choose what to change.

![The sample report shows a line that appears early, a missing phrase and a changed word](example.png)

**Hear the important parts in one click.** On a five-hour test video, **Play in order** took 19 min 37 s at normal speed, including pauses. The short list caught all three numbers we changed at the beginning, middle and end. You can try another SRT without waiting for speech recognition again. [See the tests and their limits](../research/2026-12-28-connectors.md).

## Try the local preview

[Как проверить видео и исправить субтитры по-русски](README.ru.md)

Extract the entire archive. Open **Cueproof**. A tab opens in your browser. The address starts with `127.0.0.1` because the app runs on your computer. No account, subscription, Python, terminal or separate model download is needed.

![Drop a recording and an SRT together, or open the sample](start.png)

1. Choose **Try a sample**. Click the three black time buttons to hear what happened. Click an underlined word to hear just that part of the recording.
2. For your own recording, drop a video or audio file and a UTF-8 SRT onto the page. Choose English or Russian **speech**, then **Check video**. A file with multiple audio tracks offers a track selector. If the two sides of a stereo recording carry different voices, open **Settings** and pick the left or right channel.
3. Open **Key differences → Play in order**. Cueproof skips reviewed passages and stops for edits. Press **Pause** or **Esc** to stop, then **Resume** to replay the current clip. For a single passage, choose **Clip** or click the time for the full line. With a clip selected, use **↑** and **↓** for adjacent clips and **Enter** to replay. Playback never marks a line as reviewed.
4. Listen to the line. If in doubt, choose **Check again**. To focus on amounts and negatives, filter the report before using **Check again with Whisper**. Completed second checks survive cancellation in the same session. Choose **Key differences heard twice** for important passages where the two models heard the same wording. The complete list still includes smaller disagreements and uncertain results. Two models can make the same mistake.
5. Edit or add a line. Use **Check my edits** to check the draft without listening to the entire file again. **Save new SRT** downloads a separate file. You can undo edits until you clear the page. Save before closing the tab.

## What comes first

Suppose the speaker says “five milligrams”. A caption reading “5 mg” can stay in **All**. A caption reading “5 kg” deserves a listen. The short list also highlights negatives, missing phrases and word changes that could affect the meaning. If the line cuts off mid-sentence, use **Edit** to add the missing ending to the same subtitle. **Show full line** restores unchanged text. Editing always opens the whole line.

The test combined 1,842 English speech recordings with a generated picture in a 10.68 GB file. The short list went from 510 to 337 findings on the original captions, including 31 newly highlighted passages. The estimate above the list covers about 17 minutes of audio. One continuous pass through all 392 clips took 19 min 37 s with transitions. Allow extra time for reading and corrections. Names, small edits and recognition errors can still slip through. For verbatim work, check **Words** too. For sync, open **Timing**. If the selected audio ends before the picture, check the remaining captions manually or try a longer audio track.

A consistent offset across the recording can be corrected in one step. Check the beginning and end before saving. If an offset would move captions outside the recording, the app leaves them in place.

For two subtitle exports or a WhisperX reference, choose **Compare files**. That comparison is also available in the [public v0.3.1 release](https://github.com/t3chn/cueproof/releases/tag/v0.3.1). The speech review described here is a separate **0.4.0-dev** preview.

## Check the wording

Choose **Review text → Check offline**. The built-in English and Russian models compare selected subtitles with the transcript. Use **Ask a model** beside a single line if you only have one doubt.

![Cueproof suggests listening for radio versus satellite and a phrase missing from the captions](text.png)

**Listen again** plays the suggested passages in order. On a long report, you can **Check remaining phrases offline** after the short list. Open **Beyond the short list** to hear any extra suggestions. **Clip** plays the disputed words in context. The time button plays from the start of the line.

A text model can miss a change or misread a name. It has no sound. Choose **Check again with Whisper** to check the recording.

### Bring your own model

![Find a connection by name and choose which service may see your text](providers.png)

1. Open **Text model**. If you already use the Codex CLI with a ChatGPT sign-in, search for **ChatGPT via Codex**, choose **Find Codex**, pick a model and click **Done**. The list comes from your installed CLI. Access depends on your plan.
2. **ChatGPT in browser** offers a separate browser sign-in. **Gemini**, **OpenRouter**, **OpenAI API** and **Anthropic Claude** each need their own API key. Check API pricing even if you already pay for a chat subscription.
3. For a running **Ollama** or **LM Studio** server, choose **List models**. For another compatible service, pick **Other server** and enter the API base URL, format and authentication method.
4. **Test the model** sends two made-up examples. See whether it catches a missing “not” and recognizes equivalent text. The test can use credits.
5. Back in the report, choose **Review text**. Check the selected lines, destination and request count before clicking **Send text**. The report keeps both opinions when the model and Cueproof disagree. Only your edits affect the new SRT.

**For a long recording**, run **Review text → Check offline** first. Reopen **Review text**, choose Codex and click **Where Cueproof is unsure**. This button appears when the built-in model has undecided lines. Review the selection before sending.

On the [five-hour sample](../research/2026-12-29-codex.md), checking 47 lines with Codex took 1 min 19 s across six requests. Checking all 337 priority lines took 7 min 24 s. Both times exclude speech recognition. [Compare the listening time, flags and misses](../research/2026-12-29-codex.html) offline.

**Lower risk** appears when both text checks see little risk and the line passes timing, reading speed and other safeguards. All findings remain available.

For one line, choose **Ask a model** next to it. The service receives the selected readings and instructions. Audio and video stay on this computer. **Stop** keeps completed replies and cancels later requests. A request already sent can still count toward usage.

[Connection formats, privacy and verification](CONNECTORS.md) · [Live Codex results](../research/2026-12-29-codex.md) · [Local model results](../research/2026-12-28-connectors.md)

## What to expect

- The local recognizer listens to the audio. It cannot read words in the picture. Use captions in the same language. Translations, condensed dialogue, names, accents, music, overlapping speakers and clipped words can cause false matches or unnecessary warnings. Even two recognizers can make the same mistake. Listen before accepting a change.
- Timing is an estimate. A speaker's first and last sounds can land between word timestamps. The initial tolerance is 500 ms. Shorter settings increase warnings.
- Check a supported local media file in an up-to-date browser. Chrome on macOS has the widest test coverage here. Container, audio codec and picture playback are separate capabilities. A time button can play an audio excerpt when the picture is unavailable. AC-3, E-AC-3 and DTS have bundled decoders. For FLAC use a current browser. An older WebKit build advertised support but could not decode the test file. Encrypted media and arbitrary codec combinations are outside this preview.
- Speech review reads media in pieces. Video size has no fixed byte limit in Cueproof. The transcript and report still grow with the number of words. One audio track at a time, constant sample rate 8–192 kHz, up to 32 MiB of UTF-8 SRT, 250,000 cues and 600,000 comparison tokens per stream. Available memory and browser limits still apply.
- Keep the app folder together. The browser sends short mono samples to the local engine. Speech recognition stays on your computer. Optional external text review sends selected subtitles and transcript readings to the chosen service. A local server can forward them elsewhere. API keys and suggestions last only for this tab. Sign out of the browser connection in the model settings. Its device registration is kept for your next sign-in. The CLI connection uses the separate session managed by Codex. The server listens on IPv4 loopback only. Closing the last tab normally stops it within seconds. A headless client without a browser lease expires after 30 minutes of inactivity following recognition.

| Package | Requirements |
| --- | --- |
| macOS arm64 | Apple Silicon, macOS 14 or newer. Local ad hoc signature, no Apple notarization. |
| Windows x64 | Windows 10 or 11, extract the ZIP, then open Cueproof.exe. No publisher signature. The fast runtime can need Microsoft's Visual C++ runtime. |
| Linux x64 / arm64 | Desktop Linux with glibc, a modern browser and xdg-open. Extract the tar.gz with executable permissions preserved. No distribution signature. |

If the fast runtime cannot load, the bundled Whisper model takes over. Expect slower checks, approximate timing, no whole-track correction and no independent second listen. Operating systems may warn about software without a verified publisher. Only run a build whose origin you trust.

[Build and test locally](BUILD.md) · [Speech samples and attribution](examples/README.md) · [Measurements and limits](../research/2026-12-28-desktop-quality.md)
