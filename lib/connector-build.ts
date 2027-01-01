// Starting a connector build, shared by the app and the 2.0 screens: the one opening message (an app name and a handle, never a value) and the check that the assistant may do it.

const SAFE_APP = "this app";
const SECRET_SHAPE = /(sk|pk|rk|ghp|gho|xox[abprs]|eyJ|AKIA|AIza)[-_A-Za-z0-9]{8,}/;
const KEY_WORD = /\s+(?:api[\s_-]*keys?|api[\s_-]*tokens?|access[\s_-]*tokens?|keys?|tokens?|secrets?|credentials?)$/i;

/** The item name as an app name. A name that looks like a pasted key is not repeated. */
export function appNameOf(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (trimmed === "") return SAFE_APP;
  if (SECRET_SHAPE.test(trimmed.replace(/\s+/g, ""))) return SAFE_APP;
  // "Notely API key" names the key; the app is Notely. A name that is only the key word stays as it is.
  const cut = trimmed.replace(KEY_WORD, "").trim();
  const app = cut === "" || /^(?:api|access)$/i.test(cut) ? trimmed : cut;
  return app.length > 60 ? `${app.slice(0, 60).trim()}` : app;
}

/** The first message of the session. The skill carries the how; this carries only who and which handle. */
export function connectorOpening(item: { name: string; handle: string }): string {
  return `Add ${appNameOf(item.name)} to Automations. Vault handle ${item.handle}. Load the connector-builder skill. Never ask for the key.`;
}

/** The first message of a session that builds a connector for an app that is not picked yet (the picker's Build a connector row). */
export const BUILD_CONNECTOR_OPENING =
  "Build a connector for Automations. Ask me which app. Look for its key in the Vault first. Load the connector-builder skill. Never ask me to paste a key in chat.";

export interface AiAccount {
  state: string;
}
export type Gate =
  | { state: "ready" }
  | { state: "offline" }
  | { state: "no_use" }
  | { state: "no_ai" }
  | { state: "ai_signin" }
  | { state: "no_builder" }
  | { state: "ask_admin" }
  | { state: "asked" };

/** What stops the session from starting, worst first. A person sees one sentence and one button for it. */
export interface BuilderStatus {
  allowed: boolean;
  canGrant: boolean;
  /** Asked about an item: false when the assistant may not use it (a label above its clearance). Absent when no item was named. */
  reaches?: boolean;
}

export function gateFor(a: {
  online: boolean;
  yourLevel: string;
  accounts: readonly AiAccount[] | null;
  builder?: BuilderStatus | null;
  asked?: boolean;
}): Gate {
  if (!a.online) return { state: "offline" };
  if (a.yourLevel === "view") return { state: "no_use" };
  if (a.accounts === null) return { state: "ready" };
  if (a.accounts.length === 0) return { state: "no_ai" };
  if (!a.accounts.some((x) => x.state === "ok")) return { state: "ai_signin" };
  // building a connector needs connectors.manage, which an assistant gets from the Connector builder role: an admin gives it in one tap, anyone else asks an admin
  if (a.builder && !a.builder.allowed)
    return a.builder.canGrant
      ? { state: "no_builder" }
      : a.asked === true
        ? { state: "asked" }
        : { state: "ask_admin" };
  return { state: "ready" };
}

export const GATE_TEXT: Readonly<Record<Exclude<Gate["state"], "ready">, { text: string; fix: string }>> = {
  offline: { text: "The Vault is not reachable, so Vyre cannot use this key yet.", fix: "Try again" },
  no_use: { text: "You can see this item but not use it. Ask for use access first.", fix: "Ask for access" },
  no_ai: { text: "Building a connector runs on your own AI account. Connect one first.", fix: "Connect an AI account" },
  ai_signin: { text: "Your AI account needs signing in again before it can build a connector.", fix: "Sign in again" },
  no_builder: { text: "Your agent needs permission to build connectors.", fix: "Allow" },
  ask_admin: {
    text: "Your agent needs permission to build connectors. An admin can allow it.",
    fix: "Ask an admin",
  },
  asked: { text: "An admin has been asked. This turns on when they allow it.", fix: "Check again" },
};

/** Said before any press that also allows the assistant to build connectors (the first-page card says it on the server side with the same words). */
export const ALLOW_BUILD_LINE = "Your agent will be allowed to build connectors.";

/** The gate for a setup that needs the assistant to build connectors, as the one function every door asks: the Vault row, the first page's Set up and the Records and picker doors all end here (gateFor). */
export function builderGateFor(st: BuilderStatus | null): Gate {
  // a status that could not be read is the same as "the assistant may not, and nobody can say it may": ask_admin
  return gateFor({
    online: true,
    yourLevel: "use",
    // the AI account is not this gate's question (the Vault row asks it too, and the session itself fails plainly without one): one working account stands in so the builder check is reached
    accounts: [{ state: "ok" }],
    builder: st ?? { allowed: false, canGrant: false },
    asked: false,
  });
}

/**
 * The last check before a setup session starts, for a door that offers it without the Vault's own strip (the Automations first page): the assistant must be able to use the item, and must hold the
 * Connector builder role, which a person who may give it gives with this press. It decides through gateFor, the Vault row's own function, and throws one plain sentence when the setup cannot be finished.
 */
export async function readyToBuild(
  call: (cap: string, input: unknown) => Promise<unknown>,
  agentId: string,
  itemId?: string,
): Promise<void> {
  const st = (await call("access.connector_builder.status", {
    agentId,
    ...(itemId === undefined ? {} : { itemId }),
  })) as BuilderStatus | null;
  if (st?.reaches === false) throw new Error("Your agent cannot open that Vault item, so it cannot set it up.");
  const gate = builderGateFor(st);
  if (gate.state === "ready") return;
  if (gate.state === "no_builder") {
    await call("access.connector_builder.grant", { agentId });
    return;
  }
  throw new Error("Your agent needs permission to build connectors. An admin can allow it.");
}
