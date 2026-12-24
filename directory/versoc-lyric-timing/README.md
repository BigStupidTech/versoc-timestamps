# Versoc Lyric Timing

Prepare text for a recording, find timing mistakes in an export, or estimate the cost of processing a folder of songs. This skill works with text and numbers you put in your request. No Versoc account is needed.

## Try it

Ask Claude directly or use `/versoc-lyric-timing:timing` in Claude Code. Try any of these examples with the sample data shown.

| Ask Claude | What to look for |
| --- | --- |
| Prepare this for alignment. The second section is sung twice. Use a new line at each slash. [Verse] / North gate / [Chorus] / Blue lantern / [Chorus x2 total] | The draft has three lines. The final two both say “Blue lantern”. The review identifies the removed labels and the confirmed repeat. |
| Check these word intervals in seconds. A 0.90–1.20, B 1.14–1.50, C 4.00–4.40. | B begins 60 ms before A ends. The 2.50 s gap before C may be intentional. No words move. |
| Estimate the prepaid cost of three tracks at 0:25, 1:00 and 4:00 with a $0.40 cap. | The estimate is $0.36, leaving $0.04. The minimum applies to each track. |

For timing checks, paste a short excerpt with its units and format. LRC usually gives starts only. Include actual end times if you want to check for overlaps. For a cost estimate, give each duration separately.

## Limits and privacy

The skill cannot listen to recordings, create timings from audio, call an API or spend credit. It cannot tell whether words match the performance by ear. Keep your original text and verify proposed edits before applying them.

Claude handles the request under your Claude account settings. The skill adds no storage or external data transfer. Keep credentials, personal details and unrelated material out of the request. Use only content you have permission to share.

[Versoc API guide](https://versoc.com/developers) · [Prepaid rates](https://versoc.com/developers/commercial-preview.html) · [Support](https://lyrictimestamps.com/contact) · [Privacy](https://versoc.com/privacy)

The MIT license covers the skill and documentation. The Versoc name and icon remain the property of their owner.
