// A key a person pastes into a message does not stay in the chat: it goes into their own Vault and the message says its name there, which an agent can work with (#GitHub_token_x1Y2). Before anything is written down, so
// it stands in no row, no event and no turn. When it can not be kept, the message is refused and the person still has their words.
import { allWithoutKeys } from "../../../host/src/ctx/pasted-vault.ts";
import type { ChatCtx } from "../projections.ts";

/** The words as they may be kept: each key a person pasted is in their own Vault, and its name stands in its place. */
export async function withoutKeys(ctx: ChatCtx, body: string): Promise<string> {
  return (await allWithoutKeys(ctx, [body]))[0]!;
}

/** A name, a title or another short line, which may hold only the beginning of a private key: that has no end a rule could know it by. */
export async function lineWithoutKeys(ctx: ChatCtx, line: string): Promise<string> {
  const clean = await withoutKeys(ctx, line);
  return ctx.principal.kind === "person" ? unbegun(clean) : clean;
}
const unbegun = (line: string): string => line.replace(/-----BEGIN [A-Z ]*PRIVATE KEY[\s\S]*$/, "private key");

/** The first message and the title of a new chat. A title is often the start of the message and may cut through a key, where no rule knows it: it is taken again from the clean words. */
export async function openingWithoutKeys<T extends { first?: string; title?: string }>(ctx: ChatCtx, input: T): Promise<T> {
  if (ctx.principal.kind !== "person") return input;
  const [first, whole] = (await allWithoutKeys(ctx, [input.first ?? "", input.title ?? ""])) as [string, string];
  const flat = (s: string): string => s.trim().replace(/\s+/g, " ");
  const start = flat(input.title ?? "").replace(/(?:\.{3}|\u2026)$/, "").trimEnd();
  const fromFirst = first !== (input.first ?? "") && start !== "" && flat(input.first ?? "").startsWith(start);
  const title = fromFirst ? flat(first).split(" ").slice(0, start.split(" ").length).join(" ") : unbegun(whole);
  return { ...input, ...(input.first === undefined ? {} : { first }), ...(input.title === undefined ? {} : { title }) };
}
