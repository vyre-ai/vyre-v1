// Who can read a thread of a project (2.0 threads and data, slices T7 and T8).
//   threads.set_reach     a person narrows a thread to some people of the project, or opens it to the whole project again. The people are recorded by id.
//   threads.read_summary  the rolling summary of another thread, for someone who may read that thread
// What is enforced today: the chat module's own reads (threads.list_with_state, this summary) leave a narrowed thread to its people. What is not: the kernel's grant below the thread. That is the door's narrowing (DESIGN-threads-data H1), which is another
// lane. Until it lands set_reach says so in its answer (enforced: false), and nothing here pretends otherwise.
import { addMember, askerOf, ensure, membersOf, raise, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { ensureTranscript } from "./g24d.ts";
import { readFloor } from "./floor.ts";
import { load, out } from "./load.ts";
import { doorAllows, peopleOf } from "./link.ts";
import { canSpeak } from "./may-read.ts";
import { leaveThreads } from "./owned.ts";

type Row = Record<string, unknown>;
const MAX_PEOPLE = 200;

export interface ReachInput {
  threadId: string;
  reach: "project" | "people";
  people?: string[];
}

export async function setReach(ctx: ChatCtx, input: ReachInput) {
  ensure(ctx.db);
  // narrowing is a person's decision: an agent, a routine or a service never makes one, whoever it acts for
  if (ctx.principal.kind !== "person")
    raise(ctx, "permission.role_lacks_permission", "Only a person narrows who can read a thread.");
  const t = load(ctx, input.threadId);
  const asker = askerOf(ctx);
  if (t.projectId === undefined) raise(ctx, "validation.bad_input", "Only a thread of a project can be narrowed to some people.");
  const people = [...new Set(input.people ?? [])];
  if (people.length > MAX_PEOPLE || people.some((p) => !p.startsWith("usr_")))
    raise(ctx, "validation.bad_input", "Name people by their ids, at most " + MAX_PEOPLE + ".");

  if (input.reach === "project") {
    if (people.length > 0) raise(ctx, "validation.bad_input", "Opening a thread to the project names no one.");
    if (t.reach === "project") return { ...out(ctx, t.id), enforced: false };
    // opening a narrowed thread to the whole project widens who can read it: its starter does that, or someone who manages the project, never just anyone who can load it
    if (t.starter !== asker && !(await doorAllows(ctx, "manage", { type: "project", id: t.projectId })))
      raise(ctx, "permission.role_lacks_permission", "Only whoever started this thread, or someone who manages the project, opens it to everyone on the project.");
    ctx.db.run("UPDATE chat_thread SET reach = 'project', version = version + 1, updated_at = ? WHERE id = ?", ctx.now(), t.id);
    ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["reach"] });
    return { ...out(ctx, t.id), enforced: false };
  }

  // a narrowing can never reach past the project: every name must be on it. When who is on the project cannot be checked, the thread still closes (M-3): to its owner and the person narrowing it, and the names are not taken
  // until they can be checked. It never stays at the wider home.
  const onProject = await peopleOf(ctx, t.projectId);
  const unchecked = onProject.length === 0;
  const outside = unchecked ? [] : people.filter((p) => !onProject.includes(p));
  if (outside.length > 0)
    raise(ctx, "validation.bad_input", "Only people on the project can be in a narrowed thread.", { people: outside });
  // the thread's owner and the person narrowing it stay in
  const keep = new Set([...(unchecked ? [] : people), asker, ...(t.starter?.startsWith("usr_") ? [t.starter] : [])]);
  for (const p of keep) addMember(ctx, t.id, p);
  const gone = membersOf(ctx.db, t.id).filter((p) => p.startsWith("usr_") && !keep.has(p));
  for (const p of gone) {
    await leaveThreads(ctx, t.id, p, () => {
      ctx.db.run(
        "UPDATE chat_thread_member SET deleted_at = ?, version = version + 1, updated_at = ? WHERE thread = ? AND principal = ? AND deleted_at IS NULL",
        ctx.now(),
        ctx.now(),
        t.id,
        p,
      );
      return true;
    });
    ctx.emit("channel.member_removed", p, { personId: p, by: asker, threadId: t.id });
  }
  ctx.db.run("UPDATE chat_thread SET reach = 'people', version = version + 1, updated_at = ? WHERE id = ?", ctx.now(), t.id);
  ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["reach"] });
  return { ...out(ctx, t.id), enforced: false };
}

export async function readSummary(ctx: ChatCtx, input: { threadId: string }) {
  ensureTranscript(ctx.db);
  const t = threadBy(ctx.db, input.threadId);
  // a thread the asker may not read is "not found", the same answer as one that does not exist: for an agent that is its asker's standing, never its own
  if (!t || !canSpeak(ctx, t)) raise(ctx, "validation.not_found", "That thread does not exist or is not yours to read.");
  // made of the whole thread: a reader whose history starts later gets none, so what was hidden from them never reaches an agent working for them
  const r =
    readFloor(ctx, t) > 0 ? undefined : (ctx.db.all("SELECT * FROM chat_transcript_summary WHERE thread = ?", t.id) as Row[])[0];
  return {
    summary: r ? String(r["summary"]) : "",
    upToIdx: r ? Number(r["upToIdx"]) : 0,
    updatedAt: r ? Number(r["updatedAt"]) : 0,
    source: t.id,
    reach: t.projectId === undefined ? ("project" as const) : t.reach,
  };
}
