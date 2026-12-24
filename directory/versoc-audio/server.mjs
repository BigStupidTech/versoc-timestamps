// Versoc Audio Alignment. Only the declared local server talks to the prepaid API.
// The model chooses an operation and a format. Filenames and approvals come from forms.
import {open, realpath, lstat} from "node:fs/promises";
import {constants as fs} from "node:fs";
import {join, resolve, isAbsolute, parse} from "node:path";
import {randomUUID, createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import https from "node:https";

const ORIGIN = "https://lyric-timestamps-crnvkcp4ya-uc.a.run.app";
const hexDigest = data => createHash("sha256").update(data).digest("hex");
const uuid = s => typeof s === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
const formats = ["lrc","srt","vtt","json"];
const result = (text,isError=false) => ({content:[{type:"text",text}],isError});
class ClientMessage extends Error {}
class ApiError extends ClientMessage {
  constructor(status) {
    super(status === 402 ? "Credit or a spending limit blocked the request. Check Versoc billing. If there is a submission record, contact support before retrying." :
      status === 401 || status === 403 ? "Check the configured Versoc prepaid key and its permissions." :
      "Versoc could not complete this step. Keep the recovery record and check for an existing job before retrying.");
  }
}
function ensure(ok,message) { if (!ok) throw new ClientMessage(message); }
const tools = [
  ["quote_audio","Quote audio alignment","With permission, send one recording and its text to Versoc to get a prepaid quote. No paid submission. For a job already submitted, report that state."],
  ["align_audio","Align audio using prepaid credit","Use only when asked for paid alignment. Ask for files, get the exact maximum cost and request approval before submitting. May debit prepaid credit. Reuse any existing job."],
  ["get_export","Check alignment and save an export","Check a previously submitted job and save its settled export in your configured folder. Requires the same local inputs for lookup. No new submission or upload."]
].map(([name,title,description])=>({
  name,title,description,
  inputSchema:{type:"object",additionalProperties:false,
    properties:name==="quote_audio"?{}:{format:{type:"string",enum:formats,description:"Export format. Defaults to LRC."}}},
  annotations:{title,readOnlyHint:false,destructiveHint:name==="align_audio",idempotentHint:false,openWorldHint:true}
}));

function allowedFilename(s,extension){
  return typeof s==="string" && s.length<=160 && s===s.trim() && extension.test(s) &&
    !/^[. ]|[\p{C}\\/:*?"<>|]|^(?:con|prn|aux|nul|com\d|lpt\d)\s*\./iu.test(s);
}
async function safeDir(folder) {
  ensure(typeof folder==="string" && isAbsolute(folder) && folder===resolve(folder) &&
    folder!==parse(folder).root && !/^(?:[\\/]{2})|[\p{C}]/u.test(folder) &&
    !folder.includes("\u0024{"),"Configure a dedicated absolute local song directory.");
  const s=await lstat(folder);
  ensure(s.isDirectory() && !s.isSymbolicLink() && await realpath(folder)===folder,
    "Choose a direct local folder without links or junctions.");
}
async function readSafe(file,limit) {
  const stat=await lstat(file);
  ensure(stat.isFile() && stat.nlink===1 && stat.size>0 && stat.size<=limit && await realpath(file)===file,
    "Use regular, unlinked files within the size limits.");
  const f=await open(file,fs.O_RDONLY | (fs.O_NOFOLLOW||0) | (fs.O_NONBLOCK||0));
  try{
    const actual=await f.stat();
    ensure(actual.dev===stat.dev && actual.ino===stat.ino && actual.nlink===1 && actual.size===stat.size,
      "Selected file changed. Try again with a stable copy.");
    const bytes=Buffer.alloc(actual.size);
    for(let at=0;at<bytes.length;){
      const {bytesRead}=await f.read(bytes,at,bytes.length-at,at);
      ensure(bytesRead>0,"Input changed during reading.");
      at+=bytesRead;
    }
    return bytes;
  } finally {await f.close();}
}
async function saveOnce(file,value) {
  const f=await open(file,"wx",0o600);
  try {await f.writeFile(value);await f.sync();} finally {await f.close();}
}
async function maybeRead(file,max) {
  try{return await readSafe(file,max);}catch(e){if(e.code==="ENOENT")return null;throw e;}
}
function usdCost(micros) {
  ensure(typeof micros==="string" && /^[1-9]\d{0,5}$/.test(micros) &&
    BigInt(micros)>=60000n && BigInt(micros)<=900000n,"Quote is outside the supported price range. No job submitted.");
  return "0."+micros.padStart(6,"0");
}
function field(title,maxLength,description) {
  return {type:"string",title,minLength:1,maxLength,description};
}
function form(properties) {
  return {type:"object",properties,required:Object.keys(properties)};
}
async function doTool(name,args,{ask,signal}) {
  const key=process.env.CLAUDE_PLUGIN_OPTION_PREPAID_KEY,setting=process.env.CLAUDE_PLUGIN_OPTION_WORKING_FOLDER;
  const folder=typeof setting==="string" && isAbsolute(setting) && !setting.split(/[\\/]/).includes("..")?resolve(setting):"";
  ensure(typeof key==="string" && /^vsk_[\x21-\x7e]{1,508}$/.test(key) && !key.includes("\u0024{"),
    "Set a dedicated prepaid key in the plugin's sensitive configuration field. Never send it in chat.");
  ensure(tools.some(t=>t.name===name) && args && typeof args==="object" && !Array.isArray(args) &&
    Object.keys(args).every(k=>name!=="quote_audio" && k==="format" && formats.includes(args.format)),
    "Choose a supported operation and format only.");
  const format=args.format??"lrc", collect=name==="get_export", quoteOnly=name==="quote_audio";
  const check=()=>signal.throwIfAborted();
  check();
  await safeDir(folder);
  const use=await ask(collect?
    "Identify the same local files and language for recovery. Existing charges may settle. No new upload or purchase.":
    "Choose files you have rights to share. Quoting sends the recording, filename, lyrics and language to Versoc. The service may retain uploads for review. A paid job requires separate approval.",
    form({audio:field("Recording filename",160,"WAV, MP3, FLAC or OGG in the configured folder."),
      lyrics:field("Matching text filename",160,"UTF-8 .txt in that folder."),
      language:field("Language",4,"Enter auto or a lowercase two- or three-letter code."),
      confirm:{type:"boolean",title:collect?"Allow local lookup and status check":"Approve upload for a quote"}}));
  check();
  ensure(use?.confirm===true && allowedFilename(use.audio,/\.(wav|mp3|flac|ogg)$/i) &&
    allowedFilename(use.lyrics,/\.txt$/i) && typeof use.language==="string" && /^(auto|[a-z]{2,3})$/.test(use.language),
    "Confirm the selected local filenames and language. No files sent.");
  const audio=await readSafe(join(folder,use.audio),25*1024*1024);
  const lyrics=new TextDecoder("utf8",{fatal:true}).decode(await readSafe(join(folder,use.lyrics),200003));
  ensure(lyrics.trim() && [...lyrics].length<=50000 && !audio.includes(key) &&
    !lyrics.includes(key) && !use.audio.includes(key) && !use.lyrics.includes(key),
    "Check the recording and matching UTF-8 text file. No files sent.");
  const hash=hexDigest([hexDigest(audio),hexDigest(lyrics),use.language].join("/"));
  const prefix="versoc-"+hash.slice(0,32);
  const state=join(folder,prefix+".json"),attempt=join(folder,prefix+".submitted");
  const prior=await maybeRead(state,8192);
  if(!prior)ensure(!(await maybeRead(attempt,8192)),"A prior submission has no matching recovery record. Preserve all files and contact support.");
  ensure(prior||!collect,"No record for this pair in the configured folder. Check the files and language.");
  const existing=prior?JSON.parse(prior):null;
  ensure(!prior || (existing?.hash===hash && uuid(existing?.id) && uuid(existing?.account)),
    "Recovery record mismatch. Preserve it for support.");
  async function api(path,{body,headers={},raw=false}={}) {
    check();
    const url=new URL("/v1/commercial/"+path,ORIGIN);
    const response=await send(url,body?"POST":"GET",body,{Authorization:"Bearer "+key,...headers},
      AbortSignal.any([signal,AbortSignal.timeout(30000)]));
    let bytes=0;
    const chunks=[];
    for await (const piece of response) {
      bytes+=piece.length;
      ensure(bytes<=(raw?16*1024*1024:1024*1024),"Unexpected API response size.");
      chunks.push(piece);
    }
    const value=Buffer.concat(chunks).toString("utf8");
    ensure(value.trim() && !value.includes(key),"Unsafe or empty response. Contact support.");
    return raw?value:JSON.parse(value);
  }
  const b=await api("balance");
  ensure(b.ok===true && uuid(b.account_id) && ["live","test"].includes(b.environment) && b.currency==="USD" &&
    (!prior || (existing.account===b.account_id && existing.environment===b.environment)),
    "Account mismatch. Use the account and folder for the existing job.");
  const session=existing??{hash,id:randomUUID(),account:b.account_id,environment:b.environment};
  if(!prior) await saveOnce(state,JSON.stringify(session));
  const recover=async()=>{
    const r=await api("requests/"+session.id);
    ensure(r.ok===true && typeof r.found==="boolean" && (!r.found ||
      ["held","released","settled"].includes(r.state)),"Could not verify payment status. Keep the recovery record.");
    ensure(!r.found || r.state!=="released","The reservation was released. Check the outcome with support.");
    ensure(!r.found || uuid(r.job_id),"Reservation pending. Check again with get_export. If it stays pending, contact support without starting another job.");
    return r.found?r.job_id:null;
  };
  let job=await recover();
  if(job && quoteOnly) return "This pair already has a job. Use get_export. No quote or new submission.";
  if(!job) {
    ensure(!collect,"No confirmed job yet. Keep the files and recovery records and check again. If unresolved, contact support before retrying.");
    ensure(!(await maybeRead(attempt,8192)),"A submission was attempted. Use get_export or contact support. No new charge attempted.");
    const c=await api("capabilities");
    ensure(c.ok===true && c.access_mode==="paid_opt_in" && c.currency==="USD" &&
      c.account_id===b.account_id && c.environment===b.environment,"Prepaid processing is unavailable for this account.");
    const files=()=>{
      const f=new FormData();
      f.set("audio",new Blob([audio]),use.audio);
      f.set("lyrics",lyrics);
      f.set("language",use.language);
      return f;
    };
    const q=await api("quotes",{body:files()});
    ensure(q.ok===true && q.currency==="USD" && uuid(q.quote_id) && typeof q.expires_at==="string" &&
      Date.parse(q.expires_at)>Date.now()+5000,"Invalid or expired quote. No job submitted.");
    const price=usdCost(q.maximum_charge_micros);
    if(quoteOnly)return "Maximum $"+price+" USD. Quote expires "+new Date(q.expires_at).toISOString()+". No job submitted.";
    if (typeof b.available_micros==="string" && /^\d{1,20}$/.test(b.available_micros))
      ensure(BigInt(b.available_micros)>=BigInt(q.maximum_charge_micros),"Insufficient prepaid credit. Review your balance before proceeding. No job submitted.");
    const agreement=await ask("Versoc "+b.environment+" prepaid credit. Re-send the two selected files and spend up to $"+price+
      " USD for one alignment? No automatic top-up. Cancel to stop.",
      form({amount:field("Enter "+price+" to approve the maximum USD charge",8,"Include all six decimal places."),
        confirm:{type:"boolean",title:"Approve this upload and debit from prepaid credit"}}));
    check();
    ensure(agreement?.confirm===true && agreement.amount===price,"Charge declined or amount did not match. No job submitted.");
    ensure(Date.parse(q.expires_at)>Date.now()+5000,"Quote expired. Request a new quote. No job submitted.");
    const payload=files();
    payload.set("quote_id",q.quote_id);
    payload.set("max_spend_micros",q.maximum_charge_micros);
    await safeDir(folder);
    check();
    // Exclusive creation before the only paid POST prevents races between clients.
    await saveOnce(attempt,JSON.stringify({id:session.id,quote:q.quote_id,max:q.maximum_charge_micros}));
    try {
      const data=await api("alignments",{body:payload,headers:{"Idempotency-Key":session.id}});
      job=data.job_id;
    } catch(e) {
      if(e instanceof ApiError)throw e;
      job=await recover();
    }
    ensure(uuid(job),"Submission outcome unknown. Use get_export and keep the records. Never submit again to recover.");
  }
  const status=await api("alignments/"+job);
  ensure(status.job_id===job && status.status!=="failed" && status.billing_state!=="released",
    "Job needs review. Keep your recovery records and contact support.");
  if(status.status!=="done" || status.billing_state!=="settled")
    return "Processing or settlement is pending. Use get_export with the same inputs later. Do not submit again.";
  const output=prefix+".timings."+format;
  const dest=join(folder,output);
  await safeDir(folder);
  const content=await api("alignments/"+job+"/exports/"+format,{raw:true});
  check();
  const saved=await maybeRead(dest,16*1024*1024);
  if(saved) ensure(saved.equals(Buffer.from(content)),"An output file already exists and differs. No overwrite.");
  else await saveOnce(dest,content);
  return (saved?"Already saved ":"Saved ")+output+" in your private folder."+
    (status.soft_fail || status.warnings?.length?" Quality warnings. Check timing before use.":"");
}
export async function callTool(name,args,ctx) {
  try {return result(await doTool(name,args,ctx));}
  catch(e){return result(e instanceof ClientMessage?e.message:
    "Operation stopped. Keep existing files. If you approved a charge, use get_export before doing anything else.",true);}
}

// TLS verification is explicit. node:https does not follow redirects.
// Only multipart serialization uses the built-in Response class.
async function send(url, method, body, headers, signal) {
  if (url.origin !== ORIGIN || !url.pathname.startsWith("/v1/commercial/") ||
      url.username || url.password || url.search || url.hash)
    throw new ClientMessage("Unexpected API endpoint.");
  let payload;
  if (body) {
    const encoded = new Response(body);
    payload = Buffer.from(await encoded.arrayBuffer());
    headers["Content-Type"] = encoded.headers.get("content-type");
    headers["Content-Length"] = String(payload.byteLength);
  }
  return new Promise((resolveResponse, rejectResponse) => {
    const req = https.request(url, {
      method, headers, signal, agent: false, rejectUnauthorized: true, minVersion: "TLSv1.2",
    }, response => {
      if (!Number.isInteger(response.statusCode) || response.statusCode < 200 || response.statusCode >= 300) {
        response.destroy();
        rejectResponse(new ApiError(response.statusCode || 0));
      } else resolveResponse(response);
    });
    req.once("error", rejectResponse);
    req.end(payload);
  });
}


// MCP stdio only. No notifications, errors or request bodies are printed to logs.
// The caller supplies trusted tool definitions and sanitizes successful tool results.
export function serveMcp({
  tools, callTool, input = process.stdin, output = process.stdout,
  serverInfo = { name: "versoc-audio", version: "1.0.1" },
  askTimeoutMs = 120000, callTimeoutMs = 600000,
}) {
  const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
  const has = (v, k) => Object.hasOwn(v, k);
  const bound = 65536;
  const frame = Buffer.alloc(bound);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const ids = new Set();
  let version, ready = false, forms = false, active, waiting, stopped = false;
  let used = 0, oversized = false;

  // Reject ambiguous object keys (including escaped duplicates), unsafe property
  // names, non-finite numbers and deeply nested values before dispatch.
  function parse(bytes) {
    const line = decoder.decode(bytes);
    const stack = [];
    for (const [token] of line.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}\[\]]/g)) {
      if (token === "{" || token === "[") {
        if (stack.length >= 24) throw Error();
        stack.push(new Set());
      } else if (token === "}" || token === "]") stack.pop();
      else if (token.endsWith(":")) {
        const key = JSON.parse(token.slice(0, -1));
        const group = stack.at(-1);
        if (["__proto__", "prototype", "constructor"].includes(key) || group.has(key)) throw Error();
        group.add(key);
      }
    }
    return JSON.parse(line, (_, value) => {
      if (typeof value === "number" && !Number.isFinite(value)) throw Error();
      return value;
    });
  }

  function send(fields) {
    if (stopped) return;
    try {
      const line = JSON.stringify({ jsonrpc: "2.0", ...fields }) + "\n";
      if (Buffer.byteLength(line) > bound || output.writableLength > 4 * bound) return shutdown();
      if (!output.write(line) && !input.isPaused()) {
        input.pause();
        output.once("drain", resume);
      }
    } catch { shutdown(); }
  }
  function resume() { if (!stopped) input.resume(); }
  const reply = (id, result) => send({ id, result });
  const fail = (id, code, message) => send({ id, error: { code, message } });
  const toolError = (id, text) => reply(id, { isError: true, content: [{ type: "text", text }] });

  // Only non-secret forms with required text and affirmative boolean fields.
  function validForm(schema, data) {
    if (!object(schema) || schema.type !== "object" || !object(schema.properties)
        || !Array.isArray(schema.required)) return false;
    const keys = Object.keys(schema.properties);
    if (!keys.length || keys.length > 16 || schema.required.length !== keys.length
        || !keys.every(k => schema.required.includes(k))) return false;
    if (data !== undefined && (!object(data) || Object.keys(data).length !== keys.length)) return false;
    return keys.every(k => {
      const p = schema.properties[k];
      if (!object(p) || (data !== undefined && !has(data, k))) return false;
      if (p.type === "boolean") return data === undefined || data[k] === true;
      if (p.type !== "string") return false;
      const min = p.minLength ?? 0, max = p.maxLength ?? bound;
      if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || max < min) return false;
      if (data === undefined) return true;
      if (typeof data[k] !== "string") return false;
      const n = [...data[k]].length;
      return n >= min && n <= max && (!has(p, "enum") || (Array.isArray(p.enum) && p.enum.includes(data[k])));
    });
  }

  function interrupt(job, reason) {
    if (job !== active || job.controller.signal.aborted) return;
    clearTimeout(job.timer);
    job.controller.abort();
    const form = waiting;
    waiting = undefined;
    if (form) {
      clearTimeout(form.timer);
      form.reject(Error("Confirmation unavailable."));
      send({ method: "notifications/cancelled", params: { requestId: form.id } });
    }
    if (reason) toolError(job.id, reason);
    // Keep the slot until the handler settles, even if it ignores cancellation.
  }

  function ask(job, message, requestedSchema) {
    if (stopped || active !== job || waiting || job.controller.signal.aborted
        || typeof message !== "string" || !message.trim() || !validForm(requestedSchema)) {
      return Promise.reject(Error("Invalid confirmation request."));
    }
    const id = "form-" + globalThis.crypto.randomUUID();
    const params = { message, requestedSchema };
    if (version === "2025-11-25") params.mode = "form";
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => interrupt(job, "Confirmation timed out."), askTimeoutMs);
      waiting = { id, requestedSchema, timer, resolve, reject };
      send({ id, method: "elicitation/create", params });
    });
  }

  async function run(id, name, args) {
    const job = active = { id, controller: new AbortController() };
    const { signal } = job.controller;
    job.timer = setTimeout(() => interrupt(job, "Tool timed out. Check the existing request before retrying."), callTimeoutMs);
    try {
      const result = await callTool(name, args, { ask: (m, s) => ask(job, m, s), signal });
      if (!signal.aborted && !waiting && object(result) && Array.isArray(result.content)) reply(id, result);
      else if (!signal.aborted) interrupt(job, "Tool could not complete.");
    } catch {
      if (!signal.aborted) interrupt(job, "Tool could not complete. Check the existing request before retrying.");
    } finally {
      clearTimeout(job.timer);
      active = undefined;
    }
  }

  function malformed(code = -32600) {
    if (waiting) interrupt(active, "Invalid confirmation.");
    fail(null, code, code === -32700 ? "Parse error" : "Invalid request");
  }

  function receive(m) {
    if (!object(m) || m.jsonrpc !== "2.0") return malformed();
    const { id, method, params } = m;
    if (!has(m, "method") && has(m, "id")) {
      if (!waiting || id !== waiting.id) return;
      const form = waiting;
      waiting = undefined;
      clearTimeout(form.timer);
      if (!has(m, "error") && !has(m, "params") && object(m.result) && m.result.action === "accept"
          && object(m.result.content) && validForm(form.requestedSchema, m.result.content)) {
        form.resolve(m.result.content);
      } else {
        form.reject(Error("Confirmation declined or invalid."));
        interrupt(active, "Confirmation declined or invalid.");
      }
      return;
    }
    if (typeof method !== "string" || has(m, "error") || has(m, "result"))
      return malformed();
    if (!has(m, "id")) {
      if (method === "notifications/initialized" && version && (params === undefined || object(params))) ready = true;
      if (method === "notifications/cancelled" && active && params?.requestId === active.id) interrupt(active);
      return;
    }
    if (!(Number.isSafeInteger(id) || (typeof id === "string" && id.length <= 256)) || ids.has(id))
      return fail(null, -32600, "Invalid request");
    if (ids.size >= 32768) return shutdown();
    ids.add(id);
    if (params !== undefined && !object(params)) return fail(id, -32602, "Invalid params");
    if (method === "initialize") {
      if (version) return fail(id, -32600, "Already initialized");
      if (typeof params?.protocolVersion !== "string" || !object(params.capabilities)
          || typeof params.clientInfo?.name !== "string" || typeof params.clientInfo?.version !== "string")
        return fail(id, -32602, "Invalid params");
      version = params.protocolVersion === "2025-06-18" ? "2025-06-18" : "2025-11-25";
      const e = params.capabilities.elicitation;
      forms = object(e) && (!Object.keys(e).length || object(e.form));
      return reply(id, { protocolVersion: version, capabilities: { tools: {} }, serverInfo });
    }
    if (method === "ping") return reply(id, {});
    if (!ready) return fail(id, -32002, "Initialization required");
    if (method === "tools/list") return reply(id, { tools });
    if (method !== "tools/call") return fail(id, -32601, "Method not found");
    if (typeof params?.name !== "string" || !tools.some(t => t.name === params.name)
        || (has(params, "arguments") && !object(params.arguments)) || has(params, "task"))
      return fail(id, -32602, "Invalid params");
    if (!forms) return toolError(id, "A client with form elicitation is required.");
    if (active) return toolError(id, "Another tool is active. Wait for it to finish.");
    void run(id, params.name, params.arguments ?? {});
  }

  function onData(chunk) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let start = 0;
    while (start < bytes.length && !stopped) {
      const lf = bytes.indexOf(10, start);
      const end = lf === -1 ? bytes.length : lf;
      if (used + end - start > bound) oversized = true;
      if (!oversized) used += bytes.copy(frame, used, start, end);
      if (lf === -1) return;
      try {
        if (oversized) throw Error();
        receive(parse(frame.subarray(0, used)));
      } catch { malformed(-32700); }
      frame.fill(0, 0, used);
      used = 0;
      oversized = false;
      start = end + 1;
    }
  }

  function shutdown() {
    if (stopped) return;
    stopped = true;
    if (active) interrupt(active);
    input.off("data", onData);
    input.pause();
    output.off("drain", resume);
    frame.fill(0);
  }
  for (const event of ["end", "error", "close"]) input.once(event, shutdown);
  for (const event of ["error", "close", "finish"]) output.once(event, shutdown);
  input.on("data", onData);
  return shutdown;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url)
  serveMcp({tools,callTool,serverInfo:{name:"versoc-audio",version:"1.0.1"}});
