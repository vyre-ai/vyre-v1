// Topics: a name down the side that posts gather under. A project is one by itself; any other is made by typing its name. Pure functions; every value from data goes through esc().
import { esc } from "../esc.ts";
import { COLOURS } from "../faces/shapes.ts";
import type { Listed, Post, Topic, TopicFor } from "./queries.ts";

/** A topic typed and not yet written in: the first post makes it. */
export interface Fresh {
  name: string;
  for: TopicFor;
  people: Set<string>;
}

export interface Side {
  /** by topic or project id: what forum.topics said */
  list: Map<string, Topic>;
  fresh: Fresh | null;
}

/** The key of a topic not yet written in. */
export const freshKey = (name: string): string => `new:${name}`;
export const isFresh = (key: string): boolean => key.startsWith("new:");

export const keyOfTopic = (t: Topic): string => t.topicId ?? t.projectId ?? "";

const SHAPES = [
  `<circle cx="10" cy="10" r="4.600"/>`,
  `<rect x="5.800" y="5.800" width="8.400" height="8.400" rx="2"/>`,
  `<path d="M10 4.600l5.400 9.800H4.600z"/>`,
  `<path d="M10 4.200L15.800 10 10 15.800 4.200 10z"/>`,
  `<circle cx="7.200" cy="10" r="2.800"/><circle cx="13.200" cy="10" r="2.800"/>`,
  `<path d="M5 13.500a5 5 0 0 1 10 0z"/><circle cx="10" cy="6.200" r="1.800"/>`,
];

/** A face of its own from the name, the same everywhere without anybody choosing. Built from constants only. */
export function topicFace(name: string, size = 20): string {
  let h = 7;
  for (const c of name.toLowerCase()) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  const colours = Object.values(COLOURS);
  return `<svg class="f-tf" width="${size}" height="${size}" viewBox="0 0 20 20" aria-hidden="true"><rect width="20" height="20" rx="6" fill="${colours[h % colours.length]!.shade}"/><g fill="white">${SHAPES[(h >>> 4) % SHAPES.length]}</g></svg>`;
}

export const LOCK = `<svg class="f-lock" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" role="img" aria-label="Closed"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;

export const readersOf = (f: TopicFor | undefined): string =>
  f === "me" ? "Only you see it." : f === "people" ? "Only the people in this topic see it." : "Everyone sees it.";

/** Who a new topic will be for. "Some people" with nobody picked is only you, and is saved as that. */
export const audience = (f: Fresh): TopicFor => (f.for === "people" && !f.people.size ? "me" : f.for);

export interface Row {
  key: string;
  name: string;
  project: boolean;
  closed: boolean;
  muted: boolean;
  lastAt: number;
}

/** Every project this person has, then every other topic, the one that moved last first. */
export function rows(side: Side, projects: ReadonlyMap<string, string>): Row[] {
  const row = (key: string, name: string, project: boolean): Row => {
    const t = side.list.get(key);
    return { key, name, project, closed: !project && !!t?.for && t.for !== "everyone", muted: t?.yours === "mute", lastAt: t?.lastAt ?? 0 };
  };
  const all = [
    ...[...projects].map(([id, title]) => row(id, title, true)),
    ...[...side.list.values()].filter((t) => t.topicId).map((t) => row(t.topicId!, t.name ?? "Topic", false)),
  ];
  return all.sort((a, b) => b.lastAt - a.lastAt || a.name.localeCompare(b.name));
}

/** The topics with exactly this name. Two can have one name, and then only the person can say which. */
export function exactly(side: Side, projects: ReadonlyMap<string, string>, typed: string): Row[] {
  const want = typed.replace(/\s+/g, " ").trim().toLowerCase();
  return rows(side, projects).filter((r) => r.name.toLowerCase() === want);
}

/** The top of a closed topic names who reads it, you first. */
const readBy = (ids: readonly string[] | undefined, others: { id: string; name: string }[]): string => {
  const names = others.filter((p) => ids?.includes(p.id)).map((p) => p.name);
  if (!names.length) return "Seen by the people in it";
  const more = names.length - 4;
  return `Seen by you, ${names.slice(0, 4).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
};

/** The list at the side. `find` is what is typed in its field; `posted` is false while Everything shows not one post. */
export function rowsHtml(side: Side, projects: ReadonlyMap<string, string>, at: string, find: string, canMake: boolean, posted = true): string {
  const want = find.trim().toLowerCase();
  const every = rows(side, projects);
  // where nothing was written anywhere, a long list of projects beside an empty page says nothing: they are found by typing
  if (canMake && !posted && !at && !want && every.every((r) => !r.lastAt)) return "";
  const all = every.filter((r) => !want || r.name.toLowerCase().includes(want));
  const row = (r: Row): string =>
    `<button class="f-tr${r.muted ? " muted" : ""}" data-key="${esc(r.key)}" data-a="topic" data-k="${esc(r.key)}"${at === r.key ? ` aria-current="page"` : ""}>${topicFace(r.name)}<span>${esc(r.name)}</span>${r.closed ? LOCK : ""}</button>`;
  const group = (title: string, list: Row[]): string => (list.length ? `<h4>${title}</h4>${list.map(row).join("")}` : "");
  const exact = all.some((r) => r.name.toLowerCase() === want);
  const make = want && canMake && !exact ? `<button class="f-tr make" data-a="new" data-k="${esc(find.trim())}"><span>Start “${esc(find.trim())}”</span></button>` : "";
  return `${group("Projects", all.filter((r) => r.project))}${group("Topics", all.filter((r) => !r.project))}${make}`;
}

export const SHEET = `<button class="f-sheet" data-a="sheet" aria-label="Topics"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg></button>`;

const WHO: [TopicFor, string][] = [["everyone", "Everyone"], ["people", "Some people"], ["me", "Only me"]];

/** The top of the list: which topic this is, who sees it, and whether you follow it. `people` are the ones who can be let into a new one. */
export function headHtml(side: Side, projects: ReadonlyMap<string, string>, at: string, people: { id: string; name: string }[]): string {
  if (!at) return "";
  const fresh = isFresh(at) ? side.fresh : null;
  const t = side.list.get(at);
  const name = fresh?.name ?? t?.name ?? projects.get(at) ?? "Topic";
  const closed = !!t?.topicId && !!t.for && t.for !== "everyone";
  const who = fresh ? "" : projects.has(at) ? "Seen by the people on this project" : t?.for === "me" ? "Only you see it" : t?.for === "people" ? readBy(t.people, people) : "Everyone in the company sees it";
  const press = (state: "follow" | "mute", on: string, off: string): string =>
    `<button class="f-tx-b" data-a="${state}" data-k="${esc(at)}" aria-pressed="${t?.yours === state}">${t?.yours === state ? on : off}</button>`;
  const chip = (p: { id: string; name: string }): string => `<button data-a="person" data-k="${esc(p.id)}" aria-pressed="${!!fresh?.people.has(p.id)}">${esc(p.name)}</button>`;
  const invite = fresh?.for !== "people" ? "" : people.length ? `<div class="f-people">${people.map(chip).join("")}</div>` : `<p>Nobody else works here yet.</p>`;
  const choose = fresh
    ? `<div class="f-pt f-note" data-key="new"><div class="f-for" role="group" aria-label="Who sees this topic">${WHO.map(([k, l]) => `<button data-a="for" data-k="${k}" aria-pressed="${fresh.for === k}">${l}</button>`).join("")}</div>${invite}<p>A new topic. ${audience(fresh) === fresh.for ? readersOf(fresh.for) : "Only you see it until you pick someone."} Write the first post to start it.</p></div>`
    : "";
  return `<div class="f-here f-top" data-key="here">${topicFace(name, 32)}<div class="f-title"><b>${esc(name)}</b>${who ? `<span>${closed ? LOCK : ""}${esc(who)}</span>` : ""}</div>${fresh ? "" : `${press("follow", "Following", "Follow")}${press("mute", "Muted", "Mute")}`}</div>${choose}`;
}

/** What waits for this person: a question nobody has answered yet, or words that name them with no answer of theirs after. */
export function needsMe(p: Listed, me: string, first: string): boolean {
  if (p.by.kind === "agent" && p.choices?.length && p.choices.every((c) => !c.who.length)) return true;
  const word = first.replace(/[^\p{L}\p{N}_-]/gu, "");
  if (!word) return false;
  const named = new RegExp(`@${word}(?![\\p{L}\\p{N}_-])`, "iu");
  const chain: Post[] = [p, ...p.latest];
  const last = chain.findLastIndex((x) => x.by.id !== me && named.test(x.body));
  return last >= 0 && !chain.slice(last + 1).some((x) => x.by.id === me);
}
