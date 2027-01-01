// The sample set for Team: the harness and the tests. Never used on a live Space. What a test changes is kept per provider.
import type { SampleHelpers, SampleSet } from "../provider/types.ts";
import type { Line, Member, Profile } from "./queries.ts";

const T = Date.UTC(2026, 11, 17, 9, 0, 0);
const member = (id: string, name: string, role: string, o: Partial<Member> = {}): Member => ({ id, name, role, face: `f.${id}`, ownerId: id === "otto" ? "usr_priya" : "usr_jordan", status: "asleep", outside: false, assistant: false, ...o });

interface World {
  members: Member[];
  lines: Record<string, Line[]>;
  taught: Record<string, string[]>;
  made: number;
  voice: Record<string, string>;
  model: Record<string, string>;
  out: string[];
  in: Record<string, string[]>;
}
const worlds = new WeakMap<SampleHelpers, World>();
function world(h: SampleHelpers): World {
  let w = worlds.get(h);
  if (!w) {
    w = {
      in: { mira: ["p_clinics"] },
      members: [
        member("mira", "Mira", "Builder", { team: "Sales", status: "working" }),
        member("sage", "Sage", "Researcher", { team: "Sales" }),
        member("rook", "Rook", "Keeps the systems running", { status: "paused" }),
        member("otto", "Otto", "Reviews what goes out", { status: "awake" }),
        member("simba", "Simba", "Works from the terminal", { outside: true, status: "awake" }),
      ],
      lines: {
        mira: [
          { act: "read", title: "Read files and pages", asks: false },
          { act: "draft", title: "Write drafts", asks: false },
          { act: "send", title: "Send mail", asks: true },
          { act: "pay", title: "Spend money", asks: true, locked: "Money always asks a person." },
        ],
      },
      taught: { mira: ["One question per email, never two"] },
      made: 0,
      model: {},
      voice: { otto: "21m00Tcm4TlvDq8ikWAM" },
      out: [],
    };
    worlds.set(h, w);
  }
  return w;
}

const idOf = (i: unknown): string => (i as { id: string }).id;
const one = (h: SampleHelpers, i: unknown): Member => world(h).members.find((m) => m.id === idOf(i))!;
const ok = { ok: true } as const;

const PROJECTS = [{ id: "p_clinics", name: "Clinic outreach" }, { id: "p_demo", name: "Demo calls" }, { id: "p_price", name: "Price page" }];

export const sample: SampleSet = {
  "session.me": { id: "usr_jordan", name: "Jordan" },
  "team.active": { people: [{ id: "usr_jordan", name: "Jordan", owner: true }, { id: "usr_priya", name: "Priya", owner: false }, { id: "usr_sam", name: "Sam", owner: false }] },
  "team.suspended": (_i, h) => ({ people: world(h).out.map((id) => ({ id, name: "Priya", owner: false })) }),
  "team.suspend": (i, h) => (world(h).out.push(idOf(i)), ok),
  "team.letback": (i, h) => ((world(h).out = world(h).out.filter((x) => x !== idOf(i))), ok),
  "session.principals": [
    { id: "usr_jordan", name: "Jordan", kind: "person" },
    { id: "usr_priya", name: "Priya", kind: "person" },
    { id: "usr_sam", name: "Sam", kind: "person" },
  ],
  "team.presence": {
    people: [
      { personId: "usr_jordan", state: "online", lastSeenAt: T },
      { personId: "usr_priya", state: "online", lastSeenAt: T - 60_000 },
      { personId: "usr_sam", state: "offline", lastSeenAt: T - 40 * 60_000 },
    ],
  },
  "team.account": { role: "Owner" },
  "team.list": (_i, h) => ({ members: world(h).members.map((m) => ({ ...m })) }),
  "team.profile": (i, h): Profile => ({
    ...one(h, i),
    ...(world(h).model[idOf(i)] === "" ? {} : { model: world(h).model[idOf(i)] ?? "claude-sonnet-5-5" }),
    computer: idOf(i) === "mira",
    voice: world(h).voice[idOf(i)] ?? "",
    tools: { allowed: [], denied: [] },
    vaultKeys: idOf(i) === "mira" ? ["Mail"] : [],
  }),
  "team.lines": (i, h) => ({ lines: (world(h).lines[idOf(i)] ?? []).map((l) => ({ ...l })) }),
  "team.skills": (i) => ({ skills: idOf(i) === "mira" ? [{ name: "Clinic emails", summary: "Writes the first email to a clinic.", own: true }] : [] }),
  "team.in_projects": (i, h) => ({ projects: PROJECTS.filter((p) => world(h).in[idOf(i)]?.includes(p.id)) }),
  "team.free_projects": (i, h) => ({ projects: PROJECTS.filter((p) => !world(h).in[idOf(i)]?.includes(p.id)) }),
  "team.project_add": (i, h) => ((world(h).in[idOf(i)] ??= []).push((i as { project: string }).project), ok),
  "team.models": { models: [{ id: "claude-sonnet-5-5" }, { id: "claude-opus-5-5" }] },
  "team.model": (i, h) => ((world(h).model[idOf(i)] = (i as { model: string }).model), ok),
  "team.taught": (i, h) => ({ lines: [...(world(h).taught[idOf(i)] ?? [])] }),
  "team.chats": (i) => ({
    chats:
      idOf(i) === "mira"
        ? [
            { id: "t_main", title: "Mira", line: "Morning. Three things for today", at: T - 10 * 60_000, working: false, main: true, shared: false, with: [] },
            { id: "t_emails", title: "Version 3 of the clinic email", line: "Ready for your OK", at: T - 40 * 60_000, working: false, main: false, shared: false, with: [], projectId: "p_clinics" },
            { id: "t_list", title: "Clinics to write to", line: "Adding the last twenty", at: T - 3 * 3600_000, working: true, main: false, shared: false, with: [] },
            { id: "t_price", title: "What to charge", line: "Priya: lower for the first ten", at: T - 5 * 3600_000, working: false, main: false, shared: true, with: ["usr_priya"] },
          ]
        : [],
  }),
  "team.jobs": (i) => {
    const all = idOf(i) === "mira" ? Array.from({ length: 13 }, (_, n) => ({ id: `tsk_${n}`, title: n ? `Batch ${13 - n} of the clinic emails` : "Write version 3 of the clinic email", line: n ? "40 sent" : "One question, and a shorter subject line", at: T - (n + 1) * 5 * 3600_000, ...(n === 1 ? {} : { thread: "t_emails" }) })) : [];
    return { jobs: all, total: all.length };
  },
  "team.did": (i) => {
    const { cursor } = i as { cursor?: string };
    if (idOf(i) !== "mira") return { posts: 0, answers: 0, thanks: 0, did: [] };
    const did = [
      { id: "pst_1", text: "Version 3 is written. Otto, please check it against the six criteria.", answer: false, place: "project", projectId: "p_clinics", thanks: 0, at: T - 4 * 60_000 },
      { id: "pst_2", text: "That explains Tuesday. I will move one batch to 09:00 and compare.", answer: true, place: "everyone", thanks: 2, at: T - 10 * 60_000 },
      { id: "pst_3", text: "The list is ready. 120 clinics, and 4 had no email.", answer: true, place: "project", projectId: "p_gone", thanks: 0, at: T - 26 * 3600_000 },
    ];
    return { posts: 1, answers: 2, thanks: 2, did: cursor ? did.slice(2) : did.slice(0, 2), ...(cursor ? {} : { next: "2" }) };
  },
  "team.waiting": { asking: false },
  "team.projects": { names: { p_clinics: "Clinic outreach" } },
  "team.asks": (_i, h) => ({ asks: world(h).members.some((m) => m.id === "mira") ? [{ thread: "t_emails", text: "Send version 3 to 40 clinics?" }, { thread: "", text: "Publish the price page?", by: "otto", kind: "approve" }] : [] }),
  "team.busy": { chats: [{ title: "Clinics to write to", agents: ["mira"] }] },
  "team.main": (i) => ({ threadId: idOf(i) === "mira" ? "t_main" : `t_main_${idOf(i)}` }),
  "team.post": ok,
  "team.join_line": { url: "https://northwind.example/mcp", claudeCode: "claude mcp add --transport http vyre https://northwind.example/mcp" },
  "team.draft": (i) => ({ role: "Developer", team: "Dev", instructions: `Reviews changes and fixes bugs. ${(i as { sentence: string }).sentence}`, drafted: true, similar: [] }),
  "team.draft_from": (i) => {
    const { threadId } = i as { threadId: string };
    if (threadId === "gone") throw Object.assign(new Error("gone"), { sentence: "That chat is not here any more." });
    if (threadId === "unread") return { drafted: false };
    return { role: "Looks after the shop", instructions: "## How it is built\nTwo containers and a database.\n\n## Rules\nAsk before a deploy.", drafted: true };
  },
  "team.create": (i, h) => {
    const n = i as { name: string; role: string; team?: string };
    const w = world(h);
    const id = `new${++w.made}`;
    w.members.push(member(id, n.name || n.role, n.role, n.team ? { team: n.team } : {}));
    return { id };
  },
  "team.hello": (i) => ({ threadId: `t_main_${idOf(i)}` }),
  "team.rename": (i, h) => ((one(h, i).name = (i as { name: string }).name), ok),
  "team.face": (i, h) => ((one(h, i).face = (i as { face: string }).face), ok),
  "team.voice": (i, h) => {
    const { voice } = i as { voice: string };
    if (Object.entries(world(h).voice).some(([id, v]) => v === voice && id !== idOf(i))) throw new Error("Otto already has that voice. Pick another one.");
    world(h).voice[idOf(i)] = voice;
    return ok;
  },
  "team.role": (i, h) => ((one(h, i).role = (i as { role: string }).role), ok),
  "team.join": (i, h) => ((one(h, i).team = (i as { team: string }).team), ok),
  "team.line": (i, h) => {
    const { act, asks } = i as { act: string; asks: boolean };
    const l = world(h).lines[idOf(i)]?.find((x) => x.act === act);
    if (l) l.asks = asks;
    return ok;
  },
  "team.teach": (i, h) => (((world(h).taught[idOf(i)] ??= []).push((i as { line: string }).line)), ok),
  "team.forget": (i, h) => {
    const w = world(h);
    w.taught[idOf(i)] = (w.taught[idOf(i)] ?? []).filter((l) => l !== (i as { line: string }).line);
    return ok;
  },
  "team.pause": (i, h) => ((one(h, i).status = "paused"), ok),
  "team.resume": (i, h) => ((one(h, i).status = "asleep"), ok),
  "team.remove": (i, h) => {
    const w = world(h);
    w.members = w.members.filter((m) => m.id !== idOf(i));
    return ok;
  },
};
