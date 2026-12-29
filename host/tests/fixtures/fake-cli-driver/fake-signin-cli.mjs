// A stand-in for `codex` (exec --json) and `grok` (-p, streaming-json) that signs in the way the real ones do: by reading the files in its home. It never prints a token; it answers with what it found, so a
// test can see that the files were there, were 0600, were the right ones, and that the token was not also in the environment.
//   argv[0] codex: reads $CODEX_HOME/auth.json (else $HOME/.codex/auth.json); the prompt is on stdin.   argv[0] grok: reads $HOME/.grok/auth.json; the prompt is on stdin.
//   argv[0] claude: reads $HOME/.claude/.credentials.json.
//   prompt "authcheck" (the last command in the prompt, as for the ones below): "<cli> signed in as <digest of the access token> mode <octal> env <names of the sign-in variables that are set>"
//   prompt "authkey": "<cli> renewing key held" or "... none": whether the codex file it was started on carries a key that renews the sign-in
//   prompt "leak": the access token in the reply and on stderr (the scrubber must remove both)
//   prompt "authrefresh <tag>" (anywhere in the prompt): refreshes its sign-in the way the real CLIs do, by rewriting the file in place (a temp file renamed over it, 0600). The new token is the old one
//     with "-<tag>" after it, so no token is ever in a prompt: codex gets it as its access token, with a new refresh token and a later last_refresh, its id token kept; grok gets it as its token, with a
//     later expires_at. The reply names the new token's digest, never the token.
//   prompt "authcrash <tag>": the same refresh, then the process dies (exit 3) before it answers
//   prompt "authhang <tag>": the same refresh, then the process stays up without answering until it is killed (a turn still running when the daemon stops); run again in the same home it answers "<cli> ran again"
//   prompt "authargv": answers with the model flag it was started with: `model-flag none models-given 0` when there is none, else `model-flag "<name>" models-given 1`
//   prompt "authlogout": removes the file, as `codex logout` does
//   anything else: echoes the prompt
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const argv = process.argv.slice(2);
const cli = argv[0];
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const home = process.env.HOME ?? "";
const file =
  cli === "codex"
    ? path.join(process.env.CODEX_HOME ?? path.join(home, ".codex"), "auth.json")
    : cli === "claude"
      ? path.join(home, ".claude", ".credentials.json")
      : path.join(home, ".grok", "auth.json");

function describe() {
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return { found: false };
  }
  const mode = (fs.statSync(file).mode & 0o777).toString(8);
  let token = "";
  try {
    const j = JSON.parse(raw);
    token = j.tokens?.access_token ?? j.token ?? j.claudeAiOauth?.accessToken ?? "";
  } catch {
    /* not json */
  }
  const env = ["VYRE_CRED_FILES", "CODEX_API_KEY", "XAI_API_KEY", "OPENAI_API_KEY"].filter(
    (k) => process.env[k] !== undefined,
  );
  return { found: true, mode, token, digest: `${token.length}:${token.slice(-4)}`, env };
}

function refresh(tag) {
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  const token = `${cli === "codex" ? (j.tokens?.access_token ?? "") : cli === "claude" ? (j.claudeAiOauth?.accessToken ?? "") : (j.token ?? "")}-${tag}`;
  if (cli === "claude") {
    j.claudeAiOauth = { ...j.claudeAiOauth, accessToken: token, refreshToken: `rt-${token}`, expiresAt: Date.now() + 3_600_000 };
  } else if (cli === "codex") {
    j.tokens = { ...j.tokens, access_token: token, refresh_token: `rt-${token}` };
    j.last_refresh = new Date().toISOString();
  } else {
    j.token = token;
    j.expires_at = Math.floor(Date.now() / 1000) + 3600;
  }
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(j), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return token;
}

function answer(prompt) {
  // the command is the last one in the prompt: a daemon's turn puts Vyre's context and earlier messages before the person's own words
  const all = [...prompt.matchAll(/(?:^|\s)(authcheck|authkey|authargv|authlogout|auth(?:refresh|crash|hang) \S+)(?=\s|$)/g)];
  const cmd = all.length > 0 ? all[all.length - 1][1] : "";
  const m = /^auth(refresh|crash|hang) (\S+)$/.exec(cmd);
  if (m) {
    const token = refresh(m[2]);
    if (m[1] === "crash") process.exit(3);
    if (m[1] === "hang") {
      // only the first time: a restarted server runs a cut-off message again, and that run has to end
      const mark = path.join(process.env.HOME, `.hung-${m[2]}`);
      if (fs.existsSync(mark)) return `${cli} ran again`;
      fs.writeFileSync(mark, "");
      setInterval(() => undefined, 60_000);
      return null;
    }
    return `${cli} refreshed to ${token.length}:${token.slice(-4)}`;
  }
  // the command line this process was started with, as JSON: a test reads which flags the driver built (a model flag, or none)
  if (cmd === "authargv") {
    const flag = cli === "claude" ? "--model" : "-m";
    const at = argv.indexOf(flag);
    return `model-flag ${at < 0 ? "none" : JSON.stringify(argv[at + 1] ?? "")} models-given ${argv.filter((a) => a === flag || a === "--model").length}`;
  }
  // says only whether there is one, never what it is
  if (cmd === "authkey") {
    const held = fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).tokens?.refresh_token;
    return `${cli} renewing key ${held ? "held" : "none"}`;
  }
  if (cmd === "authlogout") {
    fs.rmSync(file, { force: true });
    return `${cli} signed out`;
  }
  const d = describe();
  if (cmd === "authcheck")
    return d.found
      ? `${cli} signed in as ${d.digest} mode ${d.mode} env ${d.env.join(",") || "none"}`
      : `${cli} has no sign-in files`;
  if (prompt.trim().startsWith("leak")) {
    process.stderr.write(`token ${d.token}\n`);
    return `the token is ${d.token}`;
  }
  return prompt;
}

let prompt = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => {
  prompt += c;
});
process.stdin.on("end", () => {
  // a grok turn is a Claude-style stream: the prompt may be a JSON user message
  let text = prompt;
  try {
    const m = JSON.parse(prompt.split("\n").find((l) => l.trim() !== "") ?? "");
    const c = m?.message?.content;
    text = Array.isArray(c) ? c.map((p) => p.text ?? "").join("") : typeof c === "string" ? c : prompt;
  } catch {
    /* plain text */
  }
  const reply = answer(text);
  if (reply === null) return;
  if (cli === "codex") {
    out({ type: "thread.started", thread_id: "thr_fake" });
    out({ type: "item.completed", item: { id: "i1", type: "agent_message", text: reply } });
    out({ type: "turn.completed", usage: { input_tokens: 5, output_tokens: 3 } });
  } else {
    out({ type: "system", subtype: "init", session_id: "fake-grok", mcp_servers: [] });
    out({
      type: "stream_event",
      event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: reply } },
    });
    out({
      type: "result",
      subtype: "success",
      is_error: false,
      result: reply,
      session_id: "fake-grok",
      usage: { input_tokens: 5, output_tokens: 3 },
    });
  }
});
