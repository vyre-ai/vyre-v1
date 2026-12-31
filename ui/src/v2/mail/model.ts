// The Mail surface's logic and markup, with no browser in it: state in, a string of markup out, and one function for each press.
// `mount` (index.ts) draws the string, and turns clicks and typing into calls here. Tests drive this file directly.
// Every value that came from data goes through esc() (surface rule 6). The only markup built from a message is the sandboxed frame's srcdoc, and that is escaped as an attribute.
import { newKey } from "../forum/outbox.ts";
import { castName } from '../cast.ts';
import { safeHref, stripBidi } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import type { SurfaceAction, SurfaceData, SurfaceTarget } from "../surface.ts";
import type { Answered, DayAsk, DayEvent, DayOverview, Draft, Found, FoundLetter, Letter, MailOverview, Msg, Need, Person, SendResult, TextsOverview } from "./queries.ts";

import { UNDO_MS, VIEWS, asView, cap, linksOf, mailFrameDoc, newCmp, MAIL_FRAME_CSP, MAIL_FRAME_CSP_PICTURES } from "./parts.ts";
import type { Cmp, Host, Sent, State, ViewName } from "./parts.ts";
import { createViews } from "./views.ts";
import { keptMail } from "./kept.ts";
import { DID_NOT_SEND, NO_MAILBOX, addresses, newMailInput, notReady, sameMail } from "./new-mail.ts";

export { MAIL_FRAME_CSP, MAIL_FRAME_CSP_PICTURES, UNDO_MS, VIEWS, asView, linksOf, mailFrameDoc };
export type { Host, State, ViewName };


export interface Model {
  /** The subject of a letter in any of the lists, for the window's path. */
  subjectOf(id: string): string;
  /** Read the letter or conversation an address names, above the list; false when the address names neither. */
  openOne(id: string): boolean;
  state: State;
  ready: Promise<void>;
  html(): string;
  press(a: string, d: Record<string, string>): Promise<void>;
  type(field: "draft" | "cdraft" | "cto" | "csubj", id: string, value: string): void;
  say(text: string): boolean;
  hint(): string;
  setView(v: string | undefined): void;
  setTheme(t: "light" | "dark"): void;
  settle(): Promise<void>;
  /** what waits for the person, from all three screens */
  waiting(): { mail: number; texts: number; day: number; total: number };
}

export function createModel(host: Host, init: { view?: string; start?: string[] | undefined; theme?: "light" | "dark"; id?: string | undefined }): Model {
  const now = host.now;
  const later = host.later;
  const t = init.start ?? [];
  const has = (k: string): boolean => t.includes(k);
  const hostView = asView(init.view);
  let theme: "light" | "dark" = init.theme === "dark" ? "dark" : "light";
  let mail: MailOverview | null = null, texts: TextsOverview | null = null, day: DayOverview | null = null;
  const pending = new Set<Promise<unknown>>();
  const track = <T,>(p: Promise<T>): Promise<T> => { pending.add(p); const done = (): void => { pending.delete(p); }; p.then(done, done); return p; };

  const s: State = {
    view: hostView, hostView, f: null, tf: null, open: null, aopen: null, sent: {}, drafts: {}, edit: {}, note: {}, heart: {}, chan: {}, more: false, tmore: false, filed: false, tfiled: false,
    rules: false, ropen: null, tnum: "0142", tnumOpen: false, cmp: newCmp(), tossed: null, dadd: null, undone: {}, person: null, lopen: null, one: null, olderFailed: false, letters: {}, images: {}, plain: {}, reveal: null, noscroll: false, error: null,
  };
  const changed = (): void => { host.changed(); };
  const kept = keptMail();
  s.cmp.draft = kept.hand();
  const draftedAs = (id: string): string | undefined => allNeeds().find((x) => x.id === id)?.draft;
  const keepReply = (id: string): void => kept.keepReply(id, s.drafts[id], draftedAs(id));
  /** The last thing the shell threw from a callback; a surface does not stop for the shell's mistakes, and a test can read it. */
  let shellError = "";
  /** An effect whose failure only means the screen keeps what it already shows. */
  const tryAct = async (a: string, input: unknown): Promise<boolean> => { try { await host.data.act(a, input); return true; } catch { return false; } };
  const act = (a: SurfaceAction): void => { try { host.onAction(a); } catch (e) { shellError = e instanceof Error ? e.message : String(e); } };
  const open = (x: SurfaceTarget): void => { try { host.onOpen(x); } catch (e) { shellError = e instanceof Error ? e.message : String(e); } };
  const pin = (id: string, kind: Sent["kind"], to?: string): void => { s.sent[id] = { kind, at: now(), pin: true, gone: true, ...(to ? { to } : {}) }; };

  const needs = (): Need[] => (mail ? mail.needs : []);
  const tneeds = (): Need[] => (texts ? texts.needs : []);
  const allNeeds = (): Need[] => needs().concat(tneeds());
  const live = (x: Sent | undefined): boolean => !!x && !!x.undoable && (!!x.pin || (x.holdUntil !== undefined ? now() < x.holdUntil : now() - x.at < UNDO_MS));
  const nPending = (): Need[] => needs().filter((n) => !s.sent[n.id]);
  const waiting = (): { mail: number; texts: number; day: number; total: number } => {
    const m = nPending().length, tx = tneeds().filter((n) => !s.sent[n.id]).length, d = day && day.ask && !s.sent[day.ask.id] ? 1 : 0;
    return { mail: m, texts: tx, day: d, total: m + tx + d };
  };
  let lastWait = "";
  const tell = (): void => { const w = waiting(), k = JSON.stringify(w); if (k !== lastWait) { lastWait = k; act({ type: "waiting", ...w }); } };

  const applyStart = (): void => {
    const o = t.find((x) => /^open=\d$/.test(x));
    if (o) s.open = "n" + o.split("=")[1];
    if (has("sent")) { s.open = null; pin("n1", "sent"); const n = needs().find((x) => x.id === "n1"); if (s.sent["n1"]) { s.sent["n1"].undoable = true; if (n) s.sent["n1"].to = n.who; } }
    if (has("answered")) s.aopen = "a1";
    if (has("kept")) { s.aopen = "a1"; s.heart["a1"] = { s: "kept" }; }
    if (has("filed")) s.filed = true;
    if (has("rules")) { s.rules = true; s.ropen = "refunds"; }
    if (has("stuck")) s.open = "n4";
    if (has("texts")) s.view = "texts";
    if (has("thread")) { s.view = "texts"; s.open = "t1"; }
    if (has("heldtext")) { s.view = "texts"; s.open = "t2"; }
    if (has("day")) s.view = "day";
    if (has("moved")) { s.view = "day"; pin("d1", "moved"); if (s.sent["d1"]) s.sent["d1"].undoable = true; }
    if (has("wait")) s.view = "wait";
  };
  const applyLate = async (): Promise<void> => {
    if (has("person")) s.person = (await host.data.get("person.get", { id: "dana-kim" })) as Person | null;
    if (has("new")) { s.cmp.mode = "write"; s.cmp.text = `tell ${castName("dana")} at Tidewater the proposal is coming Friday`; s.cmp.draft = (await host.data.get("mail.compose", { text: s.cmp.text, channel: "mail" })) as Draft; }
    if (has("find")) { s.cmp.mode = "find"; s.cmp.text = "the contract Tidewater sent last week"; s.cmp.found = (await host.data.get("mail.find", { q: s.cmp.text, channel: "mail" })) as Found[]; }
  };

  const load = async (): Promise<void> => {
    try {
      [mail, texts, day] = (await Promise.all([host.data.get("mail.overview"), host.data.get("texts.overview"), host.data.get("day.overview", { now: now() })])) as [MailOverview, TextsOverview, DayOverview];
      for (const n of allNeeds()) if (!s.drafts[n.id]) s.drafts[n.id] = kept.reply(n.id) ?? n.draft;
      if (texts) s.tnum = texts.number;
      s.error = null;
      applyStart();
      await applyLate();
    } catch {
      s.error = "Mail could not be loaded. Nothing was changed.";
    }
    if (s.open || s.aopen) s.reveal = s.open ? ".nr.open" : ".ar.open";
    tell();
    changed();
  };
  /** A press on a search result opens Mail on one letter (its id), shown above the list. */
  /** An address that names one letter or one conversation, which may have no row in the list. */
  const named = (id: string): boolean => id.startsWith("eml_") || id.startsWith("cnv_");
  const loadOne = async (id: string): Promise<void> => {
    s.one = "loading";
    try {
      s.one = ((await host.data.get(id.startsWith("cnv_") ? "mail.conversation" : "mail.one", { id })) as FoundLetter | null) ?? "failed";
    } catch {
      s.one = "failed";
    }
    changed();
  };
  const ready = init.id && named(init.id) ? Promise.all([load(), loadOne(init.id)]).then(() => {}) : load();

  const html = (): string => createViews({ s, mail, texts, day, theme, now, agent: mail?.agent ?? texts?.agent ?? null }).html();

  /* ---- sending ---- */
  const arm = (id?: string): void => { const h = id ? s.sent[id]?.holdUntil : undefined; later(changed, h !== undefined ? Math.max(0, h - now()) + 100 : UNDO_MS + 100); };
  /** The server's time on this computer's clock: a clock that runs ahead must not take the whole Undo wait away. */
  const waitsUntil = (server: number): number => Math.max(server, now() + UNDO_MS);
  const resolve = (id: string, r: SendResult, ch?: "mail" | "text", to?: string): void => {
    const prev = s.sent[id];
    const kind: Sent["kind"] = r.status === "held" ? "held" : r.status === "suppressed" ? "suppressed" : "sent";
    s.sent[id] = { kind, at: prev?.at ?? now(), ...(prev?.pin ? { pin: true } : {}), ...(to ? { to } : prev?.to ? { to: prev.to } : {}), ...(ch ? { ch } : {}), ...(r.note ? { note: r.note } : {}), ...(r.taskId ? { taskId: r.taskId } : {}), ...(r.messageId ? { messageId: r.messageId } : {}), ...(r.holdUntil !== undefined ? { holdUntil: waitsUntil(r.holdUntil) } : {}), ...(r.status === "sent" ? { gone: true } : {}), undoable: kind === "sent" && (r.undoable === true || r.holdUntil !== undefined) };
  };
  /** The server would not drop a held send: the line stays, because it can still be approved and go out. */
  const stillHeld = (id: string, held: Sent): void => { s.sent[id] = { ...held, note: "It could not be dropped, so it still waits for approval." }; s.open = null; };
  const fail = (id: string, note?: string): void => { s.sent[id] = { kind: "failed", at: now(), ...(note ? { note } : {}) }; };
  const said = (e: unknown): string | undefined => { const w = (e as { sentence?: unknown }).sentence; return typeof w === "string" ? w : undefined; };
  // one key for each press of Send; only a try again after a failure, with the same words, reuses it
  const keys: Record<string, { words: string; key: string }> = {};
  const keyFor = (id: string, words: string): string => { const k = keys[id]; if (k && k.words === words) return k.key; const key = newKey(); keys[id] = { words, key }; return key; };

  /** Read this row again: the draft as it is stored now, with its new mark. Words the person typed themselves stay. */
  const reread = async (id: string): Promise<void> => {
    const was = allNeeds().find((x) => x.id === id); if (!was || !mail || was.chan) return;
    const fresh = ((await host.data.get("mail.overview")) as MailOverview).needs.find((x) => x.id === id); if (!fresh) return;
    const typed = s.drafts[id] !== was.draft;
    mail.needs = mail.needs.map((x) => (x.id === id ? fresh : x));
    if (!typed) s.drafts[id] = fresh.draft;
  };

  /** A message that waits to leave is "Sending" until the server says the provider took it. */
  const watch = (id: string): void => {
    const st = s.sent[id];
    if (!st || st.kind !== "sent" || st.gone || !st.messageId) return;
    const messageId = st.messageId, wait = st.holdUntil !== undefined ? Math.max(0, st.holdUntil - now()) + 1500 : UNDO_MS + 1500;
    later(() => void track((async () => {
      if (s.sent[id] !== st) return;
      let status = "";
      try { status = ((await host.data.get("mail.state", { messageId })) as { status: string }).status; } catch { status = ""; }
      if (s.sent[id] !== st) return;
      if (status === "failed" || status === "bounced") s.sent[id] = { kind: "failed", at: st.at };
      else if (status && status !== "queued" && status !== "draft" && status !== "cancelled") st.gone = true;
      else if (now() - st.at < 300_000) watch(id);
      changed();
    })()), wait);
  };

  /** A mail written by hand. Anything that stops it leaves the card and its words where they were, with the reason. */
  const sendHand = async (d: Draft): Promise<void> => {
    const stop = (why: string): void => { delete s.sent["c1"]; s.cmp.note = why; changed(); };
    const why = notReady(d);
    if (why) return stop(why);
    s.sent["c1"] = { kind: "sending", at: now() }; s.cmp.note = ""; changed();
    try {
      const box = (await host.data.get("mail.mine", {})) as { mailboxId: string } | null;
      if (!box) return stop(NO_MAILBOX);
      const input = newMailInput(d, box.mailboxId, keyFor("c1", sameMail(d)));
      const r = (await host.data.act("mail.send", input)) as SendResult;
      delete keys["c1"]; d.to = addresses(d.addr).join(", "); resolve("c1", r); if (r.status !== "suppressed") kept.dropHand(); act({ type: "send", ...input });
    } catch (e) { return stop(said(e) ?? DID_NOT_SEND); }
    arm("c1"); watch("c1"); changed(); tell();
  };

  const doSend = async (id: string): Promise<void> => {
    if (s.sent[id]?.kind === "sending") return;
    if (id === "c1") {
      const d = s.cmp.draft; if (!d) return;
      if (d.hand) return sendHand(d);
      s.sent["c1"] = { kind: "sending", at: now() }; changed();
      const input = { id: "c1", to: d.to, body: d.body, channel: d.text ? "text" as const : "mail" as const, key: keyFor("c1", d.body), ...(d.text ? { address: d.addr } : { address: d.addr, subject: d.subj }) };
      try { resolve("c1", (await host.data.act(d.text ? "text.send" : "mail.send", input)) as SendResult); delete keys["c1"]; act({ type: "send", ...input, ...(d.text ? { number: d.addr } : {}) }); } catch (e) { fail("c1", said(e)); }
      arm("c1"); watch("c1"); changed(); tell(); return;
    }
    const n = allNeeds().find((x) => x.id === id); if (!n) return;
    const ch: "mail" | "text" = n.chan ? (s.chan[id] ?? n.chan) : "mail";
    s.sent[id] = { kind: "sending", at: now() }; s.open = null; changed();
    const input = { id, to: n.who, subject: n.subj, body: s.drafts[id] ?? "", channel: ch, key: keyFor(id, s.drafts[id] ?? ""), ...(n.send ? { send: n.send } : {}), ...(ch === "text" && texts ? { from: texts.numbers.find((x) => x.id === s.tnum)?.number ?? "" } : {}) };
    try {
      const r = (await host.data.act(ch === "text" ? "text.send" : "mail.send", input)) as SendResult;
      delete keys[id]; resolve(id, r, ch); delete s.note[id]; if (r.status !== "suppressed") kept.dropReply(id); act({ type: "send", ...input });
    } catch (e) {
      if ((e as { reason?: unknown }).reason !== "draft_changed") fail(id, said(e));
      else {
        // nothing went out: show the draft as it is now, to be read before it is sent
        delete s.sent[id]; delete keys[id]; s.open = id;
        await reread(id);
        s.note[id] = said(e) ?? "This draft changed since you read it. Nothing was sent.";
      }
    }
    arm(id); watch(id); tell(); changed();
  };

  /** The composer is emptied for another screen. A mail written by hand stays, an agent's card goes. */
  const clearCmp = (): void => {
    const st = s.sent["c1"], sending = st?.kind === "sending";
    const hand = !sending ? kept.hand() : s.cmp.draft?.hand ? s.cmp.draft : null;
    if (hand && !sending) delete s.sent["c1"];
    s.cmp = hand ? { ...newCmp(), draft: hand } : newCmp(); s.dadd = null;
  };

  const press = async (a: string, d: Record<string, string>): Promise<void> => {
    const id = d["id"] ?? "", k = d["k"] ?? "";
    const dayId = day?.ask?.id ?? "d1";
    switch (a) {
      case "reload": s.error = null; changed(); await load(); return;
      case "filter": { const key = s.view === "texts" ? "tf" : "f"; s[key] = s[key] === k ? null : k; break; }
      case "clear": s.f = null; s.tf = null; break;
      case "rules": s.rules = !s.rules; break;
      case "topen": s.open = s.open === id ? null : id; if (s.open) s.reveal = ".nr.open"; break;
      case "lopen": {
        s.lopen = s.lopen === id ? null : id;
        if (!s.lopen) break;
        s.reveal = ".lt.open";
        if (Array.isArray(s.letters[id])) break;
        s.letters[id] = "loading"; changed();
        try {
          const got = (await host.data.get("mail.letters", { id })) as Msg[] | null;
          if (!got) throw new Error("not read");
          s.letters[id] = got;
          const x = mail?.letters?.find((l) => l.id === id);
          if (x?.unread) { await host.data.act("mail.read", { id }); x.unread = false; }
        } catch {
          // the row stays, not read, and says so; a second press tries again
          if (!Array.isArray(s.letters[id])) s.letters[id] = "failed";
        }
        break;
      }
      case "older": {
        if (!mail?.older) break;
        s.olderFailed = false;
        try {
          const more = (await host.data.get("mail.older", { cursor: mail.older })) as { letters: Letter[]; older?: string } | null;
          if (!more) throw new Error("not read");
          const have = new Set([...mail.needs, ...(mail.letters ?? [])].map((x) => x.id));
          mail.letters = [...(mail.letters ?? []), ...more.letters.filter((x) => !have.has(x.id))];
          if (more.older) mail.older = more.older; else delete mail.older;
        } catch {
          // the press stays where it was, to be pressed again
          s.olderFailed = true;
        }
        break;
      }
      case "aopen": s.aopen = s.aopen === id ? null : id; if (s.aopen) s.reveal = ".ar.open"; break;
      case "more": if (s.view === "texts") s.tmore = true; else s.more = true; break;
      case "filed": if (s.view === "texts") s.tfiled = !s.tfiled; else s.filed = !s.filed; break;
      case "edit": s.edit[id] = !s.edit[id]; break;
      case "send": await doSend(id); return;
      case "retry": delete s.sent[id]; s.open = id; break;
      case "undo": {
        const st = s.sent[id]; if (!st) break;
        if (st.kind === "held" && st.taskId && !(await tryAct("mail.withdraw", { id, taskId: st.taskId }))) { stillHeld(id, st); tell(); break; }
        delete s.sent[id]; if (id === "c1") s.cmp.edit = false; else if (id !== dayId) s.open = id;
        const again = (): void => { if (id === "c1") kept.keepHand(s.cmp.draft); else keepReply(id); };
        if (st.kind === "held" && st.taskId) { again(); act({ type: "undo", id }); tell(); break; }
        try { await host.data.act("mail.undo", { id, ...(st.messageId ? { messageId: st.messageId } : {}) }); delete keys[id]; again(); act({ type: "undo", id }); await reread(id); }
        catch (e) {
          // the product said no, in plain words ("It has already gone out"): the line comes back, with those words, and no Undo
          const why = (e as { sentence?: unknown }).sentence;
          s.sent[id] = { ...st, undoable: false, note: typeof why === "string" ? why : "It could not be undone." }; s.open = null;
        }
        tell(); break;
      }
      case "resend": {
        const n = needs().find((x) => x.id === id); if (!n || !n.stuck) break;
        const input = { id, to: n.stuck.found, subject: "Re: " + n.subj.replace(/^Re: /, ""), body: "", channel: "mail" as const, address: n.stuck.found, resend: true, key: id + ":resend", ...(n.send ? { send: n.send } : {}) };
        s.sent[id] = { kind: "sending", at: now() }; s.open = null; changed();
        try { resolve(id, (await host.data.act("mail.send", input)) as SendResult, "mail", n.stuck.found); act({ type: "send", ...input }); } catch { fail(id); }
        arm(); tell(); break;
      }
      case "leave": {
        const held = s.sent[id], n = allNeeds().find((x) => x.id === id);
        if (held?.kind === "held" && held.taskId) { if (!(await tryAct("mail.withdraw", { id, taskId: held.taskId }))) { stillHeld(id, held); tell(); break; } }
        else if (!n?.held && !(await tryAct("mail.discard", { id, ...(n?.send ? { send: n.send } : {}) }))) { s.note[id] = "It could not be left. The draft is still there."; s.open = id; changed(); break; }
        s.sent[id] = { kind: "left", at: now() }; s.open = null; kept.dropReply(id);
        act({ type: "undo", id, leave: true }); tell(); break;
      }
      case "heart": s.heart[id] = { s: "kept" }; changed(); try { await host.data.act("mail.heart", { id, on: true }); } catch { delete s.heart[id]; } act({ type: "heart", id, on: true }); break;
      case "unheart": delete s.heart[id]; await tryAct("mail.heart", { id, on: false }); act({ type: "heart", id, on: false, undo: true }); break;
      case "nolike": s.heart[id] = { s: "ask" }; break;
      case "ro": s.ropen = s.ropen === k ? null : k; break;
      case "rv": {
        if (!mail) break;
        const r = mail.rules;
        if (k === "topics") { const l = r.topics.value, i = l.indexOf(d["v"] ?? ""); if (i >= 0) l.splice(i, 1); else l.push(d["v"] ?? ""); changed(); await host.data.act("mail.rule", { key: "topics", value: l.slice() }); act({ type: "rule", key: "topics", value: l.slice() }); break; }
        const key = k as "contracts" | "refunds" | "name" | "attach" | "news";
        r[key].value = d["v"] ?? ""; s.ropen = null; changed(); await host.data.act("mail.rule", { key, value: d["v"] }); act({ type: "rule", key, value: d["v"] }); break;
      }
      case "fopen": s.cmp.fopen = s.cmp.fopen === id ? null : id; break;
      // an empty card for a mail written by hand. One already being written stays as it is
      case "new": if (!s.cmp.draft?.hand || s.sent["c1"]) { if (s.sent["c1"]?.kind === "sending") break; s.cmp = { ...newCmp(), draft: kept.hand() ?? { to: "", addr: "", subj: "", body: "", text: false, hand: true } }; delete s.sent["c1"]; } s.reveal = ".card.dc"; break;
      case "cdismiss": {
        // on Today the card shown is the time that was found, so a mail being written behind it stays
        const d0 = s.view === "day" ? null : s.cmp.draft;
        if (d0?.hand && (d0.addr || d0.subj || d0.body)) { s.tossed = d0; kept.dropHand(); }
        if (s.view !== "day") s.cmp.draft = null;
        s.cmp.text = ""; s.dadd = null; break;
      }
      case "cback": if (s.tossed && !s.cmp.draft) { s.cmp = { ...newCmp(), draft: s.tossed }; s.tossed = null; delete s.sent["c1"]; kept.keepHand(s.cmp.draft); s.reveal = ".card.dc"; } break;
      case "cedit": s.cmp.edit = !s.cmp.edit; break;
      case "person": { const p = (await host.data.get("person.get", { id })) as Person | null; s.person = p; s.reveal = ".pc"; break; }
      case "pclose": s.person = null; break;
      case "popen": open({ kind: "person", id }); return;
      case "view": if (s.view !== k) { s.view = asView(k); s.hostView = s.view; act({ type: "view", view: k }); s.open = null; s.aopen = null; s.noscroll = true; clearCmp(); } break;
      case "chan": { const n = tneeds().find((x) => x.id === id); if (n) s.chan[id] = (s.chan[id] ?? n.chan) === "text" ? "mail" : "text"; break; }
      case "tnum": s.tnumOpen = !s.tnumOpen; break;
      case "tnumv": s.tnum = d["v"] ?? s.tnum; s.tnumOpen = false; changed(); await host.data.act("mail.rule", { key: "number", value: d["v"] }); act({ type: "rule", key: "number", value: d["v"] }); break;
      case "dyes": case "dkeep": {
        const ask = day?.ask; if (!ask) break;
        const what = a === "dyes" ? "move" : "keep";
        s.sent[ask.id] = { kind: "sending", at: now() }; changed();
        try {
          const r = (await host.data.act("day.answer", { what, id: ask.id, to: ask.who, ...(what === "move" ? { when: ask.when } : {}) })) as SendResult;
          resolve(ask.id, r); const st = s.sent[ask.id]!; if (st.kind === "sent") st.kind = what === "move" ? "moved" : "kept";
          act({ type: "send", id: ask.id, what, to: ask.who, ...(what === "move" ? { when: ask.when } : {}) });
        } catch { fail(ask.id); }
        arm(); tell(); break;
      }
      case "dundo": { s.undone[id] = true; changed(); try { await host.data.act("day.undo", { id }); } catch { s.undone[id] = false; } act({ type: "undo", id }); break; }
      case "dadd": {
        const a0 = s.dadd; if (!a0) break;
        const ev: DayEvent = { id: "e9", time: a0.time, min: a0.min, txt: a0.txt, note: "Added by " + (mail?.agent?.name ?? "your agent") + "." };
        a0.done = ev; changed();
        try { await host.data.act("day.add", { id: "e9", time: a0.time, title: a0.txt }); act({ type: "send", id: "e9", what: "event", time: a0.time, title: a0.txt }); } catch { delete a0.done; }
        break;
      }
      case "dundo2": s.dadd = null; s.cmp.text = ""; await tryAct("day.undo", { id: "e9" }); act({ type: "undo", id: "e9" }); break;
      case "images": {
        const r = (await host.data.get("mail.images", { id: d["m"] ?? "" })) as { html: string } | null;
        if (r) s.images[id] = r.html; break;
      }
      case "plain": s.plain[id] = !s.plain[id]; break;
      case "link": { const url = d["url"] ?? ""; if (safeHref(url) && /^https?:\/\//i.test(url)) open({ kind: "link", id: url }); return; }
      case "project": open({ kind: "project", id: "calls" }); return;
      case "agent": { const ag = mail?.agent ?? texts?.agent; if (ag) open({ kind: "agent", id: ag.id }); return; }
      case "ledger": case "why": open({ kind: "ledger", id: "all" }); return;
      default: return;
    }
    changed();
  };

  const type = (field: "draft" | "cdraft" | "cto" | "csubj", id: string, value: string): void => {
    if (field === "draft") { s.drafts[id] = value; keepReply(id); return; }
    else if (!s.cmp.draft) return;
    else if (field === "cdraft") s.cmp.draft.body = value;
    else if (field === "cto") s.cmp.draft.addr = value;
    else s.cmp.draft.subj = value;
    kept.keepHand(s.cmp.draft);
  };

  /** The one composer speaks a sentence to this screen. */
  const say = (text: string): boolean => {
    const x = text.trim(); if (!x || !mail) return false;
    const v = s.view;
    const askId = Object.keys(s.heart).find((k) => s.heart[k]?.s === "ask");
    const writeVerb = /^(tell|ask|email|write to|text|let|remind)\b/i.test(x);
    // What the product cannot do for these words is not taken: they stay the message box's, which hands them to the person's own agent.
    const can = (name: string): boolean => host.data.answers?.(name) ?? true;
    const need = askId || s.rules ? "mail.rule"
      : v === "day" ? (day?.ask && !s.sent[day.ask.id] && /thursday|monday|move|keep|yes|instead|rather|prefer/i.test(x) && !/^add\b/i.test(x) ? "day.answer" : "day.find")
      : !writeVerb && ((s.cmp.draft && !s.sent["c1"]) || (s.open && s.drafts[s.open] && !s.sent[s.open])) ? "mail.reword"
      : !writeVerb && /^(find|search|where|show|look)\b|\b(last week|sent me|attached)\b/i.test(x) ? "mail.find"
      : "mail.compose";
    if (!can(need)) return false;
    const run = async (): Promise<void> => {
      if (askId) { s.heart[askId] = { s: "noted", why: x }; await host.data.act("mail.rule", { id: askId, why: x, from: "not-like-this" }); act({ type: "rule", id: askId, why: x, from: "not-like-this" }); }
      else if (s.rules) { const r = cap(x); mail!.rules.custom.push(r); await host.data.act("mail.rule", { key: "custom", value: r }); act({ type: "rule", key: "custom", value: r }); }
      else if (v === "day") {
        const ask = day?.ask;
        if (ask && !s.sent[ask.id] && /thursday|monday|move|keep|yes|instead|rather|prefer/i.test(x) && !/^add\b/i.test(x)) {
          s.sent[ask.id] = { kind: "said", at: now() }; changed();
          try { const r = (await host.data.act("day.answer", { what: "say", id: ask.id, to: ask.who, body: x })) as SendResult; resolve(ask.id, r); const st = s.sent[ask.id]!; if (st.kind === "sent") st.kind = "said"; act({ type: "send", id: ask.id, what: "say", to: ask.who, body: x }); } catch { fail(ask.id); }
          arm();
        } else { const r = (await host.data.get("day.find", { text: x })) as { time: string; min: number; line: string; note: string }; s.dadd = { txt: r.line, time: r.time, min: r.min, note: r.note }; }
      } else if (!writeVerb && s.cmp.draft && !s.sent["c1"]) { s.cmp.draft.body = ((await host.data.get("mail.reword", { text: s.cmp.draft.body, ask: x })) as { text: string }).text; s.cmp.note = "Changed: " + x + "."; kept.keepHand(s.cmp.draft); }
      else if (!writeVerb && s.open && s.drafts[s.open] && !s.sent[s.open]) { const o = s.open; s.drafts[o] = ((await host.data.get("mail.reword", { text: s.drafts[o]!, ask: x })) as { text: string }).text; s.note[o] = "Changed: " + x + "."; keepReply(o); }
      else if (!writeVerb && /^(find|search|where|show|look)\b|\b(last week|sent me|attached)\b/i.test(x)) { s.cmp.mode = "find"; s.cmp.text = x; s.cmp.found = (await host.data.get("mail.find", { q: x, channel: v === "texts" ? "text" : "mail" })) as Found[]; s.cmp.fopen = null; s.cmp.draft = null; }
      else { s.cmp.mode = "write"; s.cmp.text = x; s.cmp.draft = (await host.data.get("mail.compose", { text: x, channel: v === "texts" ? "text" : "mail" })) as Draft; delete s.sent["c1"]; s.cmp.edit = false; s.cmp.note = ""; s.cmp.found = null; }
      changed(); tell();
    };
    void track(run());
    return true;
  };

  const hint = (): string => {
    if (Object.keys(s.heart).some((k) => s.heart[k]?.s === "ask")) return "Say what was wrong";
    if (s.rules) return "Say a rule to add";
    return "Ask or change " + (s.view === "texts" ? "Texts" : s.view === "day" ? "Today" : s.view === "wait" ? "what waits" : "Mail");
  };

  const setView = (v: string | undefined): void => {
    const hv = asView(v);
    if (s.hostView !== hv) { s.hostView = hv; if (s.view !== hv) { s.view = hv; s.open = null; s.aopen = null; s.noscroll = true; clearCmp(); } changed(); }
  };

  return {
    state: s, ready, html,
    openOne: (id) => (named(id) ? (track(loadOne(id)), true) : false),
    subjectOf: (id) => [...needs(), ...tneeds(), ...(mail?.letters ?? [])].find((l) => l.id === id)?.subj ?? "",
    press: (a, d) => track(press(a, d)), type, say, hint, setView,
    setTheme: (x) => { theme = x; changed(); },
    settle: async () => { await ready; while (pending.size) await Promise.allSettled([...pending]); },
    waiting,
  };
}

export type { DayAsk };
