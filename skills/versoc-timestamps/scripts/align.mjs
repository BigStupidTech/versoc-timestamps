/** Versoc prepaid agent client, Node 20+. Fixed production API origin.
 * No automatic payment, new idempotency key on retry, redirect following or secret log.
 */
import { readFile, writeFile, appendFile, lstat } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const ORIGIN = "https://lyric-timestamps-crnvkcp4ya-uc.a.run.app";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const amount = (value) => {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,17})$/.test(value))
    throw Error("Invalid server amount. No new submission was made.");
  return BigInt(value);
};
export function usdMicros(text) {
  if (!/^\d{1,11}(\.\d{1,6})?$/.test(text))
    throw Error("Use a positive USD cap with at most six decimal places.");
  const [whole, fraction = ""] = text.split(".");
  const value = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
  if (value <= 0n) throw Error("A positive spending cap is required.");
  return value;
}
const usd = (value) => `${value / 1_000_000n}.${String(value % 1_000_000n).padStart(6, "0")}`;
class ApiError extends Error {
  constructor(status) {
    super(`API request returned HTTP ${status}. Resume with the same state file.`);
    this.status = status;
  }
}

export async function run(options) {
  const {
    audioPath,
    lyricsPath,
    statePath,
    outputPath,
    key,
    allowUpload = false,
    resume = false,
    approve = async () => false,
    log = () => {},
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    maxPolls = 60,
    pollMs = 3000,
    format = "json",
    language = "auto",
  } = options;
  if (allowUpload !== true)
    throw Error("A quote uploads the two files. Get explicit permission before using --allow-upload.");
  if (typeof key !== "string" || !/^vsk_[\x21-\x7e]+$/.test(key))
    throw Error("Set the prepaid VERSOC_API_KEY privately in your environment.");
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
      [options.baseUrl, process.env.VERSOC_API_BASE_URL].some(v => v !== undefined && v !== ORIGIN))
    throw Error("This client requires verified TLS and the documented Versoc API origin.");
  const base = new URL(ORIGIN);
  const paths = [audioPath, lyricsPath, statePath, outputPath];
  if (paths.some(p => typeof p !== "string" || !p.trim() || /[\x00-\x1f]/.test(p) || p.includes(key)) ||
      new Set(paths.map(p => resolve(p).toLowerCase())).size !== 4)
    throw Error("Choose four distinct paths for audio, lyrics, state and output.");
  if (!["json", "srt", "lrc", "vtt"].includes(format) || !/^(auto|[a-z]{2,3})$/.test(language))
    throw Error("Unsupported format or language.");
  const cap = usdMicros(options.maxUsd);
  try {
    await lstat(outputPath);
    throw Error(
      "Output already exists. Choose a new output path; existing files are never overwritten.",
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const [a, t] = await Promise.all([lstat(audioPath), lstat(lyricsPath)]);
  if (!a.isFile() || !t.isFile() || !/\.(wav|flac|ogg|mp3)$/i.test(audioPath) ||
      extname(lyricsPath).toLowerCase() !== ".txt" || a.size > 25 * 1024 * 1024 || t.size > 200_003)
    throw Error("Choose a regular WAV, FLAC, OGG or MP3 and a UTF-8 .txt file within the limits.");
  const audio = await readFile(audioPath),
    lyrics = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(lyricsPath));
  if (audio.includes(key) || lyrics.includes(key))
    throw Error("Input contains the API key. No files were sent.");
  if (
    !audio.length ||
    audio.length > 25 * 1024 * 1024 ||
    !lyrics.trim() ||
    [...lyrics].length > 50_000
  )
    throw Error("Audio or lyrics exceed the preview limits.");
  const identity = { base: base.origin, audioSha: sha(audio), lyricsSha: sha(lyrics), language };
  let journal;
  try {
    const state = await lstat(statePath);
    if (resume !== true || !state.isFile() || state.nlink !== 1 || state.size > 1024 * 1024)
      throw Error("Invalid or existing state.");
    journal = (await readFile(statePath, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  } catch (e) {
    if (e.code !== "ENOENT" || resume !== false)
      throw Error(
        "Check the state file. Use --resume only with the same existing private journal. Do not start a new request.",
      );
    journal = [
      { kind: "versoc-api-session", version: 1, ...identity,
        initialCapMicros: String(cap), idempotencyKey: randomUUID() },
    ];
    await writeFile(statePath, `${JSON.stringify(journal[0])}\n`, { flag: "wx", mode: 0o600 });
  }
  const session = journal[0];
  if (
    session.kind !== "versoc-api-session" ||
    session.version !== 1 ||
    !/^[a-f0-9-]{36}$/.test(session.idempotencyKey ?? "") ||
    Object.keys(identity).some((k) => session[k] !== identity[k])
  )
    throw Error(
      "State belongs to different input or API origin. Keep the original state for recovery.",
    );
  if (amount(session.initialCapMicros) < cap ||
      journal.some(e => e.kind === "estimate" && amount(e.capMicros) < cap) ||
      journal.some(e => e.kind === "quote" && amount(e.approvedCapMicros) < cap))
    throw Error("Keep the original spending cap when resuming.");
  const record = async (event) => {
    await appendFile(statePath, `${JSON.stringify(event)}\n`, { mode: 0o600 });
    journal.push(event);
  };
  const endpoint = (path) => new URL(`/v1/commercial/${path}`, base.origin);
  async function call(path, { method = "GET", body, headers = {}, text = false } = {}) {
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(endpoint(path), {
        method,
        body,
        headers: { Authorization: `Bearer ${key}`, ...headers },
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ApiError(response.status);
      }
      const chunks = [];
      let bytes = 0;
      for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > 16 * 1024 * 1024) throw Error("Response exceeds the example download limit.");
        chunks.push(chunk);
      }
      const value = Buffer.concat(chunks).toString("utf8");
      return text ? value : JSON.parse(value);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw Error(
        "Connection or response could not be verified. Resume with the same state file; do not create another request.",
      );
    } finally {
      clearTimeout(timer);
    }
  }
  async function read(path, text = false) {
    for (let n = 0; n < 5; n++) {
      try {
        return await call(path, { text });
      } catch (e) {
        if (
          !(e instanceof ApiError) ||
          ![409, 429, 500, 502, 503, 504].includes(e.status) ||
          n === 4
        )
          throw e;
        await sleep(Math.min(1000 * 2 ** n, 8000));
      }
    }
  }
  const recover = async () => {
    const result = await read(`requests/${encodeURIComponent(session.idempotencyKey)}`);
    if (
      result.ok !== true ||
      typeof result.found !== "boolean" ||
      (result.found && !["held", "settled", "released"].includes(result.state))
    )
      throw Error("Recovery could not be verified. Keep the same state; do not submit again.");
    return result;
  };
  // Account identity remains readable when new work is paused or suspended.
  // Bind the journal before recovering an existing paid result.
  const balance = await read("balance");
  const binding = {
    kind: "account",
    accountId: balance.account_id,
    environment: balance.environment,
    currency: balance.currency,
  };
  if (
    balance.ok !== true ||
    !/^[a-f0-9-]{36}$/.test(binding.accountId ?? "") ||
    !["test", "live"].includes(binding.environment) ||
    binding.currency !== "USD"
  )
    throw Error("API account could not be verified.");
  const priorBinding = journal.find((e) => e.kind === "account");
  if (
    (priorBinding && Object.keys(binding).some((k) => priorBinding[k] !== binding[k])) ||
    (!priorBinding && journal.some((e) => e.kind === "submit-attempt"))
  )
    throw Error("State belongs to another API account. Do not repeat payment or submission.");
  if (!priorBinding) await record(binding);
  let recovery = await recover(),
    jobId = recovery.found ? recovery.job_id : null;
  if (recovery.found === true && recovery.state === "released")
    throw Error(
      "This request was released. Review its outcome before deliberately starting another.",
    );
  const form = () => {
    const f = new FormData();
    f.set("audio", new Blob([audio]), basename(audioPath));
    f.set("lyrics", lyrics);
    f.set("language", language);
    return f;
  };
  if (!jobId) {
    let quote, refreshed = false, cached = false;
    const prior = [...journal].reverse().find((e) => e.kind === "quote");
    if (recovery.found) {
      if (!prior || prior.quoteId !== recovery.quote_id)
        throw Error(
          "Reservation exists but local quote details are missing. Preserve this state and request support.",
        );
      quote = {
        quote_id: prior.quoteId,
        maximum_charge_micros: recovery.reserved_micros,
        currency: "USD",
      };
    } else {
      // New submissions need the current paid contract; existing recovery does not.
      const capabilities = await read("capabilities");
      if (
        capabilities.ok !== true ||
        capabilities.access_mode !== "paid_opt_in" ||
        capabilities.account_id !== binding.accountId ||
        capabilities.environment !== binding.environment ||
        capabilities.currency !== binding.currency
      )
        throw Error("API account could not be verified. No new submission was made.");
      // Only reuse a quote while it is still bound to the same unsubmitted
      // inputs and account. Never use it to bypass server-side recovery.
      const last = journal.at(-1);
      if (last.kind === "estimate") {
        if (!Number.isFinite(Date.parse(last.expiresAt)))
          throw Error("Invalid quote state. Preserve this journal for review.");
        if (Date.parse(last.expiresAt) > Date.now() + 5000) {
          cached = true;
          quote = {
            quote_id: last.quoteId,
            maximum_charge_micros: last.maximumMicros,
            currency: "USD",
            expires_at: last.expiresAt,
          };
        } else refreshed = true;
      }
      if (!cached) {
        quote = await call("quotes", { method: "POST", body: form() });
        if (quote.ok !== true || typeof quote.expires_at !== "string" ||
            !(Date.parse(quote.expires_at) > Date.now() + 5000))
          throw Error("Quote or expiry could not be verified. No job submitted.");
      }
    }
    const cost = amount(quote.maximum_charge_micros);
    if (cost <= 0n || quote.currency !== "USD" || !/^[a-f0-9-]{36}$/.test(quote.quote_id ?? ""))
      throw Error("Quote could not be verified.");
    if (cost > cap)
      throw Error(`Quote $${usd(cost)} exceeds your $${usd(cap)} cap. No alignment was submitted.`);
    log(`Maximum processing cost: $${usd(cost)} USD. No automatic purchase or top-up.`);
    if (!recovery.found && !cached)
      await record({
        kind: "estimate", quoteId: quote.quote_id, maximumMicros: String(cost),
        expiresAt: new Date(quote.expires_at).toISOString(), capMicros: String(cap),
      });
    const approved = !refreshed && await approve({ maximumUsd: usd(cost), capUsd: usd(cap) });
    if (approved === false && !recovery.found) {
      const expiresAt = new Date(quote.expires_at).toISOString();
      if (refreshed) log("The previous quote expired. Review this new quote before spending.");
      log(`Quoted until ${expiresAt}. No job submitted. Use --resume with this journal after approval.`);
      return { status: "quoted", maximumUsd: usd(cost), expiresAt };
    }
    if (approved !== true)
      throw Error("Spending not approved. No alignment was submitted.");
    if (!recovery.found && !(Date.parse(quote.expires_at) > Date.now()))
      throw Error("Quote expired. Use --resume to request a new quote before spending.");
    await record({
      kind: "quote",
      quoteId: quote.quote_id,
      maximumMicros: String(cost),
      approvedCapMicros: String(cap),
    });
    const data = form();
    data.set("quote_id", quote.quote_id);
    data.set("max_spend_micros", String(cost));
    await record({ kind: "submit-attempt", at: new Date().toISOString() });
    try {
      const submitted = await call("alignments", {
        method: "POST",
        body: data,
        headers: { "Idempotency-Key": session.idempotencyKey },
      });
      jobId = submitted.job_id;
    } catch (e) {
      if (e instanceof ApiError && e.status === 402)
        throw Error(
          "API credit or spending limit prevented submission. Manage payment yourself at https://versoc.com/developers/billing, then resume this same state.",
        );
      // Never automatically POST again, rotate the key, or assume a timeout means no job.
      recovery = await recover();
      jobId = recovery.found ? recovery.job_id : null;
      if (!jobId)
        throw Error(
          "Submission outcome needs recovery. Run the same command with the same state file; no second request was submitted.",
        );
    }
    if (!/^[a-f0-9-]{36}$/.test(jobId ?? ""))
      throw Error("Job identity could not be verified. Preserve the state file.");
    await record({ kind: "job", jobId });
  }
  if (!/^[a-f0-9-]{36}$/.test(jobId ?? ""))
    throw Error("Recovery returned an invalid job identity.");
  for (let n = 0; n < maxPolls; n++) {
    const status = await read(`alignments/${encodeURIComponent(jobId)}`);
    if (status.job_id !== jobId) throw Error("Job identity mismatch.");
    if (status.status === "failed" || status.billing_state === "released")
      throw Error(
        "Job requires review or was released. Keep this state; do not submit it again with a new key.",
      );
    if (status.status === "done" && status.billing_state === "settled") {
      if (status.soft_fail || status.warnings?.length)
        log("This result has quality warnings. Review the timing before using it.");
      const content = await read(`alignments/${encodeURIComponent(jobId)}/exports/${format}`, true);
      if (content.includes(key)) throw Error("Unsafe response. No export was saved.");
      await writeFile(outputPath, content, { flag: "wx", mode: 0o600 });
      await record({ kind: "download", jobId, format, outputPath });
      log(`Saved ${outputPath}`);
      return { jobId, outputPath };
    }
    await sleep(pollMs);
  }
  throw Error("Processing or billing is still pending. Resume using the same state file.");
}

// A skills installer may expose this script through a directory symlink.
function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
if (isMain()) {
  const args = new Map();
  const switches = new Set(["--allow-upload", "--approve-spend", "--resume"]);
  const named = new Set(["--audio", "--lyrics", "--state", "--output", "--max-usd", "--format", "--language"]);
  for (let i = 2; i < process.argv.length; i++) {
    const flag = process.argv[i];
    if (args.has(flag) || (!switches.has(flag) && (!named.has(flag) ||
        !process.argv[i+1] || process.argv[i+1].startsWith("--")))) {
      console.error("Unknown, duplicate or missing option. Check the Versoc skill instructions.");
      process.exit(2);
    }
    args.set(flag, switches.has(flag) ? true : process.argv[++i]);
  }
  run({
    audioPath: args.get("--audio"),
    lyricsPath: args.get("--lyrics"),
    statePath: args.get("--state"),
    outputPath: args.get("--output"),
    maxUsd: args.get("--max-usd"),
    format: args.get("--format") ?? "json",
    language: args.get("--language") ?? "auto",
    key: process.env.VERSOC_API_KEY,
    allowUpload: args.has("--allow-upload"),
    resume: args.has("--resume"),
    approve: async () => args.has("--approve-spend"),
    log: console.log,
  }).catch((error) => {
    const key = process.env.VERSOC_API_KEY;
    const message = error?.message;
    console.error(error?.code || typeof message !== "string" || (key && message.includes(key))
      ? "Could not complete the request. Preserve any private state for recovery." : message);
    process.exitCode = 1;
  });
}
