// Every piece of data the Huddle surface reads and every action it takes. The surface calls nothing else (surface rule 5).
// The live call is one watched query: the server (or the sample's script) pushes a new snapshot when someone speaks, a keep is added, or a person joins.
// No audio is played here. The call's voice runs in the app's talk session (see live.ts and GAPS.md); this surface shows who is in it and what was said.

export interface Member {
  id: string;
  name: string;
  /** an agent's job, or "You", or a guest's full name and "guest" */
  role: string;
  agent: boolean;
}

/** The room as the product states it: who is in, muted, speaking, and who holds the floor. */
export interface HuddleRoom {
  huddleId: string;
  threadId: string;
  state: "live" | "ended";
  floor?: string;
  parties: { who: string; kind: "person" | "agent" | "outside"; name?: string; muted: boolean; speaking: boolean; state: "invited" | "in" | "left" }[];
}

/** A relay the Space hosts, with credentials that do not last. */
export interface IceServer { urls: string[]; username: string; credential: string }
/** The relay credentials and how many seconds they have left. */
export interface Ice { servers: IceServer[]; ttl: number }

export interface Line {
  who: string;
  text: string;
  /** the chat message it is, and whether an agent wrote it (a huddle's lines are the chat's own) */
  id?: string;
  agent?: boolean;
}

export interface Keep {
  /** a short label above the line ("Promise", "Price"), phone calls only */
  label?: string;
  text: string;
}

/** The page an agent points at during a huddle: a few rows, one of which is ringed when someone points. */
export interface SharedPage {
  title: string;
  rows: { id: string; a: string; b: string }[];
}

/** One snapshot of a live call (a huddle, a Zoom with a guest, or a phone call). */
export interface Call {
  id: string;
  mode: "huddle" | "zoom" | "phone";
  /** the goal the huddle is about (the title is pressable) or, on the phone, the person's name and company */
  project: string;
  /** "Huddle, 4 min" */
  sub: string;
  /** the guest's company in a Zoom, for the top line */
  zoomWith?: string;
  cast: Member[];
  /** who has the floor now; null when nobody does */
  speaking: string | null;
  /** the last three lines, oldest first */
  captions: Line[];
  /** "So far" (what the call changed), "Mira's notes" in a Zoom, "Mira keeps" on the phone */
  keeps: Keep[];
  muted: boolean;
  /** people and agents that could be brought in */
  bringable: Member[];
  /** a phone call: whether it is recorded and the guest was told */
  recorded?: boolean;
  /** a huddle that points: the shared page and the row being pointed at */
  page?: SharedPage;
  pointing?: string | null;
}

export interface Change {
  id: string;
  text: string;
  /** what it changes, as a pressable name */
  to: { label: string; kind: string; id: string };
  owner: string;
  ownerName: string;
  task: { label: string; id: string };
  undone: boolean;
}

/** What a call left behind. */
export interface After {
  title: string;
  sub: string;
  changes: Change[];
  /** "Mira updated the plan. Next report at 17:00." */
  by: string;
  by_who: string;
  length: string;
  transcript: Line[];
  /** for a phone call: the things Mira kept, as tasks */
  phone?: boolean;
}

export interface Voices {
  agents: { id: string; name: string; role: string; voice: string }[];
  options: string[];
  /** false where there is nothing recorded to play */
  canPlay?: boolean;
}

export interface Ring {
  title: string;
  line: string;
  who: Member[];
  agenda: string[];
}

export interface Plan {
  day: string;
  time: string;
  len: string;
  cal: string;
  options: { day: string[]; time: string[]; len: string[]; cal: string[] };
  chair: Member;
  members: Member[];
  agenda: { who: string; whoName: string; agent: boolean; text: string; opens: string; target?: { kind: string; id: string; start?: string[] } }[];
  /** nothing needs a call this week */
  empty: boolean;
  skipped: boolean;
  kept: boolean;
}

export interface TrLine {
  n: number;
  who: string;
  whoName: string;
  at: string;
  text: string;
}
export interface Transcript {
  head: string;
  sub: string;
  lines: TrLine[];
  /** words the speech to text was unsure of */
  unsure: string[];
  decided: { text: string; who: string; whoName: string; line: number }[];
  /** what Vyre checked: names, numbers, promises */
  checked: { name: string; person: { label: string; id: string }; number: { said: string; table: string; id: string }; promises: { label: string; who: string; id: string }[] } | null;
  kept: { from: string; to: string } | null;
}

export interface FoundCall {
  id: string;
  when: string;
  len: string;
  decided: string[];
  title: string;
  why: string;
}

export interface PhoneState {
  mode: "incoming" | "outgoing" | "voicemail";
  /** the phone call this is, so an action can name it */
  callId?: string;
  /** the agent that may take the call or answer it by text, when the product has one for this number */
  agent?: { id: string; name: string };
  who: string;
  org: string;
  /** one line under the name */
  line: string;
  /** the notes shown before an outgoing call */
  notes: string[];
  /** the voicemail's summary and what was said */
  summary?: string;
  said?: string;
  length?: string;
  /** the line saying what Mira will do if she takes the call */
  hint?: string;
}

export interface Ack {
  ok: boolean;
  /** the server's words when it did not do it */
  note?: string;
}

/** What a phone action carries: the surface's id, the call it is about, and for Record whether to record. */
export interface PhoneIn { id: string; callId?: string; to?: string; value?: boolean }

export type Queries = {
  "huddle.call": { in: { id: string }; out: Call };
  /** what has been said, oldest first: a call's own transcript, read apart from who is in the room */
  "huddle.lines": { in: { id: string }; out: Line[] };
  "huddle.after": { in: { id: string }; out: After };
  "voices.list": { in: undefined; out: Voices };
  "ring.get": { in: { id: string }; out: Ring };
  "plan.get": { in: undefined; out: Plan };
  "transcript.get": { in: { id: string }; out: Transcript };
  "calls.find": { in: { q: string }; out: FoundCall[] };
  "phone.get": { in: { id: string }; out: PhoneState };
  /** Open the huddle of a thread (or join the one that is live). A refusal is a sentence, for example the full line. */
  /** the chat's lines, read while the huddle is on */
  "huddle.said": { in: { id: string }; out: Line[] };
  "huddle.people": { in: undefined; out: { id: string; name: string }[] };
  "huddle.listen": { in: undefined; out: { provider: string; url: string; protocols: string[]; context?: string; source: "own" | "space"; expiresIn: number; sessionId?: string } };
  "huddle.listened": { in: { sessionId: string }; out: { ok: boolean } };
  "huddle.heard": { in: { id: string; text: string }; out: { ok: boolean } };
  "huddle.speaking": { in: { id: string; on: boolean }; out: { ok: boolean } };
  "huddle.read": { in: { id: string; messageId: string }; out: { ok: boolean } };
  "huddle.voice": { in: undefined; out: { source?: "own" | "space" | "none"; speaks?: boolean; mayManage?: boolean } };
  "huddle.join": { in: { threadId: string }; out: { huddle: HuddleRoom; ice?: Ice } };
  /** Fresh relay credentials (they last 30 minutes): asked for again at half their life. null: the Space has no relay. */
  "huddle.ice": { in: { huddleId: string }; out: { ice: Ice | null } };
  /** One signal to one person of the mesh (an offer, an answer, a candidate, bye). */
  "huddle.signal": { in: { huddleId: string; to: string; kind: "offer" | "answer" | "ice" | "bye"; data?: unknown }; out: Ack };
  "huddle.mute": { in: { id: string; value: boolean }; out: Ack };
  "huddle.bring": { in: { id: string; who: string; link?: string }; out: Ack };
  "huddle.leave": { in: { id: string }; out: Ack };
  "huddle.undo": { in: { id: string; change: string; on: boolean }; out: Ack };
  "voice.set": { in: { agent: string; voice: string }; out: Ack };
  "ring.answer": { in: { id: string; what: "join" | "later" }; out: Ack };
  "plan.set": { in: { day?: string; time?: string; len?: string; cal?: string }; out: Plan };
  "plan.answer": { in: { what: "skip" | "keep" }; out: Ack };
  "agenda.add": { in: { text: string }; out: Plan };
  "transcript.fix": { in: { id: string; from: string; to: string }; out: Ack };
  "phone.answer": { in: PhoneIn; out: Ack };
  "phone.later": { in: PhoneIn; out: Ack };
  "phone.mira": { in: PhoneIn; out: Ack };
  "phone.dial": { in: PhoneIn; out: Ack };
  "phone.cancel": { in: PhoneIn; out: Ack };
  "phone.callback": { in: PhoneIn; out: Ack };
  "phone.text": { in: PhoneIn; out: Ack };
  "phone.record": { in: PhoneIn; out: Ack };
};
