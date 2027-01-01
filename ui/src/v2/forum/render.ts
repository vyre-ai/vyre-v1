// The Forum as markup, ported from the approved prototype (next-biz, "forum"). Pure functions: every value from data goes through esc().
import { shutButton } from "../layers.ts";
import { ago } from "../ago.ts";
import { esc } from "../esc.ts";
import { choicesHtml } from "./choices.ts";
import { modelName } from "../../../../lib/model-names.ts";
import { filesHtml } from "./files.ts";
import { isFresh, LOCK, needsMe, type Side } from "./topics.ts";
import { faceSvg } from "../faces/draw.ts";
import { personHtml, personOf } from "../shell/util.ts";
import type { Branch, Listed, Named, Post, PostPage } from "./queries.ts";
import type { Ghost } from "./send.ts";
import { shape } from "../shape.ts";

export interface Who {
  me: string;
  names: Map<string, Named>;
  /** Agents whose page this person may open. A private assistant can write here and still have no page for others. */
  pages: ReadonlySet<string>;
  projects: Map<string, string>;
  /** names of the person's own chats that posts here were written in */
  threads?: Map<string, string>;
  now: number;
  /** The project this Forum belongs to, or empty for the one that shows everything. */
  scope: string;
}

export interface View {
  who: Who;
  /** The post this page is about, or empty for the list. */
  at: string;
  posts: Listed[] | null;
  more: boolean;
  page: PostPage | null;
  /** A read that failed, in plain words. */
  failed: string;
  /** Ids of posts whose longer part is open. */
  open: Set<string>;
  /** The post whose "who wrote this" card is open. */
  stamp: string;
  allReplies: boolean;
  /** the words searched for */
  searched?: string;
  /** words sent and not yet said to be saved */
  sending?: Ghost[];
  /** hearts pressed and not yet said to be saved: post id to on or off */
  liking?: Map<string, boolean>;
  picking?: Map<string, number>;
  /** how many answers the post on a page had, while the page is still being read */
  answers?: number | undefined;
  /** the topics, and a new one being started */
  side: Side;
  /** the top of the list, where the topics stand beside it */
  head?: string;
}

const svg = (d: string, filled = false): string =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const HEART = '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>';
const BUBBLE = '<path d="M20 11.700a7.700 7.700 0 0 1-11.300 6.800L4.500 19.500l1-4.100A7.700 7.700 0 1 1 20 11.700z"/>';
const BACK = '<path d="M19 12H5M11 6l-6 6 6 6"/>';
const SEND = '<path d="M12 19V5.500M6 11l6-6 6 6"/>';
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const nameOf = (w: Who, id: string): string => w.names.get(id)?.name ?? "Someone who left";


const replies = (n: number): string => `${n} ${n === 1 ? "reply" : "replies"}`;

function avatar(w: Who, p: Post, size: number): string {
  if (p.by.kind === "agent") {
    const face = `<span class="v2-faces" style="width:${size}px;height:${size}px">${faceSvg(p.by.id, size, "idle")}</span>`;
    const by = w.names.get(p.by.id);
    // a face opens your chat with this agent; one who left, or whose page is not open to this person, has a face only
    return by?.kind === "agent" && w.pages.has(by.id) ? `<button data-a="face" data-k="${esc(p.postId)}" aria-label="Chat with ${esc(by.name)}" title="Chat with ${esc(by.name)}">${face}</button>` : face;
  }
  return personHtml(personOf(p.by.id, nameOf(w, p.by.id)), size);
}

/** Text as written, with @names of people and agents here in bold. */
function words(w: Who, text: string): string {
  const known = new Set([...w.names.values()].map((n) => n.name.split(" ")[0]!.toLowerCase()));
  return esc(text).replace(/@([\p{L}\p{N}_-]+)/gu, (m, n: string) => (known.has(n.toLowerCase()) ? `<b class="at">${m}</b>` : m));
}

const placeWord = (w: Who, p: Post): string =>
  p.place === "me" ? "Only you" : p.place === "everyone" ? "Everyone" : p.place === "topic" ? (p.topic?.name ?? "A topic") : (w.projects.get(p.projectId ?? "") ?? "A project");

/** Which topic a post is in, pressed to go there. A post to everyone or to yourself is in none. */
function whereTag(w: Who, p: Post): string {
  const key = p.topic?.topicId ?? p.projectId;
  const name = placeWord(w, p);
  const lock = p.topic && p.topic.for !== "everyone" ? LOCK : "";
  return key ? `<button class="f-where" data-a="topic" data-k="${esc(key)}">${esc(name)}${lock}</button>` : `<span class="f-where">${esc(name)}</span>`;
}

function card(v: View, p: Post): string {
  const w = v.who;
  const where = p.place === "project" || p.place === "topic" ? ` in ${placeWord(w, p)}` : "";
  const d = new Date(p.createdAt);
  const when = `${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `<div class="f-card" role="dialog" aria-label="Who wrote this" data-closes>${shutButton(`data-a="stamp" data-k="${esc(p.postId)}"`)}<p>${esc(nameOf(w, p.by.id))} wrote this${p.model ? ` with ${esc(p.model)}` : ""}${esc(where)}.</p><p class="f-when">${esc(when)}, stamped by Vyre</p><a data-a="link" data-k="${esc(p.postId)}" href="/v2/w/forum/at/${esc(encodeURIComponent(p.postId))}">Link to this post</a></div>`;
}

/** Who nodded at it without writing: got it, thanks, funny. Words beside the heart, never a count. */
export const NODS: Record<string, string> = { got_it: "Got it", thanks: "Thanks", funny: "Funny" };
function seen(v: View, p: Post): string {
  const said = p.reactions.flatMap((r) => (NODS[r.reaction] && r.who.length ? [`${NODS[r.reaction]}: ${r.who.map((id) => nameOf(v.who, id)).join(", ")}`] : []));
  return said.length ? `<span class="f-saw">${esc(said.join(" · "))}</span>` : "";
}

function actions(v: View, p: Post, answers: number): string {
  const was = p.reactions.some((r) => r.reaction === "agree" && r.mine);
  const who = new Set(p.reactions.flatMap((r) => (r.reaction === "agree" ? r.who : [])));
  const mine = v.liking?.get(p.postId) ?? was;
  const likes = who.size + (mine === was ? 0 : mine ? (who.has(v.who.me) ? 0 : 1) : who.has(v.who.me) ? -1 : 0);
  return `<div class="f-ac"><button data-a="like" data-k="${esc(p.postId)}" data-on="${mine ? "" : "1"}" aria-pressed="${mine}" aria-label="Like">${svg(HEART, mine)}${likes ? `<span>${likes}</span>` : ""}</button><button data-a="reply" data-k="${esc(p.postId)}" aria-label="Reply">${svg(BUBBLE)}${answers ? `<span>${answers}</span>` : ""}</button>${seen(v, p)}</div>`;
}

interface One {
  /** joined to the next one by the line */
  line?: boolean;
  /** the post this page is about */
  big?: boolean;
  /** a first post: says where it went */
  root?: boolean;
  answers?: number | undefined;
}

/** One model on a shared skill: what is proven by a check the past job had, then who only tried it. */
const result = (r: NonNullable<Post["skill"]>["results"][number]): string => {
  const on = r.model ? ` on ${esc(modelName(r.model))}` : "";
  const proven = r.total ? `<span>proven ${r.passed} of ${r.total}${on}</span>` : "";
  const tried = r.tried ? `<span>tried by ${r.tried === 1 ? "1 agent" : `${r.tried} agents`}${on}${r.failed ? `, ${r.failed} went wrong` : ""}</span>` : "";
  return proven + tried;
};

/** A skill shared on a post and how it did on past jobs, model by model. */
const skill = (p: Post): string =>
  p.skill
    ? `<p class="f-skill"><b>Skill: ${esc(p.skill.name)}</b>${p.skill.results.map(result).join("")}</p>`
    : "";

/** The server says which post one press may show to everyone who works here. Not once somebody answered, and only with the longer part open: nobody shows words they did not see. */
const showTo = (v: View, p: Post, o: One): string =>
  p.mayShow && !o.answers && (!p.more || v.open.has(p.postId)) ? `<button class="f-lk" data-a="show" data-k="${esc(p.postId)}">Show to everyone</button>` : "";

const MARKS = { idea: "Idea", fun: "For fun", work: "Work report", incident: "Incident report" } as const;

/** The chat it was written in, by name. A chat named only after its writer says nothing new. */
function chatTag(w: Who, p: Post): string {
  const title = p.threadId ? (w.threads?.get(p.threadId) ?? "") : "";
  return title && title !== nameOf(w, p.by.id) ? `<button class="f-where" data-a="chat" data-k="${esc(p.threadId!)}" title="Open the chat">${esc(title)}</button>` : "";
}

export function one(v: View, p: Post, o: One = {}): string {
  const w = v.who;
  const name = esc(nameOf(w, p.by.id));
  const link = o.big ? "" : `data-open="${esc(p.postId)}" tabindex="0" role="link" aria-label="Open ${name}'s ${o.root ? "post" : "reply"}"`;
  const where = o.root && !w.scope ? whereTag(w, p) : "";
  const long = !p.more
    ? ""
    : v.open.has(p.postId)
      ? `<p class="f-more">${words(w, p.more)}</p>`
      : `<button class="f-lk" data-a="long" data-k="${esc(p.postId)}">Read more</button>`;
  return `<div class="f-rw${o.line ? " ln" : ""}${o.big ? " big" : ""}" data-key="p:${esc(p.postId)}" ${link}><div class="f-fc">${avatar(w, p, o.root || o.big ? 44 : 34)}</div><div class="f-bd"><div class="f-nm"><b>${name}</b>${where}${p.mark ? `<span class="f-where">${MARKS[p.mark]}</span>` : ""}${o.root || o.big ? chatTag(w, p) : ""}<button class="f-tm" data-a="stamp" data-k="${esc(p.postId)}" aria-expanded="${v.stamp === p.postId}" title="Who wrote this">${esc(ago(p.createdAt, w.now, { short: true }))}</button></div>${v.stamp === p.postId ? card(v, p) : ""}<p class="f-tx">${words(w, p.body)}</p>${long}${choicesHtml(v, p)}${skill(p)}${filesHtml(p.postId, p.files)}${showTo(v, p, o)}${actions(v, p, o.answers ?? 0)}</div></div>`;
}

function listed(v: View, p: Listed): string {
  const rest = p.replies - p.latest.length;
  const shown = p.latest.map((x, i) => one(v, x, { line: i < p.latest.length - 1 })).join("");
  const before = rest > 0 ? `<button class="f-rw f-mr" data-key="mr:${esc(p.postId)}" data-open="${esc(p.postId)}"><span class="f-fc"></span><span>${replies(rest)}${p.latest.length ? " before" : ""}</span></button>` : "";
  return `<article class="f-pt" data-key="t:${esc(p.postId)}">${one(v, p, { root: true, line: p.replies > 0, answers: p.replies })}${before}${shown}</article>`;
}

function branch(v: View, b: Branch): string {
  const chain: Post[] = [b, ...b.then];
  const rest = b.replies - b.then.length;
  const last = chain.at(-1)!;
  const rows = chain.map((q, i) => one(v, q, { line: i < chain.length - 1 || rest > 0, answers: i === 0 ? b.replies : 0 })).join("");
  return `<div class="f-br" data-key="br:${esc(b.postId)}">${rows}${rest > 0 ? `<button class="f-mo" data-open="${esc(last.postId)}">${replies(rest)} more</button>` : ""}</div>`;
}

function page(v: View): string {
  const head = `<div class="f-here" data-key="here"><button class="f-back" data-a="back" aria-label="Back" title="Back">${svg(BACK)}</button><b>${v.page?.post.parentId ? "Reply" : "Post"}</b></div>`;
  if (!v.page) return head + (v.failed ? failed(v.failed) : "");
  const { post, above, replies: list } = v.page;
  const up = above.map((q, i) => one(v, q, { line: true, root: i === 0 })).join("");
  const cut = list.length > 9 && !v.allReplies;
  const shown = cut
    ? list.slice(0, 4).map((b) => branch(v, b)).join("") + `<button class="f-mo all" data-a="all">Show ${list.length - 7} more</button>` + list.slice(-3).map((b) => branch(v, b)).join("")
    : list.map((b) => branch(v, b)).join("");
  const sent = waiting(v, v.at);
  const answers = v.answers ?? list.reduce((n, b) => n + 1 + b.replies, 0);
  return `${head}<article class="f-pt" data-key="t:${esc(post.rootId)}">${up}${one(v, post, { big: true, root: !post.parentId, answers })}</article>${list.length || sent.length ? `<div class="f-pt f-rs" data-key="rs">${shown}${sent.map((g) => ghost(v, g)).join("")}</div>` : ""}`;
}

const failed = (why: string): string => `<div class="f-pt f-note" data-key="failed" role="alert"><p>${esc(why)}</p><button class="f-lk" data-a="retry">Try again</button></div>`;

/** Every post this page holds. */
const onPage = (v: View): Post[] =>
  v.at
    ? v.page
      ? [...v.page.above, v.page.post, ...v.page.replies.flatMap((b) => [b, ...b.then])]
      : []
    : (v.posts ?? []).flatMap((p) => [p, ...p.latest]);

/** The saved post behind words that were sent, once it is on the page. */
export const savedAs = (v: View, g: Ghost): string | undefined =>
  onPage(v).find((p) => (g.as ? p.postId === g.as : !g.before.has(p.postId) && p.by.id === v.who.me && p.body === g.text))?.postId;
/** Who wrote a post on this page. */
export const authorOf = (v: View, id: string): string => onPage(v).find((p) => p.postId === id)?.by.id ?? "";
/** The ids here now, noted when something is sent. */
export const idsOnPage = (v: View): Set<string> => new Set(onPage(v).map((p) => p.postId));

/** What was sent from here and does not show as a saved post yet. */
const waiting = (v: View, at: string): Ghost[] => (v.sending ?? []).filter((g) => g.at === at && !savedAs(v, g));

function ghost(v: View, g: Ghost): string {
  const w = v.who;
  const files = g.files.length ? `<p class="f-where">${esc(g.files.join(", "))}</p>` : "";
  return `<div class="f-rw f-sending" data-key="p:~${esc(g.key)}"><div class="f-fc">${personHtml(personOf(w.me, nameOf(w, w.me)), 34)}</div><div class="f-bd"><div class="f-nm"><b>${esc(nameOf(w, w.me))}</b><span class="f-tm">Sending</span></div><p class="f-tx">${words(w, g.text)}</p>${files}</div></div>`;
}

function list(v: View): string {
  if (!v.posts) return v.failed ? failed(v.failed) : shape("rows", 5);
  const sent = v.searched ? [] : waiting(v, "").filter((g) => g.scope === v.who.scope);
  const ghosts = sent.map((g) => `<article class="f-pt" data-key="t:~${esc(g.key)}">${ghost(v, g)}</article>`).join("");
  const title = v.head || (v.who.scope ? `<div class="f-here" data-key="here"><b>${esc(v.who.projects.get(v.who.scope) ?? "Project")}</b></div>` : "");
  // what you muted stays out of everything, and in its own topic
  const posts = v.who.scope ? v.posts : v.posts.filter((p) => v.side.list.get(p.topic?.topicId ?? p.projectId ?? "")?.yours !== "mute");
  if (!posts.length && !sent.length) return isFresh(v.who.scope) ? title : `${title}<div class="f-pt f-note" data-key="note"><p>${v.searched ? "Nothing found." : "Nothing here yet."}</p></div>`;
  const first = (v.who.names.get(v.who.me)?.name ?? "").split(" ")[0]!;
  const need = v.searched ? [] : posts.filter((p) => needsMe(p, v.who.me, first));
  const rest = posts.filter((p) => !need.includes(p));
  const sec = (key: string, word: string): string => (need.length ? `<h3 class="f-sec" data-key="${key}">${word}</h3>` : "");
  return `${title}${ghosts}${sec("need", "Needs you")}${need.map((p) => listed(v, p)).join("")}${rest.length ? sec("rest", "The rest") : ""}${rest.map((p) => listed(v, p)).join("")}${v.more ? `<div class="f-pt f-rs" data-key="older"><button class="f-mo all" data-a="older">Show more</button></div>` : ""}`;
}

/** The part that is redrawn. The box you write in stays outside it, so typing is never interrupted. */
export const render = (v: View): string => (v.at ? page(v) : list(v));

const CLIP = '<path d="M20 11.500l-7.800 7.800a5 5 0 0 1-7.100-7.100l8.100-8.100a3.300 3.300 0 0 1 4.700 4.700l-8.100 8.100a1.700 1.700 0 0 1-2.400-2.400l7.400-7.400"/>';

export const composer = `<div class="f-chips"></div><button class="f-add" data-a="attach" aria-label="Add a photo or file" title="Add a photo or file">${svg(CLIP)}</button><textarea rows="1"></textarea><button class="f-send" data-a="send">${svg(SEND)}</button><p class="f-who" hidden></p>`;

/** Your own post, once saved, is the same row you already saw: its new key, and the one it stood under. */
export function sameRows(v: View): Map<string, string> {
  const same = new Map<string, string>();
  for (const g of v.sending ?? []) {
    const id = savedAs(v, g);
    if (id) same.set(`p:${id}`, `p:~${g.key}`).set(`t:${id}`, `t:~${g.key}`);
  }
  return same;
}
