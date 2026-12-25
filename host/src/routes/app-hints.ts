// What a visit will load next, told to the browser in the page itself. The export (apps/app/pack-files.cjs) holds the app in a few files by what they are for; left alone, the browser finds out one after the other:
// the entry runs, asks for the app behind the sign-in, runs that, asks for the first screen. This reads the names from the files themselves and puts them in the page, and the page asks for all of them at once:
// the way in for somebody with no session here, the first screen for somebody with one, on a phone or a computer, in Vyre 2.0 or, where a tab is kept there, on the old screens. When the first screen is up, the
// parts opened next are fetched quietly.
// Nothing here is needed to run: a page whose entry names no such files is sent as it is.
import fs from "node:fs";
import path from "node:path";

/** The file each old place's loader (apps/app/src/shell/places.ts) imports, by place id: Metro names a file after its first module. */
export const PLACE_CHUNKS: Readonly<Record<string, string>> = {
  chat: "chats",
  mail: "inbox",
  records: "records",
  files: "files",
  sites: "apps",
  automations: "automations",
  vault: "vault",
  settings: "settings",
  console: "console",
};
/** The files of each visit, by the names pack-files.cjs gives them; one that is not in the export is left out. */
export const VISITS = {
  door: ["first", "door"],
  claim: ["first", "door", "page-welcome", "pages"],
  /** Beside those of the computer or the phone, for somebody who may still be shown the welcome: not yet seen with an agent on this device. */
  welcome: ["door", "page-welcome", "pages"],
  computer: ["first", "home", "computer"],
  phone: ["first", "home", "talk", "phone"],
  /** Beside those of the computer or the phone: a chat or a project is open in the address. And what is fetched quietly after the first screen. */
  chat: ["pages", "talk", "page-room"],
} as const;
const URL_LIST = /"(\/_expo\/static\/js\/web\/[^"]+\.js)"(?:,"\/_expo\/static\/js\/web\/[^"]+\.js")*/g;
const URL_IN = /"(\/_expo\/static\/js\/web\/[^"]+\.js)"/g;
const nameOf = (url: string): string => (/\/([^/]+?)-[0-9a-f]{16,}\.js$/.exec(url) ?? [])[1] ?? "";

/** Every list of files in a file's code, by the name of the first one in it (that part, then what it shares with others). */
export function listsIn(js: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of js.matchAll(URL_LIST)) {
    const urls = [...m[0].matchAll(URL_IN)].map((x) => x[1]!);
    const name = nameOf(urls[0]!);
    if (name && !out.has(name)) out.set(name, urls);
  }
  return out;
}

export interface Hints {
  /** The files of each first screen of Vyre 2.0. */
  visits: Record<keyof typeof VISITS, string[]>;
  /** The files of each old place. */
  places: Record<string, string[]>;
}

const read = (dir: string, url: string): string => {
  try {
    return fs.readFileSync(path.join(dir, url), "utf8");
  } catch {
    return "";
  }
};

/** The files of each visit, found in the page's scripts and one step further, in the files those name for a first screen. Null when there are none. */
export function hintsFor(dir: string, scripts: string[]): Hints | null {
  const lists = new Map<string, string[]>();
  const byName = new Map<string, string>();
  const take = (js: string): void => {
    for (const [k, v] of listsIn(js)) if (!lists.has(k)) lists.set(k, v);
    for (const m of js.matchAll(URL_IN)) byName.set(nameOf(m[1]!), m[1]!);
  };
  for (const s of scripts) take(read(dir, s));
  if (!byName.has("home")) return null;
  // the pages of 2.0 are named by the list of pages, which is in one of these
  for (const name of ["first", "home"]) if (byName.has(name)) take(read(dir, byName.get(name)!));
  const files = (names: readonly string[]): string[] => names.flatMap((n) => byName.get(n) ?? []);
  const visits = Object.fromEntries(Object.entries(VISITS).map(([k, names]) => [k, files(names)])) as Hints["visits"];
  const places: Record<string, string[]> = {};
  for (const [id, chunk] of Object.entries(PLACE_CHUNKS)) {
    const l = lists.get(chunk);
    if (l) places[id] = [...new Set([...files(["first", "home"]), ...l])];
  }
  return { visits, places };
}

// Which screen an address opens is settled by apps/app/src/v2/front.ts and phone-nav.ts; this follows them closely enough to fetch the right files, and a wrong guess costs time, never the page.
const SCRIPT = `(function(){try{var H=JSON.parse(document.getElementById("vyre-hints").textContent),d=document,seen={},V=H.visits,P=H.places;
function put(rel,l){for(var i=0;i<l.length;i++){var u=l[i];if(seen[u])continue;seen[u]=1;var e=d.createElement("link");e.rel=rel;e.as="script";e.href=u;if(rel==="preload")e.setAttribute("fetchpriority","high");d.head.appendChild(e)}}
function later(l){addEventListener("load",function(){(window.requestIdleCallback||setTimeout)(function(){put("prefetch",l)})})}
var at=location.pathname.split("/"),seg=at[1]||"",ui=null,S=null,kept=null,app;
try{ui=JSON.parse(localStorage.getItem("vyre.ui.v1")||"null")}catch(e){ui=null}
try{S=JSON.parse(localStorage.getItem("vyre.session.v1")||"null")}catch(e){S=null}
try{kept=sessionStorage.getItem("vyre.old")}catch(e){kept=null}
if(seg==="v2"){at.shift();seg=at[1]||""}
app=matchMedia("(max-width: 640px)").matches?V.phone:V.computer;
if(seg==="claim")put("preload",V.claim);
else if(!(S&&S.sessions&&S.sessions[location.origin])){put("preload",V.door);later(app)}
else if(kept==="1"||/[?&]old\\b/.test(location.search)||seg==="console"||(kept==="page"&&P[seg]))put("preload",P[seg]||P[ui&&ui.lastPlace]||P.chat||[]);
else{put("preload",app);if(!localStorage.getItem("vyre.has-agent"))put("preload",V.welcome);if(seg==="c"||seg==="p")put("preload",V.chat);else later(V.chat)}
}catch(e){app=null}})();`;

/** The page with its hints, or the page as it is when it names no entry or the entry names no such files. */
export function injectHints(html: string, dir: string): string {
  const scripts = [...html.matchAll(/<script[^>]+src="(\/_expo\/static\/js\/web\/[^"]+\.js)"/g)].map((m) => m[1]!);
  if (scripts.length === 0) return html;
  const h = hintsFor(dir, scripts);
  if (!h) return html;
  const json = JSON.stringify(h).replace(/</g, "\\u003c");
  const tag = `<script id="vyre-hints" type="application/json">${json}</script><script>${SCRIPT}</script>`;
  // before the stylesheet: a script that stands after one runs only when the stylesheet has arrived, which was one wait more. The links the export puts before it ask for the entry first
  const at = /<link[^>]+rel="stylesheet"/.exec(html)?.index ?? html.indexOf("</head>");
  return at < 0 ? html : html.slice(0, at) + tag + html.slice(at);
}
