// 731: "Internet address". A person who administers the Space pastes a proxy; its address and login are kept in the Vault as a server-only item, and the host routes every agent computer,
// workspace terminal and Space browser through it. Reading back gives the host and port, never the login.
import { isOwnPress } from "../../../lib/trust.ts";
import { parseInternetAddress } from "../../../lib/internet-door.ts";
import { raise, type CompCtx, sha256 } from "../projections.ts";
import { internetPort, internetRow } from "../internet.ts";
import { holdInternet, sleepForInternetLimit, stillOutside } from "./lifecycle.ts";

const ITEM_NAME = "Internet address";

const isAdmin = async (ctx: CompCtx): Promise<boolean> =>
  (await ctx.authorize({ perm: "policy.manage", level: "manage" }, { type: "space", id: ctx.space })).effect === "allow";

async function needPersonAdmin(ctx: CompCtx): Promise<void> {
  if (!isOwnPress(ctx as never) || !(await isAdmin(ctx)))
    raise(ctx, "permission.no_grant", "Only a person who administers this Space can change the internet address.");
}

function out(ctx: CompCtx, canChange: boolean) {
  const row = internetRow(ctx.db);
  const open = stillOutside();
  const problem = open
    ? `${open} still running outside this address. Vyre keeps trying to stop ${open === 1 ? "it" : "them"}.`
    : internetPort()?.problem();
  return {
    on: !!row,
    canChange,
    hasLogin: !!row?.has_login,
    ...(row ? { address: `${row.scheme}://${row.host.includes(":") ? `[${row.host}]` : row.host}:${row.port}` } : {}),
    ...(row && problem ? { problem } : {}),
  };
}

export async function internetGet(ctx: CompCtx) {
  return out(ctx, await isAdmin(ctx));
}

export async function internetSet(ctx: CompCtx, input: { address: string; idempotencyKey: string }) {
  await needPersonAdmin(ctx);
  if (!internetPort()) raise(ctx, "provider.unavailable", "This needs a Vyre server that runs the agents' computers itself.");
  const read = parseInternetAddress(input.address);
  if ("why" in read) return raise(ctx, "validation.invalid", read.why);
  const p = read.proxy;
  const login = p.username ? `${encodeURIComponent(p.username)}:${encodeURIComponent(p.password ?? "")}@` : "";
  const value = `${p.scheme}://${login}${p.host.includes(":") ? `[${p.host}]` : p.host}:${p.port}`;
  const fields = [{ key: "address", value, secret: true }];
  const was = internetRow(ctx.db);
  let item: { id: string; handle: string } | undefined;
  if (was) {
    // an item somebody deleted in the Vault is made again below
    item = await ctx
      .call("vault.item.update", { itemId: was.item_id, fieldsSet: fields, idempotencyKey: `${input.idempotencyKey}:item` })
      .then((r) => (r as { item: { id: string; handle: string } }).item)
      .catch(() => null) ?? undefined;
  }
  if (!item) {
    // always a folder made now: one found by name could be somebody else's, who would then hold edit on the login
    const make = async (name: string, k: string) =>
      (await ctx.call("vault.folders.create", { name, scope: "shared", idempotencyKey: `${input.idempotencyKey}:${k}` })) as { folder: { id: string } };
    const folder = await make(ITEM_NAME, "folder").catch(() => make(`${ITEM_NAME} ${ctx.now()}`, "folder2"));
    item = (
      (await ctx.call("vault.item.put", {
        folderId: folder.folder.id,
        name: ITEM_NAME,
        kind: "api_key",
        fields,
        spaceOnly: true,
        idempotencyKey: `${input.idempotencyKey}:put`,
      })) as { item: { id: string; handle: string } }
    ).item;
  }
  const fingerprint = await sha256(value);
  ctx.db.run("DELETE FROM computers_internet WHERE id = 'space'");
  ctx.db.run(
    "INSERT INTO computers_internet (id, scheme, host, port, has_login, item_id, handle, value_sha, set_by, set_at) VALUES ('space', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    p.scheme,
    p.host,
    p.port,
    p.username ? 1 : 0,
    item.id,
    item.handle,
    // what was saved here: the door uses the Vault's copy only while it is exactly this
    fingerprint,
    ctx.principal.id,
    ctx.now(),
  );
  await internetPort()!.changed();
  // whatever is running outside stops now; each wakes behind the door
  await holdInternet(ctx);
  return out(ctx, true);
}

export async function internetOff(ctx: CompCtx, input: { idempotencyKey: string }) {
  await needPersonAdmin(ctx);
  const was = internetRow(ctx.db);
  if (was) {
    ctx.db.run("DELETE FROM computers_internet WHERE id = 'space'");
    await ctx.call("vault.item.delete", { itemId: was.item_id, idempotencyKey: `${input.idempotencyKey}:item` }).catch(() => null);
    await internetPort()?.changed();
    await sleepForInternetLimit(ctx);
  }
  return out(ctx, true);
}

export async function internetTest(ctx: CompCtx) {
  await needPersonAdmin(ctx);
  if (!internetRow(ctx.db)) return { ok: false, line: "No internet address is set." };
  return (await internetPort()?.test()) ?? { ok: false, line: "This server cannot test it." };
}
