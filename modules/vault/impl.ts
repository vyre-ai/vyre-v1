import { eraseTables, eraseWhere, tryAll, tryRun } from "../../lib/erase-agent.ts";
import { watchRun } from "./handlers/watch.ts";
import { keyExpirySweep } from "./handlers/expiry.ts";
import type { EraseCtx, EraseIn, Footprint } from "../../lib/erase-agent.ts";
// vault (lane L7a): items, sharing, folders, use by name, fill, env injection and .env exports. AI providers (list, add, remove, test, sign-in) are real. Import is deferred (ruling 60, docs/deferred.md): its handlers refuse.
// The host registers its half once at boot: setFiller (the vault service's own key) and setKeyPort (the signed-in owner's person key, for Mine items), see handlers/crypto.ts.
import type { Handler } from "../../host/src/invoke.ts";
import * as h from "./handlers/index.ts";
import * as u from "./handlers/use.ts";
import * as pr from "./handlers/providers.ts";
import * as lk from "./handlers/leftover-keys.ts";
import * as mh from "./handlers/mine-host.ts";
import * as g from "./handlers/g20.ts";
import * as sk from "./handlers/space-key.ts";
import { textCheck } from "./handlers/text-check.ts";
import { signinLeft } from "./handlers/signin-left.ts";
import type { VaultCtx } from "./projections.ts";
import { Filler, setFiller, setKeyPort } from "./handlers/crypto.ts";
import type { KeyPort } from "./handlers/crypto.ts";
import { CONNECT_OFF_CODE, CONNECT_OFF_MESSAGE, gateConnect } from "../../lib/connect-switch.ts";
import { fail } from "../../host/src/routes/errors.ts";
import { deferredHandlers } from "../../host/src/routes/deferred.ts";
import type { Ctx } from "../../packages/contracts/src/ctx.ts";
import type { SeamSetters } from "../../host/src/seams/index.ts";

export { setFiller, setKeyPort, Filler } from "./handlers/index.ts";
export { CATALOG } from "./handlers/providers.ts";
export type { ProviderProbe } from "./handlers/providers.ts";
export { configureVault, secretPort, scrub, leaks, forms, exportPull } from "./handlers/use.ts";
export type { VaultHost, FillSink } from "./handlers/use.ts";

/** Capabilities whose packet is deferred (ruling 60, docs/deferred.md). */
export const DEFERRED = ["vault.import", "vault.import_parse"] as const;
export type { KeyPort } from "./handlers/index.ts";

export const handlers: Record<string, Handler> = {
  "vault.items.list": (ctx, i) => h.itemsList(ctx, i),
  "vault.item.get": (ctx, i) => h.itemGet(ctx, i),
  "vault.item.reveal": (ctx, i) => h.itemReveal(ctx, i),
  "vault.item.history": (ctx, i) => h.itemHistory(ctx, i),
  "vault.item.usage": (ctx, i) => h.itemUsage(ctx, i),
  "vault.item.put": (ctx, i) => h.itemPut(ctx, i),
  "vault.item.update": (ctx, i) => h.itemUpdate(ctx, i),
  "vault.item.rotate_field": (ctx, i) => h.itemRotateField(ctx, i),
  "vault.item.move": (ctx, i) => h.itemMove(ctx, i),
  "vault.item.mark_rotated": (ctx, i) => h.itemMarkRotated(ctx, i),
  "vault.item.delete": (ctx, i) => h.itemDelete(ctx, i),
  "vault.item.restore": (ctx, i) => h.itemRestore(ctx, i),
  // part of the connect card: refuses for every caller while VYRE_CONNECT_CARD is off (lib/connect-switch.ts)
  "vault.item.discard_new": gateConnect(
    (ctx, i) => h.itemDiscardNew(ctx, i),
    (ctx) => {
      throw fail(CONNECT_OFF_CODE, ctx.trace.traceId, { message: CONNECT_OFF_MESSAGE });
    },
  ),
  "vault.share": (ctx, i) => h.share(ctx, i),
  "vault.unshare": (ctx, i) => h.unshare(ctx, i),
  "vault.folders.list": (ctx, i) => h.foldersList(ctx, i),
  "vault.folders.create": (ctx, i) => h.foldersCreate(ctx, i),
  "vault.service_health": (ctx) => h.serviceHealth(ctx),
  "vault.use": (ctx, i) => u.use(ctx, i),
  "vault.handle.check": (ctx, i) => u.handleCheck(ctx, i),
  "vault.fill": (ctx, i) => u.fill(ctx, i),
  "vault.inject_env": (ctx, i) => u.injectEnv(ctx, i),
  "vault.export_env": (ctx, i) => u.exportEnv(ctx, i),
  "vault.exports.list": (ctx, i) => u.exportsList(ctx, i),
  "vault.exports.revoke": (ctx, i) => u.exportsRevoke(ctx, i),
  "vault.exports.link": (ctx, i) => u.exportsLink(ctx, i),
  "vault.report_scrub_miss": (ctx, i) => u.reportScrubMiss(ctx, i),
  "vault.key_used": (ctx, i) => u.keyUsed(ctx, i),
  "vault.watch_run": (ctx, i) => watchRun(ctx, i),
  "vault.key_expiry.sweep": (ctx) => keyExpirySweep(ctx),
  "vault.text_check": (ctx, i) => textCheck(ctx, i),
  "vault.leftover_keys.list": (ctx) => lk.leftoverList(ctx),
  "vault.leftover_keys.wipe": (ctx, i) => lk.leftoverWipe(ctx, i),
  "providers.catalog": (ctx, i) => pr.catalog(ctx, i),
  "providers.list": (ctx, i) => pr.list(ctx, i),
  "providers.own_people": (ctx, i) => pr.ownPeople(ctx, i),
  "providers.add": (ctx, i) => pr.add(ctx, i),
  "providers.remove": (ctx, i) => pr.remove(ctx, i),
  "providers.set_space_use": (ctx, i) => pr.setSpaceUse(ctx, i),
  "providers.uses.set": (ctx, i) => pr.usesSet(ctx, i),
  "providers.set_keeps_nothing": (ctx, i) => pr.setKeepsNothingFor(ctx, i),
  "providers.local_signins": (ctx, i) => pr.localSignins(ctx, i),
  "providers.subscription_start": (ctx, i) => pr.subscriptionStart(ctx, i),
  "providers.subscription_complete": (ctx, i) => pr.subscriptionComplete(ctx, i),
  "providers.test": (ctx, i) => pr.test(ctx, i),
  "providers.custom_add": (ctx, i) => pr.customAdd(ctx, i),
  "providers.custom_list": (ctx, i) => pr.customList(ctx, i),
  "providers.custom_remove": (ctx, i) => pr.customRemove(ctx, i),
  "providers.space_key.get": (ctx, i) => sk.get(ctx, i),
  "providers.space_key.set": (ctx, i) => sk.set(ctx, i),
  "providers.space_key.rename": (ctx, i) => sk.rename(ctx, i),
  "providers.space_key.remove": (ctx, i) => sk.remove(ctx, i),
  "providers.space_key.use": (ctx, i) => sk.use(ctx, i),
  "providers.mark_signin_needed": (ctx, i) => pr.markSigninNeeded(ctx, i),
  "vault.folders.update": (ctx, i) => g.foldersUpdate(ctx, i),
  "vault.folders.delete": (ctx, i) => g.foldersDelete(ctx, i),
  "vault.generate": (ctx, i) => g.generate(ctx, i),
  "vault.health": (ctx, i) => g.health(ctx, i),
  "vault.policy.get": (ctx) => g.policyGet(ctx),
  "vault.policy.set": (ctx, i) => g.policySet(ctx, i),
  "vault.items.match": (ctx, i) => g.itemsMatch(ctx, i),
  "vault.login.check": (ctx, i) => g.loginCheck(ctx, i),
  "vault.site_rules.list": (ctx) => g.siteRulesList(ctx),
  "vault.site_rules.set": (ctx, i) => g.siteRulesSet(ctx, i),
  "vault.items.export_mine": (ctx, i) => g.exportMine(ctx, i),
  ...deferredHandlers(DEFERRED),
};

/** A person removed from the Space is signed out of the sign-in the server holds for them. */
export const consumers = {
  "vault.signin_person_left": {
    on: ["member.removed"],
    run: async (_ctx: unknown, event: { payload: { personId?: unknown } }): Promise<number> => {
      const person = event.payload.personId;
      const signOut = u.hostOf()?.signin?.signOut;
      if (typeof person !== "string" || !signOut) return 0;
      await signOut(person);
      return 1;
    },
  },
};
export const projections = { inline: {}, consumers };

/** Sign-ins of one account saved twice (before a sign-in named its account) are folded into one row: once at start, then now and then for rows that learn their account later (signins.ts). */
export const periodic = {
  "vault.tidy_signins": {
    everyMs: 15 * 60_000,
    immediate: true,
    run: (ctx: Ctx) => pr.tidy(ctx as unknown as Parameters<typeof pr.tidy>[0]),
  },
};

/** What the host gives the module at boot (ruling 31/32): the filler's key (32 bytes, kept in the data directory) and the places a value may be filled into. */
export const hostSeams: SeamSetters = {
  setVaultKeyPort: (port: KeyPort | null) => setKeyPort(port),
  setVaultFillerKey: (key: Uint8Array | null) => setFiller(key ? new Filler(key) : null),
  configureVault: u.configureVault,
};

/**
 * Host calls for the removal wizard (members.owned, host/src/seams/people.ts): what a person owns here and what happens to it. The host runs them with this module's ctx, so no other module reads these tables.
 * `owned_by` answers { <kind>: { count, sample } }; `reassign_owned` applies one wizard action to one kind and answers how many things it touched.
 */
type Row = Record<string, unknown>;
const rows = (ctx: Ctx, sql: string, ...a: unknown[]): Row[] => tryAll(ctx.db, sql, ...a);
const kept = (r: Row[], type: string, title: string) => ({
  count: r.length,
  sample: r.slice(0, 5).map((x) => ({ type, id: String(x["id"]), title: String(x[title] ?? x["id"]) })),
  ids: r.slice(0, 500).map((x) => String(x["id"])),
});
export const hostCalls = {
  /** Delete for good (F77): the agent's own sealed copies and their history. Items a person owns stay the person's (what an agent added for a person belongs to the person); its Use grants go with its access step. */
  "vault.erase_agent": (ctx: EraseCtx, i: EraseIn): Footprint => {
    const ids = tryAll(ctx.db, `SELECT id FROM vault_meta WHERE owner = ?`, i.agentId).map((r) => String(r["id"]));
    if (i.dry === true) return {};
    for (const id of ids)
      for (const t of [
        "vault_secret",
        "vault_item_x",
        "vault_item_hosts",
        "vault_item_shape",
        "vault_history",
        "vault_watched_run",
      ])
        tryRun(ctx.db, `DELETE FROM ${t} WHERE itemId = ?`, id);
    tryRun(ctx.db, `DELETE FROM vault_meta WHERE owner = ?`, i.agentId);
    tryRun(ctx.db, `DELETE FROM vault_folder WHERE owner = ?`, i.agentId);
    return {};
  },
  "vault.owned_by": (ctx: Ctx, i: { person: string }) => ({
    vault_mine: kept(
      rows(
        ctx,
        `SELECT "id", "name" FROM vault_meta WHERE "owner" = ? AND "scope" = 'mine' AND "deleted_at" IS NULL`,
        i.person,
      ),
      "vault_item",
      "name",
    ),
  }),
  /** Mine items are exportable by their owner for 30 days after removal and stay sealed under the owner's own key meanwhile (export keeps them); delete puts them in the trash. */
  /** Sign-in files a CLI refreshed during a turn, saved back to their item (providers.ts signinRefreshed). The host's own call only: consumers.ts refuses every other caller. */
  "vault.signin_refreshed": (ctx: Ctx, i: { ticket: string; itemId: string; asker: string }) =>
    pr.signinRefreshed(ctx as unknown as Parameters<typeof pr.signinRefreshed>[0], i),
  /** Sign-in files a crash left on the disk: a newer one is saved, and the answer says whether they may go (signin-left.ts). The host's own call only. */
  "vault.signin_left": (ctx: Ctx, i: { ticket: string; asker: string }) => signinLeft(ctx as unknown as VaultCtx, i),
  /** The host's own saves of a person's Mine item (the GitHub refresh token GitHub rotates): sealed under the owner's key like any Mine item. The host service only (consumers.ts). */
  "vault.mine_set": (ctx: Ctx, i: { owner: string; name: string; fields: Record<string, string> }) =>
    mh.mineSet(ctx as unknown as Parameters<typeof mh.mineSet>[0], i),
  "vault.mine_remove": (ctx: Ctx, i: { owner: string; name: string }) =>
    mh.mineRemove(ctx as unknown as Parameters<typeof mh.mineRemove>[0], i),
  "vault.reassign_owned": (ctx: Ctx, i: { person: string; kind: string; action: string }): number => {
    if (i.kind !== "vault_mine" || i.action !== "delete") return 0;
    // erasing a person also ends the paid runs kept for them and for their items
    tryRun(ctx.db, `DELETE FROM vault_watched_run WHERE "asker" = ?`, i.person);
    for (const r of tryAll(ctx.db, `SELECT * FROM vault_meta WHERE "owner" = ?`, i.person))
      if (r["scope"] === "mine") tryRun(ctx.db, `DELETE FROM vault_watched_run WHERE "itemId" = ?`, String(r["id"]));
    return tryRun(
      ctx.db,
      `UPDATE vault_meta SET "deleted_at" = ?, "updated_at" = ? WHERE "owner" = ? AND "scope" = ? AND "deleted_at" IS NULL`,
      ctx.now(),
      ctx.now(),
      i.person,
      "mine",
    );
  },
};

/** Run before anybody is asked for a yes (host askable.ts). */
export const askChecks = {
  // both go on to the access capability, whose own checks (who it is for, who may give to everyone) are named for the host to run too
  "vault.share": (ctx: Parameters<typeof h.mayShare>[0], i: Parameters<typeof h.mayShare>[1] & { level: string }) => {
    const t = h.mayShare(ctx, i);
    return { also: "access.share", input: { resource: { type: t.kind, id: String(t.row["id"]) }, subject: i.subject, level: i.level } };
  },
  "vault.unshare": (ctx: Parameters<typeof h.mayUnshare>[0], i: Parameters<typeof h.mayUnshare>[1] & { subject: unknown }) => {
    const t = h.mayUnshare(ctx, i);
    return { also: "access.unshare", input: { resource: { type: t.kind, id: String(t.row["id"]) }, subject: i.subject } };
  },
};
