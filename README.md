# Versoc timestamps

Turn one local recording and its matching text into timed lyrics, subtitles or JSON word timings. You supply the words in the order heard. This integration uses **prepaid Versoc credit**. The [standard API](https://versoc.com/developers) is available separately for included Free or Pro minutes.

For example, a four-minute song costs **$0.24** at the [published rate](https://versoc.com/developers/commercial-preview.html) of $0.06 per minute, billed by the second with a $0.06 minimum per job. Check the quote for your actual price. Credit is added manually in $10 increments.

For a folder of songs, use the [Python batch guide](https://versoc.com/developers/examples/commercial/batch.md) to check file pairs offline and limit the total spend.

## Try it

1. Use Node.js 20 or later. Configure a prepaid `VERSOC_API_KEY` through your private environment. Keep it out of prompts, command arguments and project files. [Manage prepaid credit](https://versoc.com/developers/billing).
2. Choose one installation below. Invoke the skill manually.
3. Specify an audio file, its UTF-8 text file, the format you want and a USD limit for this song. **A quote sends the audio, its filename, the text and the language hint to Versoc. Submitting a job sends them again.** Your agent must ask before sending files or spending unless you already granted that specific permission.

A request could say “Quote the cost to align my song.wav and lyrics.txt for an LRC file. You may upload these two files. My limit is $0.25. Wait for approval before spending.” The amount is an example budget.

## Claude Code

Review the [source](https://github.com/BigStupidTech/versoc-timestamps) first. In Claude Code, run each command separately.

```text
/plugin marketplace add BigStupidTech/versoc-timestamps
/plugin install versoc@versoc-tools
/versoc:versoc-timestamps
```

To try a local copy instead, start Claude Code with `claude --plugin-dir .` from the repository root. Automatic invocation is disabled in Claude Code.

## Gemini CLI

```text
gemini extensions install https://github.com/BigStupidTech/versoc-timestamps
gemini skills list
```

Look for `versoc-timestamps`. Ask Gemini to prepare the quote command. Run it in a private terminal where you have already configured your key. The extension does not need your key to install.

## Other Agent Skills clients

Use the entire `skills/versoc-timestamps` folder, including its script. With the skills CLI, inspect the listing before adding it.

```text
npx skills add BigStupidTech/versoc-timestamps --list
npx skills add BigStupidTech/versoc-timestamps --skill versoc-timestamps
```

## What runs

The plugin has no installation hooks, background processes or automatic top-ups. Its single Node.js client uses built-in modules. The client only contacts the production origin listed in the [OpenAPI specification](https://versoc.com/developers/commercial-openapi.json), refuses redirects and enforces the cap before submitting a job. It sends the audio, its filename, text and language. Only send files you have permission to share.

Keep the private journal. A quote alone completes successfully without submitting a job. Use `--resume` with the same journal to reuse the quote after approval. If the quote expires, the client uploads the files again to refresh it and stops for a new decision. The journal also lets you recover the same request and export a settled job in other formats. No application key is written to it.

Read the [skill instructions](skills/versoc-timestamps/SKILL.md) before running the script directly. Review the resulting timings, especially repeated sections and backing vocals.

[Prepaid API guide](https://versoc.com/developers/commercial-preview.html) · [Pricing and billing](https://versoc.com/developers/billing) · [Public Node.js example](https://versoc.com/developers/examples/commercial/align.mjs)

The [MIT license](LICENSE) covers only this connector. It excludes the Versoc API service, music and lyrics.
