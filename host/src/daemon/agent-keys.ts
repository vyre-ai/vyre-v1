// Once per Space: an agent uses only the keys it was given (kernel/src/authorize/index.ts, onlyGivenKeys). The agents made before that rule keep the shared keys they work with, each by name.
import { isCompanyKey } from "../../../lib/company-keys.ts";
import { ENGINE_KEY_PURPOSE } from "../../../lib/outside.ts";
import { itemOfHandle } from "../../../lib/vault-check.ts";
import { EVERYONE_KEY } from "../../../kernel/src/authorize/snapshot.ts";
import type { AccessSnapshot } from "../../../kernel/src/authorize/snapshot.ts";
import { LEVEL_RANK } from "../../../kernel/src/authorize/types.ts";

type Db = { all(sql: string, ...args: unknown[]): unknown[] };
type Key = { id: string; handle: string; owner: string };
export interface KeyGrantEvent {
  eventId: string;
  grantId: string;
  payload: Record<string, unknown>;
}

const has = (db: Db, table: string): boolean =>
  db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length > 0;

const json = (text: unknown): Record<string, unknown> => {
  if (typeof text !== "string" || text === "") return {};
  const v: unknown = JSON.parse(text);
  return v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {};
};
const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
/** The key a handle names, without the field a connected app writes after it ("#CRM.api_key"). */
const bare = (handle: string): string => itemOfHandle(handle).slice(1).toLowerCase();

/** A use the server made for the agent (the AI account a turn runs on): the agent never held that key, so it is no reason to give it. */
const byServer = (detail: string): boolean => detail === ENGINE_KEY_PURPOSE || detail.startsWith("Space AI ");

/** The names of the shared keys an agent may use now, for what it is told at the start of a turn. Names only. */
export function keysGiven(db: Db, mayUse: (key: string) => boolean): string[] {
  if (!has(db, "vault_meta")) return [];
  return (db.all(`SELECT "id", "handle" FROM vault_meta WHERE "deleted_at" IS NULL AND "scope" <> 'mine' ORDER BY "handle"`) as Key[])
    .filter((k) => mayUse(k.id))
    .map((k) => k.handle);
}

/**
 * Was this agent given the key: by name or through its group, on the key or on a folder above it. Never a role's or Everyone's grant.
 * Read off the grants, not asked of authorize: that needs a person to act for, and the assistant would list every key of its owner.
 */
export function wasGiven(snap: AccessSnapshot, agent: string, key: string, now: number): boolean {
  const subject = snap.info(agent);
  for (let r = snap.resource(key); subject && r; r = r.parent_id === null ? undefined : snap.resource(r.parent_id)) {
    if (r.type !== "vault_item" && r.type !== "vault_folder") return false;
    for (const g of snap.grantsOn(r.id) ?? [])
      if (subject.keys.has(g.key) && g.key !== EVERYONE_KEY && !g.key.startsWith("role:") && g.rank >= LEVEL_RANK.use && g.exp > now && now >= g.nb && now <= g.na)
        return true;
  }
  return false;
}

/**
 * The grants that write down which shared keys each agent of today works with: the ones its settings name and the ones it used itself. `mayUse` is what the agent could do until now, so nobody gains a key.
 * `apps` is the store with the connected apps, which is not the one with the agents and the Vault. The ids are made from the agent and the key, so a repeat changes nothing and a key a person took away stays away.
 */
export function oldAgentKeyEvents(db: Db, apps: Db, mayUse: (agent: string, key: string, actingFor: string) => boolean): KeyGrantEvent[] {
  if (!has(db, "agents_agent") || !has(db, "vault_meta") || !has(db, "vault_history")) return [];
  const keys = (
    db.all(
      `SELECT "id", "handle", "owner" FROM vault_meta WHERE "deleted_at" IS NULL AND "scope" <> 'mine' AND "kind" <> 'ai_subscription'`,
    ) as Key[]
  ).filter((k) => !isCompanyKey(k.handle));
  const byId = new Map(keys.map((k) => [k.id, k]));
  const byName = new Map(keys.map((k) => [bare(k.handle), k]));
  // a key a connected app holds is filled in by the server when the app is used: that alone does not mean the agent uses the key
  const ofApps = new Set(
    has(apps, "cn_connections")
      ? (apps.all("SELECT secrets FROM cn_connections") as { secrets: string }[]).flatMap((c) =>
          Object.values(json(c.secrets)).filter((h): h is string => typeof h === "string").map(bare),
        )
      : [],
  );
  const used = new Map<string, Set<string>>();
  for (const h of db.all(
    `SELECT DISTINCT "itemId", "actor", "field", "detail" FROM vault_history WHERE "action" = 'used'`,
  ) as { itemId: string; actor: string; field: string | null; detail: string | null }[]) {
    const key = byId.get(h.itemId);
    const who = json(h.actor);
    if (!key || who["kind"] !== "agent" || byServer(h.detail ?? "")) continue;
    if (h.field !== null && h.detail === null && ofApps.has(bare(key.handle))) continue;
    const agent = String(who["id"]);
    used.set(agent, (used.get(agent) ?? new Set()).add(key.id));
  }
  const out: KeyGrantEvent[] = [];
  for (const agent of db.all(`SELECT "id", "ownerId", "config" FROM agents_agent WHERE "deletedAt" IS NULL`) as {
    id: string;
    ownerId: string;
    config: string;
  }[]) {
    const wanted = new Set(used.get(agent.id) ?? []);
    for (const name of names(json(agent.config)["vaultKeys"])) {
      const key = byName.get(bare(name));
      if (key) wanted.add(key.id);
    }
    for (const id of wanted) {
      // an agent acts for a person, so it is asked for the key's owner and then for the agent's own. Later uses are still held to the access of whoever the agent acts for then
      if (![byId.get(id)!.owner, agent.ownerId].some((person) => mayUse(agent.id, id, person))) continue;
      const tail = `${agent.id.slice(4)}${id.slice(id.indexOf("_") + 1)}`;
      out.push({
        eventId: `evt_agentkey_${tail}`,
        grantId: `gnt_${tail}key`,
        payload: {
          id: `gnt_${tail}key`,
          subject_kind: "actor",
          subject_id: agent.id,
          resource_type: "vault_item",
          resource_id: id,
          level: "use",
          by: agent.ownerId,
        },
      });
    }
  }
  return out;
}
