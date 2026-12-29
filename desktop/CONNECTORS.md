# Text models in Cueproof Desktop

For a quick check, open **Review text → Check offline**. For an external model, choose **Text model** on the main screen. The account, server and model you choose apply to text review. The audio engine, timing comparison and SRT editor work without them.

[Русская инструкция](README.ru.md#как-подключить-свою-модель) · [Test results](../research/2026-12-28-connectors.md)

## Choose a connection

| Connection | What you need | How Cueproof sends a review |
| --- | --- | --- |
| Built-in | Just the desktop archive | Two small [local classifiers](TEXT-MODELS.md), one per language. No outbound request. |
| ChatGPT via Codex | A local Codex CLI signed in with ChatGPT | [Non-interactive mode](https://developers.openai.com/codex/noninteractive) with structured output. The CLI owns its sign-in. |
| ChatGPT in browser | Eligible ChatGPT account, browser consent and an available model | [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source) and streaming Responses. The account determines which models appear. |
| Gemini | A Gemini API key | Google's [OpenAI compatibility endpoint](https://ai.google.dev/gemini-api/docs/openai) |
| OpenRouter | An OpenRouter key and an available model | [Chat Completions](https://openrouter.ai/docs/api_reference/overview) with the selected model ID |
| OpenAI API | An OpenAI Platform API key | [Responses](https://platform.openai.com/docs/api-reference/responses/create) with storage disabled |
| Anthropic Claude | An Anthropic API key | [Messages](https://platform.claude.com/docs/en/api/messages/create) |
| Ollama | A running local server and a local chat model | [Ollama chat with structured outputs](https://docs.ollama.com/capabilities/structured-outputs) |
| LM Studio | Local server enabled, a loaded chat model, and a key if the server requires one | [OpenAI-compatible Chat Completions](https://lmstudio.ai/docs/developer/openai-compat/structured-output) |
| Other server | A trusted URL, a compatible format and any necessary credential | One of the four formats below. Enter an exact model ID if the server has no model list. |

A consumer subscription covers only the access explicitly offered by its provider. The ChatGPT connection can consume your plan allowance or credits. [Review access and usage](https://chatgpt.com/settings/usage) before sending a long list. API keys use their provider’s separate billing. Cueproof never switches accounts, services or billing methods to complete a failed request. A provider may itself route requests to other services.

**Test the model** sends one request containing two made-up pairs. A useful model should flag the missing negation and accept the equivalent wording. This checks the connection and two examples only. Try one disputed line from your recording before committing to a long queue.

## Use the installed Codex CLI

1. Open **Text model**. Type **Codex** in the connection menu, select **ChatGPT via Codex**, and click **Find Codex**. This checks the local CLI sign-in and its bundled model catalog without sending any lines.
2. Select a model. Type part of its name to narrow a long list. Your [ChatGPT plan](https://developers.openai.com/codex/auth) determines which models can actually answer. Click **Test the model** to send the two sample pairs, or **Done** to return without sending anything.
3. Choose **Ask a model** beside one finding, or **Review text** for a selection. Check the preview, number of requests and destination, then choose **Send text**. Each group contains up to eight lines and 16,000 UTF-8 bytes. A single group runs at a time. You can stop between groups. A request already sent may still count against your plan or credits.

Cueproof checks for a native Codex executable in standard installation locations and the platform package shipped by npm. It does not run a shell, accept a command from the browser or read the CLI's token store. On macOS and Linux it checks `/opt/homebrew`, `/usr/local`, `/usr` and `~/.local/bin`. On Windows it checks Program Files, the local and roaming app data directories, and the user's `.local/bin`. Custom install prefixes and older CLI versions may need a different setup. This build was tested with Codex CLI 0.178.0 on Apple Silicon. Tools and entitlements vary across releases.

For each request Cueproof rechecks the CLI login and catalog, launches an ephemeral read-only turn in a private temporary directory, and passes the selected pairs through standard input. The CLI can access its existing credentials and sends a prompt to OpenAI. Cueproof omits API key environment variables, disables shell execution, integrations and web search, and rejects tool events and incomplete replies. It removes the temporary schema and instruction files when done. The CLI and provider control their own logs and retention. Use the separate browser connection if that fits your setup better. Switching connections is always manual.

For a short second pass, start with **Key differences → Review text → Built in · offline → Check offline**. Reopen **Review text** in **Key differences**, pick **ChatGPT via Codex**, choose a model and select **Choose lines** if prompted. **Where Cueproof is unsure** selects lines with an undecided offline verdict. The selection remains in place when you return to the full preview. The offline verdict can differ from the listening priority. A missing clause, for instance, can warrant playback even when a text model is unsure. Check the actual selection before **Send text**.

**Check clips on this device while Codex replies** appears for that subset when a video is available, there are unresolved clips in the original list and the selection takes at least two requests. Uncheck it to skip this step. Whisper checks up to 24 short clips locally. It starts with missing speech and numbers. Outside **Key differences**, the second listen can also flag a word both readings disagree with or extra speech between two lines. Nearby words used to check that boundary stay on your device. Use **Check short clips** from the report for the same pass without a provider. This does not change the transmitted selection or add requests to Codex. The local pass ends with the last reply. Skipped, interrupted or inconsistent readings cannot clear a warning. See [the new comparison](../research/2026-12-29-listening.md).

The [earlier comparison](../research/2026-12-29-codex.md) reuses the same recorded pairs as the local benchmark. The [offline viewer](../research/2026-12-29-codex.html) separates results by language and shows the cost of adding a second opinion on a five-hour recording. **Lower risk** requires both checks to suggest a match or recognition noise. Mixed timing issues and protected differences remain outside this group. No finding is removed.

## Connect another server

![Select an API format and access method, then enter the server address and model ID](server.png)

Enter the **base** URL. Leave off the last operation, such as `/chat/completions`. Use HTTPS for a remote host. Plain HTTP works only on `localhost`, `127.0.0.1` or `[::1]`. The local presets restrict addresses to the same computer. A server running locally may still forward data elsewhere.

| Format | Typical base | List | Review |
| --- | --- | --- | --- |
| Chat Completions | `https://example.org/v1` | `GET /models` | `POST /chat/completions` |
| Responses | `https://example.org/v1` | `GET /models` | `POST /responses` |
| Anthropic Messages | `https://example.org/v1` | `GET /models` | `POST /messages` with Anthropic version `2023-06-01` |
| Ollama | `http://127.0.0.1:11434/api` | `GET /tags` | `POST /chat` |

Use **No key**, **Bearer**, **x-api-key** or **api-key** as required. Put credentials in the password field. URLs with credentials, query strings or fragments are rejected. The HTTP client does not follow redirects or use system proxies. A service requiring its own sign-in flow, signed requests, custom headers, query authentication or an incompatible response format needs another adapter. ChatGPT account credentials work only with the fixed OpenAI endpoints.

For a running **llama.cpp** server with a chat template, choose **Other server → Chat Completions**. Enter the server's own base address ending in `/v1`, for example `http://127.0.0.1:8080/v1` if it listens on port 8080. Match its authentication settings. Use **List models** and enable the schema option if supported. The model service must be running when you send a request. Cueproof does not install or start it.

If your service supports JSON Schema, enable the schema option to constrain the number and shape of replies. It starts enabled for Gemini, OpenAI API and LM Studio. The Ollama format always uses a schema. For providers that reject the optional schema, turn it off and test the model before selecting any real text.

## Control what is shared

- Choosing a provider makes no inference request. Sign-in opens the provider’s page only on your command. **List models** contacts the server without subtitles. The local Ollama preset also checks the selected model’s metadata, local availability and chat template before sharing text. It rejects detected cloud aliases. Custom gateways do not offer that guarantee.
- **Review text** shows the exact lines, including any alternate transcript. **Send text** shares the selected readings with instructions, the chosen model, language information and temporary numbers starting at one. The connector excludes files, media, file paths, subtitle timestamps, original line numbers and adjacent unselected lines. The text itself can contain sensitive information.
- One request holds up to eight pairs and 16,000 UTF-8 bytes of readings. The Ollama interface uses two pairs per request. The first external selection is limited to one batch by count. Check the request count, particularly after **Select all**. The service may apply smaller context limits.
- **Stop** prevents later batches and discards the in-flight result. A provider may have already received and billed that request. Completed groups remain in the report. Retry only the outstanding lines. Cueproof sends no automatic inference retries.
- Use **Model replies** to see the latest answer per line. **Listen again** includes both external warnings and important local disagreements. Advice cannot change priorities, adjust timing, edit a subtitle, accept a suggestion or trigger another action. A different SRT clears the answers.
- API keys live in the current tab and in memory while the local process makes the request. Changing the service, base URL, custom format or authentication clears the key. Use **Reset** or close the tab when done. Browser extensions and password managers remain under your control.

## Browser sign-in lifecycle

Cueproof uses the [local open-source flow](https://developers.openai.com/siwc/token-sharing-open-source/sign-in). The browser returns to the local app. State, PKCE, a nonce, a verified ID token and a per-registration client ID bind the session. Cueproof checks plan permission and waits for the usage notice to be acknowledged before listing models. It uses the [published model list and inference protocol](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) and the [current preview restrictions](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations). The request streams with `store: false`, includes the selected text and enables no tools. A Codex model can appear if the service offers it. No Codex CLI, local Codex credentials, shell commands or workspace access are involved.

Access and refresh tokens stay in the local process. Closing all tabs ends that process after a short grace period. **Sign out** attempts to revoke the renewable session. If the service cannot confirm it, review the [ChatGPT account settings](https://chatgpt.com/settings/usage). Closing a tab alone does not revoke a grant.

On first sign-in the app keeps a host UUID, account registration IDs, subject digests and the acknowledgement flag in `Cueproof/chatgpt.json`. An adjacent lock coordinates updates. The directory is under `~/Library/Application Support` on macOS, `%LOCALAPPDATA%` on Windows or `$XDG_CONFIG_HOME` (default `~/.config`) on Linux. Email, keys, tokens and subtitle text are excluded. On a new launch sign in again using the corresponding registration.

## For maintainers

1. [The registry](src/connectors/providers.rs) defines presets, endpoint rules, authentication and model discovery. A new provider using an existing format generally needs one registry entry. Keep plan authorization bound to its fixed host.
2. [The review adapter](src/connectors/review.rs) maps the same input to each wire format and validates the entire reply. Plain responses contain a `reviews` array with one `id`, `verdict` and `reason` per item. Schema responses use a required `line1`, `line2` and so on. Allowed verdicts are `check`, `match`, `asr` and `uncertain`. Missing, duplicate, truncated or unexpected results fail the batch.
3. [The local service](src/connectors/mod.rs) limits concurrent requests, response size and timeouts. [The panel](../gui/connectors.js) handles selection, disclosure, progress, cancellation and rendering as plain text. [The offline reviewer](../gui/text-review.js) uses only shipped coefficients and rules. [Source and build checks](BUILD.md#tests) cover both paths.

Earlier local tests used isolated Ollama and llama.cpp servers. The packaged Mac app loaded Qwen3 from the llama.cpp model list. It received both sample verdicts and two replies for each real demo. [The English report](model-disagreement.png) shows why replies are advisory. The model treated “radio” and “satellite” as equivalent, and Cueproof kept the local warning visible. The port in the screenshot was temporary. Sending the same line by itself changed the verdict. This is why the app keeps a conflicting local opinion and never removes a finding based on a model reply. The separate browser sign-in and other hosted API adapters were tested with protocol fixtures and a simulated account. The CLI results apply only to the tested session and model. Check your provider for current access, pricing and usage.
