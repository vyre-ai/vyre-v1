// The Huddle surface on real capabilities: each name of queries.ts mapped to ONE capability, the way the shared live provider reads it.
// A name with no capability behind it is left out; the provider then answers "not available yet" (see GAPS.md).
// Recording: `phone.record` asks for `telephony.record` and never sets consent; the server may refuse a start, and then the surface leaves the line as it was.
import { clockIn, dateIn, deviceZone } from "../../../../lib/zones.ts";
import type { LiveMaps } from "../provider/types.ts";
import type { Call, FoundCall, HuddleRoom, Line, PhoneIn, PhoneState, Transcript, TrLine, Voices } from "./queries.ts";
import { callFromHuddle } from "./roster.ts";
import { SPEECH_VOICES, voicesFor } from "../../../../lib/speech.ts";

type Rec = Record<string, unknown>;
const rec = (x: unknown): Rec => (x && typeof x === "object" ? (x as Rec) : {});
const list = (x: unknown): Rec[] => (Array.isArray(x) ? x.map(rec) : []);
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const num = (x: unknown): number => (typeof x === "number" ? x : 0);
const at = (ms: number): string => (ms ? `${dateIn(ms, deviceZone())} ${clockIn(ms, deviceZone())}` : "");

export const maps: LiveMaps = {
  get: {
    // the room as it stands: who is in, who is muted, who holds the floor (huddles.get by the thread this mounted on)
    "huddle.call": {
      cap: "huddles.get",
      input: (i) => ({ threadId: str(rec(i)["id"]) }),
      out: (raw, i): Call => {
        const h = rec(raw)["huddle"] as HuddleRoom | null;
        if (!h) throw new Error("There is no huddle yet.");
        return callFromHuddle(h, str(rec(i)["me"]));
      },
    },
    // what has been said: a call's own transcript, so the lines show beyond who is in the room (the call is the meeting with this id)
    "huddle.lines": {
      cap: "meetings.transcript.get",
      input: (i) => ({ meetingId: str(rec(i)["id"]) }),
      out: (raw): Line[] => list(rec(raw)["segments"] ?? rec(raw)["lines"]).map((s) => ({ who: str(s["speaker"]), text: str(s["text"]) })),
    },
    "huddle.people": { cap: "members.list", input: () => ({}), out: (raw) => list(rec(raw)["people"]).map((m) => ({ id: str(m["id"]), name: str(m["name"]) })) },
    "huddle.said": {
      cap: "chat.messages.list",
      input: (i) => ({ threadId: str(rec(i)["id"]), limit: 30 }),
      out: (raw): Line[] => list(rec(raw)["messages"]).filter((m) => str(m["body"])).map((m) => ({ id: str(m["messageId"]), who: str(rec(m["author"])["id"]), agent: rec(m["author"])["kind"] === "agent", text: str(m["body"]) })),
    },
    "voices.list": {
      cap: "agents.list",
      input: () => ({}),
      out: (raw): Voices => {
        const agents = list(rec(raw)["agents"]);
        const has = voicesFor(agents.map((a) => ({ id: str(a["agentId"]), voice: str(a["voice"]) || undefined })));
        const named = (id: string): string => SPEECH_VOICES.find((v) => v.id === id)?.name ?? "";
        return { agents: agents.map((a) => ({ id: str(a["agentId"]), name: str(a["name"]), role: str(a["role"]), voice: named(has.get(str(a["agentId"])) ?? "") })), options: SPEECH_VOICES.map((v) => v.name), canPlay: false };
      },
    },
    "phone.get": {
      cap: "telephony.call.list",
      input: () => ({ limit: 10 }),
      out: (raw): PhoneState => {
        const calls = list(rec(raw)["calls"]);
        const c = calls.find((x) => x["state"] === "ringing" && x["direction"] === "in") ?? calls.find((x) => x["state"] === "voicemail") ?? calls[0];
        if (!c) throw new Error("There is no call.");
        const vm = c["state"] === "voicemail" || c["state"] === "missed";
        const p: PhoneState = { callId: str(c["id"]), mode: vm ? "voicemail" : c["direction"] === "out" ? "outgoing" : "incoming", who: str(c["direction"]) === "out" ? str(c["to"]) : str(c["from"]), org: "", line: at(num(c["startedAt"])), notes: [] };
        if (vm) { p.summary = ""; p.said = ""; p.length = String(num(c["durationSec"])) + " s"; }
        return p;
      },
    },
    "calls.find": {
      cap: "meetings.list",
      input: () => ({ limit: 50 }),
      out: (raw, i): FoundCall[] => {
        const q = str(rec(i)["q"]).toLowerCase().split(/\s+/).filter((w) => w.length > 2);
        return list(rec(raw)["meetings"])
          .filter((m) => !q.length || q.some((w) => str(m["title"]).toLowerCase().includes(w)))
          .map((m) => ({ id: str(m["id"]), when: at(num(m["startsAt"])), len: m["endsAt"] ? Math.round((num(m["endsAt"]) - num(m["startsAt"])) / 60000) + " min" : "", decided: [str(m["title"])], title: "", why: q.length ? "The title matches" : "" }));
      },
    },
    "transcript.get": {
      cap: "meetings.transcript.get",
      input: (i) => ({ meetingId: str(rec(i)["id"]) }),
      out: (raw): Transcript => {
        const t = rec(raw);
        const lines: TrLine[] = list(t["segments"] ?? t["lines"]).map((s, n) => ({ n: n + 1, who: str(s["speaker"]), whoName: str(s["speaker"]), at: String(Math.floor(num(s["startSec"]) / 60)) + ":" + String(Math.floor(num(s["startSec"]) % 60)).padStart(2, "0"), text: str(s["text"]) }));
        return { head: "Call", sub: "", lines, unsure: [], decided: [], checked: null, kept: null };
      },
    },
  },
  act: {
    "voice.set": { cap: "agents.update", input: (i) => ({ agentId: str(rec(i)["agent"]), patch: { voice: SPEECH_VOICES.find((v) => v.name === rec(i)["voice"])?.id ?? "" }, idempotencyKey: crypto.randomUUID() }), out: () => ({ ok: true }) },
    "huddle.voice": { cap: "talk.status", input: () => ({}), out: (a) => a },
    "huddle.listen": { cap: "talk.session", input: () => ({}), out: (a) => a },
    "huddle.listened": { cap: "talk.session_end", input: (i) => i, out: () => ({ ok: true }) },
    "huddle.heard": { cap: "huddles.heard", input: (i) => ({ huddleId: str(rec(i)["id"]), text: str(rec(i)["text"]), idempotencyKey: crypto.randomUUID() }), out: () => ({ ok: true }) },
    "huddle.speaking": { cap: "huddles.speaking", input: (i) => ({ huddleId: str(rec(i)["id"]), on: rec(i)["on"] === true }), out: () => ({ ok: true }) },
    "huddle.read": { cap: "huddles.read_reply", input: (i) => ({ huddleId: str(rec(i)["id"]), messageId: str(rec(i)["messageId"]) }), out: () => ({ ok: true }) },
    // opening the huddle of a thread, or joining the live one; a full room refuses in plain words ("Huddles hold up to 4 people for now.")
    "huddle.join": { cap: "huddles.start", input: (i) => ({ threadId: str(rec(i)["threadId"]) }), out: (a) => a },
    "huddle.signal": { cap: "huddles.signal", input: (i) => i },
    // fresh relay credentials (30 minutes), asked for at half their life
    "huddle.now": { cap: "huddles.get", input: (i) => ({ threadId: str(rec(i)["id"]) }), out: (a) => a },
    "huddle.beat": { cap: "huddles.beat", input: (i) => ({ huddleId: str(rec(i)["id"]) }), out: () => ({ ok: true }) },
    "huddle.ice": { cap: "huddles.ice", input: (i) => ({ huddleId: str(rec(i)["huddleId"]) }), out: (a) => a },
    // the huddle's own controls (branch v2-huddles, names from b4-model): the surface's id is the huddle's id
    "huddle.mute": { cap: "huddles.mute", input: (i) => ({ huddleId: str(rec(i)["id"]), on: rec(i)["value"] === true }), out: () => ({ ok: true }) },
    "huddle.leave": { cap: "huddles.leave", input: (i) => ({ huddleId: str(rec(i)["id"]) }), out: () => ({ ok: true }) },
    // bringing in a person of the Space is a member; a Zoom link is a link. An outside guest is outward and the Gate holds it (act send).
    "huddle.bring": {
      cap: "huddles.bring",
      input: (i) => { const o = rec(i), link = str(o["link"]); return link ? { huddleId: str(o["id"]), via: "link", contact: link } : { huddleId: str(o["id"]), via: "member", member: str(o["who"]) }; },
      out: () => ({ ok: true }),
    },
    "phone.answer": { cap: "telephony.answer", input: (i) => ({ callId: (i as PhoneIn).callId ?? "" }), out: () => ({ ok: true }) },
    "phone.later": { cap: "telephony.decline", input: (i) => ({ callId: (i as PhoneIn).callId ?? "", toVoicemail: true }), out: () => ({ ok: true }) },
    "phone.cancel": { cap: "telephony.hangup", input: (i) => ({ callId: (i as PhoneIn).callId ?? "" }), out: () => ({ ok: true }) },
    // no consent is passed: the server asks for it and may refuse
    "phone.record": { cap: "telephony.record", input: (i) => ({ callId: (i as PhoneIn).callId ?? "", action: (i as PhoneIn).value === false ? "stop" : "start" }), out: () => ({ ok: true }) },
  },
};
