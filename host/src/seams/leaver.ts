// What follows from a person going: their devices end, their roles and groups go, and what they asked for is dropped. Whoever may suspend or remove people said yes to all of it, and they may hold no right to
// anybody's access or devices. So Vyre does these steps itself, for this one person only: a device or a request must first have come up in the list of that person. Every other call keeps the caller's own rights.
type Call = (cap: string, input: unknown, opts?: unknown) => Promise<unknown>;
type Obj = Record<string, unknown>;

export const LEAVER_CAPS: ReadonlySet<string> = new Set(["members.suspend", "members.remove"]);
const REMOVAL_ONLY: ReadonlySet<string> = new Set(["access.roles.unassign", "access.groups.remove_member", "gate.holds.list", "gate.deny"]);

const obj = (v: unknown): Obj => (v !== null && typeof v === "object" ? (v as Obj) : {});
const isPerson = (v: unknown, personId: string): boolean => obj(v)["kind"] === "person" && obj(v)["id"] === personId;

/** The `call` a members.suspend or members.remove handler gets. `own` runs a call as the caller, `host` as Vyre itself. */
export function callForLeaver(cap: string, personId: string, own: Call, host: Call): Call {
  const devices = new Set<unknown>();
  const holds = new Set<unknown>();
  const mayHost = (name: string, i: Obj): boolean => {
    if (REMOVAL_ONLY.has(name) && cap !== "members.remove") return false;
    if (name === "devices.list") return i["person"] === personId;
    if (name === "devices.revoke") return devices.has(i["deviceId"]);
    if (name === "access.roles.unassign") return isPerson(i["subject"], personId);
    if (name === "access.groups.remove_member") return isPerson(i["member"], personId);
    if (name === "gate.holds.list") return true;
    return name === "gate.deny" && i["mode"] === "drop" && holds.has(i["holdId"]);
  };
  return async (name, input, opts) => {
    if (!LEAVER_CAPS.has(cap) || !personId.startsWith("usr_") || !mayHost(name, obj(input))) return own(name, input, opts);
    const out = await host(name, input);
    if (name === "devices.list") for (const d of (obj(out)["devices"] as Obj[] | undefined) ?? []) devices.add(d["id"]);
    if (name !== "gate.holds.list") return out;
    // the list is everybody's; the removal sees only what this person asked for, or an agent for them
    const theirs = ((obj(out)["holds"] as Obj[] | undefined) ?? []).filter((h) => obj(h["principal"])["id"] === personId || h["actingFor"] === personId);
    for (const h of theirs) holds.add(h["id"]);
    return { ...obj(out), holds: theirs };
  };
}
