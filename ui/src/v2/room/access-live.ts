// A request for access as the server has it, and the calls that answer it.
import type { CapMap } from "../../../../generated/types.ts";
import { thingName } from "../../../../lib/thing-name.ts";
import type { LiveCall, LiveMap, LiveMaps } from "../provider/types.ts";
import { askTask } from "./ask-task.ts";
import type { AccessNeed } from "./queries.ts";

type List = CapMap["access.requests.list"];
export type Found = List["out"]["requests"][number];
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

const asked = (mine: boolean, cursor?: string): List["in"] => ({ mine, limit: 500, ...(cursor ? { cursor } : {}) });

/** There is no read of one request: it is looked up among those this person may decide, or made. */
async function find(call: LiveCall, id: string, mine: boolean, first?: List["out"]): Promise<Found | undefined> {
  let page = first ?? ((await call("access.requests.list", asked(mine))) as List["out"]);
  for (;;) {
    const hit = page.requests.find((r) => r.id === id);
    if (hit || !page.next) return hit;
    page = (await call("access.requests.list", asked(mine, page.next))) as List["out"];
  }
}

const kindOf = (r: Found): string => (r.resource.type === "thread" ? "chat" : r.resource.type.replace(/_/g, " "));

/** What the thing is called now, as this person may read it. Somebody who decides without being able to open it gets the name from their own card in Needs you: the server wrote it there for them alone. */
export async function nameFor(call: LiveCall, r: Found): Promise<string> {
  try {
    const now = await thingName(call, r.resource);
    if (now) return now;
  } catch (e) {
    // refused: the name on their own card will do. Not answered: it may have a new name, so nothing is shown as if it were known
    if (!/^(permission|validation)\./.test(str(obj(e)["code"]))) throw e;
  }
  const { task } = (await call("tasks.get", { taskId: r.taskId })) as { task?: { blocks?: { type: string; data?: unknown }[] } };
  const data = (task?.blocks ?? []).map((b) => (b.type === "access_request" ? obj(b.data) : {})).find((d) => d["requestId"] === r.id);
  const name = str(data?.["resourceTitle"]);
  // "this folder" is what the server writes when it could not read the name: nobody is asked to allow that
  if (!name || name === `this ${r.resource.type}` || name === `this ${kindOf(r)}`) throw new Error("The card of this request does not say what it is about.");
  return name;
}

const plainName = (r: Found): string => `this ${kindOf(r)}`;

export const needAccess: LiveMap = {
  cap: "access.requests.list",
  input: () => asked(false),
  out: async (first, i, _also, call): Promise<AccessNeed | null> => {
    if (!call) return null;
    const id = str(obj(i)["id"]);
    const toDecide = await find(call, id, false, first as List["out"]);
    const r = toDecide ?? (await find(call, id, true));
    if (!r) return null;
    const need = { by: r.requester, kind: kindOf(r), level: r.level, note: r.note ?? "", state: r.state, mine: !!toDecide };
    if (!toDecide) return { ...need, name: plainName(r) };
    // a yes needs the name; once it is decided the line may do without
    const name = r.state === "waiting" ? await nameFor(call, r) : await nameFor(call, r).catch(() => plainName(r));
    return { ...need, name, ...(r.state === "waiting" ? await askTask(call, r.id) : {}) };
  },
};

const ok = (): { ok: boolean } => ({ ok: true });
export const accessActs: NonNullable<LiveMaps["act"]> = {
  "room.access.give": { cap: "access.requests.approve", input: (i) => ({ requestId: str(obj(i)["id"]), level: str(obj(i)["level"]) }), out: ok },
  "room.access.no": { cap: "access.requests.decline", input: (i) => ({ requestId: str(obj(i)["id"]) }), out: ok },
};
