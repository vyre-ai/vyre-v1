// Fewer and bigger files for the web export. Expo cuts the app into one file per part that loads on request and one more for every set of parts that share something: some four hundred files, half of them under
// 5 KB, and an empty one for every stylesheet. The first screen took 140 to 250 of them, and a browser asks for six at a time: 13 seconds with a server 250 ms away (24 Dec 2026).
// Here the files that are needed together become one, after Expo has made them and before it writes the pages. What a file holds is only definitions, so nothing runs earlier or in another order than before.
//   first     what the way in and the signed-in app both need, beside the entry
//   door      the rest of the way in; claiming a new Space takes its page (page-welcome) beside it
//   home      the rest of what every signed-in visit needs; computer and phone hold what only that one draws first
//   page-<x>  a page of 2.0, with its texts and its live data
//   talk      what the first screen of a phone shares with other pages, so that a computer opening one does not fetch the phone's own
//   pages     what several of those pages share
//   old       what several of the old screens share. An old screen of its own keeps its file
// The stylesheets were all in every page already, each a file of its own: they are one, in the same order.
// Names keep their promise: a file under /_expo/static is kept by browsers for good, so its name changes with anything in it, the names of the files it loads included.
"use strict";
const { createHash } = require("node:crypto");
const path = require("node:path");

const V2 = "ui/src/v2/";
/** The stylesheets every 2.0 page loads first (registry.ts base). */
const BASE = ["tokens.css", "faces/", "file-chips.css", "composer.css", "key-who.css", "copy-context.css", "at-list.css", "notice.css"].map((f) => V2 + f);
/** What each first screen loads (the routes stand before the first question to the server, the sign-in's too): an address in the repository, or all parts under one that ends in a slash. */
const FIRST = {
  door: ["apps/app/src/v2/door/V2Door.tsx", "apps/app/src/v2/door/V2Claim.tsx", "generated/routes.ts", ...BASE, `${V2}start/`],
  claim: [`${V2}welcome/`],
  home: ["apps/app/src/shell/session/ShellHost.tsx", "apps/app/src/v2/V2Host.tsx", `${V2}coming.css`, `${V2}dialer/dialer.css`, "apps/app/src/shell/providers/record-type.ts", "generated/routes.ts", "generated/screens.ts", ...BASE],
  computer: [`${V2}shell/`, `${V2}begin.css`, `${V2}ideas.css`, `${V2}home-question.css`],
  phone: [`${V2}phone/`, `${V2}work/`, `${V2}room/room.css`, `${V2}learn/learn.css`, `${V2}begin.css`, `${V2}fresh.css`, `${V2}ideas.css`, `${V2}home-question.css`],
};
/** Where the parts of the old screens are. */
const OLD = /^apps\/app\/src\/(places|console|onboarding|shell)\//;
const DIR = "_expo/static/js/web/";
const URL_IN = /_expo\/static\/js\/web\/[^"'\s,\]]+?-[0-9a-f]{32}\.js/g;
/** What Expo ends each file with, to say it has arrived: one is enough for a file made of several, and it must be the last word. */
const ARRIVED = /\(function\(\)\{var s=typeof document!=="undefined"&&document\.currentScript;.*?__expo_chunk_completion__.*?\}\)\(\);?\s*$/;

const md5 = (s) => createHash("md5").update(s).digest("hex");
const nameOf = (file) => path.posix.basename(file).replace(/-[0-9a-f]{32}\.js$/, "");

/** The pack each file goes into, by file name; a file that is not named stays by itself. @param {{ filename: string, metadata: any }[]} js @param {string} root */
function planPacks(js, root) {
  const entry = js.find((a) => a.metadata.entryChunks);
  const lists = Object.entries(entry.metadata.entryChunks).map(([p, files]) => [path.relative(root, p).split(path.sep).join("/"), files]);
  const isAsync = new Set(js.filter((a) => a.metadata.isAsync).map((a) => a.filename));
  const under = (at, where) => (at.endsWith("/") ? where.startsWith(at) : where === at);
  /** @returns {Set<string>} */
  const filesOf = (ats) => {
    for (const at of ats) if (!lists.some(([w]) => under(at, w))) throw new Error(`pack-files: nothing loads ${at} on request any more. Say in apps/app/pack-files.cjs what the first screen loads now.`);
    return new Set(lists.filter(([w]) => ats.some((at) => under(at, w))).flatMap(([, f]) => f).filter((f) => isAsync.has(f)));
  };
  const first = Object.fromEntries(Object.entries(FIRST).map(([k, ats]) => [k, filesOf(ats)]));
  const pages = [...new Set(lists.map(([w]) => (w.startsWith(V2) && w.slice(V2.length).includes("/") ? w.slice(V2.length).split("/")[0] : null)).filter(Boolean))].map((p) => [p, filesOf([`${V2}${p}/`])]);
  const owners = new Map();
  for (const [w, files] of lists) for (const f of files) owners.set(f, [...(owners.get(f) ?? []), w]);
  const plan = new Map();
  for (const f of isAsync) {
    const { door, claim, home, computer, phone } = first;
    const inHome = home.has(f) || (computer.has(f) && phone.has(f));
    const signedIn = inHome || computer.has(f) || phone.has(f);
    const by = pages.filter(([p, files]) => files.has(f) && !["phone", "work"].includes(p));
    if (claim.has(f) && signedIn) plan.set(f, "first");
    else if (door.has(f)) plan.set(f, signedIn ? "first" : "door");
    else if (signedIn) plan.set(f, inHome ? "home" : computer.has(f) ? "computer" : by.length ? "talk" : "phone");
    else if (by.length) plan.set(f, by.length > 1 ? "pages" : `page-${by[0][0]}`);
    // shared by several old screens. What the interface or a library loads for itself (an editor, a terminal) waits until it is wanted
    else if (nameOf(f).startsWith("__shared-") && owners.get(f).every((w) => OLD.test(w))) plan.set(f, "old");
  }
  return plan;
}

/** The export with its files joined. @param {{ artifacts: any[], assets: any[] }} made @param {string} root the repository */
function packFiles(made, root) {
  const js = made.artifacts.filter((a) => a.type === "js");
  const entry = js.find((a) => a.metadata.entryChunks);
  if (!entry || made.artifacts.some((a) => a.type === "map")) return made;
  const plan = planPacks(js, root);
  const groups = new Map();
  for (const a of js) {
    const key = plan.get(a.filename) ?? a.filename;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  const keyOf = (f) => plan.get(f) ?? f;
  // a name says everything the file can reach: what it holds, how that is joined, and the same for each file it loads
  const loads = new Map([...groups].map(([k, members]) => [k, new Set(members.flatMap((a) => [...a.source.matchAll(URL_IN)].map((m) => keyOf(m[0]))))]));
  const reach = (k) => {
    const seen = new Set([k]);
    for (const at of seen) for (const next of loads.get(at) ?? []) seen.add(next);
    return [...seen].sort();
  };
  const holds = (k) => `${k}=${(groups.get(k) ?? []).map((a) => a.filename + md5(a.source.replace(URL_IN, ""))).sort().join()}`;
  const names = new Map([...groups.keys()].map((k) => [k, `${DIR}${nameOf(k)}-${md5([k, ...reach(k).map(holds)].join("\n"))}.js`]));
  const renamed = (f) => names.get(keyOf(f)) ?? f;
  /** In a list of files each pack once. */
  const list = (files) => [...new Set(files.map(renamed))];
  const rewrite = (source) =>
    source.replace(/\[("\/_expo\/static\/js\/web\/[^"\]]+"(?:,"\/_expo\/static\/js\/web\/[^"\]]+")*)\]/g, (_, l) => JSON.stringify(list(JSON.parse(`[${l}]`).map((u) => u.slice(1))).map((u) => `/${u}`))).replace(URL_IN, (f) => renamed(f));
  const runtime = js.filter((a) => !a.metadata.isAsync && a !== entry).map((a) => a.filename);

  const files = [...groups].map(([k, members]) => {
    const several = members.length > 1;
    const last = members.at(-1);
    const source = members.map((a) => rewrite(several && a !== last ? a.source.replace(ARRIVED, "") : a.source)).join("\n");
    const meta = members[0].metadata;
    return {
      ...members[0],
      filename: names.get(k),
      originFilename: several ? `${k}.js` : members[0].originFilename,
      source,
      metadata: {
        ...meta,
        requires: list(several ? runtime : meta.requires ?? []).filter((f) => f !== names.get(k)),
        entryPaths: members.flatMap((a) => a.metadata.entryPaths ?? []).sort(),
        modulePaths: members.flatMap((a) => a.metadata.modulePaths ?? []),
        paths: Object.fromEntries(members.flatMap((a) => Object.entries(a.metadata.paths ?? {})).map(([m, ids]) => [m, Object.fromEntries(Object.entries(ids).map(([id, v]) => [id, Array.isArray(v) ? list(v.map((u) => u.slice(1))).map((u) => `/${u}`) : v]))])),
        ...Object.fromEntries(["expoDomComponentReferences", "reactClientReferences", "reactServerReferences", "loaderReferences"].map((n) => [n, [...new Set(members.flatMap((a) => a.metadata[n] ?? []))]])),
        ...(meta.entryChunks ? { entryChunks: Object.fromEntries(Object.entries(meta.entryChunks).map(([p, l]) => [p, list(l)])) } : {}),
      },
    };
  });
  return { ...made, artifacts: [...files, ...oneSheet(made.artifacts.filter((a) => a.type !== "js"))] };
}

/** All stylesheets as one, where the first of them stood. One that fetches another must stand first in its file, so then they stay as they are. */
function oneSheet(rest) {
  const css = rest.filter((a) => a.type === "css");
  if (css.length < 2 || rest.some((a) => a.type === "css-external") || css.some((a) => /@import|@charset/.test(a.source))) return rest;
  // the same sheet can be named twice; the last place is the one that counts
  const source = css.map((a) => a.source).join("\n");
  const one = { ...css[0], filename: `_expo/static/css/app-${md5(source)}.css`, originFilename: "app.css", source };
  return rest.flatMap((a) => (a.type !== "css" ? [a] : a === css[0] ? [one] : []));
}

/** Metro's serializer, with the files joined when it makes the web export for browsers. Everything else (phones, the pages drawn at build time, a dev server) passes through. */
function withPacks(serializer, root) {
  const wrapped = async (...props) => {
    const made = await serializer(...props);
    const [, , graph, options] = props;
    const t = graph.transformOptions;
    const browser = t.platform === "web" && !options.dev && (t.customTransformOptions?.environment ?? "client") === "client";
    return browser && made && typeof made === "object" && Array.isArray(made.artifacts) ? packFiles(made, root) : made;
  };
  return Object.assign(wrapped, serializer);
}

module.exports = { withPacks, packFiles, planPacks, FIRST };
