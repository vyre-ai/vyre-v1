// The deciding test: work in a window that is behind another one. After every step: did the app change, did the pointer move, did the front window change?
// node n10-cu-act.mjs <folder of the driver's index.js> <out folder>
import { spawn, execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const [, , lib, out] = process.argv; mkdirSync(out, { recursive: true });
const { CuaDriver } = await import(lib);
const mac = process.platform === "darwin";
const sh = (c) => { try { return execSync(c, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); } catch (e) { return "ERR " + String(e.stderr || e.message).slice(0, 200); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pointer = () => mac ? sh(`${out}/pointer`) : sh("xdotool getmouselocation --shell | head -2 | tr '\\n' ' '");
const front = () => mac ? sh("lsappinfo info -only name $(lsappinfo front)") : sh("xdotool getactivewindow getwindowname");
const d = CuaDriver.create(undefined);
const call = async (n, a) => { const t = Date.now(); try { const r = await d.callTool(n, JSON.stringify(a)); return { ms: Date.now() - t, err: r.isError, text: r.text ?? "", s: r.structuredJson ? JSON.parse(r.structuredJson) : {} }; } catch (e) { return { ms: Date.now() - t, err: true, text: String(e.message ?? e) + " " + JSON.stringify(e.inner ?? ""), s: {} }; } };
const rows = [];
let dumped = false;
const win = async (re) => { const w = await call("list_windows", {}); if (w.err) console.log("list_windows", w.text.slice(0, 300)); const all = w.s.windows ?? []; if (!dumped) { dumped = true; console.log("list_windows said", JSON.stringify(w.s).slice(0, 1500), w.text.slice(0, 600)); }
  return all.filter((x) => re.test(x.app_name ?? x.owner ?? "") && (x.width ?? x.bounds?.width ?? 0) > 80 && (x.height ?? x.bounds?.height ?? 0) > 80)[0]; };
const look = async (w, tag) => { const r = await call("get_window_state", { pid: w.pid, window_id: w.window_id }); const tree = r.s.tree_markdown ?? r.text; writeFileSync(`${out}/${tag}.txt`, tree); return { tree, snap: r.s.snapshot_id, ms: r.ms, n: r.s.element_count, err: r.err && r.text.slice(0, 300) }; };
const token = (v, re) => { const m = v.tree.split("\n").find((l) => /\[\d+\]/.test(l) && re.test(l)); return m ? `${v.snap}:${/\[(\d+)\]/.exec(m)[1]}` : undefined; };
/** one step, with what must stay as it was */
async function step(name, w, find, tool, extra, ok) {
  const v = await look(w, name.replace(/\W+/g, "-") + "-before"); const t = token(v, find);
  if (!t) { rows.push({ name, result: "NOT FOUND", look: v.ms, n: v.n, err: v.err }); return false; }
  const p0 = pointer(), f0 = front();
  const r = await call(tool, { pid: w.pid, window_id: w.window_id, element_token: t, delivery_mode: "background", ...extra });
  await wait(400); const p1 = pointer(), f1 = front(); const after = await look(w, name.replace(/\W+/g, "-") + "-after");
  rows.push({ name, result: ok === undefined ? (r.err ? "REFUSED" : "sent") : ok(after.tree) ? "WORKED" : "NO EFFECT", said: (r.s.effect ?? r.s.outcome ?? r.s.status ?? "") + "", ms: r.ms, look: v.ms, n: v.n, pointer: p0 === p1 ? "still" : `MOVED ${p0} > ${p1}`, front: f0 === f1 ? "same" : `CHANGED ${f0} > ${f1}`, text: r.text.replace(/\s+/g, " ").slice(0, r.err ? 300 : 110) });
  return true;
}
const start = async (app) => { if (mac) sh(`open -g -a "${app}"`); else spawn(app, [], { stdio: "ignore", detached: true }).unref(); await wait(mac ? 5000 : 4000); };
if (mac) console.log("may read windows:", JSON.stringify((await call("check_permissions", {})).s).slice(0, 400));
const calc = mac ? "Calculator" : "gnome-calculator", edit = mac ? "TextEdit" : "mousepad";
await start(calc);
if (mac) { writeFileSync(`${out}/note.txt`, "start"); sh(`open -g -a TextEdit ${out}/note.txt`); await wait(4000); } else await start(edit);
// something else in front, covering both
if (mac) { sh("open -a Finder ~"); await wait(2500); } else { spawn("xterm", ["-geometry", "200x60+0+0", "-T", "Front"], { stdio: "ignore", detached: true }).unref(); await wait(2500); }
console.log("in front:", front(), "| pointer:", pointer());
const c = await win(mac ? /^Calculator$/ : /calculator/i);
if (!c) rows.push({ name: "calculator", result: "NO WINDOW" });
else {
  const num = (n) => mac ? new RegExp(`button.*"?\\b(${n}|${{ 7: "seven", 6: "six" }[n]})\\b`, "i") : new RegExp(`button "${n} ${n}"`);
  await step("calc 7", c, num(7), "click", {});
  await step("calc times", c, mac ? /button.*(multiply|×)/i : /button "(× ×|. multiply|multiply[^"]*|\* \*)|description "Multiply/i, "click", {});
  await step("calc 6", c, num(6), "click", {});
  await step("calc equals", c, mac ? /button.*(equals|"=")/i : /button "(= =|=[^"]*)"|description "Calculate Result/i, "click", {}, (t) => /["\s]\W*42\b/.test(t.replace(/@\([^)]*\) \S+/g, "")));
}
const e = await win(mac ? /^TextEdit$/ : /mousepad/i);
if (!e) rows.push({ name: "editor", result: "NO WINDOW" });
else {
  const box = mac ? /text ?(area|box|field)|AXTextArea/i : /\] text(?: box)? "/;
  await step("edit type", e, box, "type_text", { text: "Hello from behind" }, (t) => /Hello from behind/.test(t));
  await step("edit set", e, box, "set_value", { value: "All of it new" }, (t) => /All of it new/.test(t));
  // a number from an older look must not land on something else
  const t = token(await look(e, "old-1"), box); await step("edit change", e, box, "set_value", { value: "Changed since" }, (x) => /Changed since/.test(x));
  if (t) { const r = await call("set_value", { pid: e.pid, window_id: e.window_id, element_token: t, value: "From an old look", delivery_mode: "background" }); const now = await look(e, "old-2"); rows.push({ name: "old number", result: r.err ? "REFUSED" : "accepted", landed: /From an old look/.test(now.tree), text: r.text.replace(/\s+/g, " ").slice(0, 200) }); }
}
for (const name of mac ? ["Stickies", "Chess", "System Settings", "Dictionary", "Reminders"] : []) {
  await start(name); sh("open -a Finder ~"); await wait(1500);
  const w = await win(new RegExp(`^${name}$`)); if (!w) { rows.push({ name, result: "NO WINDOW" }); continue; }
  const v = await look(w, name.replace(/\W+/g, "-")); const lines = v.tree.split("\n").filter((l) => /\[\d+\]/.test(l));
  rows.push({ name: `read ${name}`, result: v.err ? "FAILED" : "read", look: v.ms, n: v.n, pressable: lines.filter((l) => /press|click|AXPress/i.test(l)).length, front: front(), err: v.err });
}
for (const r of rows) console.log(JSON.stringify(r));
writeFileSync(`${out}/rows.json`, JSON.stringify(rows, null, 1));
await Promise.race([d.shutdown(), wait(3000)]); process.exit(0);
