// One item in Needs you for one question, also when the server stopped while it was being made. The door then keeps the key as "may have gone through" and refuses it for good, so the item is looked for by
// the question's own number, and made with a new key only when it is not there.
/** What it needs of whoever asks: to call another part of Vyre as the server, and the time. */
interface AskCtx {
  call?(cap: string, input: unknown, opts?: { madeFrom?: readonly string[] }): Promise<unknown>;
  now(): number;
}
interface Made {
  task?: { id?: string };
}
const UNSURE = ["may_have_taken_effect", "idempotency_conflict"];
const isUnsure = (e: unknown): boolean =>
  UNSURE.includes(String((e as { error?: { details?: { reason?: unknown } } } | null)?.error?.details?.reason));
/** Who makes these items. Anybody can name the same question as the source of a task of their own, so only the server's count, as at the door (ownItemFor in host/src/gateway/resources.ts). */
const HOST = "svc_host";
/** The questions being asked now: two passes at the same moment share one item. */
const asking = new Map<string, Promise<string>>();

/** The number of the open item for this question, or undefined when there is none. */
export async function openItem(ctx: AskCtx, person: string, askId: string): Promise<string | undefined> {
  let cursor: string | undefined;
  do {
    const got = (await ctx.call!("tasks.list", {
      scope: "all",
      assignee: { kind: "person", id: person },
      includeSnoozed: true,
      limit: 500,
      ...(cursor === undefined ? {} : { cursor }),
    })) as { tasks: Array<{ id: string; state: string; source?: { id: string }; createdBy?: string }>; next?: string };
    const found = got.tasks.find((t) => t.createdBy === HOST && t.source?.id === askId && t.state !== "done" && t.state !== "canceled");
    if (found) return found.id;
    cursor = got.next;
  } while (cursor !== undefined);
  return undefined;
}

async function make(ctx: AskCtx, person: string, askId: string, key: string, item: Record<string, unknown>, madeFrom: readonly string[]): Promise<string> {
  const create = async (idempotencyKey: string): Promise<string> => {
    const made = (await ctx.call!("tasks.create", {
      ...item,
      assigned: { kind: "person", id: person },
      source: { kind: "manual", id: askId }, // the item is for this person alone (host/src/gateway/resources.ts)
      notes: { "person.only": "1" }, // their own press, passed on to nobody (modules/tasks/handlers/state.ts)
      idempotencyKey,
    }, { madeFrom })) as Made;
    if (!made.task?.id) throw new Error("no item was made");
    return made.task.id;
  };
  try {
    return await create(key);
  } catch (e) {
    if (!isUnsure(e)) throw e;
    return (await openItem(ctx, person, askId)) ?? (await create(`${key}:${ctx.now()}`));
  }
}

/** Makes the item for this question, or finds the one that was made, and answers its number. `madeFrom` is the things whose words the item repeats, so a stranger's words keep their warning (kernel law 6). */
export function itemOnce(ctx: AskCtx, person: string, askId: string, key: string, item: Record<string, unknown>, madeFrom: readonly string[]): Promise<string> {
  const now = asking.get(askId);
  if (now) return now;
  const p = make(ctx, person, askId, key, item, madeFrom).finally(() => asking.delete(askId));
  asking.set(askId, p);
  return p;
}
