// Can an agent work in a web-built app from behind? node web.mjs <driver index.js> <out folder> <Electron program or .app> <chat app folder>
import { spawn, execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
const [, , lib, out, electron, chat] = process.argv; mkdirSync(out, { recursive: true });
const { CuaDriver } = await import(lib); const mac = process.platform === "darwin"; const LOG = `${chat}/arrived.jsonl`;
const sh = (c) => { try { return execSync(c, { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] }).trim(); } catch (e) { return "ERR " + String(e.stderr || e.message).slice(0, 200); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const d = CuaDriver.create({ embedded: true }); const rows = []; const row = (r) => { rows.push(r); console.log(JSON.stringify(r)); };
const call = async (n, a) => { const t = Date.now(); try { const r = await Promise.race([d.callTool(n, JSON.stringify(a)), wait(20000).then(() => { throw new Error(`no answer to ${n} in 20 seconds`); })]); return { ms: Date.now() - t, err: r.isError, text: r.text ?? "", s: r.structuredJson ? JSON.parse(r.structuredJson) : {} }; } catch (e) { return { ms: Date.now() - t, err: true, text: String(e.message ?? e) + " " + JSON.stringify(e.inner ?? ""), s: {} }; } };
const arrived = () => existsSync(LOG) ? readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
// A Mac gives the size inside `bounds`, Linux beside the name.
const windows = async () => ((await call("list_windows", {})).s.windows ?? []).map((w) => ({ ...w, ...w.bounds }));
const win = async (re, title) => (await windows()).filter((x) => re.test(x.app_name ?? "") && (!title || title.test(x.title ?? "")) && x.width > 80 && x.height > 80)[0];
const look = async (w, tag) => { const r = await call("get_window_state", { pid: w.pid, window_id: w.window_id }); const tree = r.s.tree_markdown ?? r.text; writeFileSync(`${out}/${tag}.txt`, tree); return { tree, els: r.s.elements ?? [], snap: r.s.snapshot_id, ms: r.ms, n: r.s.element_count, err: r.err ? r.text.slice(0, 300) : undefined }; };
const token = (v, re) => { const m = v.tree.split("\n").find((l) => /\[\d+\]/.test(l) && re.test(l)); return m ? `${v.snap}:${/\[(\d+)\]/.exec(m)[1]}` : undefined; };
// The middle of the same element in the window's picture, for a tool that is given a place instead of an element.
const place = (v, t) => { const i = Number(t.split(":").pop()); const f = v.els.find((e) => e.element_index === i)?.screenshot_frame; return f && f.w > 0 && f.h > 0 ? { x: f.x + Math.round(f.w / 2), y: f.y + Math.round(f.h / 2) } : undefined; };
const front = () => mac ? sh("lsappinfo info -only name $(lsappinfo front)") : sh("xdotool getactivewindow getwindowname");
const pointer = () => mac ? sh(`${out}/pointer`) : sh("xdotool getmouselocation --shell | head -2 | tr '\\n' ' '");
let n = 0;
/** One action in the window, then what is there after it. */
async function act(w, what, find, tool, extra, by = "element") {
  const tag = `${String(++n).padStart(2, "0")}-${what.replace(/\W+/g, "-")}`; const v = await look(w, `${tag}-before`); const t = token(v, find);
  if (!t) { row({ what, result: "NOT FOUND", look: v.ms, n: v.n, err: v.err }); return null; }
  const at = by === "place" ? place(v, t) : undefined; if (by === "place" && !at) { row({ what, result: "NO PLACE", keys: Object.keys(v.els[0] ?? {}) }); return null; }
  const p = pointer(), f = front(); const r = await call(tool, { pid: w.pid, window_id: w.window_id, ...(by === "window" ? {} : at ?? { element_token: t }), ...(tool === "set_value" ? {} : { delivery_mode: "background" }), ...extra }); await wait(500);
  const after = await look(w, `${tag}-after`);
  return { what, tool, by, at, err: r.err, ms: r.ms, look: v.ms, n: v.n, said: String(r.s.effect ?? r.s.outcome ?? ""), route: String(r.s.route ?? r.s.path ?? r.s.method ?? ""), pointer: p === pointer() ? "still" : "MOVED", front: f === front() ? "same" : "CHANGED", text: r.text.replace(/\s+/g, " ").slice(0, r.err ? 400 : 160), after };
}
const show = (r, ok) => { if (!r) return false; const { after, ...x } = r; row({ ...x, result: ok ? "WORKED" : r.err ? "REFUSED" : "NO EFFECT" }); return ok; };
const BOX = /(text ?(area|field|box)|AXTextArea|AXTextField|entry|section|\btext\b).*Message(?!s)|"Message"/i, SEND = /button.*\bSend\b/i;
const boxHas = (v, t) => v.tree.split("\n").some((l) => l.includes(t) && !l.includes(`You: ${t}`));
/** Type with the first way that truly lands, and say which one did. */
async function type(w, label, text) {
  // Named as an element, both ways are known not to land on a Mac (run 53304010394), so this asks for a place, then for a click and the window.
  const r = await act(w, `${label} at its place`, BOX, "type_text", { text }, "place"); if (show(r, !!r && boxHas(r.after, text))) return "place";
  const c = await act(w, `${label}: click the box`, BOX, "click", {}); if (c) { const { after, ...x } = c; row(x); }
  const q = await act(w, `${label} into the window`, BOX, "type_text", { text }, "window"); if (show(q, !!q && boxHas(q.after, text))) return "window";
  return null;
}
async function send(w, label, text, how) {
  const before = arrived().length, got = () => arrived().slice(before), ok = () => got().length === 1 && got()[0].text === text;
  // A key takes no place, so Enter goes to the window, whose box was just typed in, and then to the box by name.
  for (const [say, ...a] of how === "button" ? [["button", SEND, "click", {}]] : [["Enter in the window", BOX, "press_key", { key: "return" }, "window"], ["Enter on the box", BOX, "press_key", { key: "return" }]]) {
    const r = await act(w, `${label} by ${say}`, ...a); if (show(r, ok())) return true; if (got().length) break;
  }
  row({ what: `${label}: what arrived`, got: got() }); return false;
}
const cover = async () => { if (mac) { sh("open -a Finder ~"); await wait(2000); } };

if (mac) console.log("may read windows:", JSON.stringify((await call("check_permissions", {})).s).slice(0, 300));
if (mac) sh(`open -g -n "${electron}" --args "${chat}"`); else spawn(electron, ["--no-sandbox", "--disable-gpu", "--force-renderer-accessibility", chat], { stdio: "ignore", detached: true }).unref();
await wait(7000);
if (mac) await cover(); else { spawn("xterm", ["-geometry", "200x60+0+0", "-T", "Front"], { stdio: "ignore", detached: true }).unref(); await wait(2500); }
const since = Date.now(); console.log("in front:", front(), "| pointer:", pointer());
const w = await win(/electron|test.?chat/i, /Test Chat/i) ?? await win(/electron|test.?chat/i);
if (!w) { row({ what: "chat window", result: "NO WINDOW" }); writeFileSync(`${out}/windows.json`, JSON.stringify(await windows(), null, 1)); }
else {
  const a = await look(w, "00-first"), b = await look(w, "00-second");
  row({ what: "read the chat window", result: BOX.test(b.tree) && SEND.test(b.tree) ? "WORKED" : "NO EFFECT", first: [a.n, a.ms], second: [b.n, b.ms], err: b.err });
  const A = "Ten minutes late, sorry"; if (await type(w, "type", A)) await send(w, "send", A, "button");
  const B = "Second one, with Enter"; if (await type(w, "type again", B)) await send(w, "send", B, "enter");
  // another person, chosen first
  const r = await act(w, "choose Robin", /\bRobin\b/, "click", {}); show(r, !!r && /heading.*Robin|Robin[\s\S]*Robin/i.test(r.after.tree));
  const C = "To the right person"; if (await type(w, "type to Robin", C)) { await send(w, "send to Robin", C, "button"); row({ what: "went to Robin", result: arrived().at(-1)?.to === "Robin" ? "WORKED" : "NO EFFECT", got: arrived().at(-1) }); }
  // text that is already there is replaced, not added to
  await type(w, "draft", "Old draft"); const D = "All of it new";
  const k = await act(w, "replace: select all", BOX, "press_key", { key: "a", modifiers: [mac ? "cmd" : "ctrl"] }, "window"); if (k) { const { after, ...x } = k; row(x); }
  const q = await act(w, "replace: type over", BOX, "type_text", { text: D }, "place"); show(q, !!q && boxHas(q.after, D) && !boxHas(q.after, "Old draft"));
  await send(w, "send the new text", D, "button");
  if (mac) { // the window put away in the Dock
    sh(`osascript -e 'tell application "System Events" to set value of attribute "AXMinimized" of window 1 of (first process whose unix id is ${w.pid}) to true'`); await wait(1500);
    const E = "From the Dock"; row({ what: "window put away", now: (await windows()).filter((x) => x.pid === w.pid).map((x) => ({ on: x.is_on_screen, min: x.is_minimized ?? x.minimized, t: x.title })) });
    if (await type(w, "type while put away", E)) await send(w, "send while put away", E, "button");
  }
}
console.log("everything that arrived:", JSON.stringify(arrived())); writeFileSync(`${out}/rows.json`, JSON.stringify(rows, null, 1));
if (mac && existsSync("/Applications/Slack.app")) {
  sh("open -g -a Slack"); await wait(12000); await cover(); const s = await win(/^Slack/i);
  if (!s) row({ what: "Slack", result: "NO WINDOW" }); else { await look(s, "slack-1"); await wait(1500); const v = await look(s, "slack-2"); row({ what: "read Slack's sign-in window", result: /button|link/i.test(v.tree) && v.n > 8 ? "WORKED" : "NO EFFECT", n: v.n, look: v.ms, err: v.err, some: v.tree.split("\n").filter((l) => /button|link|text/i.test(l)).slice(0, 12) }); }
}
if (mac) { const seen = readFileSync(`${out}/watch.txt`, "utf8").trim().split("\n").filter((l) => Number(l.split(" ")[0]) >= since); console.log(`pointer or front window changed ${seen.length} times while it worked`); for (const l of seen) console.log("  ", l); }
writeFileSync(`${out}/rows.json`, JSON.stringify(rows, null, 1)); await Promise.race([d.shutdown(), wait(3000)]); process.exit(0);
