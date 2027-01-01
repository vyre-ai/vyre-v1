// Conditions that split one capability into the agent's own work (runs) and the part that changes who may do what or how much (held).
// An agent doing its own work is never held; each evaluator names the case that is held and answers false for the rest. A call that cannot be read holds (the caller catches a throw and holds).
import type { CtxSeed } from "../invoke.ts";
import { ARTIFACT_FOLDER } from "../../../lib/artifact-folder.ts";
import { newAddresses } from "./address-changes.ts";
import { recordsNamed, taskAbove } from "../gateway/task-opens.ts";
import { clearsItsCard, seatOf, waitsForAnother } from "../../../lib/whose-list.ts";
import { isPolicyFile, isSettingsWriter, isSkillFile, skillBringsServers } from "../../../lib/policy-files.ts";
import { pageAudience } from "../../../lib/page-audience.ts";
import { classifyLink } from "../../../lib/skill-import.ts";
import type { AlsoShown } from "../../../lib/page-files.ts";
import { handOverRefusal, routineRefusal } from "./routine-refusal.ts";
import type { MayWithAgent } from "./routine-refusal.ts";
import { agentChangesTable, tableRefusal } from "./table-rules.ts";

type Seed = Pick<CtxSeed, "principal" | "actingFor"> & { setupGrant?: boolean | undefined; callerCap?: string | undefined; callerModule?: string | undefined; forwarded?: boolean | undefined; thread?: string | undefined; preAuth?: boolean | undefined; step?: CtxSeed["step"] };
type Evaluator = (input: unknown, seed: Seed) => boolean | Promise<boolean>;
type Call = (cap: string, input: unknown) => Promise<unknown>;
type Thing = { type: string; id: string };
export interface FromTrash {
  /** This, and every folder and file below it. Throws when that can not be read. */
  inside(id: string): Thing[];
  shows(things: readonly Thing[], folder: string, asker: string | undefined): boolean;
  /** The folder a deleted record names, or undefined. records.get does not find a deleted record. Rejects when the record can not be read. */
  folderOf(type: string, recordId: string): Promise<string | undefined>;
}
/** More than this in one folder is not looked through: a person is asked. */
const LOOKED_THROUGH = 500;
const LEVELS = ["view", "use", "edit", "manage"];
const CHANGES = LEVELS.indexOf("edit");
type Chooser = { person?: string | undefined; threadId?: string | undefined };

const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {});

/**
 * `held` is the caller test the Gate already uses: an agent, an outside actor or a tenant service, outside the setup grant.
 * `opens` says whether a call opens a private task to somebody.
 * `showsNew` says whether somebody who can not open a thing now can open it in the folder it goes to, or on a page there. With `moved`, also whether somebody can change it there who can only open it now.
 * `back` is for what comes out of the Trash: what is in it, and whether a guest, or somebody through a page, opens any of it in this folder.
 * `alsoShown` says where else words written into a folder show up. `upFrom` gives a chat and the chats above it. `callAs` reads as one person: the server's own reads list nothing inside an agent's folder.
 */
export function authorityWhens(call: Call, held: (seed: Seed) => boolean, upFrom: (thread: string) => string[] = (t) => [t], callAs?: (cap: string, input: unknown, person: string) => Promise<unknown>, opens?: (input: unknown) => boolean, may?: MayWithAgent, alsoShown?: (folderId: string) => AlsoShown, showsNew?: (from: { type: string; id: string }, toFolder: string, asker: string | undefined, moved: boolean) => boolean, back?: FromTrash): Record<string, Evaluator> {
  const out: Record<string, Evaluator> = {};

  // A skill is an instruction that stays, so one added in a chat that read outside words waits for a person (kernel law 6; lead, 22 Dec 2026). An agent's own skill is also just a file, skills/<name>/SKILL.md
  // in its folder, so every way of writing a file asks this too, by the name the file has or gets.
  const readOutside = async (seed: Seed): Promise<boolean> => {
    if (!seed.thread) return false;
    const found = rec(await call("gate.text.outside", { ids: upFrom(seed.thread) })).outside;
    return !Array.isArray(found) || found.length > 0;
  };

  // Reading a GitHub link to say what it holds installs nothing, and the Install press comes after, so it needs no card of its own in the asker's own chat (guard, 1 Jan 2027). It keeps the card for any other
  // address, for an outside app or service, with no chat to check, once outside words were read, and when anyone else is or was in the chat: a private repository is read with the asker's own GitHub sign-in.
  out["install.link_held"] = async (input, seed) => {
    if (!held(seed)) return false;
    const url = rec(input).url;
    if (seed.principal.kind !== "agent" || typeof url !== "string" || classifyLink(url)?.kind !== "github") return true;
    return (await readOutside(seed)) || !(await askerAlone(seed));
  };
  /** Is this chat, and every chat above it, the asker's and their agents' only: nobody else in it, nothing it belongs to whose people read it, and nobody else's words. What can not be read counts as not. */
  const askerAlone = async (seed: Seed): Promise<boolean> => {
    const asker = seed.actingFor;
    if (!seed.thread || !callAs || !asker?.startsWith("usr_")) return false;
    const another = (who: unknown): boolean => {
      const id = String(rec(who).id);
      return id.startsWith("usr_") && id !== asker;
    };
    const chain = upFrom(seed.thread);
    for (const [at, threadId] of chain.entries()) {
      const thread = rec(rec(await callAs("threads.get", { threadId }, asker)).thread);
      // anything a chat belongs to (a channel, project, task, goal, run, record or folder) has readers who are not in it
      if (["channelId", "projectId", "scopeType", "recordId", "folderId"].some((k) => thread[k] !== undefined) || !Array.isArray(thread.members) || thread.members.some(another)) return false;
      // only a private chat at the top is read by its members alone (may-read.ts, isPrivateRoot)
      if (at === chain.length - 1) {
        const mine = thread.members.some((m) => rec(m).id === asker) || (thread.kind === "ask" && thread.starter === asker);
        if (thread.parentThreadId !== undefined || (thread.kind !== "chat" && thread.kind !== "ask") || !mine) return false;
      }
      const page = rec(await callAs("chat.messages.list", { threadId, limit: 200 }, asker));
      // somebody who has left leaves their words behind; a chat too long to look through asks
      if (!Array.isArray(page.messages) || page.hasMore !== false || page.messages.some((m) => another(rec(m).author))) return false;
    }
    return true;
  };

  // What an agent puts in front of people (the published Dashboard, a TV, a company number) waits for a person once its chat has read a stranger's words.
  out["gate.after_outside"] = async (_input, seed) => held(seed) && (await readOutside(seed));

  // A new project asks before anything is made, once its chat has read a stranger's words or when somebody wrote a rule that giving access waits for a person: that rule holds the project's chat, and asked
  // only there it leaves a page without a project.
  out["gate.new_project"] = async (_input, seed) =>
    held(seed) &&
    ((await readOutside(seed)) ||
      rec(await call("gate.effective_rule", { principal: { kind: seed.principal.kind, id: seed.principal.id }, act: "authority" })).adminRule !== false);

  const outside = async (ids: readonly string[]): Promise<boolean> => {
    if (ids.length === 0) return false;
    const found = rec(await call("gate.text.outside", { ids: [...ids] })).outside;
    return !Array.isArray(found) || found.length > 0;
  };
  /** The SKILL.md files in a folder and below it: moving the folder moves them. */
  const skillsUnder = async (folderId: string, seed: Seed, depth = 0): Promise<string[]> => {
    const input = { section: "space", folder: folderId, limit: 100 };
    const person = seed.actingFor ?? (seed.principal.kind === "person" ? seed.principal.id : undefined);
    const listed = rec(person !== undefined && callAs ? await callAs("files.list", input, person) : await call("files.list", input));
    const here = (Array.isArray(listed.files) ? listed.files : []).map(rec).filter((f) => isSkillFile(f.name)).map((f) => String(f.fileId));
    if (depth < 3) for (const sub of Array.isArray(listed.folders) ? listed.folders : []) here.push(...(await skillsUnder(String(rec(sub).folderId), seed, depth + 1)));
    return here;
  };
  /** A skill is put somewhere new: it waits for a person when a stranger wrote it, or when the chat moving it has read a stranger's words. */
  const strangersSkill = async (ids: readonly string[], seed: Seed): Promise<boolean> => ids.length > 0 && ((await readOutside(seed)) || (await outside(ids)));

  /** Handed-in work or a request waits in one seat: its reviewer's, then its approver's. An agent decides there unasked only when that seat names the agent itself, never as the helper of who sits in it. */
  const decidesForAnother = (task: Record<string, unknown>, seed: Seed): boolean => {
    const seat = task.state === "in_review" ? rec(task.reviewer) : task.state === "awaiting_approval" ? rec(task.approver) : undefined;
    return seat !== undefined && !(seed.principal.kind === "agent" && seat.kind === "agent" && seat.id === seed.principal.id);
  };

  // A task assigned to the agent itself (work, a question put to it, an unblock) is its own work. So is a review a person gave it. Deciding a hold, any other review, a signature or a request that is another actor's is not.
  out["tasks.act_decides"] = async (input, seed) => {
    if (!held(seed)) return false;
    const task = rec(rec(await call("tasks.get", { taskId: rec(input).taskId })).task);
    // a held request is for a person: the handler refuses an agent that presses it, so no second card is made for it
    if (rec(task.source).kind === "gate") return false;
    if (decidesForAnother(task, seed)) return true;
    const assigned = rec(task.assigned);
    const own = seed.principal.kind === "agent" && assigned.kind === "agent" && assigned.id === seed.principal.id;
    // a review a person made for this agent and nobody handed on is work given to it; one that comes from elsewhere in Vyre (a source) decides something there, so a person is asked
    const reviewer = rec(task.reviewer);
    const givenReview =
      task.kind === "review" &&
      task.source === undefined &&
      typeof task.createdBy === "string" &&
      task.createdBy.startsWith("usr_") &&
      reviewer.kind === "agent" &&
      reviewer.id === seed.principal.id;
    const ownKind = task.kind === "work" || task.kind === "answer" || task.kind === "unblock" || givenReview;
    return !(own && ownKind && rec(task.source).kind !== "gate");
  };

  // A request is handed on by whoever it waits for. An agent hands on its own; one that waits for a person or another agent asks first, or an agent could give itself the question its owner is to answer.
  // The handler refuses work, and an agent that hands on a held act, so neither makes a card.
  out["tasks.hands_on_anothers"] = async (input, seed) => {
    if (!held(seed)) return false;
    const task = rec(rec(await call("tasks.get", { taskId: rec(input).taskId })).task);
    if (task.kind === "work" || rec(task.source).kind === "gate") return false;
    const holder = seatOf(task);
    return !(seed.principal.kind === "agent" && holder.kind === "agent" && holder.id === seed.principal.id);
  };

  // Deleting or putting away a request takes it off the list of whoever it waits for, and that person never hears of it: an agent asks first, unless it waits for the agent or the agent made it.
  // The handler refuses a held act, and putting a task back takes nothing away, so neither makes a card.
  const takesOffAnothers = (task: Record<string, unknown>, seed: Seed): boolean =>
    rec(task.source).kind !== "gate" && !clearsItsCard(seed) && waitsForAnother(task, seed.principal);
  out["tasks.takes_off_list"] = async (input, seed) => {
    if (!held(seed) || rec(input).back === true) return false;
    return takesOffAnothers(rec(rec(await call("tasks.get", { taskId: rec(input).taskId })).task), seed);
  };
  // Putting a request off hides it from whoever it waits for until then. Ending that puts it back, so it is free.
  out["tasks.puts_off"] = async (input, seed) => {
    const { taskId, until } = rec(input);
    if (!held(seed) || until === null || until === undefined) return false;
    return takesOffAnothers(rec(rec(await call("tasks.get", { taskId })).task), seed);
  };
  // What a request asks is what the person says yes to: an agent asks before it changes those words. A date, a label or a chat linked to it changes nothing they are asked.
  out["tasks.rewords"] = async (input, seed) => {
    const i = rec(input);
    if (!held(seed) || !["title", "summary", "why", "blocks"].some((k) => i[k] !== undefined)) return false;
    return takesOffAnothers(rec(rec(await call("tasks.get", { taskId: i.taskId })).task), seed);
  };

  // Handing work to a teammate (the Assigned slot) is the engine's hand-over, unless it lets somebody new read a private task (gateway/task-opens.ts). Setting who reviews or approves is authority.
  out["tasks.sets_approver"] = (input, seed) => held(seed) && (rec(input).slot !== "assigned" || opens?.(input) === true);

  // Putting a task into a project, or under another task, is ordinary work until it opens a private task to somebody (gateway/task-opens.ts). With nothing to look it up in, it holds.
  out["tasks.files_private"] = (input, seed) =>
    held(seed) && (recordsNamed(input).length > 0 || taskAbove(input) !== undefined) && (opens?.(input) ?? true);
  // One edit can do either, or both. The Gate asks which it was (gate-hook.ts), so a yes for one is never a yes for the other.
  out["tasks.update_asks"] = async (input, seed) => (await out["tasks.files_private"]!(input, seed)) || (await out["tasks.rewords"]!(input, seed));

  // A model changed on the same AI account costs what the account already allows. Naming an account or a provider (or clearing one) can move who pays.
  out["engine.account_changes"] = (input, seed) => {
    const i = rec(input);
    return held(seed) && (i.accountRef !== undefined || i.account !== undefined || i.provider !== undefined);
  };

  // A move is held only when the destination folder (or any folder above it) is shared with someone the source is not.
  const parentOf = async (folderId: unknown): Promise<string | undefined> => {
    const p = rec(rec(await call("files.folder.get", { folderId })).folder).parentId;
    return typeof p === "string" ? p : undefined;
  };
  /** The folder at the top of the tree this one is in: a folder moved with no place named goes there. */
  const topOf = async (folderId: string): Promise<string> => {
    let at = folderId;
    for (let up = await parentOf(at); up !== undefined; up = await parentOf(at)) at = up;
    return at;
  };
  const chain = async (start: string | undefined): Promise<{ type: string; id: string }[]> => {
    const refs: { type: string; id: string }[] = [];
    let at = start;
    for (let i = 0; at !== undefined && i < 16; i++) {
      refs.push({ type: "folder", id: at });
      at = await parentOf(at);
    }
    return refs;
  };
  /** Who these are shared with by name, and the highest level each has. */
  const subjects = async (refs: { type: string; id: string }[]): Promise<Map<string, number>> => {
    const seen = new Map<string, number>();
    for (const resource of refs) {
      const grants = rec(await call("access.grants.list", { resource, limit: 500 })).grants;
      for (const g of Array.isArray(grants) ? grants : []) {
        const s = rec(rec(g).subject);
        const key = `${String(s.kind)}:${String(s.id)}`;
        seen.set(key, Math.max(seen.get(key) ?? 0, LEVELS.indexOf(String(rec(g).level))));
      }
    }
    return seen;
  };
  // The one moving a thing, and the person it is moved for, can read it already: they are never new readers.
  const widens = async (from: { type: string; id: string }[], to: { type: string; id: string }[], seed: Seed, moved: boolean): Promise<boolean> => {
    const have = await subjects(from);
    const own = new Set([`${seed.principal.kind}:${seed.principal.id}`, `person:${String(seed.actingFor)}`]);
    for (const [s, level] of await subjects(to)) {
      if (own.has(s)) continue;
      const had = have.get(s);
      // whether a person can change more there, on all they hold together, is what showsNew answers; an agent or a link has only what it was given, by name or through a group
      if (had === undefined || (moved && !/^(person|role):|^group:grp_everyone$/.test(s) && level >= CHANGES && had < CHANGES)) return true;
    }
    return false;
  };
  /** `moved`: the thing itself goes there, so who may change it changes too. A copy leaves the first one as it is. */
  const moveAsks = async (input: unknown, seed: Seed, moved: boolean): Promise<boolean> => {
    if (!held(seed)) return false;
    const i = rec(input);
    if (isPolicyFile(i.name) || (isSkillFile(i.name) && (await readOutside(seed)))) return true;
    if (typeof i.fileId === "string") {
      const file = rec(rec(await call("files.get", { fileId: i.fileId })).file);
      if (isSkillFile(i.name ?? file.name) && (await strangersSkill([i.fileId], seed))) return true;
      if (typeof i.toFolderId === "string" && showsNew?.({ type: "file", id: i.fileId }, i.toFolderId, seed.actingFor, moved)) return true;
      const folderId = file.folderId;
      const from = [{ type: "file", id: i.fileId }, ...(await chain(typeof folderId === "string" ? folderId : undefined))];
      return widens(from, await chain(typeof i.toFolderId === "string" ? i.toFolderId : undefined), seed, moved);
    }
    if (typeof i.folderId === "string") {
      // the server keeps an artifact folder where it is, so Files refuses at once: a yes could not move it
      if (ARTIFACT_FOLDER.test(String(rec(rec(await call("files.folder.get", { folderId: i.folderId })).folder).path))) return false;
      if (await strangersSkill(await skillsUnder(i.folderId, seed), seed)) return true;
      const dest = typeof i.toParentId === "string" ? i.toParentId : typeof i.parentId === "string" ? i.parentId : i.parentId === undefined ? await topOf(i.folderId) : undefined;
      if (dest !== undefined && showsNew?.({ type: "folder", id: i.folderId }, dest, seed.actingFor, moved)) return true;
      return widens(await chain(await parentOf(i.folderId)), await chain(dest), seed, moved);
    }
    return true;
  };
  out["files.move_widens"] = (input, seed) => moveAsks(input, seed, true);
  // Placing an item in a folder: the item's own sources are not known here, so any grant on the folder or above it holds the call.
  out["folders.place_widens"] = async (input, seed) => {
    if (!held(seed)) return false;
    const to = await chain(typeof rec(input).folderId === "string" ? (rec(input).folderId as string) : undefined);
    return (await subjects(to)).size > 0;
  };
  // Changing an agent's instructions, role line, routine or version is held when the agent is not the one changed: an agent teaching itself is its own work.
  // A policy file (lib/policy-files.ts) holds the agent's tools, Vault key names, limits and approvals, which agents.update holds, so restoring it is held even for the agent itself.
  out["agents.edits_other"] = (input, seed) =>
    held(seed) && (isPolicyFile(rec(input).file) || !(seed.principal.kind === "agent" && rec(input).agentId === seed.principal.id));

  // not conditions of their own: the Gate calls them for a routine save and a hand-over, ahead of the question
  out["agents.routine_refusal"] = routineRefusal(held, callAs, may);
  out["agents.hand_over_refusal"] = handOverRefusal(held, may);

  // Restoring an agent's version: `file` is optional and the version id picks the file, so a call that names none is taken as agent.toml. Held for a policy file, and for any other agent.
  out["agents.restore_other"] = (input, seed) => {
    if (!held(seed)) return false;
    const i = rec(input);
    return i.file === undefined || isPolicyFile(i.file) || !(seed.principal.kind === "agent" && i.agentId === seed.principal.id);
  };

  // Changing an agent's own model, in the account and provider it already has, is its own work (threads.agent.configure does it through agents.update). Any other field of the patch (the account, the
  // tools, the keys, the limits, the name) and any other agent is held.
  out["agents.update_changes"] = (input, seed) => {
    if (!held(seed)) return false;
    const i = rec(input);
    const own = seed.principal.kind === "agent" && i.agentId === seed.principal.id;
    return !own || Object.keys(rec(i.patch)).some((k) => k !== "model");
  };

  // A goal's budget card is an ordinary task for its owner, and moving it to Done raises the goal's budget (modules/goals/handlers/events.ts). The raise is the owner's own press, as a person: a move to Done
  // of a task that carries the card's note (goal.raise_to) is held for any caller that is not a person. An agent's own work (any other task) stays free.
  // Canceling a request, or marking a question done, takes it off somebody's list like a delete does. Finishing a review by a move is refused by the handler (tasks.act asks), so it makes no card.
  out["tasks.move_asks"] = async (input, seed) => {
    if (!held(seed)) return false;
    const i = rec(input);
    if (i.to !== "done" && i.to !== "canceled") return false;
    const task = rec(rec(await call("tasks.get", { taskId: i.taskId })).task);
    if (i.to === "canceled") return takesOffAnothers(task, seed);
    if (typeof rec(task.workingNotes)["goal.raise_to"] === "string") return true;
    const question = (task.kind === "answer" || task.kind === "unblock") && task.state !== "in_review" && task.state !== "awaiting_approval";
    return question && takesOffAnothers(task, seed);
  };

  // Reviewing or deciding work is the agent's own work when it is the reviewer or approver named on it. The approval of a held action, and a decision that waits for somebody else, are not.
  out["tasks.approves_hold"] = async (input, seed) => {
    if (!held(seed)) return false;
    const task = rec(rec(await call("tasks.get", { taskId: rec(input).taskId })).task);
    if (task.kind === "approve" || rec(task.source).kind === "gate") return true;
    // a step that waits for another person than the one this agent acts for: that person's yes would not count, and the handler refuses it (wrong_actor), so no card is made
    const seat = rec(task.state === "in_review" ? task.reviewer : task.state === "awaiting_approval" ? task.approver : undefined);
    if (seat.kind === "person" && seat.id !== seed.actingFor) return false;
    return decidesForAnother(task, seed);
  };

  // A goal is the agent's own work; its budget is how much it may spend.
  out["goals.sets_budget"] = (input, seed) => held(seed) && rec(input).budget !== undefined;
  // Any other change of it waits once the chat has read a stranger's words.
  out["goals.update_asks"] = async (input, seed) => held(seed) && (rec(input).budget !== undefined || (await readOutside(seed)));

  // Saving a guidance file (AGENT.md, agent.toml, a routine prompt) is held unless it sits in the saving agent's own folder.
  out["files.save_other"] = async (input, seed) => {
    if (!held(seed) || isSettingsWriter(seed.callerCap)) return false;
    const file = rec(rec(await call("files.get", { fileId: rec(input).fileId })).file);
    const subject = rec(rec(rec(await call("files.folder.get", { folderId: file.folderId })).folder).subject);
    // agent.toml is the agent's tools, Vault key names, limits and approvals: agents.update holds those, so saving the file is held too (D7-1)
    if (isPolicyFile(file.name) || (isSkillFile(file.name) && (await readOutside(seed)))) return true;
    return !(seed.principal.kind === "agent" && subject.kind === "agent" && subject.id === seed.principal.id);
  };

  // A folder renamed to "skills" turns what is in it into an agent's skills.
  out["files.folder_skill"] = async (input, seed) => {
    const i = rec(input);
    return held(seed) && String(i.name).trim().toLowerCase() === "skills" && strangersSkill(await skillsUnder(String(i.folderId), seed), seed);
  };

  // Any way of writing a file that could write a policy file: by its id (write, restore, restore a version, copy) or by the name it is given (create, create many, copy, rename).
  // An ordinary file runs; a file called like a policy file is held, wherever it sits.
  out["files.policy_file"] = async (input, seed) => {
    if (!held(seed) || isSettingsWriter(seed.callerCap)) return false;
    const i = rec(input);
    const names = [i.name, ...(Array.isArray(i.files) ? i.files.map((x) => rec(x).name) : [])];
    if (names.some(isPolicyFile)) return true;
    if (typeof i.fileId === "string") names.push(rec(rec(await call("files.get", { fileId: i.fileId })).file).name);
    return names.some(isPolicyFile) || (names.some(isSkillFile) && ((await readOutside(seed)) || (typeof i.fileId === "string" && (await outside([i.fileId])))));
  };
  // Bringing a file back, and copying it, write it like any other way. Into another folder both are a move: whoever may open that folder reads the file there.
  // Nobody reads a thing in the Trash. Back out of it, a guest or a page on the place asks always, and so does anybody it was shared with since it went in (lead, 24 Dec 2026).
  const backAsks = async (id: string, folder: unknown, since: unknown, seed: Seed): Promise<boolean> => {
    if (typeof folder !== "string" || typeof since !== "number" || !back) return true;
    const things = back.inside(id);
    if (things.length > LOOKED_THROUGH || back.shows(things, folder, seed.actingFor)) return true;
    const own = new Set([`${seed.principal.kind}:${seed.principal.id}`, `person:${String(seed.actingFor)}`]);
    for (const resource of [...things, ...(await chain(folder)).filter((x) => x.id !== id)]) {
      const grants = rec(await call("access.grants.list", { resource, limit: 500 })).grants;
      for (const g of (Array.isArray(grants) ? grants : []).map(rec)) {
        const s = rec(g.subject);
        if (!own.has(`${String(s.kind)}:${String(s.id)}`) && !(typeof g.createdAt === "number" && g.createdAt < since)) return true;
      }
    }
    return false;
  };
  out["files.restore_asks"] = async (input, seed) => {
    if (await out["files.policy_file"]!(input, seed)) return true;
    const i = rec(input);
    if (!held(seed)) return false;
    const file = rec(rec(await call("files.get", { fileId: i.fileId })).file);
    // only what comes out of the Trash is put there itself; the rest is a copy
    const back = file.deletedAt !== undefined && file.deletedAt !== null;
    if (i.toFolderId !== undefined && (await moveAsks(input, seed, back))) return true;
    return back && backAsks(String(i.fileId), i.toFolderId ?? file.folderId, file.deletedAt, seed);
  };
  out["files.folder_back_asks"] = async (input, seed) => {
    if (!held(seed)) return false;
    const id = rec(input).folderId;
    const folder = rec(rec(await call("files.folder.get", { folderId: id })).folder);
    return folder.deletedAt !== undefined && folder.deletedAt !== null && backAsks(String(id), id, folder.deletedAt, seed);
  };
  // A project that comes back brings its folder back, as the server (projects/handlers/folders.ts), so the question about the folder is asked here.
  out["records.back_asks"] = async (input, seed) => {
    if (!held(seed)) return false;
    if (!back) return true;
    const i = rec(input);
    const folderId = await back.folderOf(String(i.type), String(i.recordId));
    return folderId !== undefined && out["files.folder_back_asks"]!({ folderId }, seed);
  };

  // An agent that asks for a table, or a change of one, always waits for a person (table-rules.ts). For every other caller held here (an Automation step, a sync): adding runs. Removing or renaming a column, changing its type, dropping a type or a relation, or making a field mergeable is held when the table has rows (a table nobody has filled loses nothing).
  // A definition that names a label, mergeable, secret or private is a change of who sees a value and is held whatever the table holds. A call that cannot be read holds.
  const LOSES_DATA = new Set(["field.drop", "field.rename", "field.retype", "type.drop", "relation.drop"]);
  const SENSITIVE_DEF = ["label", "mergeable", "secret", "private", "sensitivity"];
  // A new table is "internal" when nothing is said (modules/schema/handlers/apply.ts), so naming that label on a new table changes nothing.
  const usualLabel = (op: Record<string, unknown>, key: string): boolean => key === "label" && op.op === "type.create" && rec(op.def).label === "internal";
  // The same for a column, wherever it is defined: "Can go in emails" is kept in its options, and a new table brings its columns with it.
  const setsWhoSees = (op: Record<string, unknown>): boolean => {
    const def = rec(op.def);
    const column = (d: Record<string, unknown>): boolean => ![undefined, false].includes(rec(d.options).mergeable as boolean | undefined);
    if (column(def) || SENSITIVE_DEF.some((k) => k in def && !usualLabel(op, k))) return true;
    return op.op === "type.create" && Array.isArray(def.fields) && def.fields.map(rec).some((f) => column(f) || SENSITIVE_DEF.some((k) => k in f && !(k === "label" && f.label === "internal")));
  };
  out["schema.table_refusal"] = tableRefusal(held, call);
  out["schema.destructive"] = async (input, seed) => {
    if (!held(seed)) return false;
    if (agentChangesTable(seed)) return true;
    const ops = rec(input).ops;
    if (!Array.isArray(ops)) return true;
    if (ops.some((o) => rec(o).op === "field.mergeable" || setsWhoSees(rec(o)))) return true;
    // The steps run in order. Only a table made earlier in this call is known to be empty: one dropped first and made again under the same name had rows.
    const made = new Set<unknown>();
    const losing = ops.filter((o) => {
      const { op, type } = rec(o);
      if (op === "type.create") made.add(type);
      return LOSES_DATA.has(String(op)) && !made.has(type);
    });
    if (losing.length === 0) return false;
    const types = rec(await call("schema.types.list", { limit: 500 })).types;
    if (!Array.isArray(types)) return true;
    return losing.some((o) => {
      const t = types.find((x) => rec(x).key === rec(o).type);
      // a type that is not among the first 500 is taken as holding rows: only a type this call makes is known to be empty
      // records in Trash can come back, so a table that has some, or whose Trash could not be counted, is not empty
      return t === undefined ? true : Number(rec(t).rowCount) > 0 || rec(t).trashed !== 0;
    });
  };

  // A chat moved into a project is read by the project's people. Held when the project has a person, or a group, that the chat does not already reach.
  out["threads.move_widens"] = async (input, seed) => {
    if (!held(seed)) return false;
    const i = rec(input);
    // a private chat opens only to a person who is in it, so it is read as the one this is done for
    const person = seed.actingFor ?? (seed.principal.kind === "person" ? seed.principal.id : undefined);
    const got = person !== undefined && callAs ? await callAs("threads.get", { threadId: i.threadId }, person) : await call("threads.get", { threadId: i.threadId });
    const thread = rec(rec(got).thread);
    const reach = new Set((Array.isArray(thread.members) ? thread.members : []).map((m) => String(rec(m).id)));
    // the project may be one only that person can open, so its people are read as them too
    const listed = person !== undefined && callAs ? await callAs("projects.members.list", { projectId: i.projectId }, person) : await call("projects.members.list", { projectId: i.projectId });
    const members = rec(listed).members;
    if (!Array.isArray(members)) return true;
    return members.some((m) => rec(m).kind !== "agent" && !reach.has(String(rec(m).principal)));
  };

  // A Kit, or a template that is one, can bring a plugin, a marketplace, a connection (an MCP server), a skill (whose files may carry a .mcp.json) or scripts. Held when its install sheet lists any, and for
  // anything this cannot read as a Kit. What its steps then call is cleared by this call's own act, so this is where it is held. The sheet is the Kit's current one: for an update, a rollback or a restore of
  // another version the target may differ, and the net there is the steps' own holds (plugins.install, plugins.connection.add and the rest are authority, and scope code is never freed for an agent).
  out["kits.brings_code"] = async (input, seed) => {
    if (!held(seed)) return false;
    const i = rec(input);
    const sheet = rec(rec(await call("kits.install_sheet", { kitId: i.kitId ?? i.templateId })).sheet);
    const listed = (k: string): boolean => Array.isArray(sheet[k]) && (sheet[k] as unknown[]).length > 0;
    const code = Array.isArray(sheet.tools) && (sheet.tools as unknown[]).some((t) => /^(plugins\.|hooks\.set$|install\.)/.test(String(t)));
    return listed("plugins") || listed("marketplaces") || listed("connections") || listed("skills") || Number(sheet.scripts) > 0 || code;
  };

  // A form is a draft until it is published. Changing a draft is free; a form that is published or closed is public.
  out["forms.not_draft"] = async (input, seed) => {
    if (!held(seed)) return false;
    return rec(rec(rec(await call("forms.get", { formId: rec(input).formId })).form)).state !== "draft";
  };

  // A task seats the people and agents of its slots in its own thread, and a goal seats its owner and the helpers it was made with in its own chat: that follows from the task or goal call, so the seat is not asked twice. Anyone else adding to a chat is held.
  out["threads.seats_widen"] = (_input, seed) => held(seed) && !/^(tasks|goals)\./.test(seed.callerCap ?? "");

  // A channel an agent makes for the person it acts for, seating only that person and agents, gives nobody anything. One open to the Space, tied to a folder or a record (a project), or seating other people, is held.
  out["channels.opens_access"] = (input, seed) => {
    if (!held(seed)) return false;
    const i = rec(input);
    if (i.visibility !== "invite" || i.folderId !== undefined || i.recordId !== undefined) return true;
    const me = seed.actingFor;
    const people = Array.isArray(i.memberIds) ? i.memberIds : [];
    return people.some((p) => p !== me);
  };

  // A person's own Talk: on or off, language and model are their preference. Naming a provider reroutes their audio, which is held.
  out["talk.reroutes"] = (input, seed) => held(seed) && rec(input).provider !== undefined;

  // Turning an Automation off is free. An agent turning on the draft it made itself is its own work; turning on anything else (one a person turned off or made) is held, so a person's standing approvals are never cleared by an agent.
  out["automations.enables_others"] = async (input, seed) => {
    if (!held(seed)) return false;
    const i = rec(input);
    if (i.enabled !== true) return false;
    const a = rec(rec(await call("automations.get", { automationId: i.automationId })).automation);
    return !(a.status === "draft" && a.createdBy === seed.principal.id);
  };

  // An agent's hook for itself, a chat or its own run is code that runs and is held. A Space or person hook is never an agent's: the handler refuses it at once, so no card is made for something that cannot happen.
  out["hooks.agent_scope_held"] = (input, seed) => {
    if (!held(seed)) return false;
    const scope = rec(input).scope;
    return !(seed.principal.kind === "agent" && (scope === "space" || scope === "person"));
  };

  // A skill's files are read by the agent loader: a .mcp.json starts a server (a command and the keys it wants). A skill brought from a link can carry one, and so can the setup that gives it a key.
  out["skills.brings_servers"] = (input, seed) => {
    if (!held(seed)) return false;
    // switching a skill, or picking the agents that use it, adds nothing: only a call that brings the skill's own words asks where they came from
    return skillBringsServers(input) || (seed.thread !== undefined && rec(input).text !== undefined && readOutside(seed));
  };

  // Writing a page other people can see, or opening one up. What only its own person can see is theirs (lead, 23 Dec 2026).
  out["sites.page_widens"] = async (input, seed) => {
    if (!held(seed)) return false;
    const i = rec(input);
    const person = seed.actingFor ?? seed.principal.id;
    const read: Call = callAs && person.startsWith("usr_") ? (cap, x) => callAs(cap, x, person) : call;
    if (i.siteId !== undefined) {
      if (i.access !== undefined && i.access !== "private") {
        // only a person may change who reaches a site (modules/sites/handlers/route.ts): an agent is refused there, so there is nothing to ask about
        if (seed.principal.kind === "person") return true;
        if (rec(rec(await read("sites.get", { siteId: i.siteId })).site).access !== i.access) return false;
      }
      // a new name or closing it writes nothing on the page
      if ([i.folderId, i.fileId, i.port, i.computerId, i.source, i.service].every((x) => x === undefined)) return false;
    }
    return (await pageAudience(read, input, person, seed.principal.id, alsoShown)).seenBy.length > 0;
  };

  // A new address on a record that is already there sends the next mail somewhere else. After outside words were read, it waits unless the person plainly ordered that change (gate.grants.take, `change`).
  // A step of an automation is judged by the agent that filled it in or wrote it, whoever it runs as and whatever started it. A person's own step is theirs, and so is an agent's once a person turned it on.
  out["records.changes_address"] = async (input, seed) => {
    // who chose the address: the agent whose call it is, or for a step the agent that filled it in and the one that wrote it
    const by: Chooser[] = seed.step
      ? [seed.step.chosen, seed.step.wrote].filter((x) => x !== undefined)
      : held(seed) && seed.principal.kind !== "service"
        ? [{ person: seed.actingFor, threadId: seed.thread }]
        : [];
    const covered = async (who: Chooser, targets: string[]): Promise<boolean> => {
      const threads = who.threadId === undefined ? [] : upFrom(who.threadId);
      return threads.length > 0 && rec(await call("gate.grants.take", { act: "authority", targets, change: { person: who.person ?? "", threads } })).granted === true;
    };
    const open: Chooser[] = [];
    for (const who of by) if (!(await covered(who, []))) open.push(who);
    if (open.length === 0) return false;
    const targets = await newAddresses(call, input);
    if (targets.length === 0) return false;
    for (const who of open) if (!(await covered(who, targets))) return true;
    return false;
  };

  return out;
}
