// One agent's page: Threads first when there are any, About otherwise, and Work: what it did. A person's page. Every string from data goes through esc().
import { looksLikeDescription, suggestName } from "../../../../lib/words/agent-name.ts";
import { modelName } from "../../../../lib/model-names.ts";
import { esc } from "../esc.ts";
import { bigFace, face } from "./face.ts";
import { initials, stateOf, statusWord } from "./list.ts";
import type { Everyone, Person, Sheet } from "./model.ts";
import { projectsLine } from "./projects.ts";
import type { Free } from "./projects.ts";
import type { Chat, Line, Model } from "./queries.ts";
import { ago } from "./when.ts";
import { workHtml } from "./work.ts";
import type { Work } from "./work.ts";

export type Tab = "threads" | "work" | "about";
export interface Look {
  tab: Tab;
  now: number;
  me: string;
  /** this person may change, pause and remove the agent */
  manage: boolean;
  /** the Remove question is open */
  asking: boolean;
  /** a role, team or rule box, or the list of models or projects, is open */
  editing: "" | "role" | "team" | "rule" | "model" | "project";
  /** the models to pick from: none while they are read, "failed" when they could not be */
  models?: Model[] | "failed" | null;
  /** the projects to add it to */
  free?: Free;
  teams: string[];
  /** what the agent did, read when Work is opened */
  work: Work;
}

export const tabOf = (sheet: Sheet, picked: Tab | undefined): Tab => picked ?? (sheet.chats.length ? "threads" : "about");

/** At the right of a row: the project it is in, else the other people in it. */
function where(c: Chat, people: Everyone["people"]): string {
  if (c.projectId) return esc(c.project ?? "Project");
  return people.filter((p) => c.with.includes(p.id)).slice(0, 3).map((p) => `<span title="${esc(p.name)}">${initials(p.name, 22)}</span>`).join("");
}

/** Who wrote the line under a chat, so nobody else's words read as the agent's. */
function wrote(by: string | undefined, everyone: Everyone, me: string): string {
  if (!by) return "";
  if (by === me) return "You: ";
  const name = everyone.members.find((m) => m.id === by)?.name ?? everyone.people.find((p) => p.id === by)?.name.split(" ")[0];
  return name ? `${name}: ` : "";
}

function chatRow(c: Chat, now: number, everyone: Everyone, me: string): string {
  const { people } = everyone;
  const title = c.main ? "Main chat" : c.title;
  const line = c.ask ?? (c.working ? "Working" : `${wrote(c.by, everyone, me)}${c.line}`);
  return `<button class="thr" data-a="chat" data-id="${esc(c.id)}" data-title="${esc(c.title)}"><span class="tx2"><b>${esc(title)}</b><span${c.ask ? ' class="am"' : ""}>${esc(line)}</span></span><span class="rd">${where(c, people)}</span><time>${esc(ago(c.at, now))}</time></button>`;
}

/** The main chat first (always there), then what is only yours, what is shared and what belongs to a project. */
function threads(sheet: Sheet, everyone: Everyone, l: Look): string {
  const all = sheet.chats;
  if (!all.length) return `<div class="none"><p class="bt">No threads yet</p><button class="b1" data-a="talk">Talk</button></div>`;
  const row = (c: Chat): string => chatRow(c, l.now, everyone, l.me);
  const part = (head: string, rows: string[]): string => (rows.length ? `<div class="ths">${head ? `<p class="bt">${head}</p>` : ""}${rows.join("")}</div>` : "");
  const main = all.find((c) => c.main);
  const rest = all.filter((c) => !c.main);
  const top = main ? row(main) : `<button class="thr" data-a="talk"><span class="tx2"><b>Main chat</b><span>Only yours, always here</span></span><span class="rd"></span><time></time></button>`;
  return (
    part("", [top]) +
    part("Only you", rest.filter((c) => !c.projectId && !c.shared).map(row)) +
    part("Shared", rest.filter((c) => !c.projectId && c.shared).map(row)) +
    part("In projects", rest.filter((c) => c.projectId).map(row))
  );
}

const move = (x: Line, name: string, manage: boolean): string => {
  const why = x.locked ? ` <em>${esc(x.locked)}</em>` : x.still ? ` <em>${esc(x.still)}</em>` : "";
  const label = x.asks ? `Let ${name} do this alone` : `Make ${name} ask first`;
  return x.locked || !manage ? `<p>${esc(x.title)}${why}</p>` : `<button data-a="line" data-k="${esc(x.act)}" data-asks="${x.asks ? "0" : "1"}" title="${esc(label)}">${esc(x.title)}${why}</button>`;
};

const two = (lines: readonly Line[], name: string, manage: boolean): string => {
  if (!lines.length) return "";
  const alone = lines.filter((x) => !x.asks);
  const ask = lines.filter((x) => x.asks);
  return `<div class="may"><div><p class="bt">Does by itself</p>${alone.map((x) => move(x, name, manage)).join("") || "<em>Nothing yet</em>"}</div><div><p class="bt">Asks you first</p>${ask.map((x) => move(x, name, manage)).join("") || "<em>Nothing. It does all of this alone</em>"}</div></div>`;
};

const box = (kind: "role" | "team" | "rule", value: string, label: string, teams: readonly string[]): string =>
  `<form class="ed1" data-k="${kind}"><input class="nm3" name="v" value="${esc(value)}" aria-label="${esc(label)}" placeholder="${esc(label)}" autocomplete="off" maxlength="200"${kind === "team" ? ' list="team-teams"' : ""}>${kind === "team" ? `<datalist id="team-teams">${teams.map((t) => `<option value="${esc(t)}"></option>`).join("")}</datalist>` : ""}<div class="acts"><button class="b1" type="submit">Save</button><button class="b2" type="button" data-a="cancel">Cancel</button></div></form>`;

const option = (id: string, label: string, on: boolean): string => `<button data-a="model" data-id="${esc(id)}" aria-pressed="${on}">${esc(label)}</button>`;

/** What each model is called in a list. Two that still read the same (a model and a dated copy of it) are told apart by their ids. */
export function modelLabels(models: readonly Model[]): string[] {
  const names = models.map((m) => modelName(m.id));
  return models.map((m, i) => (names.indexOf(names[i]!) === names.lastIndexOf(names[i]!) ? names[i]! : m.id));
}

/** The model line. Whoever may look after the agent presses it, and the list opens under it. */
function thinks(w: Sheet["who"], l: Look): string {
  if (w.outside) return `<p>Works from another program and joined this Space itself.</p>`;
  const name = w.model ? modelName(w.model) : "the usual model";
  if (!l.manage) return w.model ? `<p>Thinks with <span class="wf">${esc(name)}</span></p>` : "";
  const line = `<p>Thinks with <button class="w" data-a="edit" data-k="model" aria-expanded="${l.editing === "model"}">${esc(name)}</button></p>`;
  if (l.editing !== "model") return line;
  if (l.models === "failed") return `${line}<div class="mods"><p class="bd">The models could not be read. <button class="lk" data-a="edit" data-k="model">Try again</button></p></div>`;
  if (!l.models) return `${line}<div class="mods"><p class="bd">Looking for models.</p></div>`;
  if (!l.models.length) return `${line}<div class="mods"><p class="bd">No AI account here has a model to pick.</p></div>`;
  const is = (m: Model): boolean => m.id === w.model || (!!m.alias && m.alias === w.model);
  const names = modelLabels(l.models);
  return `${line}<div class="mods" role="group" aria-label="Models">${option("", "The usual model", !w.model)}${l.models.map((m, i) => option(m.id, names[i]!, is(m))).join("")}</div>`;
}

function about(sheet: Sheet, everyone: Everyone, l: Look): string {
  const w = sheet.who;
  const mine = w.ownerId === l.me;
  const owner = everyone.people.find((p) => p.id === w.ownerId);
  const does = esc(w.role || "has no role yet");
  const role =
    !l.manage
      ? `<p class="s1"><bdi>${esc(w.name)}</bdi> ${does}</p>`
      : l.editing === "role"
      ? box("role", w.role, "What they do", [])
      : `<p class="s1"><bdi>${esc(w.name)}</bdi> <button class="ed" data-a="edit" data-k="role" title="Change what ${esc(w.name)} does">${does}</button></p>`;
  const team =
    !l.manage
      ? w.team
        ? `<p>In ${esc(w.team)}</p>`
        : ""
      : l.editing === "team"
      ? box("team", w.team ?? "", "Team name", l.teams)
      : `<p>${w.team ? "In" : "Not in a"} <button class="w" data-a="edit" data-k="team">${w.team ? esc(w.team) : "team yet"}</button></p>`;
  const projects = projectsLine(w.name, sheet.projects, !w.assistant, l.editing === "project", l.free ?? null);
  const model = thinks(w, l);
  const computer = w.computer ? "<p>Has a computer of its own</p>" : "";
  const access = w.vaultKeys.length ? `<p>Has access to <span class="wf">${esc(w.vaultKeys.join(", "))}</span></p>` : "";
  const skills = sheet.skills.length ? `<div class="blk"><p class="bt">Knows how to</p>${sheet.skills.map((s) => `<div class="rwb"><b>${esc(s.name)}</b><span>${esc(s.summary)}</span></div>`).join("")}</div>` : "";
  const rules = sheet.taught.map((t, i) => `<p class="rl">${esc(t)} <button class="lk sm" data-a="forget" data-i="${i}">Remove</button></p>`).join("");
  const rule = l.editing === "rule" ? box("rule", "", `A rule for ${w.name}, in your own words`, []) : `<p><button class="lk sm" data-a="edit" data-k="rule">Add a rule</button></p>`;
  const made = owner ? `<p>${owner.id === l.me ? "You" : `<button class="lk0" data-a="person" data-id="${esc(owner.id)}">${esc(owner.name)}</button>`} made <bdi>${esc(w.name)}</bdi>.</p>` : "";
  const taught = l.manage ? `<div class="blk"><p class="bt">What you taught <bdi>${esc(w.name)}</bdi></p>${rules || `<p class="bd">Nothing yet.</p>`}${rule}</div>` : "";
  return `${role}${two(sheet.lines, w.name, l.manage)}<div class="ln">${team}${projects}${model}${computer}${access}${mine ? "" : made}${mine && owner ? made : ""}</div>${taught}${skills}${end(sheet, l)}`;
}

function end(sheet: Sheet, l: Look): string {
  const w = sheet.who;
  if (w.assistant || !l.manage) return "";
  if (l.asking)
    return `<div class="blk fin"><p class="bd">Remove <bdi>${esc(w.name)}</bdi>? <bdi>${esc(w.name)}</bdi> stops working and leaves the team. The threads stay readable.</p><div class="acts"><button class="b2" data-a="remove">Remove ${esc(w.name)}</button><button class="b2" data-a="keep">Keep</button></div></div>`;
  const pause = w.status === "paused" ? "Start again" : `Pause ${w.name}`;
  return `<div class="blk fin"><button class="lk sm" data-a="pause">${esc(pause)}</button><button class="lk sm" data-a="ask">Remove from the team</button></div>`;
}

/** One press to a short name, for an agent whose name is its own description cut off. Nothing is renamed until it is pressed. */
function shorter(sheet: Sheet, everyone: Everyone, l: Look): string {
  const w = sheet.who;
  if (w.assistant || !l.manage || !looksLikeDescription(w.name, w.role)) return "";
  const name = suggestName(`${w.name} ${w.role}`, everyone.members.map((m) => m.name));
  return name ? `<button class="lk sm" data-a="rename" data-name="${esc(name)}">Rename to ${esc(name)}</button>` : "";
}

export function agentHtml(sheet: Sheet, everyone: Everyone, l: Look): string {
  const w = sheet.who;
  const paused = w.status === "paused";
  const need = !paused && sheet.chats.some((c) => c.ask);
  const state = paused ? (w.pausedReason ? `Paused: ${w.pausedReason}` : "Paused") : need ? "Waiting for you" : statusWord(w);
  const tabs = (["threads", "work", "about"] as const).map((t) => `<button role="tab" aria-selected="${l.tab === t}" class="${l.tab === t ? "on2" : ""}" data-a="tab" data-k="${t}">${{ threads: "Threads", work: "Work", about: "About" }[t]}</button>`).join("");
  const talk = l.tab === "threads" && !sheet.chats.length ? "" : `<button class="b1" data-a="talk">Talk</button><button class="lk sm hu" data-a="huddle">Huddle</button>`;
  return `<div class="on"><aside><span class="big">${bigFace(w.face, 176, stateOf(w.status))}</span><span class="nmp" dir="auto" title="${esc(w.name)}">${esc(w.name)}</span>${shorter(sheet, everyone, l)}<span class="st${need ? " am" : ""}">${esc(state)}</span>${talk}</aside><div class="pg"><nav class="tabs" role="tablist">${tabs}</nav>${l.tab === "threads" ? threads(sheet, everyone, l) : l.tab === "work" ? workHtml(w.name, l.work, l.now) : about(sheet, everyone, l)}</div></div>`;
}

function standing(p: Person, everyone: Everyone, asking: boolean): string {
  if (!everyone.admin || p.id === everyone.me || p.owner) return "";
  const who = esc(p.name);
  if (p.suspended) return `<div class="blk fin"><p class="bd">${who} can't sign in. Nothing of theirs was deleted.</p><div class="acts"><button class="b2" data-a="letback">Let ${who} back in</button></div></div>`;
  if (asking)
    return `<div class="blk fin"><p class="bd">Suspend ${who}? They are signed out everywhere and can't sign in until you let them back in. Nothing is deleted.</p><div class="acts"><button class="b2" data-a="suspend">Suspend ${who}</button><button class="b2" data-a="keep">Cancel</button></div></div>`;
  return `<div class="blk fin"><button class="lk sm" data-a="suspend-ask">Suspend</button></div>`;
}

export function personHtml(p: Person, everyone: Everyone, asking = false): string {
  const mine = p.id === everyone.me;
  const made = everyone.members.filter((m) => m.ownerId === p.id && !m.assistant);
  const rows = made.map((m) => `<button class="agr" data-a="open" data-id="${esc(m.id)}">${face(m.face, 44, stateOf(m.status))}<span><b>${esc(m.name)}</b></span><span>${esc(m.role)}</span></button>`).join("");
  const msg = mine || p.suspended ? "" : `<button class="b1" data-a="message">Message ${esc(p.name.split(" ")[0]!)}</button>`;
  return `<div class="on per"><aside><span class="big">${initials(p.name, 148)}</span><span class="nmp" dir="auto" title="${esc(p.name)}">${esc(p.name)}</span><span class="st">${mine ? "This is you" : p.suspended ? "Suspended" : ""}</span>${msg}<button class="lk sm" data-a="all">Everyone</button></aside><div class="pg"><p class="bt">${mine ? "Agents you made" : `Agents ${esc(p.name.split(" ")[0]!)} made`}</p>${rows || `<p class="bd">None yet.</p>`}${standing(p, everyone, asking)}</div></div>`;
}
