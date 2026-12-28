// A key a person types into words that are kept does not stay in them: it goes into their own Vault and the words say its name there, which an agent can work with (#GitHub_token_x1Y2). Asked before anything is written down.
// When it can not be kept, the words are refused and the person still has them.
import { fail, toVyreError } from "../routes/errors.ts";
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import { nameKeys, pastedKeys } from "../../../lib/pasted-keys.ts";

/** What this needs of a call: who writes, and the way to their Vault. */
export interface KeyCtx {
  principal: { kind: string; id: string };
  trace: { traceId: string };
  call?(cap: string, input: unknown): Promise<unknown>;
}
const MOST = 20;
interface Item {
  name: string;
  handle: string;
  scope: string;
}

async function ownFolder(ctx: KeyCtx, key: string): Promise<string> {
  const { folders } = (await ctx.call!("vault.folders.list", { scope: "mine" })) as { folders: { id: string }[] };
  if (folders[0]) return folders[0].id;
  return ((await ctx.call!("vault.folders.create", { name: "Mine", scope: "mine", idempotencyKey: `${key}:mine` })) as { folder: { id: string } }).folder.id;
}

export async function allWithoutKeys(ctx: KeyCtx, texts: string[]): Promise<string[]> {
  if (ctx.principal.kind !== "person") return texts;
  const keys = texts.flatMap(pastedKeys).filter((k, i, all) => all.findIndex((o) => o.value === k.value) === i);
  if (keys.length === 0) return texts;
  if (keys.length > MOST) throw fail("validation.bad_input", ctx.trace.traceId, { message: `This message holds more than ${MOST} keys. Add them in the Vault instead. Nothing was sent.` });
  const kept: { value: string; name: string }[] = [];
  try {
    const call = ctx.call!.bind(ctx);
    const folderId = await ownFolder(ctx, `pasted:${ctx.trace.traceId}`);
    for (const { label, value } of keys) {
      // the same key pasted again has the same name, and is found instead of kept twice; the name tells nothing of the key itself
      const mark = sha256Hex(`${ctx.principal.id}:${value}`).slice(0, 8);
      const name = `${label} ${mark}`;
      const { items } = (await call("vault.items.list", { folder: folderId, q: name })) as { items: Item[] };
      const there = items.find((i) => i.name === name && i.scope === "mine");
      const item = there ?? ((await call("vault.item.put", { folderId, name, kind: "api_key", fields: [{ key: "key", value, secret: true }], idempotencyKey: `pasted:${ctx.trace.traceId}:${mark}` })) as { item: Item }).item;
      kept.push({ value, name: item.handle });
    }
  } catch (e) {
    const { code } = toVyreError(e, ctx.trace.traceId).error;
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: "There is a key in this message, and it could not be kept in your Vault. Nothing was sent. Take the key out, or add it in the Vault yourself.",
      details: { reason: code },
    });
  }
  return texts.map((text) => nameKeys(text, kept));
}

/** The same for an answer or a set of changes: every text in it, also the name of a field, however it is put together. */
export async function valueWithoutKeys<T>(ctx: KeyCtx, value: T): Promise<T> {
  const texts: string[] = [];
  const walk = (v: unknown, each: (s: string) => string): unknown => {
    if (typeof v === "string") return each(v);
    if (Array.isArray(v)) return v.map((x) => walk(x, each));
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [each(k), walk(x, each)]));
    return v;
  };
  walk(value, (s) => (texts.push(s), s));
  const clean = await allWithoutKeys(ctx, texts);
  let n = 0;
  return walk(value, () => clean[n++]!) as T;
}
