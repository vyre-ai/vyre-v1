// A Space that limits the internet (Console, AI, Internet access; engine.egress) limits what Vyre's own readers open for an agent too, not only what runs inside an AI tool's wall.
// "providers" lets an agent open nothing here (the providers are for the model itself), "list" the listed sites only. Checked on every redirect (FetchDeps.refuseHost). A setting that cannot be read is closed.
import type { FetchDeps } from "./public-fetch.ts";

export const LIMITED = "This Space limits the internet for AI, so that address was not opened.";

interface Asker {
  principal?: { kind: string };
  call?: unknown;
}

const listed = (host: string, patterns: readonly unknown[]): boolean => patterns.some((p) => typeof p === "string" && (p.startsWith("*.") ? host.endsWith(p.slice(1)) : host === p));

export async function spaceNet<T extends FetchDeps>(ctx: Asker, net: T): Promise<T> {
  if (ctx.principal?.kind !== "agent") return net;
  let value: { mode?: unknown; hosts?: unknown } | null | undefined;
  try {
    const asker = ctx as unknown as { call: (name: string, input: unknown) => Promise<unknown> };
    const out = (await asker.call("settings.get", { key: "engine.egress" })) as { row?: { value?: unknown } } | null;
    value = out?.row?.value as typeof value;
  } catch {
    value = { mode: "providers" };
  }
  if (value?.mode !== "providers" && value?.mode !== "list") return net;
  const hosts = value.mode === "list" && Array.isArray(value.hosts) ? value.hosts : [];
  return { ...net, refuseHost: (h: string) => net.refuseHost?.(h) || (listed(h.toLowerCase().replace(/\.$/, ""), hosts) ? false : LIMITED) };
}
