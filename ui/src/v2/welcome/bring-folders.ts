// What stands in a project folder on this computer comes along with its chats: the instructions and what the AI remembered. The server puts them in as pages of the project (sessions.import_folder). Skills used everywhere come too (bring-skills.ts).
import type { FolderFinder, FolderItem, FoundFolder } from "../../../../client/src/session-import/folders.ts";
import { further } from "../../../../client/src/session-import/apps.ts";
import type { SessionPayload } from "../../../../client/src/session-import/parse.ts";
import { hashOf } from "../../../../lib/faces.ts";
import { projectRoot } from "../../../../lib/project-folder.ts";
import { redact } from "../../../../lib/secret-scrub.ts";
import { cutHidden } from "../../../../lib/visible-text.ts";
import { bringSkills, tooBig } from "./bring-skills.ts";
import type { Call } from "./types.ts";

/** The server takes a file name this long. */
const NAME = 300;
/** Two accounts can both have a CLAUDE.md: the name says when it is from a further one. */
const named = (item: FolderItem): string => {
  const account = further(item.account);
  // of a long path the end says which file it is
  return (account ? item.name.replace(/(\.md)?$/i, (end) => ` (${account})${end}`) : item.name).slice(-NAME);
};
/** The server takes this many files of one folder. The instructions go first. */
const MOST = 300;

type Kind = "instructions" | "memory";
export const isPage = (i: FolderItem): i is FolderItem & { kind: Kind } => i.kind === "instructions" || i.kind === "memory";
/** Of a project folder only pages come: a skill saved for one project is not yet used in its chats. */
const comes = (f: FoundFolder, i: FolderItem): boolean => isPage(i) || (i.kind === "skill" && f.kind === "you");

/** What stands in these project folders and stays on the computer: their skills, and the instruction files in folders inside them (an older Mac app does not count those). */
export interface StaysBehind { skills: number; inner: number }
export const staysBehind = (folders: readonly FoundFolder[]): StaysBehind => folders.filter((f) => f.kind === "project").reduce(
  (n, f) => ({ skills: n.skills + f.items.filter((i) => i.kind === "skill").length, inner: n.inner + (f.inner ?? 0) }),
  { skills: 0, inner: 0 },
);
/** A hidden file of a skill stays, so neither does a tool server it brought (.mcp.json), which would run code. */
const hidden = (path: string): boolean => path.split("/").some((part) => part.startsWith("."));

type Finder = { folders?: FolderFinder | undefined };

/** Where it is on the computer: the Mac app's key is "folder:" and the whole path. */
const rootOf = (f: FoundFolder): string => f.key.replace(/^folder:/, "");

/** Every folder with something that can come, or that has to be named because it stays. One the server makes no project of (Desktop, Documents) is not in it: it stays on the computer and is not shown. */
async function look(finder: Finder): Promise<FoundFolder[]> {
  return ((await finder.folders?.find()) ?? []).filter((f) => (f.items.some((i) => comes(f, i) || i.kind === "skill") || !!f.inner) && (f.kind === "you" || (f.kind === "project" && projectRoot(rootOf(f)) !== undefined)));
}

/** The project folders that have something to bring. None when this Mac app is too old to look, or the look failed: the chats still come in. */
export async function foldersToBring(finder: Finder): Promise<FoundFolder[]> {
  try {
    return (await look(finder)).filter((f) => f.kind === "project");
  } catch {
    return [];
  }
}

export interface FolderFile {
  kind: Kind | "skill";
  name: string;
  /** The folder of the further account it is from. */
  account?: string | undefined;
  /** Which thing of the folder it is, and its place inside a skill. */
  item: string;
  path: string;
  text: string;
  /** Something that looked like a password was cut out. */
  cut: boolean;
  /** One number for where it stands and every word in it: when it changed since the person looked, it is another one. */
  sum: string;
}
/** What the person saw before they pressed, and which lines of it stay here. No names and no words, so it can be kept on the device. */
export interface Looked {
  at: number;
  files: Record<string, number[]>;
  /** The sums of each skill's files: one of them gone or changed keeps that skill here. */
  skills?: string[][];
}

/** What stands in a folder and can come. One file that can not be read does not hold up the others. A skill too big for Vyre to take is only named. */
export async function filesOf(finder: FolderFinder, folder: FoundFolder, most = MOST): Promise<{ files: FolderFile[]; failed: number; big: string[] }> {
  const files: FolderFile[] = [];
  const big: string[] = [];
  let failed = 0;
  for (const item of folder.items.filter((i) => comes(folder, i)).sort((a, b) => a.kind.localeCompare(b.kind)).slice(0, most)) {
    const kind = item.kind as FolderFile["kind"];
    const got: FolderFile[] = [];
    try {
      for (const f of await finder.read(item)) {
        // What is not seen is not sent: in the words, and in the name of a file.
        const path = cutHidden(f.path.replace(/\\/g, "/")).replace(/[\n\t]+/g, " ");
        if (!f.text.trim() || (kind === "skill" && hidden(path))) continue;
        // A skill is run, not only read: it gets the stricter cut too, before the person looks, so what they see is what goes.
        const safe = kind === "skill" ? redact(f.text).text : f.text;
        const text = cutHidden(safe);
        const name = cutHidden(kind === "skill" && path !== "SKILL.md" ? `${item.name}/${path}` : kind === "skill" ? item.name : named(item));
        const account = further(item.account);
        got.push({ kind, name, account, item: item.key, path, text, cut: f.cut || safe !== f.text, sum: String(hashOf(JSON.stringify([folder.key, kind, item.name, f.path, f.text, ...(account ? [account] : [])]))) });
      }
      if (kind === "skill" && tooBig(got)) big.push(cutHidden(item.name));
      else files.push(...got);
    } catch {
      failed++; // the last look says how many
    }
  }
  return { files, failed, big };
}

/** Only what the person saw, without the lines they left out. A file that is new or was changed since then stays here, and a skill with such a file stays whole. */
async function agreed(finder: FolderFinder, folder: FoundFolder, looked: Looked): Promise<FolderFile[]> {
  // all of them: the person was shown the first ones without an account they left out, which can stand further down here
  const { files } = await filesOf(finder, folder, Infinity);
  // A skill goes only when every file of it that was seen still says the same. A file made since stays here by itself.
  const now = new Set(files.map((f) => f.sum));
  const broken = new Set((looked.skills ?? []).filter((sums) => !sums.every((s) => now.has(s))).flat());
  const stays = new Set(files.filter((f) => broken.has(f.sum)).map((f) => f.item));
  return files.flatMap((file) => {
    const out = looked.files[file.sum];
    if (!Array.isArray(out) || stays.has(file.item)) return [];
    const text = out.length ? file.text.split("\n").filter((_, n) => !out.includes(n)).join("\n") : file.text;
    return text.trim() ? [{ ...file, text }] : [];
  });
}

/** What is used in every project has no folder of its own. None as above. */
export async function everywhereToBring(finder: Finder): Promise<FoundFolder | undefined> {
  try {
    return (await look(finder)).find((f) => f.kind === "you");
  } catch {
    return undefined;
  }
}

export interface FolderBringer {
  /** After a chat came in: the first chat of a folder brings what stands in it. */
  after(sessionKey: string, repo: SessionPayload["repo"]): Promise<void>;
  /** After the last chat: what did not get through is sent once more. False when something is still to come. */
  rest(): Promise<boolean>;
  /** What is still to come waits for a license code: trying again now would not bring it. */
  waits(): boolean;
}

/** Sends what the person looked at. What they use everywhere goes at once, so their agent knows how they work from the first minute. It never fails a chat; the server keeps one copy, so sending again is safe. */
export async function folderBringer(finder: Finder & { now(): number }, call: Call, looked: Looked): Promise<FolderBringer> {
  const tried = new Set<string>(), sent = new Set<string>();
  const repos = new Map<string, SessionPayload["repo"]>();
  const licensed = new Set<string>(); // refused only for want of a license code
  const send = async (folder: FoundFolder): Promise<void> => {
    tried.add(folder.key);
    try {
      const files = await agreed(finder.folders!, folder, looked);
      const items = files.flatMap(({ kind, name, text }) => (kind === "skill" ? [] : [{ kind, name, text }]));
      const repo = folder.kind === "you" ? {} : { repo: repos.get(folder.key) ?? { root: rootOf(folder) } };
      if (items.length) await call("sessions.import_folder", { consent: { previewedAt: looked.at, confirmedAt: Math.max(looked.at, finder.now()) }, ...repo, items });
      if (await bringSkills(call, folder, files)) sent.add(folder.key);
      licensed.delete(folder.key);
    } catch (e) {
      if ((e as { code?: unknown }).code === "permission.license_required") licensed.add(folder.key);
      else licensed.delete(folder.key);
      return; // rest() says so, and the note on the device stays
    }
  };
  const you = await everywhereToBring(finder);
  if (you) await send(you);
  const of = new Map<string, FoundFolder>();
  for (const f of await foldersToBring(finder)) for (const key of f.chats) of.set(key, f);
  return {
    async after(sessionKey, repo) {
      const folder = of.get(sessionKey);
      if (!folder || !repo?.root || tried.has(folder.key)) return;
      repos.set(folder.key, repo);
      await send(folder);
    },
    async rest() {
      try {
        const all = await look(finder);
        for (const f of all) if (!sent.has(f.key)) await send(f);
        return all.every((f) => sent.has(f.key));
      } catch {
        return false; // the folders could not be looked for just now
      }
    },
    waits: () => licensed.size > 0 && [...tried].every((key) => sent.has(key) || licensed.has(key)),
  };
}
