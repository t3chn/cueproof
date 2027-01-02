# How do I get subtitles from my video?

[**Download Cueproof Web · 262 MB**](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/Cueproof-Web.html) · [На русском](guide.ru.md) · [All computer downloads](https://cueproof.heurema.dev/?lang=en&download=1)

## Open it for the first time

1. Download **Cueproof-Web.html**. This file contains the editor and the English and Russian speech model. The same file works on Apple Silicon and Intel Macs, Windows and Linux.
2. Wait for the download to finish. Double-click the file in Downloads. We recommend a current desktop version of Chrome. If it opens in another browser or a text editor, choose **Open With → Google Chrome** or drag the HTML file into Chrome.
3. Look for **Cueproof Web · Preview** in the footer. That is [public beta 0.5.0-beta.1](https://github.com/t3chn/cueproof/releases/tag/web-v0.5.0-beta.1). You can disconnect from the internet. If the interface is in Russian, select **EN** at the top right.

Keep the HTML file for next time. There is no installer or account. The tab holds your work until you close or reload it. **Download the SRT and check that it arrived in Downloads** before closing the tab.

## I have a video or an audio recording

1. Select **Create subtitles** at the top. Cueproof initially opens the tab for checking an existing SRT.
2. Drop in your recording, pick the spoken language and click **Create subtitles** below the recording. To try it without a file, click **Try a sample**. The first run takes extra time to load the model. **Cancel** stops the job.
3. Click a time to hear that line. To change the words or timing, click **Edit**, make the change and click **Apply**. Listen closely to names, numbers and negatives.
4. Click **Download SRT** for a UTF-8 text file with the words and their start and end times. Import it into your video editor. **Check against speech** compares the draft to the same transcript.

![The English example in Web with an editable subtitle and the Download SRT button](create-en.png)

If the video contains a supported text track, select it and choose **Extract track**. This copies existing subtitles without running speech recognition. Cueproof supports some MP4 and MOV tracks (tx3g) and MKV tracks (S_TEXT/UTF8). It cannot extract words burned into the picture.

## I have the recording and its SRT

1. Select **Check subtitles**. Add the recording and the SRT in the same language as the speech. Choose English or Russian, then **Check video** or **Check audio**.
2. Click the time or an underlined word to listen. If the subtitle is right, select **Keep**. If you hear a mistake, edit the line and click **Apply**.
3. Click **Check my edits**, then **Save new SRT**. Saving becomes available after an edit. To check another subtitle version in the same tab, replace only the SRT and reuse the transcript. Your originals stay untouched.

![The example flags an early line, a missing phrase and the word radio instead of satellite](check-en.png)

### Try the satellite example

Choose **Try a sample** in **Check subtitles**. On the first line select **Edit → Use speech times**. For the gap, choose **Add subtitle**. On the last line use **Edit → Use heard text**. Click **Apply** after each change. **Check my edits** should now report **3 / 3**. Listen before accepting suggestions on your own recordings. A speech model can mishear words too.

## Troubleshooting

- **A quiz or just a file comparison opened.** Get [Cueproof-Web.html](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/Cueproof-Web.html). The **Compare files** tab checks two texts and their timing without listening to a recording.
- **Incomplete download or read error.** Download the whole HTML again. It should be 262,461,082 bytes. Close other tabs and open the file in a current version of Chrome.
- **No speech or the wrong language.** Check the audio track and channel in settings. MP4, MKV, WebM and MOV files may use different codecs. Try a separate WAV or MP3 starting at the same time.
- **An SRT will not open.** Use UTF-8, up to 32 MiB and 250,000 cues. Check numbering, timing and blank lines between cues.
- **Long video.** Try a short clip with the same audio first. Keep the tab open and the computer awake. Speed and available memory depend on the recording, browser and device.

Recognition and edits stay on your computer. Web has no usage reporting, external model connections or second listen with Whisper. [Desktop 0.4.2](../desktop/README.md) offers those optional features. Using Web on a Mac requires no native app or change to security settings.

[Checksums](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/SHA256SUMS) · [Report a problem or suggest a feature](https://cueproof.heurema.dev/?lang=en#feedback)
