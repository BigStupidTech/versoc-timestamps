# Versoc Audio Alignment

Create word timestamps, timed lyrics or captions from one local recording and its matching text. You supply the words in the order heard. This plugin is for Claude Code running on your computer with Node.js 22.17 or later and interactive MCP forms. It uses [Versoc prepaid API credit](https://versoc.com/developers/commercial-preview.html). The separate [standard API](https://versoc.com/developers) uses included Free and Pro minutes.

## Set up once

1. Put a recording you can share and its matching UTF-8 .txt file in a new private folder on this computer. Use WAV, FLAC, OGG or MP3 up to 25 MiB and 15 minutes, with up to 50,000 characters of text. Use ordinary files directly in this folder. Avoid links, network drives, cloud sync and shared projects.
2. Install the plugin. Enter the full path to the folder and a dedicated, revocable [Versoc prepaid API key](https://versoc.com/developers/billing) in the plugin settings. Use a small key limit. Put the key only in the masked setting. Claude Code manages credential storage, which varies by operating system. Never paste a key into a prompt or permission form.
3. Use a trusted, interactive Claude Code session. Never automate form responses or use hooks that can approve requests for you. Clients without form support cannot submit work. A local MCP server handles every API request.

## Try these requests

| Ask Claude | What happens |
| --- | --- |
| “Quote one track. Stop before processing.” | Use the form to enter the two filenames and language. Confirm upload. The tool returns a maximum price in USD and expiry. No credit is spent. |
| “Align one track and save LRC. Ask me before spending.” | Select the file pair and approve the quote upload. Check the exact price. Enter that amount and confirm to send the files again and start one prepaid job. Cancel to stop. |
| “Check the previous job and save its word timings as JSON.” | Select the original files and language. The tool checks status and saves the settled export locally. No new job or upload. You can also request SRT or VTT. |

Use language `auto` or a two- or three-letter lowercase code. Enter only filenames, for example `take.wav` and `words.txt`. The assistant cannot supply paths or a payment approval as tool arguments. The client relies on your host to show the forms faithfully.

If you intend to process a track, start with the second example. It includes a fresh quote. The current rate is $0.06 per minute with a $0.06 minimum. A four-minute recording costs $0.24. Every paid submission needs a new price confirmation. No automatic top-ups or subscription changes.

## Recovery

Keep the two original files, language and folder unchanged. Keep both recovery files, named `versoc-….json` and `versoc-….submitted`. The client recognizes the same content and language within that folder. A new folder, changed inputs or missing records can defeat recovery. Never remove a record or change folders to retry a payment.

If the job is pending, ask to check the existing job again. Look for `versoc-….timings.lrc` or the requested format in the same folder. Review the timing before using it. The plugin never replaces existing files. If an attempted submission has no matching job, or a reservation stays pending, [contact support](https://lyrictimestamps.com/contact) before trying again. Include the time and operation. Do not send credentials, recordings or recovery files.

## Data and support

The server uses the [documented API](https://versoc.com/developers/commercial-openapi.json) at `https://lyric-timestamps-crnvkcp4ya-uc.a.run.app/v1/commercial/` over HTTPS. Quotes send the selected recording, filename, matching text and language. Approved jobs send them again with the quote, maximum cost and request ID. Account checks, recovery, polling and export requests use the configured key and relevant identifiers. The plugin never requests Claude conversation history or attachments. It returns prices, status, generic quality warnings and generated export filenames to the assistant. Recordings, words, timestamps, API responses and the key stay out of tool results.

Versoc and LyricTimestamps process files to deliver the result. Submitted audio, lyrics, timestamps and automatic transcripts may be retained for delivery, recovery and quality review. See [Versoc privacy](https://versoc.com/privacy), [LyricTimestamps privacy, section 7](https://lyrictimestamps.com/privacy) and [deletion requests and security support](https://lyrictimestamps.com/contact). A local record of hashes and account, request and quote information, plus your exports, stays in the configured folder until you remove it. Use a private folder and keep the records while a job or charge may need recovery.

The MIT license covers this connector and documentation. The Versoc name and icon remain the property of their owner.
