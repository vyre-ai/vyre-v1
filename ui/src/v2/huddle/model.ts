// The Huddle surface's logic and markup with no browser in it: state in, a string out, one function per press. index.ts draws it.
// Views: huddle (the live band), voices, ring, plan, transcript, calls, phone. Every value from data goes through esc().
import { whoName } from "../../../../lib/who.ts";
import { CastName } from '../cast.ts';
import { esc } from "../esc.ts";
import { faceSvg, normState } from "../faces/draw.ts";
import type { SurfaceAction, SurfaceData, SurfaceTarget } from "../surface.ts";
import type { After, Call, FoundCall, HuddleRoom, Ice, Line, Member, PhoneState, Plan, Ring, Transcript, Voices } from "./queries.ts";
import { callFromHuddle } from "./roster.ts";

export type ViewName = "huddle" | "voice" | "voices" | "ring" | "plan" | "transcript" | "calls" | "phone";
const VIEW_NAMES: ViewName[] = ["huddle", "voice", "voices", "ring", "plan", "transcript", "calls", "phone"];
export const asView = (v: string | undefined): ViewName => (VIEW_NAMES.includes(v as ViewName) ? (v as ViewName) : "huddle");

export interface Host {
  /** the chat's lines changed while the huddle is on */
  onSaid?(lines: Line[]): void;
  /** the agent was pressed while it may be talking */
  onHush?(): void;
  data: SurfaceData;
  onAction(a: SurfaceAction): void;
  onOpen(t: SurfaceTarget): void;
  changed(): void;
  /** called once to give a play of a short animation its end (Play on a voice, Listen again); the model never uses a clock itself */
  later: (fn: () => void, ms: number) => void;
  /** The microphone and the audio mesh follow Mute and Leave (index.ts hands in the media of a live huddle). */
  onMute?(on: boolean): void;
  onLeave?(): void;
  /** Join was pressed on a window that had left: the surface opens the microphone and the links again. */
  onRejoin?(): void;
  /** this app has a sheet to add a voice key */
  canConnect?: boolean;
}

const P = (d: string, w = 1.6): string => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  chev: P('<path d="M6 4l4 4-4 4"/>'),
  mic: P('<rect x="5.8" y="1.8" width="4.4" height="7.4" rx="2.2"/><path d="M3.4 7.6a4.6 4.6 0 009.2 0M8 12.2v2"/>'),
  micoff: P('<rect x="5.8" y="1.8" width="4.4" height="7.4" rx="2.2"/><path d="M3.4 7.6a4.6 4.6 0 009.2 0M8 12.2v2M2.5 2.5l11 11"/>'),
  plus: P('<path d="M8 3.2v9.6M3.2 8h9.6"/>'),
  voice: P('<path d="M3 6.5v3M6 4v8M9 5.5v5M12 3v10"/>'),
  leave: P('<path d="M6.5 2.5H4a1.5 1.5 0 00-1.5 1.5v8A1.5 1.5 0 004 13.5h2.5M10 5l3 3-3 3M13 8H6.5"/>'),
  play: P('<path d="M5 3.4v9.2l7.4-4.6z"/>', 1.5), pause: P('<path d="M5.5 3.5v9M10.5 3.5v9"/>', 1.8),
  target: P('<circle cx="8" cy="8" r="5.6"/><circle cx="8" cy="8" r="2.2"/>'), limits: P('<path d="M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6"/><circle cx="10" cy="5" r="1.5"/><circle cx="6" cy="11" r="1.5"/>'),
  agent: P('<rect x="3" y="4.5" width="10" height="8" rx="3"/><path d="M8 4.5V2.6M6 8.4v.6M10 8.4v.6"/>'),
  video: P('<rect x="2" y="4" width="8" height="8" rx="2"/><path d="M10 7l4-2.2v6.4L10 9z"/>'), check: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'),
  task: P('<rect x="3" y="3" width="10" height="10" rx="2.4"/><path d="M5.8 8.2l1.7 1.7 2.9-3.4"/>'),
  pen: P('<path d="M3 13l1-3.4L10.8 2.8a1.4 1.4 0 0 1 2 2L6 11.6z"/>'),
};

const face = (k: string, s: number, state: string): string => `<span class="vf v2-faces" data-agent="${esc(k)}" data-size="${s}" data-state="${esc(state)}" style="--s:${s}px">${faceSvg(k, s, normState(state))}</span>`;
/** A person has no agent face: a quiet disc the size of the face, never a letter in a circle. */
const personFace = (m: Member, s: number): string => `<span class="vf person" role="img" aria-label="${esc(m.name)}" style="display:block;width:${s}px;height:${s}px;border-radius:50%;background:var(--sel)"></span>`;
const who = (m: Member, s: number, state = "idle"): string => (m.agent ? face(m.id, s, state) : personFace(m, s));
const ibt = (a: string, icon: string, tip: string, extra = ""): string => `<button class="ibt" data-ha="${a}" title="${esc(tip)}" aria-label="${esc(tip)}" ${extra}>${icon}</button>`;

export interface Model {
  state: State;
  ready: Promise<void>;
  html(): string;
  press(a: string, d: Record<string, string>): Promise<void>;
  type(field: "fx" | "zl", value: string): void;
  say(text: string): boolean;
  hint(): string;
  /** Join the huddle of the thread for real (a sample answers without a room and this returns null). A refusal shows its sentence, for example the full line. */
  /** `again`: a window nobody pressed, brought back from the address. It goes back in only while my seat still says "in"; it never starts a huddle. */
  joinLive(again?: boolean): Promise<HuddleRoom | null>;
  /** Whether my seat still stands. False ends the call on screen. Rejects when the server cannot be asked. */
  stillIn(): Promise<boolean>;
  /** The room changed on the wire (the hroster frame). */
  setRoster(h: HuddleRoom): void;
  setView(v: string | undefined): void;
  setWidth(w: number): void;
  settle(): Promise<void>;
  destroy(): void;
}

interface State {
  view: ViewName;
  /** the live call, as last pushed */
  call: Call | null;
  /** what has been said, read apart from the room (huddle.lines); when it has lines they are the captions */
  lines: Line[];
  /** the reply that was talked over, and how far it got */
  cut?: { id: string; heard: number; total: number | null };
  after: After | null;
  /** the huddle's end: the card of what changed */
  ended: boolean;
  /** this window came back to a huddle that still runs without me */
  left: boolean;
  bring: boolean;
  inVoices: boolean;
  read: boolean;
  listen: boolean;
  voices: Voices | null;
  menu: string | null;
  play: string | null;
  ring: "join" | "later" | null;
  ringData: Ring | null;
  plan: Plan | null;
  planMenu: string | null;
  tr: Transcript | null;
  trFix: { line: number; orig: string; val: string } | null;
  trPlay: number | null;
  trRich: boolean;
  calls: { q: string; found: FoundCall[] } | null;
  phone: PhoneState | null;
  phoneState: string | null;
  /** a phone call that is now on: the live call is a Call of mode phone */
  onCall: boolean;
  error: string | null;
  width: number;
  zoomLink: string;
  /** the live huddle I am in and who I am in it, once I have joined */
  huddleId: string | null;
  /** one line on the call itself: why nobody hears you, or what a press could not do */
  note: string | null;
  /** agents can not hear me: no voice key covers me. `connect` is false where this app has no sheet to add one */
  voiceless: { connect: boolean } | null;
  /** a voice service is missing: said before any room is made. `anyway` once the person chose to go in without it */
  gate: { hears: boolean; speaks: boolean; mayManage: boolean } | null;
  anyway: boolean;
  me: string;
  /** the relay credentials the product handed out with the room, for the audio links */
  ice: Ice | null;
  names: Map<string, string>;
}

/** A raw id (usr_, agt_, per_, svc_): never shown to a person. */
const isId = (x: string): boolean => /^[a-z]{2,5}_[A-Za-z0-9]{4,}/.test(x);

/** chats where the voice question shows and nobody has answered it, for as long as the page lives: a window drawn anew asks it again */
const unanswered = new Set<string>();

export function createModel(host: Host, init: { view?: string; id?: string; start?: string[] | undefined }): Model {
  const t = init.start ?? [];
  const has = (k: string): boolean => t.includes(k);
  const id = init.id ?? "calls";
  const later = host.later;
  const s: State = {
    view: asView(init.view), call: null, lines: [], after: null, ended: has("after"), left: false, bring: has("bringin"), inVoices: false, read: false, listen: false, voices: null, menu: null, play: null,
    ring: null, ringData: null, plan: null, planMenu: null, tr: null, trFix: null, trPlay: null, trRich: has("rich"), calls: null, phone: null, phoneState: null, onCall: false, error: null, width: 1000, zoomLink: "", huddleId: null, me: "", ice: null, names: new Map(), note: null, voiceless: null, gate: null, anyway: false,
  };
  const changed = (): void => host.changed();
  /** The last thing the shell threw from a callback; a surface does not stop for the shell's mistakes, and a test can read it. */
  let shellError = "";
  const act = (a: SurfaceAction): void => { try { host.onAction(a); } catch (e) { shellError = e instanceof Error ? e.message : String(e); } };
  const open = (x: SurfaceTarget): void => { try { host.onOpen(x); } catch (e) { shellError = e instanceof Error ? e.message : String(e); } };
  const pending = new Set<Promise<unknown>>();
  const track = <T,>(p: Promise<T>): Promise<T> => { pending.add(p); const d = (): void => { pending.delete(p); }; p.then(d, d); return p; };
  let stopWatch: (() => void) | null = null;
  let stopLines: (() => void) | null = null;
  let stopSaid: (() => void) | null = null;
  const unwatch = (): void => { stopWatch?.(); stopWatch = null; stopLines?.(); stopLines = null; stopSaid?.(); stopSaid = null; };

  const watchCall = (): void => {
    if (stopWatch) return;
    stopWatch = host.data.watch("huddle.call", { id }, (v) => { s.call = v ? named(v as Call) : null; changed(); });
    // a chat's huddle reads what was said from the chat (watchSaid); only a call with an id of its own has a transcript
    if (!id.startsWith("thr_")) stopLines = host.data.watch("huddle.lines", { id }, (v) => { s.lines = Array.isArray(v) ? (v as Line[]) : []; changed(); });
  };
  /** Who I am and what everyone is called, read beside the join and never in its way: a slow or refused read costs a name, not the call. */
  let reading: Promise<unknown> | null = null;
  const sought = new Set<string>();
  /** People and agents by their names: the room knows them by id. A name not known yet is "Someone" and is looked up again, once per id. */
  const named = (c: Call): Call => ({ ...c, cast: c.cast.map((m) => {
    if (s.me && m.id === s.me) return { ...m, name: "You", role: "You" };
    const name = whoName(m.id, s.names.get(m.id) ?? m.name);
    if (s.names.has(m.id) || !isId(m.name)) return { ...m, name };
    if (!sought.has(m.id)) { sought.add(m.id); if (!reading) void Promise.resolve().then(readNames); }
    return { ...m, name };
  }) });
  const redraw = (): void => { if (s.call) s.call = named(s.call); changed(); };
  const read = async (capability: string, take: (v: unknown) => void): Promise<void> => { take(await host.data.get(capability)); redraw(); };
  const readNames = (): Promise<unknown> => (reading ??= Promise.allSettled([
    read("session.me", (v) => { s.me = (v as { id?: string } | null)?.id ?? s.me; }),
    read("voices.list", (v) => { for (const a of (v as Voices).agents) if (a.name) s.names.set(a.id, a.name); }),
    read("huddle.people", (v) => { for (const p of v as { id: string; name: string }[]) if (p.name) s.names.set(p.id, p.name); }),
  ]).finally(() => { reading = null; }));
  const load = async (): Promise<void> => {
    if (s.view === "huddle" || s.view === "voice") void readNames();
    try {
      if (s.view === "phone" && !has("oncall")) s.phone = (await host.data.get("phone.get", { id: ["outgoing", "voicemail"].find(has) ?? "incoming" })) as PhoneState;
      else if (s.view === "phone" || s.view === "huddle" || s.view === "voice") {
        s.onCall = s.view === "phone";
        if (s.ended) s.after = (await host.data.get("huddle.after", { id: s.view === "phone" ? "phone" : id })) as After;
        else watchCall();
      }
      if (s.view === "voices") s.voices = (await host.data.get("voices.list")) as Voices;
      if (s.view === "ring") s.ringData = (await host.data.get("ring.get", { id })) as Ring;
      if (s.view === "plan") { s.plan = (await host.data.get("plan.get")) as Plan; if (has("empty")) { s.plan.agenda = []; s.plan.empty = true; } }
      if (s.view === "transcript") { s.tr = (await host.data.get("transcript.get", { id })) as Transcript; if (has("fix")) s.trFix = { line: 8, orig: s.tr.unsure[0] ?? "", val: "Tidewater" }; if (has("fixed") && s.tr.unsure[0]) { const from = s.tr.unsure[0]; await host.data.act("transcript.fix", { id, from, to: "Tidewater" }); s.tr = (await host.data.get("transcript.get", { id })) as Transcript; } }
      if (s.view === "calls") s.calls = { q: has("find") ? "the call where we dropped the gyms" : "", found: [] }, s.calls.found = (await host.data.get("calls.find", { q: s.calls.q })) as FoundCall[];
    } catch { s.error = "This could not be loaded. Nothing was changed."; }
    changed();
  };
  let ready = load();

  /* ---------- the call ---------- */
  const px = (n: number): number => { const w = s.width; if (s.call?.page) return w < 560 ? 52 : 80; return w < 560 ? 60 : w < 780 ? (n > 4 ? 64 : 72) : n > 4 ? 92 : 112; };
  const cell = (c: Call, m: Member, size: number): string => {
    const on = c.speaking === m.id, mira = m.agent && (c.mode === "zoom" || c.mode === "phone");
    const st = m.agent ? (on ? "awake" : mira ? "writing" : "listening") : "";
    const sub = m.role === "You" ? (c.muted ? "<small>Muted</small>" : "<small>You</small>") : mira ? '<small class="live">Listening, keeps notes</small>' : m.id === "dana" ? `<small>${c.mode === "phone" ? "On the phone" : "Guest"}</small>` : `<small>${esc(m.agent ? m.role : "Joined")}</small>`;
    const media = m.agent ? `<button class="ph" data-ha="agent" data-k="${esc(m.id)}" aria-label="${esc(m.name)}" title="${esc(m.name)}">${face(m.id, size, st)}</button>` : `<span class="ph">${personFace(m, size)}</span>`;
    return `<div class="hd-p${on ? " on" : ""}" data-k="${esc(m.id)}" style="--ps:${size}px">${media}<div class="nm">${esc(m.name)}${sub}</div></div>`;
  };
  /** A line as words; in the reply that was talked over, what was not said is pale. Without the whole sound, 15 letters a second is the guess. */
  const words = (l: { text: string; id?: string }): string => {
    const k = s.cut;
    if (!k || !l.id || l.id !== k.id) return esc(l.text);
    const far = Math.min(l.text.length, Math.round(k.total ? (k.heard / k.total) * l.text.length : k.heard * 15));
    const at = far >= l.text.length ? far : l.text.lastIndexOf(" ", far) + 1;
    return esc(l.text.slice(0, at)) + (at < l.text.length ? `<span class="un">${esc(l.text.slice(at))}</span>` : "");
  };
  const caps = (c: Call): string => { const shown = s.lines.length ? s.lines.slice(-3) : c.captions; return shown.map((l, j) => { const lv = shown.length - 1 - j; const m = c.cast.find((x) => x.id === l.who); const name = m?.name ?? s.names.get(l.who) ?? whoName(l.who); return `<p class="${lv === 0 ? "now" : "o" + lv}"><b>${esc(name)}:</b> ${words(l)}</p>`; }).join(""); };
  const keeps = (c: Call): string => {
    const who = c.cast.find((x) => x.agent)?.name ?? "Your agent";
    const head = c.mode === "phone" ? who + " keeps" : c.mode === "zoom" ? who + "’s notes" : "So far";
    const none = c.mode === "phone" ? "Nothing yet." : c.mode === "zoom" ? "Nothing noted yet." : "Nothing has changed yet.";
    return `<h3>${head}</h3>` + (c.keeps.length ? `<ul>${c.keeps.map((k) => `<li>${k.label ? `<small>${esc(k.label)}</small>` : ""}${esc(k.text)}</li>`).join("")}</ul>` : `<div class="none">${none}</div>`);
  };
  const bringMenu = (c: Call): string => `<div data-closes='[data-ha="bringtoggle"]' class="hd-menu" role="menu">${c.bringable.map((b) => `<button role="menuitem" data-ha="bring" data-k="${esc(b.id)}"><span class="ico">${who(b, 24)}</span>${esc(b.name)}<small>${esc(b.role)}</small></button>`).join("")}<hr><label class="hd-zl"><span class="ico">${I.video}</span><input data-zl placeholder="Paste a Zoom link" aria-label="Paste a Zoom link" autocomplete="off" value="${esc(s.zoomLink)}"></label></div>`;
  const pageHtml = (c: Call): string => {
    const pg = c.page!; const spk = c.speaking ?? "";
    return `<div class="hd-pg" data-pg data-spk="${esc(spk)}"><div class="pgh"><span>${esc(pg.title)}</span><i data-pt>${c.pointing ? esc(whoName(spk, c.cast.find((m) => m.id === spk)?.name) + " points here") : ""}</i></div>
      ${pg.rows.map((r) => `<div class="pr${c.pointing && r.id === c.pointing ? " ring" : ""}" data-r="${esc(r.id)}"><b>${esc(r.a)}</b><span>${esc(r.b)}</span></div>`).join("")}</div>`;
  };
  const callView = (): string => {
    const c = s.call;
    if (!c) return `<div class="hd"><div class="hd-top"><div class="s">Joining the call.</div></div></div>`;
    if (s.inVoices) return `<div class="hv-bk"><button data-ha="back">${I.chev}Back to the call</button></div>` + voicesView();
    const size = px(c.cast.length), z = c.mode === "zoom", ph = c.mode === "phone";
    const top = z ? `<div class="hd-zoom">${I.video}<b>In a Zoom meeting with ${esc(c.zoomWith ?? "a guest")}</b></div>`
      : ph ? `<div class="hd-zoom"><span>${c.recorded ? 'This call is <button class="pw" data-ha="rec">recorded</button>, and the guest was told.' : 'This call is <button class="pw" data-ha="rec">not recorded</button>.'}</span></div>` : "";
    const plain = !z && !ph && c.project === "Huddle" && c.sub === "Huddle"; // the window already says it
    return `<div class="hd${c.page ? " pt" : ""}"><div class="hd-top">${plain ? "" : ph ? `<button class="t" data-ha="open" data-kind="person" data-k="dana">${esc(c.project)}</button>` : `<button class="t" data-ha="goal">${esc(c.project)}</button>`}${plain || c.sub === c.project ? "" : `<div class="s">${esc(c.sub)}</div>`}${top}</div>
      <div class="hd-main"><div class="hd-stage"><div class="hd-faces"><canvas class="hd-ln" aria-hidden="true"></canvas>${c.cast.map((m) => cell(c, m, c.page ? px(c.cast.length) : size)).join("")}</div>${c.page ? pageHtml(c) : ""}<div class="hd-cap" data-cap aria-live="polite">${caps(c)}</div>${z ? '<div class="hd-note">Guests are told an AI is on the call.</div>' : ""}${s.note ? `<div class="hd-note" role="status">${esc(s.note)}</div>` : ""}${s.voiceless ? `<div class="hd-note hd-voice" role="status">Agents can not hear you without a voice key.${s.voiceless.connect ? ' <button class="btn" data-ha="connect">Connect voice</button>' : " An admin can add one in Console, Voice."}</div>` : ""}</div>
      <aside class="hd-so" data-so>${keeps(c)}</aside></div>
      <div class="hd-bar" role="toolbar" aria-label="Call">
        <button class="hd-b${c.muted ? " on" : ""}" data-ha="mute" aria-pressed="${c.muted}" aria-label="${c.muted ? "Unmute" : "Mute"}" title="${c.muted ? "Unmute" : "Mute"}">${c.muted ? I.micoff : I.mic}</button>
        <div class="hd-bw"><button class="hd-w" data-ha="bringtoggle" aria-haspopup="menu" aria-expanded="${s.bring}" aria-label="Bring in" title="Bring in">${I.plus}</button>${s.bring ? bringMenu(c) : ""}</div>
        <button class="hd-w" data-ha="voices" aria-label="Voices" title="Voices">${I.voice}</button>
        <button class="hd-b hd-leave" data-ha="leave" aria-label="${ph ? "End call" : "Leave"}" title="${ph ? "End call" : "Leave"}">${I.leave}</button></div></div>`;
  };

  /* ---------- voice: a huddle with one agent, on the same line ---------- */
  const voiceView = (): string => {
    const c = s.call;
    if (!c) return `<div class="hd vo"><div class="hd-top"><div class="s">Getting ready to listen.</div></div></div>`;
    const agent = c.cast.find((m) => m.agent && m.id === c.speaking) ?? c.cast.find((m) => m.agent);
    // another person in the room, or no agent yet: it is a huddle, and drawn as one
    if (!agent || c.cast.some((m) => !m.agent && m.role !== "You")) return callView();
    const shown = s.lines.length ? s.lines : c.captions;
    const last = shown[shown.length - 1];
    const mine = last !== undefined && c.cast.find((m) => m.id === last.who)?.role === "You";
    return `<div class="hd vo"><div class="hd-main"><div class="hd-stage"><div class="hd-faces"><canvas class="hd-ln" aria-hidden="true"></canvas><div class="hd-p" data-k="${esc(agent.id)}" style="--ps:112px"><button class="ph" data-ha="hush" aria-label="${esc(agent.name)}" title="Press to stop ${esc(agent.name)}">${face(agent.id, 112, c.speaking === agent.id ? "awake" : "listening")}</button></div></div>
      <div class="hd-cap" data-cap aria-live="polite">${last ? `<p class="now${mine ? " mine" : ""}">${words(last)}</p>` : `<p class="mine">${c.muted ? "Muted. Nobody hears you." : "Listening"}</p>`}</div>${s.note ? `<div class="hd-note" role="status">${esc(s.note)}</div>` : ""}${s.voiceless ? `<div class="hd-note hd-voice" role="status">Agents can not hear you without a voice key.${s.voiceless.connect ? ' <button class="btn" data-ha="connect">Connect voice</button>' : " An admin can add one in Console, Voice."}</div>` : ""}</div></div>
      <div class="hd-bar" role="toolbar" aria-label="Voice">
        <button class="hd-b${c.muted ? " on" : ""}" data-ha="mute" aria-pressed="${c.muted}" aria-label="${c.muted ? "Unmute" : "Mute"}" title="${c.muted ? "Unmute" : "Mute"}">${c.muted ? I.micoff : I.mic}</button>
        <button class="hd-w" data-ha="typeinstead">Type instead</button>
        <button class="hd-w hd-end" data-ha="typeinstead" data-k="end">End</button></div></div>`;
  };

  /* ---------- after ---------- */
  const afterView = (): string => {
    const a = s.after;
    if (!a || s.view === "voice") return s.ended ? `<div class="ha"><div class="ha-c"><h2>${s.view === "voice" ? "Talk ended." : "Huddle ended."}</h2><p class="sub">Everything said is in the chat.</p>${s.view === "voice" ? '<button class="btn" data-ha="again">Talk again</button> ' : ""}<button class="btn" data-ha="chat">Open the chat</button></div></div>` : "";
    const n = a.changes.filter((c) => c.undone).length, total = a.changes.length;
    const rows = a.changes.map((c) => {
      const ic = a.phone ? I.task : c.id === "goal" ? I.target : c.id === "limits" ? I.limits : I.agent;
      const to = a.phone ? `${esc(c.to.label)}. <button data-ha="open" data-kind="task" data-k="${esc(c.task.id)}">${esc(c.task.label)}</button>` : `${c.undone ? "Undone" : "Changes"} <button data-ha="open" data-kind="${esc(c.to.kind)}" data-k="${esc(c.to.id)}">${esc(c.to.label)}</button>`;
      return `<div class="ha-r${c.undone ? " un" : ""}">${ic}<div class="tx"><p>${esc(c.text)}</p><div class="to">${to}</div>
        ${a.phone ? "" : `<div class="tk">${face(c.owner, 18, "idle")}<span>${esc(c.ownerName)} took it. Task: <button data-ha="open" data-kind="task" data-k="${esc(c.task.id)}">${esc(c.task.label)}</button></span></div>`}</div>
        ${a.phone ? "" : `<button class="undo" data-ha="undo" data-k="${esc(c.id)}">${c.undone ? "Redo" : "Undo"}</button>`}</div>`;
    }).join("");
    const tx = a.transcript.map((l) => `<p><b>${esc(l.who.charAt(0).toUpperCase() + l.who.slice(1))}:</b> ${esc(l.text)}</p>`).join("");
    const head = a.phone ? esc(a.title) : `${esc(a.title)}. ${n ? `${total - n} of ${total} things changed.` : "Three things changed."}`;
    return `<div class="ha"><div class="ha-c"><h2>${head}</h2><p class="sub">${esc(a.sub)}</p><div class="ha-list">${rows}</div><div class="ha-by">${face(a.by_who, 24, "idle")}${esc(a.by)}</div></div>
      ${a.phone ? "" : `<div class="ha-ft"><div class="ha-pl"><button class="btn" data-ha="listen" aria-label="Listen again" title="Listen again">${I.play}${s.listen ? "Playing" : "Listen again"}</button><div class="bar${s.listen ? " go" : ""}"><i></i></div><span class="len">${esc(a.length)}</span></div>
      <button class="ha-fold${s.read ? " open" : ""}" data-ha="read" aria-expanded="${s.read}">${I.chev}Read it</button>${s.read ? `<div class="ha-tx">${tx}</div>` : ""}</div>`}</div>`;
  };

  /* ---------- voices ---------- */
  function voicesView(): string {
    const v = s.voices; if (!v) return `<div class="hv"><div class="hv-l"></div></div>`;
    const rows = v.agents.map((a) => {
      const open = s.menu === a.id, pl = s.play === a.id;
      const m = open ? `<div data-closes='[data-ha="change"][data-k="${esc(a.id)}"]' class="hv-m">${v.options.map((x) => `<button data-ha="pick" data-k="${esc(a.id)}" data-v="${esc(x)}"><span class="ck">${x === a.voice ? I.check : ""}</span>${esc(x)}</button>`).join("")}</div>` : "";
      return `<div class="hv-r"><button data-ha="agent" data-k="${esc(a.id)}" aria-label="${esc(a.name)}" title="${esc(a.name)}">${face(a.id, 48, "idle")}</button>
        <div class="id"><b>${esc(a.name)} <i>${esc(a.role)}</i></b><span><em>${esc(a.voice)}</em></span></div>
        <div class="hv-a">${v.canPlay === false ? "" : `<button class="play ibt" data-ha="play" data-k="${esc(a.id)}" title="Play" aria-label="Play ${esc(a.name)}’s voice">${pl ? '<span class="lv"><i></i><i></i><i></i></span>' : I.play}</button>`}${ibt("change", I.pen, "Change voice", `data-k="${esc(a.id)}"`)}</div>${m}</div>`;
    }).join("");
    return `<div class="hv"><div class="hv-l">${rows}</div></div>`;
  }

  /* ---------- ring ---------- */
  const ringView = (): string => {
    const r = s.ringData; if (!r) return "";
    const btn = s.ring === "join" ? '<span class="rg-s">Joining</span>' : s.ring === "later" ? '<span class="rg-s">Later. It rings again in 10 minutes.</span>' : '<button class="rg-q" data-ha="later">Later</button><button class="rg-j" data-ha="join">Join</button>';
    return `<div class="rg"><div class="rg-c"><div class="rg-t"><div class="rg-f">${r.who.map((m) => (m.agent ? `<button data-ha="agent" data-k="${esc(m.id)}" aria-label="${esc(m.name)}" title="${esc(m.name)}">${face(m.id, 40, m.id === "mira" ? "awake" : "listening")}</button>` : `<span class="rg-p">${personFace(m, 40)}</span>`)).join("")}</div>
      <div class="rg-x"><h2>${esc(r.title)}</h2><p>${esc(r.line)}</p></div><div class="rg-a">${btn}</div></div><ol class="rg-l">${r.agenda.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div></div>`;
  };

  /* ---------- plan ---------- */
  const planView = (): string => {
    const pl = s.plan; if (!pl) return "";
    const w = (k: "day" | "time" | "len" | "cal"): string => `<button class="pw${s.planMenu === k ? " open" : ""}" data-ha="pw" data-k="${k}" aria-expanded="${s.planMenu === k}">${esc(pl[k])}</button>`;
    const menu = s.planMenu ? `<div data-closes='[data-ha="pw"][aria-expanded="true"]' class="pm">${pl.options[s.planMenu as "day"].map((x) => `<button data-ha="pick2" data-k="${esc(s.planMenu)}" data-v="${esc(x)}"><span class="ck">${x === pl[s.planMenu as "day"] ? I.check : ""}</span>${esc(x)}</button>`).join("")}</div>` : "";
    const names = pl.members.filter((m) => m.agent);
    const people = pl.members.filter((m) => !m.agent).map((m) => esc(m.name));
    const whoLine = `<p class="pl-w"><button data-ha="agent" data-k="${esc(pl.chair.id)}">${esc(pl.chair.name)}</button> chairs, with ${names.map((m) => `<button data-ha="agent" data-k="${esc(m.id)}">${esc(m.name)}</button>`).join(", ")} and ${people.join(", ")}.</p>
      <div class="pl-f">${[pl.chair].concat(pl.members).map((m) => who(m, 32)).join("")}</div>`;
    let body: string;
    if (pl.skipped) body = `<div class="pl-n"><p>Skipped this week. Next call: ${esc(pl.day)} at ${esc(pl.time)}, a week on.</p></div>`;
    else if (pl.empty && !pl.kept && !pl.agenda.length) body = `<div class="pl-n">${face("mira", 36, "idle")}<div><p>Nothing needs a call this week. ${CastName("otto")} sent the two decisions as asks instead. Skip it?</p><div class="pl-b"><button class="rg-j" data-ha="skip">Skip</button><button class="rg-q" data-ha="keep">Keep</button></div></div></div>`;
    else body = `<h3 class="pl-h">Agenda</h3>${pl.agenda.map((x, j) => `<div class="ap-r"><span class="who">${who({ id: x.who, name: x.whoName, role: "", agent: x.agent }, 28)}</span><div><p>${esc(x.text)}</p><div class="sub">Brought by ${esc(x.whoName)}${x.opens ? `. Opens <button data-ha="ev" data-j="${j}">${esc(x.opens)}</button>` : ""}</div></div></div>`).join("") || '<p class="pl-e">Nothing on the agenda yet. The team adds lines before the call.</p>'}`;
    return `<div class="pl"><p class="pl-s">${w("day")} at ${w("time")}, ${w("len")}, ${w("cal")}.</p>${menu}${whoLine}${body}</div>`;
  };

  /* ---------- transcript ---------- */
  const trWords = (tr: Transcript, text: string, line: number): string => {
    const parts = tr.unsure.length ? text.split(new RegExp("(" + tr.unsure.map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")")) : [text];
    return parts.map((seg) => {
      if (tr.unsure.includes(seg)) return `<button class="wd unsure" data-ha="wd" data-li="${line}" data-w="${esc(seg)}">${esc(seg)}</button>`;
      return seg.split(/(\s+)/).map((w) => (/^\s*$/.test(w) ? esc(w) : `<button class="wd" data-ha="wd" data-li="${line}" data-w="${esc(w.replace(/^[^\w%$]+|[^\w%$]+$/g, ""))}">${esc(w)}</button>`)).join("");
    }).join("");
  };
  const trView = (): string => {
    const tr = s.tr; if (!tr) return "";
    const at = (n: number): string => tr.lines.find((l) => l.n === n)?.at ?? "";
    const dec = tr.decided.map((d) => `<div class="td"><span class="who">${face(d.who, 28, "idle")}</span><div><p>${esc(d.text)}</p><div class="sub">${esc(d.whoName)} owns it. <button data-ha="jump" data-k="${d.line}">Said at ${esc(at(d.line))}</button></div></div></div>`).join("");
    const ck = tr.checked, rich = s.trRich && ck ? `<div class="tr-r"><p><b>Names.</b> ${esc(ck.name)} is matched to <button data-ha="open" data-kind="person" data-k="${esc(ck.person.id)}">${esc(ck.person.label)}</button>, in Leads.</p>
      <p><b>Numbers.</b> ${CastName("sage")} said ${esc(ck.number.said)}. The table says <button data-ha="open" data-kind="data" data-k="${esc(ck.number.id)}">${esc(ck.number.table)}</button>.</p>
      <p><b>Promises.</b> ${ck.promises.length} had a date and became tasks: ${ck.promises.map((p) => `<button data-ha="open" data-kind="task" data-k="${esc(p.id)}">${esc(p.label)}</button> (${esc(p.who)})`).join(" and ")}.</p></div>` : "";
    const rows = tr.lines.map((l) => {
      const on = s.trPlay === l.n, fx = s.trFix && s.trFix.line === l.n;
      const pop = fx && s.trFix ? `<div data-closes class="fx"><span>Fix “${esc(s.trFix.orig)}” everywhere in this call</span><div><input data-fx value="${esc(s.trFix.val)}" aria-label="The right word" autocomplete="off"><button class="rg-j" data-ha="fxok">Fix</button><button class="rg-q" data-shut data-ha="fxno">Cancel</button></div></div>` : "";
      return `<div class="tl${on ? " on" : ""}" data-line="${l.n}"><button class="tt" data-ha="play" data-k="${l.n}" aria-label="${on ? "Pause" : "Play"} from ${esc(l.at)}" title="${on ? "Pause" : "Play"}">${on ? I.pause : I.play}<span>${esc(l.at)}</span></button><div class="tx"><b>${esc(l.whoName)}</b> ${trWords(tr, l.text, l.n)}${on ? "<em>Playing</em>" : ""}${pop}</div></div>`;
    }).join("");
    return `<div class="tr"><p class="pl-p">${esc(tr.sub)} ${tr.unsure.length ? "One word was unsure." : ""}</p>${tr.kept ? `<p class="tr-k">Kept: ${esc(tr.kept.to)}, not ${esc(tr.kept.from)}. Used in every call from now.</p>` : ""}
      <h3 class="pl-h">Decided</h3>${dec}<button class="ha-fold${s.trRich ? " open" : ""}" data-ha="rich" aria-expanded="${s.trRich}">${I.chev}What Vyre checked</button>${rich}<h3 class="pl-h">Transcript</h3><div class="tr-l">${rows}</div></div>`;
  };

  /* ---------- calls ---------- */
  const callsView = (): string => {
    const c = s.calls; if (!c) return "";
    const list = !c.found.length ? '<p class="cl-e">No call matches. Try a name, or something that was decided.</p>'
      : (c.q.trim() ? `<p class="cl-n">${c.found.length === 1 ? "One call matches." : c.found.length + " calls match."}</p>` : "") + c.found.map((f) => `<button class="cl-r" data-ha="call" data-k="${esc(f.id)}"><span class="w">${esc(f.when)}<small>${esc(f.len)}</small></span><span class="d"><b>${esc(f.decided.join(" "))}</b>${f.title ? "<small>" + esc(f.title) + "</small>" : ""}${f.why ? '<small class="why">' + esc(f.why) + "</small>" : ""}</span></button>`).join("");
    return `<div class="cl"><div class="cl-l" data-cl>${list}</div></div>`;
  };

  /* ---------- phone ---------- */
  const phoneView = (): string => {
    const p = s.phone; if (!p) return ""; const st = s.phoneState;
    const ag = p.agent?.name;
    const co = p.org ? `${p.who}, ${p.org}` : p.who;
    const dana: Member = { id: "dana", name: p.who, role: "guest", agent: false };
    const fin = (x: string): string => `<div class="rg-b"><span class="rg-s">${x}</span></div>`;
    const head = (h: string, sub: string): string => `<div class="rg-t"><div class="rg-f"><span class="rg-p">${personFace(dana, 44)}</span></div><div class="rg-x"><h2>${esc(h)}</h2><p>${esc(sub)}</p></div></div>`;
    const who2 = `${esc(p.who)}`;
    if (p.mode === "incoming") {
      const row = st === "later" ? fin("Later. It goes to voicemail" + (ag ? ", and " + esc(ag) + " texts " + esc(firstName(p.who)) + " that you will call back." : ".")) : st === "mira" ? fin(esc(ag ?? "Your agent") + " answered. It told " + esc(firstName(p.who)) + " it is an agent and is taking a message. You will find it in Calls.")
        : `<div class="rg-b"><span class="rg-h">${esc(p.hint ?? "")}</span><span class="rg-a">${ag ? `<button class="rg-q" data-ha="ph-mira">Let ${esc(ag)} take it</button>` : ""}<button class="rg-q" data-ha="ph-later">Later</button><button class="rg-j" data-ha="ph-answer">Answer</button></span></div>`;
      return `<div class="rg"><div class="rg-c">${head(`${co}, is calling.`, p.line)}${row}</div></div>`;
    }
    if (p.mode === "outgoing") {
      const row = st === "dialing" ? fin(`Calling ${who2}. <button class="rg-q" data-ha="ph-not">End</button>`) : '<div class="rg-b"><span class="rg-h"></span><span class="rg-a"><button class="rg-q" data-ha="ph-not">Not now</button><button class="rg-j" data-ha="ph-dial">Call</button></span></div>';
      return `<div class="rg">${p.notes.length ? `<p class="ph-say">You said <b>“call ${esc(firstName(p.who))}”</b></p>` : ""}<div class="rg-c">${head(co, p.line)}<ol class="rg-l">${p.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ol>${row}</div></div>`;
    }
    const row = st === "text" ? fin(esc(ag ?? "Your agent") + " is answering " + esc(firstName(p.who)) + " by text. You will see the thread in Calls.") : st === "callback" ? fin(`Calling ${who2}. <button class="rg-q" data-ha="ph-not">End</button>`)
      : `<div class="rg-b"><span class="rg-h"></span><span class="rg-a">${ag ? `<button class="rg-q" data-ha="ph-text">Have ${esc(ag)} answer by text</button>` : ""}<button class="rg-j" data-ha="ph-cb">Call back</button></span></div>`;
    return `<div class="rg"><div class="rg-c">${head(`Missed call from ${co}`, p.line)}<p class="vm-s">${esc(p.summary ?? "")}</p>
      <div class="vm-t"><button class="tt" data-ha="ph-listen" aria-label="Play the voicemail" title="Play">${I.play}<span>${st === "playing" ? "Playing" : esc(p.length ?? "")}</span></button><p>“${esc(p.said ?? "")}”</p></div>${row}</div></div>`;
  };
  const firstName = (n: string): string => n.split(" ")[0] ?? n;

  const leftView = (): string => `<div class="ha"><div class="ha-c"><h2>You left the huddle.</h2><p class="sub">It is still going. Nothing is heard from you.</p><button class="btn" data-ha="rejoin">Join</button> <button class="btn" data-ha="chat">Open the chat</button></div></div>`;

  const gateView = (g: NonNullable<typeof s.gate>): string => {
    const title = !g.hears && !g.speaks ? "Voice is not connected" : g.hears ? "Agents can not speak yet" : "Agents can not hear you yet";
    const why = !g.hears && !g.speaks ? "Agents can not hear you or speak without a voice key." : g.hears ? "They would answer in writing." : "Add a voice key of your own, and they can.";
    const admin = !g.speaks && !g.mayManage ? " An admin can add an ElevenLabs key in Console, Voice." : "";
    const add = host.canConnect && (!g.hears || g.mayManage) ? '<button class="btn" data-ha="connect">Connect voice</button> ' : "";
    return `<div class="ha"><div class="ha-c"><h2>${title}</h2><p class="sub">${why}${admin}</p>${add}<button class="btn" data-ha="voiceless-join">${g.hears ? "Join anyway" : "Join without voice"}</button></div></div>`;
  };

  const html = (): string => {
    if (s.left) return leftView();
    if (s.gate) return gateView(s.gate);
    if (s.error) return `<div class="hd"><div class="hd-top"><div class="t">${esc(s.error)}</div></div><button class="btn" data-ha="reload">Try again</button></div>`;
    switch (s.view) {
      case "voices": return voicesView();
      case "voice": return s.ended ? afterView() : voiceView();
      case "ring": return ringView();
      case "plan": return planView();
      case "transcript": return trView();
      case "calls": return callsView();
      case "phone": return s.onCall ? (s.ended ? afterView() : callView()) : phoneView();
      default: return s.ended ? afterView() : callView();
    }
  };

  /** the id an action names: the live huddle once joined, else the one this mounted on */
  const hid = (): string => s.huddleId ?? id;
  const callId = (): string => s.phone?.callId ?? "";
  const ack = async (a: string, input: unknown): Promise<boolean> => { try { const r = (await host.data.act(a, input)) as { ok?: boolean }; return r.ok !== false; } catch { return false; } };

  const press = async (a: string, d: Record<string, string>): Promise<void> => {
    const k = d["k"] ?? "";
    switch (a) {
      case "reload": s.error = null; unwatch(); ready = load(); changed(); await ready; return;
      case "chat": open({ kind: "chat", id }); return;
      // out of voice and back to the chat it started from; what was said is already there
      case "typeinstead": await press("leave", {}); open({ kind: "chat", id }); return;
      case "again": s.ended = false; s.after = null; watchCall(); host.onRejoin?.(); break;
      case "rejoin": s.left = false; watchCall(); host.onRejoin?.(); break;
      case "voiceless-join": s.gate = null; s.anyway = true; changed(); host.onRejoin?.(); break;
      case "goal": open({ kind: "goal", id: id }); return;
      case "agent": open({ kind: "agent", id: k }); return;
      case "open": open({ kind: d["kind"] ?? "", id: k }); return;
      case "call": open({ kind: "call", id: k }); return;
      case "vault": open({ kind: "vault", id: "elevenlabs" }); return;
      case "ev": { const x = s.plan?.agenda[Number(d["j"])]?.target; if (x) open({ kind: x.kind, id: x.id, ...(x.start ? { start: x.start } : {}) } as SurfaceTarget); return; }
      case "mute": { const c = s.call; if (!c) break; c.muted = !c.muted; host.onMute?.(c.muted); changed(); if (!(await ack("huddle.mute", { id: hid(), value: c.muted }))) { c.muted = !c.muted; host.onMute?.(c.muted); } act({ type: "mute", value: c.muted }); break; }
      case "bringtoggle": s.bring = !s.bring; break;
      case "bring": { s.bring = false; changed(); const ok = await ack("huddle.bring", { id: hid(), who: k }); if (ok) act({ type: "bring", who: k }); break; }
      case "zoomlink": { const v = s.zoomLink.trim(); if (!v) break; s.bring = false; changed(); if (await ack("huddle.bring", { id: hid(), who: "zoom", link: v })) act({ type: "bring", who: "zoom", link: v }); break; }
      case "voices": s.inVoices = true; s.bring = false; s.voices = (await host.data.get("voices.list")) as Voices; break;
      case "back": s.inVoices = false; break;
      case "hush": host.onHush?.(); return;
      case "leave": { s.bring = false; unwatch(); host.onLeave?.();
        if (await ack(s.call?.mode === "phone" ? "phone.cancel" : "huddle.leave", { id: hid(), callId: callId() })) { try { s.after = (await host.data.get("huddle.after", { id: s.view === "phone" ? "phone" : id })) as After; } catch { s.after = null; } s.ended = true; act({ type: "leave" }); } else { watchCall(); if (s.huddleId) watchSaid(); } break; }
      case "undo": { const c = s.after?.changes.find((x) => x.id === k); if (!c) break; c.undone = !c.undone; changed(); if (!(await ack("huddle.undo", { id, change: k, on: c.undone }))) c.undone = !c.undone; else act({ type: c.undone ? "undo" : "redo", change: k }); break; }
      case "listen": s.listen = !s.listen; changed(); if (s.listen) later(() => { s.listen = false; changed(); }, 9200); break;
      case "read": s.read = !s.read; break;
      case "change": s.menu = s.menu === k ? null : k; break;
      case "play":
        if (s.view === "transcript") { s.trPlay = s.trPlay === Number(k) ? null : Number(k); if (s.trPlay) act({ type: "play", line: Number(k) }); }
        else { s.play = s.play === k ? null : k; if (s.play) { const cur = k; later(() => { if (s.play === cur) { s.play = null; changed(); } }, 2400); } }
        break;
      case "pick": { const v = s.voices?.agents.find((x) => x.id === k); if (v) { const was = v.voice; v.voice = d["v"] ?? was; s.menu = null; changed(); if (await ack("voice.set", { agent: k, voice: d["v"] })) act({ type: "voice", agent: k, voice: d["v"] }); else v.voice = was; } break; }
      case "join": case "later": { s.ring = a; changed(); if (await ack("ring.answer", { id, what: a })) act({ type: a }); break; }
      case "skip": case "keep": { if (!s.plan) break; if (a === "skip") s.plan.skipped = true; else s.plan.kept = true; changed(); await ack("plan.answer", { what: a }); act({ type: a }); break; }
      case "pw": s.planMenu = s.planMenu === k ? null : k; break;
      case "pick2": { s.planMenu = null; changed(); try { s.plan = (await host.data.act("plan.set", { [k]: d["v"] })) as Plan; } catch { s.planMenu = null; } const p = s.plan; if (p) act({ type: "schedule", day: p.day, time: p.time, len: p.len, cal: p.cal }); break; }
      case "wd": s.trFix = { line: Number(d["li"]), orig: d["w"] ?? "", val: d["w"] ?? "" }; break;
      case "fxok": await fix(); break;
      case "fxno": s.trFix = null; break;
      case "rich": s.trRich = !s.trRich; break;
      case "jump": s.trPlay = Number(k); act({ type: "play", line: Number(k) }); break;
      case "rec": { const c = s.call; if (!c) break; const v = !c.recorded; c.recorded = v; changed(); if (await ack("phone.record", { id, callId: callId(), value: v })) act({ type: "record", value: v }); else c.recorded = !v; break; }
      case "ph-answer": { if (!(await ack("phone.answer", { id, callId: callId() }))) break; s.onCall = true; s.ended = false; watchCall(); act({ type: "answer" }); break; }
      case "ph-later": case "ph-mira": case "ph-dial": case "ph-not": case "ph-cb": case "ph-text": {
        const m: Record<string, [string, string | null, SurfaceAction]> = { "ph-later": ["later", "later", { type: "later" }], "ph-mira": ["mira", "mira", { type: "agent-answer", agent: "mira" }], "ph-dial": ["dial", "dialing", { type: "dial", number: "+1 415 555 0142" }], "ph-not": ["cancel", null, { type: "cancel" }], "ph-cb": ["callback", "callback", { type: "callback" }], "ph-text": ["text", "text", { type: "text-back", agent: "mira" }] };
        const [what, st, ev] = m[a]!; s.phoneState = st; changed();
        if (await ack("phone." + what, { id, callId: callId() })) act(ev); else s.phoneState = null; break;
      }
      case "ph-listen": s.phoneState = s.phoneState === "playing" ? null : "playing"; break;
      default: return;
    }
    changed();
  };

  const fix = async (): Promise<void> => {
    const f = s.trFix; if (!f) return;
    const v = f.val.trim();
    if (v && v !== f.orig) {
      if (await ack("transcript.fix", { id, from: f.orig, to: v })) { s.tr = (await host.data.get("transcript.get", { id })) as Transcript; act({ type: "spell", from: f.orig, to: v }); }
    }
    s.trFix = null;
  };

  const type = (field: "fx" | "zl", value: string): void => { if (field === "fx" && s.trFix) s.trFix.val = value; else if (field === "zl") s.zoomLink = value; };

  const say = (text: string): boolean => {
    const v = text.trim(); if (!v) return false;
    if (s.view === "calls" && s.calls) { const c = s.calls; c.q = v; void track(host.data.get("calls.find", { q: v }).then((f) => { c.found = f as FoundCall[]; changed(); })); return true; }
    if (s.view === "plan" && s.plan) { void track(host.data.act("agenda.add", { text: v }).then((p) => { s.plan = p as Plan; changed(); act({ type: "agenda-add", text: v }); })); return true; }
    return false;
  };
  const watchSaid = (): void => {
    stopSaid ??= host.data.watch("huddle.said", { id }, (v) => { s.lines = Array.isArray(v) ? (v as Line[]) : []; host.onSaid?.(s.lines); changed(); });
  };
  /** The huddle as the server has it now: null when none runs here, undefined when the answer does not say (a sample). */
  const running = async (): Promise<HuddleRoom | null | undefined> => ((await host.data.act("huddle.now", { id })) as { huddle?: HuddleRoom | null }).huddle;
  const end = (): void => { s.ended = true; s.bring = false; s.note = null; unwatch(); host.onLeave?.(); changed(); };
  const seated = async (h: HuddleRoom): Promise<boolean> => {
    const me = ((await host.data.get("session.me")) as { id?: string } | null)?.id;
    return h.parties.some((p) => p.who === me && p.state === "in");
  };
  const stillIn = async (): Promise<boolean> => {
    const h = await running();
    if (h === undefined || !s.me || h?.parties.some((p) => p.who === s.me && p.state === "in")) return true;
    end();
    return false;
  };
  /** Is a voice service missing? A server that can not say keeps nobody out. */
  const unvoiced = async (): Promise<boolean> => {
    type Voice = { source?: unknown; speaks?: unknown; mayManage?: unknown } | null;
    let v: Voice;
    try { v = (await host.data.act("huddle.voice", undefined)) as Voice; } catch { return false; }
    const hears = v?.source !== "none", speaks = v?.speaks !== false;
    s.gate = hears && speaks ? null : { hears, speaks, mayManage: v?.mayManage === true };
    if (s.gate) unanswered.add(id); else unanswered.delete(id);
    changed();
    return s.gate !== null;
  };
  const joinLive = async (again = false): Promise<HuddleRoom | null> => {
    let r: unknown;
    if (again) {
      try {
        const h = await running();
        // the voice question was still open when the window was drawn anew: no huddle was started, so none has ended
        if (h === null && unanswered.has(id)) { if (await unvoiced()) return null; }
        else if (h === null) { end(); return null; }
        if (h && !(await seated(h))) { s.left = true; unwatch(); changed(); return null; }
      }
      catch { s.error = "This could not be loaded. Nothing was changed."; changed(); return null; }
    } else if (!s.anyway && (await unvoiced())) return null;
    try { r = await host.data.act("huddle.join", { threadId: id }); }
    catch (e) { const why = (e as { sentence?: unknown }).sentence; s.error = typeof why === "string" ? why : "The huddle could not be joined. Nothing was changed."; changed(); return null; }
    const ans = r as { huddle?: HuddleRoom; ice?: Ice } | null;
    const room = ans?.huddle;
    s.ice = ans?.ice && Array.isArray(ans.ice.servers) ? ans.ice : null;
    if (!room || !Array.isArray(room.parties)) return null; // a sample has no room to join
    unanswered.delete(id);
    s.huddleId = room.huddleId; s.call = named(callFromHuddle(room, s.me, s.call)); stopLines?.(); stopLines = null; s.lines = []; watchSaid(); changed();
    // who I am decides which seat is mine (mute, the audio links), so it is waited for, but never for long
    const names = readNames();
    if (!s.me) await Promise.race([names, new Promise<void>((done) => later(done, 4000))]);
    s.call = named(callFromHuddle(room, s.me, s.call)); changed();
    return room;
  };
  const setRoster = (h: HuddleRoom): void => { if (s.huddleId && h.huddleId !== s.huddleId) return; s.call = named(callFromHuddle(h, s.me, s.call)); changed(); };

  const hint = (): string => (s.view === "calls" ? "Describe a call to find it" : s.view === "plan" ? "Add a line to the agenda" : "Ask or change this call");

  return {
    state: s, get ready() { return ready; }, html, press: (a, d) => track(press(a, d)), type, say, hint, joinLive: (again) => track(joinLive(again)), stillIn: () => track(stillIn()), setRoster,
    setView: (v) => { const nv = asView(v); if (nv !== s.view) { s.view = nv; s.error = null; unwatch(); ready = load(); } },
    setWidth: (w) => { if (w !== s.width) { s.width = w; changed(); } },
    settle: async () => { await ready; while (pending.size) await Promise.allSettled([...pending]); },
    destroy: () => { unwatch(); },
  } as Model;
}

