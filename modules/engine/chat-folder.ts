// A chat's own folder in a terminal agent's work folder (chats in folders, beta 19): a folder on the server or a connected drive is copied in before each reply and saved back after it, with the sync
// a goal's folder already uses (goal-folder.ts: the read gate, both copies on a conflict, deletes to the Trash). The copy sits at the top of the work folder, where the engine starts, so the folder's own
// CLAUDE.md or AGENTS.md is followed. It wraps the opener on the server only. A folder that lives on a computer alone is never copied here, and the chat says so.
import fs from "node:fs";
import path from "node:path";
import type { OpenSession } from "../../agent/src/turn-engine/types.ts";
import {
  createGoalOf,
  folderUnopened,
  manifestFile,
  withSyncedFolder,
  type GoalFolderDeps,
  type Place,
  type TurnPlace,
} from "./goal-folder.ts";
import type { TurnInput } from "../../agent/src/turn-engine/types.ts";

/** Files an engine reads as its own settings, or that are not the folder's content: a folder's copy of them could switch off what Vyre put there. */
const SETTINGS = /(^|\/)(\.git|\.codex|\.grok)(\/|$)|(^|\/)\.vyre|(^|\/)\.claude\/(settings[^/]*\.json$|hooks(\/|$))|(^|\/)\.mcp\.json$|^\.plugins(\/|$)|^vyre-sync\.txt$/;
/** The agent's skills are written here by Vyre (skills-native.ts) and removed by it again. */
const SKILLS = /^\.(claude|agents)\/skills(\/|$)/;
/** What a Claude Code in the folder would load and may run commands from (skills, helper agents, commands, styles): only the notes and rules come down. */
const LOADED = /(^|\/)\.agents\/|(^|\/)\.claude\/(?!(claude\.md$|rules(\/|$)))/;
/** Built or downloaded by a command, not written by anyone. */
const BUILT = /(^|\/)(node_modules|\.venv|__pycache__)(\/|$)|(^|\/)\.ds_store$/;

export const CHAT_PLACE: Place = {
  dir: "",
  manifest: ".vyre-folder.json",
  notes: "VYRE-SYNC.txt",
  shown: "the folder",
  required: true,
  noDown: (rel) => [SETTINGS, LOADED].some((r) => r.test(rel.toLowerCase())),
  noUp: (rel) => [SETTINGS, SKILLS, BUILT].some((r) => r.test(rel.toLowerCase())),
  noTrash: (rel) => SKILLS.test(rel.toLowerCase()),
};

export const COMPUTER_ONLY = "This folder stays on your computer, so the files in it could not be opened from the server.";

/** A side thread has no folder of its own: it works where the chat it hangs from does. Threads nest one deep. */
const STEPS = 3;

type Read = GoalFolderDeps["read"];
interface Thread {
  folderId?: unknown;
  parentThreadId?: unknown;
}

const closedToThem = (e: unknown): boolean => {
  const code = String((e as { error?: { code?: string } } | null)?.error?.code ?? "");
  return code === "validation.not_found" || code.startsWith("permission.");
};

export async function folderOfChat(read: Read, threadId: string, asker: string): Promise<string | null> {
  if (threadId.startsWith("oneshot_")) return null;
  let at = threadId;
  for (let step = 0; step < STEPS; step++) {
    // work done for somebody who may not open the chat (a task, handed-over work) runs without the chat folder
    const got = await read("threads.get", { threadId: at }, asker).catch((e: unknown) => {
      if (closedToThem(e)) return null;
      throw e;
    });
    const t = (got as { thread?: Thread } | null)?.thread;
    if (typeof t?.folderId === "string" && t.folderId !== "") return t.folderId;
    if (typeof t?.parentThreadId !== "string" || t.parentThreadId === "") return null;
    at = t.parentThreadId;
  }
  return null;
}

/** A computer's folder that was never copied to the server (mounts: kind local, mode live_only). One whose kind cannot be read counts as that: nothing is opened in its place. */
export async function onComputerOnly(read: Read, folderId: string, asker: string): Promise<boolean> {
  const f = (await read("files.folder.get", { folderId }, asker)) as {
    folder?: { deletedAt?: unknown; source?: { mountId?: unknown } };
  };
  if (!f.folder || f.folder.deletedAt) throw folderUnopened();
  const mountId = f.folder?.source?.mountId;
  if (typeof mountId !== "string") return false;
  try {
    const m = ((await read("mounts.get", { mountId }, asker)) as { mount?: { kind?: unknown; mode?: unknown } }).mount;
    return m?.kind === "local" && m.mode === "live_only";
  } catch {
    return true;
  }
}

/**
 * An OpenSession (the server's) whose terminal engines work in the chat's own folder. A goal's chat keeps goal/ instead. `ownComputer` says the server is the asker's own computer, where the sandbox
 * already reaches the folders they added.
 */
export function withChatFolder(
  open: OpenSession,
  d: GoalFolderDeps,
  ownComputer: (asker: string) => Promise<boolean>,
  /** Called before the engine starts, once the folder's files are in (or at once where there is no folder). */
  ready?: (input: TurnInput) => Promise<void>,
): OpenSession {
  const goalOf = createGoalOf(d);
  const told = new Set<string>();
  const placeOf: TurnPlace = async (_spec, input, work) => {
    if (await goalOf(input.threadId, input.asker)) return null;
    const folderId = await folderOfChat(d.read, input.threadId, input.asker);
    if (!folderId) return null;
    // a repository that was already in the work folder (a teammate's clone) is not a copy of this folder
    if (!fs.existsSync(manifestFile(work, CHAT_PLACE)) && fs.existsSync(path.join(work, ".git"))) return null;
    if (await onComputerOnly(d.read, folderId, input.asker)) {
      if (!told.has(input.threadId) && !(await ownComputer(input.asker))) {
        told.add(input.threadId);
        d.say?.(
          { threadId: input.threadId, agentId: input.agent.id, asker: input.asker },
          { state: "note", text: COMPUTER_ONLY },
        );
      }
      return null;
    }
    return { goalId: folderId, folderId, place: CHAT_PLACE };
  };
  // a read that fails here stops the turn: an agent started anyway would answer from an empty folder
  return withSyncedFolder(
    open,
    d,
    (spec, input, work) =>
      placeOf(spec, input, work).catch((e: unknown) => {
        d.log?.("a chat's folder could not be opened", { threadId: input.threadId, error: String(e) });
        throw folderUnopened();
      }),
    ready,
  );
}
