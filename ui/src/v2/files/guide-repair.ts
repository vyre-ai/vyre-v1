// Folders where Vyre's own guide landed in the company's CLAUDE.md or AGENTS.md: one quiet line says so and opens what would happen to each file. Nothing changes until the button is pressed.
import { GUIDE_MARK, memoryGuide, outsideGuide } from "../../../../lib/memory-guide.ts";
import { esc } from "../esc.ts";
import type { SurfaceCtx, SurfaceData } from "../surface.ts";
import { why } from "../why.ts";
import { dateIn, currentZones } from "../../../../lib/zones.ts";
import type { Node } from "./queries.ts";

const NAMED = /^(claude|agents)( \([^)]*\))*\.md$/i;
/** the reason the copy back from a chat's work folder saves with (modules/engine/goal-folder.ts) */
const SYNCED = "Edited in a terminal turn";

/** `head` is the version the plan was made from: a file saved since is not touched */
export type Fix = { id: string; name: string; head: string } & ({ do: "restore"; versionId: string; at: number } | { do: "trash" } | { do: "keep"; had?: number });
interface Version {
  versionId: string;
  at: number;
  reason?: string;
}

/** Is every word of this text Vyre's? A whole guide says so by its end line. One from before the end line can only be known when nothing was ever filled into it and its title names an agent. */
async function onlyVyres(text: string, agents: () => Promise<Set<string>>): Promise<boolean> {
  const out = outsideGuide(text);
  if (out.kind === "rest") return out.text === "";
  const name = /^# (.*): memory$/m.exec(text)?.[1];
  return name !== undefined && text === memoryGuide(name, "").split("<!-- End of Vyre's guide")[0] && (await agents()).has(name);
}

/** What would happen to one file, or null when it holds no guide. It acts only where nothing anybody wrote can be lost, and leaves the file alone when it can not tell. */
export async function planFor(data: SurfaceData, file: { id: string; name: string }): Promise<Fix | null> {
  const read = async (versionId?: string): Promise<string> =>
    ((await data.get("files.place.versionText", { fileId: file.id, ...(versionId ? { versionId } : {}) })) as { text?: string }).text ?? "";
  const now = await read();
  if (!now.includes(GUIDE_MARK)) return null;
  const { versions } = (await data.get("files.place.versions", { fileId: file.id })) as { versions: Version[] };
  const base = { ...file, head: versions[0]?.versionId ?? "" };
  let names: Set<string> | undefined;
  const agents = async (): Promise<Set<string>> =>
    (names ??= new Set(((await data.get("team.list", {})) as { members: { name: string }[] }).members.map((m) => m.name)));
  let sure = await onlyVyres(now, agents);
  for (const v of versions.slice(1)) {
    const text = await read(v.versionId);
    // emptied (or not readable as text) before Vyre wrote: whatever is older was taken out on purpose
    if (!text.trim()) return { ...base, do: "keep" };
    if (!text.includes(GUIDE_MARK)) return sure ? { ...base, do: "restore", versionId: v.versionId, at: v.at } : { ...base, do: "keep", had: v.at };
    sure &&= await onlyVyres(text, agents);
  }
  const first = versions[versions.length - 1];
  const made = !!first && !first.reason && versions.slice(0, -1).every((v) => v.reason === SYNCED);
  return { ...base, do: sure && made ? "trash" : "keep" };
}

const day = (at: number): string => dateIn(at, currentZones().space);
const many = (n: number): string => `${n} file${n === 1 ? "" : "s"}`;
const says = (f: Fix): string =>
  f.do === "restore"
    ? `your version from ${day(f.at)} comes back`
    : f.do === "trash"
      ? "only Vyre wrote it, so it goes to the Trash"
      : `stays. Vyre can not tell whether somebody added to it, so ${f.had === undefined ? "look at it yourself" : `open it: your version from ${day(f.had)} is among its older versions`}`;

export interface GuideRepair {
  /** Check the folder on screen. It draws again when there is something to say. */
  look(folderId: string, nodes: readonly Node[]): void;
  html(folderId: string): string;
  press(action: string): void;
}

export function createGuideRepair(o: { ctx(): SurfaceCtx; draw(): void; done(text: string): void; refresh(): Promise<void> }): GuideRepair {
  const later = new Set<string>();
  let seen = "";
  let at = "";
  let fixes: Fix[] = [];
  let open = false;
  let busy = false;
  let failed = "";

  async function check(key: string, folderId: string, files: readonly Node[]): Promise<void> {
    const found: Fix[] = [];
    let error = "";
    try {
      const { folder } = (await o.ctx().data.get("files.place.folderName", { folderId })) as { folder: { path?: string } };
      // an agent's own folder keeps its guide
      if (folder.path === "Agents" || folder.path?.startsWith("Agents/")) return;
      for (const f of files) {
        const fix = await planFor(o.ctx().data, f);
        if (fix) found.push(fix);
      }
    } catch (e) {
      error = why(e);
    }
    if (key !== seen) return;
    fixes = found;
    failed = error;
    if (found.length || error) o.draw();
  }

  async function run(): Promise<void> {
    busy = true;
    o.draw();
    let back = 0;
    let binned = 0;
    let changed = 0;
    let error = "";
    try {
      for (const f of fixes) {
        if (f.do === "keep") continue;
        const again = await planFor(o.ctx().data, f);
        if (!again || again.head !== f.head || again.do !== f.do) {
          changed++;
          continue;
        }
        if (f.do === "restore") {
          await o.ctx().data.act("files.place.restoreVersion", { fileId: f.id, versionId: f.versionId });
          back++;
        } else {
          await o.ctx().data.act("files.place.remove", { fileId: f.id });
          binned++;
        }
      }
    } catch (e) {
      error = why(e);
    }
    busy = false;
    open = false;
    const said = [back ? `${many(back)} put back` : "", binned ? `${back ? binned : many(binned)} moved to the Trash` : ""].filter(Boolean).join(", ");
    const left = changed ? `${many(changed)} changed since you looked, so ${changed === 1 ? "it was" : "they were"} left alone.` : "";
    if (said || left) o.done([said ? `${said}.` : "", left].filter(Boolean).join(" "));
    seen = "";
    await o.refresh();
    if (error) {
      failed = error;
      o.draw();
    }
  }

  return {
    look(folderId, nodes) {
      const files = nodes.filter((n) => n.kind === "file" && NAMED.test(n.name));
      const key = `${folderId} ${files.map((f) => `${f.id}:${f.at ?? 0}`).join(" ")}`;
      if (key === seen) return;
      if (folderId !== at) open = false;
      seen = key;
      at = folderId;
      fixes = [];
      failed = "";
      if (files.length && !later.has(folderId)) void check(key, folderId, files);
    },
    html(folderId) {
      if (folderId !== at || later.has(folderId)) return "";
      if (failed) return `<p class="ds7 grl">Could not check the notes files here. ${esc(failed)} <button class="lk" data-a="repair-again">Try again</button></p>`;
      if (!fixes.length) return "";
      const line = `Vyre wrote its own guide into ${many(fixes.length)} here by mistake.`;
      if (!open) return `<p class="ds7 grl">${line} <button class="lk" data-a="repair-open">See what happens</button></p>`;
      const does = new Set(fixes.map((f) => f.do).filter((d) => d !== "keep"));
      const verb = does.size > 1 ? "Fix them" : does.has("restore") ? "Put it back" : "Move to Trash";
      const rows = fixes.map((f) => `<li><button class="lk" data-a="open" data-kind="file" data-id="${esc(f.id)}" data-name="${esc(f.name)}">${esc(f.name)}</button>: ${says(f)}</li>`).join("");
      const go = does.size ? `<button class="lk" data-a="repair-run"${busy ? " disabled" : ""}>${verb}</button> ` : "";
      return `<div class="ds7 grl"><p>${line}</p><ul>${rows}</ul>${go}<button class="lk" data-a="repair-later">Not now</button></div>`;
    },
    press(action) {
      if (action === "repair-run") {
        if (!busy) void run();
        return;
      }
      if (action === "repair-open") open = true;
      else if (action === "repair-later") later.add(at);
      else seen = "";
      o.draw();
    },
  };
}
