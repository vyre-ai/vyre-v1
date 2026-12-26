// A link whose 2.0 place only the Space knows (a record, a task, a channel): /v2/open/<kind>/<id> waits for the sign-in, asks the Space, and becomes the place itself.
import { placeOf } from "../../../../ui/src/v2/shell/place.ts";
import type { SurfaceTarget } from "../../../../ui/src/v2/surface.ts";
import { NOT_REACHED } from "../../../../ui/src/v2/provider/types.ts";
import { errorSentence } from "../errors/details.ts";
import { isDenial } from "../shell/reach/target.ts";
import type { ShellRuntime } from "../shell/providers/runtime.tsx";
import { FIND, placePath, plainPart } from "./path.ts";

type Call = ShellRuntime["call"];

const place = (t: SurfaceTarget): string => placeOf({ target: t } as Parameters<typeof placeOf>[0]);

/** The thing such an address names, or null for any other address. One that was cut off names a thing nobody has. */
export function toFind(pathname: string): { kind: string; id: string } | null {
  const [v2, find, kind, id, ...more] = pathname.replace(/^\/|\/+$/g, "").split("/");
  return v2 === "v2" && find === FIND && more.length === 0 ? { kind: kind ?? "", id: plainPart(id ?? "") } : null;
}

/** The Space knows no such thing for this person: gone, closed to them, or a name that is cut off or mistyped (the name is all we send, so it is what the Space calls bad). */
const notThere = (e: unknown): boolean => isDenial(e) || (e as { code?: unknown } | null)?.code === "validation.bad_input";

/** The address of its place. One that is gone or closed to this person opens the page that says so; a task nobody talks about anywhere opens on the Tasks page. Throws when the Space cannot be asked. */
export async function findPlace({ kind, id }: { kind: string; id: string }, call: Call): Promise<string> {
  try {
    if (kind === "record") {
      const { resolveRecordType } = await import("../shell/providers/record-type.ts");
      return placePath(place({ kind: "data", id: `${await resolveRecordType(call, id)}~${id}` }));
    }
    const { openOf } = await import("../../../../ui/src/v2/shell/live.ts");
    const open = await openOf(kind, id, (cap, input) => call(cap, input));
    return placePath(open ? place(open) : "");
  } catch (e) {
    if (!notThere(e)) throw e;
    return placePath(place(kind === "record" ? { kind: "data", id: `~${id}` } : { kind: "chat", id }));
  }
}

/** Why the place was not found, for the person who pressed the link. */
export const notFoundWords = (e: unknown): string => (e instanceof TypeError ? NOT_REACHED : errorSentence(e));
