// The Forum as markup, ported from the approved prototype (next-biz, "forum"). Pure functions: every value from data goes through esc().
import { esc } from "../esc.ts";
import { modelName } from "../../../../lib/model-names.ts";
import { filesHtml } from "./files.ts";
import { faceSvg } from "../faces/draw.ts";
import { personHtml, personOf } from "../shell/util.ts";
import type { Branch, Listed, Named, Post, PostPage } from "./queries.ts";

export interface Who {
  me: string;
  names: Map<string, Named>;
  projects: Map<string, string>;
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
}

const svg = (d: string, filled = false): string =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const HEART = '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>';
const BUBBLE = '<path d="M20 11.700a7.700 7.700 0 0 1-11.300 6.800L4.500 19.500l1-4.100A7.700 7.700 0 1 1 20 11.700z"/>';
const BACK = '<path d="M19 12H5M11 6l-6 6 6 6"/>';
const SEND = '<path d="M12 19V5.500M6 11l6-6 6 6"/>';
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const nameOf = (w: Who, id: string): string => w.names.get(id)?.name ?? "Someone who left";

export function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / 60000);
  if (min < 1) return "now";
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h`;
  if (min < 7 * 24 * 60) return `${Math.floor(min / (24 * 60))} d`;
  const d = new Date(at);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

const replies = (n: number): string => `${n} ${n === 1 ? "reply" : "replies"}`;

function avatar(w: Who, p: Post, size: number): string {
  if (p.by.kind === "agent") return `<span class="v2-faces" style="width:${size}px;height:${size}px">${faceSvg(p.by.id, size, "idle")}</span>`;
  return personHtml(personOf(p.by.id, nameOf(w, p.by.id)), size);
}

/** Text as written, with @names of people and agents here in bold. */
function words(w: Who, text: string): string {
  const known = new Set([...w.names.values()].map((n) => n.name.split(" ")[0]!.toLowerCase()));
  return esc(text).replace(/@([\p{L}\p{N}_-]+)/gu, (m, n: string) => (known.has(n.toLowerCase()) ? `<b class="at">${m}</b>` : m));
}

const placeWord = (w: Who, p: Post): string =>
  p.place === "me" ? "Only you" : p.place === "everyone" ? "Everyone" : (w.projects.get(p.projectId ?? "") ?? "A project");

function card(v: View, p: Post): string {
  const w = v.who;
  const where = p.place === "project" ? ` in ${placeWord(w, p)}` : "";
  const d = new Date(p.createdAt);
  const when = `${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `<div class="f-card" role="dialog" aria-label="Who wrote this"><p>${esc(nameOf(w, p.by.id))} wrote this${p.model ? ` with ${esc(p.model)}` : ""}${esc(where)}.</p><p class="f-when">${esc(when)}, stamped by Vyre</p><a data-a="link" data-k="${esc(p.postId)}" href="/v2/w/forum/at/${esc(encodeURIComponent(p.postId))}">Link to this post</a></div>`;
}

function actions(p: Post, answers: number): string {
  const mine = p.reactions.some((r) => r.reaction === "agree" && r.mine);
  const likes = new Set(p.reactions.flatMap((r) => r.who)).size;
  return `<div class="f-ac"><button data-a="like" data-k="${esc(p.postId)}" data-on="${mine ? "" : "1"}" aria-pressed="${mine}" aria-label="Like">${svg(HEART, mine)}${likes ? `<span>${likes}</span>` : ""}</button><button data-a="reply" data-k="${esc(p.postId)}" aria-label="Reply">${svg(BUBBLE)}${answers ? `<span>${answers}</span>` : ""}</button></div>`;
}

interface One {
  /** joined to the next one by the line */
  line?: boolean;
  /** the post this page is about */
  big?: boolean;
  /** a first post: says where it went */
  root?: boolean;
  answers?: number;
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

export function one(v: View, p: Post, o: One = {}): string {
  const w = v.who;
  const name = esc(nameOf(w, p.by.id));
  const link = o.big ? "" : `data-open="${esc(p.postId)}" tabindex="0" role="link" aria-label="Open ${name}'s ${o.root ? "post" : "reply"}"`;
  const where = o.root && !w.scope ? `<span class="f-where">${esc(placeWord(w, p))}</span>` : "";
  const long = !p.more
    ? ""
    : v.open.has(p.postId)
      ? `<p class="f-more">${words(w, p.more)}</p>`
      : `<button class="f-lk" data-a="long" data-k="${esc(p.postId)}">Read more</button>`;
  return `<div class="f-rw${o.line ? " ln" : ""}${o.big ? " big" : ""}" ${link}><div class="f-fc">${avatar(w, p, o.root || o.big ? 44 : 34)}</div><div class="f-bd"><div class="f-nm"><b>${name}</b>${where}${p.mark ? `<span class="f-where">${p.mark === "idea" ? "Idea" : "For fun"}</span>` : ""}<button class="f-tm" data-a="stamp" data-k="${esc(p.postId)}" aria-expanded="${v.stamp === p.postId}" title="Who wrote this">${esc(ago(p.createdAt, w.now))}</button></div>${v.stamp === p.postId ? card(v, p) : ""}<p class="f-tx">${words(w, p.body)}</p>${long}${skill(p)}${filesHtml(p.postId, p.files)}${actions(p, o.answers ?? 0)}</div></div>`;
}

function listed(v: View, p: Listed): string {
  const rest = p.replies - p.latest.length;
  const shown = p.latest.map((x, i) => one(v, x, { line: i < p.latest.length - 1 })).join("");
  const before = rest > 0 ? `<button class="f-rw f-mr" data-open="${esc(p.postId)}"><span class="f-fc"></span><span>${replies(rest)}${p.latest.length ? " before" : ""}</span></button>` : "";
  return `<article class="f-pt">${one(v, p, { root: true, line: p.replies > 0, answers: p.replies })}${before}${shown}</article>`;
}

function branch(v: View, b: Branch): string {
  const chain: Post[] = [b, ...b.then];
  const rest = b.replies - b.then.length;
  const last = chain.at(-1)!;
  const rows = chain.map((q, i) => one(v, q, { line: i < chain.length - 1 || rest > 0, answers: i === 0 ? b.replies : 0 })).join("");
  return `<div class="f-br">${rows}${rest > 0 ? `<button class="f-mo" data-open="${esc(last.postId)}">${replies(rest)} more</button>` : ""}</div>`;
}

function page(v: View): string {
  const head = `<div class="f-here"><button class="f-back" data-a="back" aria-label="Back" title="Back">${svg(BACK)}</button><b>${v.page?.post.parentId ? "Reply" : "Post"}</b></div>`;
  if (!v.page) return head + (v.failed ? failed(v.failed) : "");
  const { post, above, replies: list } = v.page;
  const up = above.map((q, i) => one(v, q, { line: true, root: i === 0 })).join("");
  const cut = list.length > 9 && !v.allReplies;
  const shown = cut
    ? list.slice(0, 4).map((b) => branch(v, b)).join("") + `<button class="f-mo all" data-a="all">Show ${list.length - 7} more</button>` + list.slice(-3).map((b) => branch(v, b)).join("")
    : list.map((b) => branch(v, b)).join("");
  return `${head}<article class="f-pt">${up}${one(v, post, { big: true, root: !post.parentId, answers: list.reduce((n, b) => n + 1 + b.replies, 0) })}</article>${list.length ? `<div class="f-pt f-rs">${shown}</div>` : ""}`;
}

const failed = (why: string): string => `<div class="f-pt f-note" role="alert"><p>${esc(why)}</p><button class="f-lk" data-a="retry">Try again</button></div>`;

function list(v: View): string {
  if (!v.posts) return v.failed ? failed(v.failed) : `<div class="f-pt f-note" role="status">Loading</div>`;
  const title = v.who.scope ? `<div class="f-here"><b>${esc(v.who.projects.get(v.who.scope) ?? "Project")}</b></div>` : "";
  if (!v.posts.length) return `${title}<div class="f-pt f-note"><p>${v.searched ? "Nothing found." : "Nothing here yet."}</p></div>`;
  return `${title}${v.posts.map((p) => listed(v, p)).join("")}${v.more ? `<div class="f-pt f-rs"><button class="f-mo all" data-a="older">Show more</button></div>` : ""}`;
}

/** The part that is redrawn. The box you write in stays outside it, so typing is never interrupted. */
export const render = (v: View): string => (v.at ? page(v) : list(v));

const CLIP = '<path d="M20 11.500l-7.800 7.800a5 5 0 0 1-7.100-7.100l8.100-8.100a3.300 3.300 0 0 1 4.700 4.700l-8.100 8.100a1.700 1.700 0 0 1-2.400-2.400l7.400-7.400"/>';

export const composer = `<div class="f-chips"></div><button class="f-add" data-a="attach" aria-label="Add a photo or file" title="Add a photo or file">${svg(CLIP)}</button><textarea rows="1"></textarea><button class="f-send" data-a="send">${svg(SEND)}</button><p class="f-who" hidden></p>`;
