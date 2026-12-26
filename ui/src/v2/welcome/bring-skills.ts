// The skills a person made on their computer and uses everywhere come along as their own private skills, after the last look: what is sent is the text they saw there, without the lines they left out.
// A skill they already have under that name is left as it is.
import { parseSkill, SKILL_FILES_MAX_BYTES, SKILL_MAX_BYTES, textBytes, withSkillName } from "../../../../lib/skill-md.ts";
import { cutHidden } from "../../../../lib/visible-text.ts";
import type { FoundFolder } from "../../../../client/src/session-import/folders.ts";
import type { FolderFile } from "./bring-folders.ts";
import type { Call } from "./types.ts";

type Mine = { name: string; label?: string; projectId?: string };

/** A list may show a skill whose name is taken with its source in front ("upload:ship"); its label starts with the name it has. */
const ownName = (m: Mine): string => (m.label ? m.label.replace(/ \(from .*\)$/, "") : m.name);

const nameOf = (folderName: string): string =>
  folderName.replace(/[^A-Za-z0-9_.:-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 64);

/** More than Vyre takes for one skill: it is not shown as coming, and it is not sent. */
export const tooBig = (files: readonly FolderFile[]): boolean => {
  const sum = (of: readonly FolderFile[]): number => of.reduce((n, f) => n + textBytes(f.text), 0);
  return sum(files.filter((f) => f.path === "SKILL.md")) > SKILL_MAX_BYTES || sum(files.filter((f) => f.path !== "SKILL.md")) > SKILL_FILES_MAX_BYTES;
};

/** The SKILL.md under a name Vyre can hold, and the files beside it. Undefined without a SKILL.md: it was left here or could not be read. */
function skillOf(folderName: string, files: readonly FolderFile[]): { name: string; text: string; files: Record<string, string> } | undefined {
  const main = files.find((f) => f.path === "SKILL.md");
  if (!main) return undefined;
  const fallback = nameOf(cutHidden(folderName));
  const asIs = parseSkill(main.text, fallback);
  const name = asIs.ok ? asIs.skill.name : fallback;
  return { name, text: withSkillName(main.text, name), files: Object.fromEntries(files.filter((f) => f !== main).map((f) => [f.path, f.text])) };
}

/** The name a skill gets in Vyre. */
export const skillName = (folderName: string, files: readonly FolderFile[]): string | undefined => skillOf(folderName, files)?.name;

/** `agreed` are the files the person agreed to. False when a skill did not get through, so it is tried again. */
export async function bringSkills(call: Call, folder: FoundFolder, agreed: readonly FolderFile[]): Promise<boolean> {
  const items = folder.items.filter((i) => agreed.some((f) => f.kind === "skill" && f.item === i.key));
  if (!items.length) return true;
  let there: Set<string>;
  try {
    const page = (await call("skills.page", {})) as { mine?: Mine[] } | null;
    there = new Set((page?.mine ?? []).filter((m) => !m.projectId).map(ownName));
  } catch {
    return false; // without the list, one of theirs could be written over
  }
  let all = true;
  for (const item of items) {
    try {
      const skill = skillOf(item.name, agreed.filter((f) => f.kind === "skill" && f.item === item.key));
      if (!skill || there.has(skill.name)) continue;
      await call("skills.mine.add", { text: skill.text, files: skill.files, source: "folder", idempotencyKey: crypto.randomUUID() });
      there.add(skill.name);
    } catch {
      all = false; // too big, an admin keeps such skills to admins, or no line: the rest still come
    }
  }
  return all;
}
