// Somebody else's private chat, asked for by its id: every read action must answer a member, an admin and a guest exactly as for an id that never existed. And no list they can open tells them the id.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { modelled, ok } from "./support/model-space.ts";
import { as, join } from "./support/people.ts";
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const SECRET = "zebrasecret";
test("a private chat does not exist for anybody else, whatever read action is asked", { timeout: 900_000 }, () =>
  modelled(async (d, owner, lead, v) => {
    const boss = as(d, owner.token);
    const people: Array<[string, Any]> = [];
    for (const [role, n] of [["Member", "adam"], ["Admin", "mia"], ["Guest", "gus"]] as const) { const p = await join(d, boss, role as "Member", n, n); people.push([role.toLowerCase(), as(d, p.token)]); }
    const pump = async (n: number) => { for (let i = 0; i < n; i++) { await (d as Any).hooks?.pump?.(); await new Promise((r) => setTimeout(r, 100)); } };
    v.script.shift = (() => { const b = JSON.parse(v.requests.at(-1)!); return { text: b.tools?.length ? `${SECRET} answer` : "{}", usage: { prompt_tokens: 5000, completion_tokens: 100 } }; }) as Any;
    const priv = ((await ok(d, owner.token, "chat.start", { kind: "chat", agentIds: [lead] })) as Any).thread.threadId as string;
    await ok(d, owner.token, "threads.update", { threadId: priv, title: `${SECRET} title` });
    const turns = async () => ((await boss("engine.turns.list", { threadId: priv })).data?.turns ?? []) as Any[];
    for (const body of ["one", "two"]) {
      await ok(d, owner.token, "chat.post", { threadId: priv, body: `${SECRET} ${body}`, mentions: [{ kind: "agent", id: lead }] });
      for (let i = 0; i < 100; i++) { await pump(1); const t = await turns(); if (t.length && !t.some((x) => ["queued", "running"].includes(x.state))) break; }
    }
    await pump(20);
    const ts = await turns(); const msgs = ((await boss("chat.messages.list", { threadId: priv })).data?.messages ?? []) as Any[];
    const turnId = ts[0]?.turnId as string, messageId = (msgs[0]?.id ?? msgs[0]?.messageId) as string;
    console.log("IDS", JSON.stringify({ priv, turnId, messageId, states: ts.map((t) => t.state), n: msgs.length }));
    assert.ok(priv && turnId && messageId);
    const flip = (id: string) => id.slice(0, -8) + (id.slice(-8) === "0".repeat(8) ? "1" : "0").repeat(8);
    const real = { thread: priv, turn: turnId, message: messageId }, none = { thread: flip(priv), turn: flip(turnId), message: flip(messageId) };
    const kindOf = (k: string, val: unknown, pat = ""): keyof typeof real | null => {
      const s = typeof val === "string" ? val : "";
      if (/thread/i.test(k) || s.startsWith("thr_") || pat.includes("thr_") || /^(chatId|chatIds)$/.test(k)) return "thread";
      if (/turnId/i.test(k) || s.startsWith("trn_") || s.startsWith("turn_") || pat.includes("trn_")) return "turn";
      if (/messageId|msgId/i.test(k) || s.startsWith("msg_") || pat.includes("msg_")) return "message";
      return null;
    };
    const fill = (val: Any, k: string, ids: typeof real): Any => {
      if (Array.isArray(val)) return val.map((x) => fill(x, k, ids));
      if (val && typeof val === "object") return Object.fromEntries(Object.entries(val).map(([a, b]) => [a, fill(b, a, ids)]));
      if (typeof val === "string") { const x = kindOf(k, val); if (x) return ids[x]; if (/^agt_/.test(val)) return lead; }
      return val;
    };
    const caps = JSON.parse(fs.readFileSync(new URL("../generated/registry.json", import.meta.url), "utf8")).capabilities as Any[];
    const reads = caps.filter((c) => c.effects === "read");
    const inputs = (c: Any, ids: typeof real): Any[] => {
      const base = c.examples?.[0]?.input ?? {}; const full = { ...base };
      const props = c.input?.properties ?? {};
      for (const [k, s] of Object.entries(props) as Array<[string, Any]>) { const x = kindOf(k, null, `${s.pattern ?? ""}${s.items?.pattern ?? ""}`); if (x && !(k in full) && (s.type === "string" || s.type === "array")) full[k] = s.type === "array" ? [ids[x]] : ids[x]; }
      const req: Any = Object.fromEntries(Object.entries(full).filter(([k]) => (c.input?.required ?? []).includes(k) || kindOf(k, full[k])));
      const all = [fill(req, "", ids), fill(full, "", ids)];
      return JSON.stringify(all[0]) === JSON.stringify(all[1]) ? [all[0]] : all;
    };
    const clean = (r: Any, ids: typeof real) => { let s = JSON.stringify([r.status, r.data, r.error ?? r.body?.error ?? null]); for (const [k, id] of Object.entries(ids)) s = s.replaceAll(id, `<${k}>`); return s.replace(/"traceId":"[^"]*"/g, "").replace(/\b17\d{11}\b/g, "<t>"); };
    const own = new Set([priv, ...ts.map((t) => t.turnId), ...msgs.map((m) => m.id ?? m.messageId)].filter(Boolean));
    let asked = 0, answeredOwner = 0; const wrong: string[] = [], unproven: string[] = [], slowed: string[] = [];
    for (const c of reads) {
      const takes = inputs(c, real).some((i) => [...own].some((id) => JSON.stringify(i).includes(id)));
      if (takes) {
        asked++;
        const mine = []; for (const i of inputs(c, real)) mine.push((await boss(c.name, i).catch((e: Any) => ({ status: 0, data: String(e) }))).status);
        if (mine.includes(200)) answeredOwner++; else unproven.push(`${c.name}:${mine}`);
        const a = inputs(c, real), b = inputs(c, none);
        for (const [who, call] of people) for (let n = 0; n < a.length; n++) {
          const x = await call(c.name, a[n]).catch((e: Any) => ({ status: 0, data: String(e) })), y = await call(c.name, b[n]).catch((e: Any) => ({ status: 0, data: String(e) }));
          if (x.status === 429 || y.status === 429) { slowed.push(`${who} ${c.name}`); continue; }
          const cx = clean(x, real), cy = clean(y, none);
          if (cx.includes(SECRET)) wrong.push(`WORDS ${who} ${c.name} ${JSON.stringify(a[n]).slice(0, 160)} -> ${cx.slice(0, 400)}`);
          else if (cx !== cy) wrong.push(`DIFFERS ${who} ${c.name} ${JSON.stringify(a[n]).slice(0, 160)}\n     real ${cx.slice(0, 400)}\n     none ${cy.slice(0, 300)}`);
        }
      } else {
        // a list a colleague can open: does it hand out the id, or the words?
        for (const [who, call] of people) for (const i of [{}, c.examples?.[0]?.input ?? {}]) {
          const r = await call(c.name, i).catch(() => ({ status: 0, data: null }));
          if (r.status === 429) slowed.push(`${who} ${c.name}`);
          const s = JSON.stringify(r.data ?? null);
          const id = [...own].find((o) => s.includes(o as string));
          if (id || s.includes(SECRET)) wrong.push(`HANDS OUT ${id ?? "words"} ${who} ${c.name} ${JSON.stringify(i).slice(0, 100)} -> ${s.slice(Math.max(0, s.indexOf((id as string) ?? SECRET) - 200), s.indexOf((id as string) ?? SECRET) + 120)}`);
        }
      }
    }
    console.log("READS", reads.length, "TAKE AN ID", asked, "OWNER GOT AN ANSWER", answeredOwner);
    console.log("OWNER GOT NONE", unproven.join(" "));
    console.log("SLOWED", [...new Set(slowed)].join(", "));
    for (const w of wrong) console.log("WRONG", w);
    assert.ok(answeredOwner >= 60, `the owner got an answer from only ${answeredOwner} of ${asked}, so this proves too little`);
    assert.deepEqual(slowed, [], "none was turned away for asking too fast");
    assert.deepEqual(wrong, []);
  }));
