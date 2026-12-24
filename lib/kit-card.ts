// What a Kit's install card lists, as keys a step can be matched against (b3 P-3, "one approval is one effect"). A person who approves a kits.install whose card listed the code it brings has said yes to
// exactly those steps and no others. Only five kinds of step can ever be cleared this way, each by what it is: a plugin, a marketplace and a connection by the name the card shows, a skill and a hook by a hash
// of the content the card was made from. Every other code step (terminal.open_server, network.*_code, updates.*, plugins.allow.set, install.remove, a nested kits.* ...) is never cleared and still asks.
// The card is the install sheet (modules/kits/handlers/install.ts sheetOf); its `codeSteps` are these keys.

const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** The step kinds an approval of a Kit can clear. */
export const CARD_STEPS: ReadonlySet<string> = new Set([
  "plugins.install",
  "plugins.marketplace.add",
  "plugins.connection.add",
  "skills.add",
  "hooks.set",
]);

/**
 * The key one step answers to, or null when this kind of step is never cleared by a card. `hash` is a short digest of a JSON value (the caller has the hash; lib has none): a skill's or hook's whole input
 * is hashed, so changing one character of its text or command is a different key.
 */
export function cardKeyOfStep(cap: string, input: unknown, hash: (v: unknown) => string): string | null {
  const i = rec(input);
  switch (cap) {
    case "plugins.install":
      return `plugins.install:${String(i["plugin"])} from ${String(i["marketplace"] ?? i["marketplaceId"])}`;
    case "plugins.marketplace.add":
      return `plugins.marketplace.add:${String(i["source"])}`;
    case "plugins.connection.add":
      return `plugins.connection.add:${String(i["name"])}`;
    case "skills.add":
    case "hooks.set":
      return `${cap}:${hash(input)}`;
    default:
      return null;
  }
}

/** The keys of every clearable apply step of a Kit's items, sorted and without repeats: what the card lists as code. */
export function codeStepsOf(
  items: readonly { apply?: { cap: string; input?: Record<string, unknown> | undefined } | undefined }[],
  hash: (v: unknown) => string,
): string[] {
  const keys = new Set<string>();
  for (const it of items) {
    if (!it.apply) continue;
    const k = cardKeyOfStep(it.apply.cap, it.apply.input ?? {}, hash);
    if (k !== null) keys.add(k);
  }
  return [...keys].sort();
}
