import { useEffect, useState } from "react";
import { useConsoleData } from "../shell/data.tsx";
import { useRead } from "../pages/shared.tsx";
/** What a list says for a shared thing whose name the viewer's own read was refused: never "Someone", which is a person's word (owner walk, 12 Nov). */
export const CANNOT_OPEN = "an item you cannot open";
/** An id the Space makes (a person, agent, group, role, folder, file or project): never shown as a name. */
const ID_LIKE = /^(usr|agt|act|svc|grp|rol|fld|fil|prj)_[a-z0-9]+$/;
/** A name the Space knows for an id, or null: the id itself and the placeholder "Someone" are not names. */
export const knownName = (name: string, id: string): string | null =>
  name === "" || name === id || name === "Someone" ? null : name;
export const typeName = (kind: string): string =>
  kind.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
export function useIdentityName(ref: { kind: string; id: string }): string {
  const data = useConsoleData();
  const field = ref.kind === "role" ? "role" : ref.kind === "group" ? "group" : "principal";
  const enabled = !!ref.id && ["role", "group", "person", "agent", "actor", "service"].includes(ref.kind);
  const input =
    ref.kind === "role" ? { roleId: ref.id } : ref.kind === "group" ? { groupId: ref.id } : { principal: ref };
  const read = useRead<Record<string, unknown>>(
    `access.${ref.kind === "role" ? "roles" : ref.kind === "group" ? "groups" : "principals"}.get`,
    input,
    { enabled },
  );
  const name = object(read.data?.[field]).name;
  const known = data.name(ref.id);
  return ref.id === data.me.id
    ? data.me.name
    : typeof name === "string" && name !== ref.id
      ? name
      : known !== ref.id
        ? known
        : typeName(ref.kind);
}
export function useResourceName(ref: { type: string; id: string }): string {
  const data = useConsoleData();
  const adapters: Record<string, { cap: string; input: string; field: string; label: string }> = {
    record_type: { cap: "schema.types.get", input: "type", field: "type", label: "title" },
    agent: { cap: "agents.get", input: "agentId", field: "agent", label: "name" },
    channel: { cap: "channels.get", input: "channelId", field: "channel", label: "name" },
  };
  const request = resourceNameRequest(ref);
  const adapter = request ? { cap: request.cap, field: request.field, label: request.label } : undefined;
  const read = useRead<Record<string, unknown>>(
    request?.cap ?? "access.lists",
    (request?.input ?? { type: ref.type, limit: 100 }) as Record<string, unknown>,
    { enabled: !!request },
  );
  const name = adapter ? object(read.data?.[adapter.field])[adapter.label] : undefined;
  if (ref.type === "space" && ref.id === data.space.id) return data.space.name;
  const known = knownName(data.name(ref.id), ref.id);
  if (request && read.error) return CANNOT_OPEN;
  return ref.type === "space" && ref.id === data.space.id
    ? data.space.name
    : typeof name === "string" && name !== ref.id
      ? name
      : (known ?? typeName(ref.type));
}

/** Names come only from reads an admin may always make (record types, agents, records through search). A folder, file, project, channel or task is read by its own access rule, which an admin managing grants may not hold: asking would be a refused call, so those show their type until the page already carries the name. */
/** Resolve only the visible page, through the caller's ordinary authorized read capabilities. */
export function useObjectNames(refs: {
  identities: readonly { kind: string; id: string }[];
  resources: readonly { type: string; id: string }[];
}) {
  const data = useConsoleData();
  const [labels, setLabels] = useState<Record<string, string>>({});
  const key = JSON.stringify(refs);
  useEffect(() => {
    let live = true;
    const current = JSON.parse(key) as typeof refs;
    const requests = new Map<string, { cap: string; input: unknown; field: string; label: string }>();
    for (const ref of current.identities) {
      if (!["person", "agent", "actor", "service", "role", "group"].includes(ref.kind)) continue;
      const entity = ref.kind === "role" ? "roles" : ref.kind === "group" ? "groups" : "principals";
      requests.set(`i:${ref.kind}:${ref.id}`, {
        cap: `access.${entity}.get`,
        input:
          ref.kind === "role" ? { roleId: ref.id } : ref.kind === "group" ? { groupId: ref.id } : { principal: ref },
        field: entity === "roles" ? "role" : entity === "groups" ? "group" : "principal",
        label: "name",
      });
    }
    for (const ref of current.resources) {
      const request = resourceNameRequest(ref);
      if (request) requests.set(`r:${ref.type}:${ref.id}`, request);
    }
    const folders = current.resources.filter((r) => r.type === "folder");
    const folderLabels = folders.length
      ? (async (): Promise<[string, string][]> => {
          const seen = await folderNames(data.call);
          // a folder in the list has its name, or, when the list holds no real name for it (its title is its id), no label here, so the page says "Folder", never the id; one not in it cannot be opened
          return folders.flatMap((f): [string, string][] => {
            const title = seen.get(f.id);
            return title === undefined
              ? [[`r:folder:${f.id}`, CANNOT_OPEN]]
              : title === ""
                ? []
                : [[`r:folder:${f.id}`, title]];
          });
        })()
      : Promise.resolve([] as [string, string][]);
    void folderLabels.then((rows) => {
      if (live && rows.length) setLabels((prev) => ({ ...prev, ...Object.fromEntries(rows) }));
    });
    void Promise.all(
      [...requests].map(async ([id, request]) => {
        try {
          const out = object(await data.call(request.cap, request.input));
          const title = object(out[request.field])[request.label];
          return typeof title === "string" && title && !ID_LIKE.test(title) ? ([id, title] as const) : null;
        } catch {
          return id.startsWith("r:") ? ([id, CANNOT_OPEN] as const) : null;
        }
      }),
    ).then((results) => {
      if (live)
        setLabels((prev) => ({
          ...prev,
          ...Object.fromEntries(results.filter((row): row is readonly [string, string] => row !== null)),
        }));
    });
    return () => {
      live = false;
    };
  }, [data.call, data.me.id, data.space.id, key]);
  const known = (id: string, kind: string) =>
    id === data.me.id ? data.me.name : (knownName(data.name(id), id) ?? typeName(kind));
  return {
    identity: (ref: { kind: string; id: string }) =>
      ref.id === data.me.id ? data.me.name : (labels[`i:${ref.kind}:${ref.id}`] ?? known(ref.id, ref.kind)),
    resource: (ref: { type: string; id: string }) =>
      ref.type === "space" && ref.id === data.space.id
        ? data.space.name
        : (labels[`r:${ref.type}:${ref.id}`] ?? known(ref.id, ref.type)),
  };
}
export function resourceNameRequest(ref: {
  type: string;
  id: string;
}): { cap: string; input: unknown; field: string; label: string } | null {
  const adapters: Record<string, { cap: string; input: string; field: string; label: string }> = {
    record_type: { cap: "schema.types.get", input: "type", field: "type", label: "title" },
    agent: { cap: "agents.get", input: "agentId", field: "agent", label: "name" },
    // a folder is not read by its own id: an admin is refused another person's Personal folder (every member has one), and the refusal was a failed call on the page. The names of the folders the viewer may see come
    // from one list (folderNames), and one that is not in it reads as an item they cannot open, with no call made.
  };
  if (ref.type === "record")
    return { cap: "search.resolve", input: { kind: "record", itemId: ref.id }, field: "hit", label: "title" };
  const adapter = adapters[ref.type];
  return adapter
    ? { cap: adapter.cap, input: { [adapter.input]: ref.id }, field: adapter.field, label: adapter.label }
    : null;
}

/** The names of the folders the viewer may see, from the list of what they may see (a few pages at most): the answer for a folder a Console list names, with no read that is bound to be refused. */
export async function folderNames(
  call: (cap: string, input: unknown) => Promise<unknown>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const got = object(await call("access.lists", { type: "folder", limit: 200, ...(cursor ? { cursor } : {}) }));
    for (const row of Array.isArray(got["rows"]) ? got["rows"] : []) {
      const r = object(row);
      if (typeof r["id"] !== "string") continue;
      const title = typeof r["title"] === "string" ? r["title"] : "";
      // a title that is only the folder's own id (the list has no name for it) is no name
      out.set(
        r["id"],
        title === "" || title === r["id"] || /^(usr|agt|act|svc|grp|rol|fld|fil|prj)_[a-z0-9]+$/.test(title)
          ? ""
          : title,
      );
    }
    cursor = typeof got["next"] === "string" ? got["next"] : undefined;
    if (!cursor) break;
  }
  return out;
}
