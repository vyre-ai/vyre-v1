// The Vault place in the shell (spec 3.8): the whole Apple-Passwords layout over the Space's data. The runtime's people list, calls and door become the place's VaultData; where a click
// leaves the Vault (share, export, Advanced, requests, an agent) it goes out through the shell. Before the runtime exists the place draws its own loading frame.
import { adminTarget } from "./settings-admin.ts";
import { reach } from "../reach/reach.ts";
import type { Viewer } from "../reach/reach.ts";
import { useViewer } from "../reach/viewer.ts";
import { useMemo } from "react";
import { NO_AGENT_ID } from "../../../../../lib/agent-kind.ts";
import type { ReactElement } from "react";
import VaultLayout, { VaultLoading } from "../../places/vault/layout/index.tsx";
import type { VaultBrowsers, VaultData, VaultRoute } from "../../places/vault/layout/index.tsx";
import { usePlaceHash } from "../hash/context.tsx";
import type { HashTarget } from "../hash/hash.ts";
import { useOptionalShellRuntime } from "./runtime.tsx";
import { connectorOpening } from "../../places/vault/itemenv/automations.ts";
import { syncOpening } from "../../places/records/sync/opening.ts";
import { openAsk } from "./ask.ts";
import { attemptKey } from "./files-review.ts";
import { selectionArgs, selectionOfArgs } from "../../places/vault/layout/model.ts";
import { connectionsRoute, connectionsTarget } from "../../places/vault/connections/links.ts";
import type { ShellRuntime } from "./runtime.tsx";

export function vaultRoute(target: HashTarget): VaultRoute {
  if (target.screen === "vault_requests.list") return { surface: "requests" };
  if (target.screen === "vault.export" && target.args["folderId"])
    return { surface: "export", folderId: target.args["folderId"] };
  if (target.args["share"]) return { surface: "share", itemId: target.args["share"] };
  if (target.args["export"]) return { surface: "export", folderId: target.args["export"] };
  if (target.args["advanced"] === "true") return { surface: "advanced" };
  if (target.args["policy"] === "true") return { surface: "policy" };
  const conns = connectionsRoute(target.args);
  if (conns) return conns;
  if (target.args["addProvider"] === "true") return { surface: "layout", addProvider: true };
  if (target.args["add"]) return { surface: "layout", addApp: target.args["add"] };
  const select = selectionOfArgs(target.args);
  if (select) return { surface: "layout", select };
  return { surface: "layout" };
}

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
const shellInvoke = (): Invoke | undefined =>
  (globalThis as { __TAURI__?: { core?: { invoke?: Invoke } } }).__TAURI__?.core?.invoke;

/** Install Vyre for Chrome through the desktop shell's three fixed commands (src-tauri/src/chrome.rs); undefined in a browser, so the web app has no such row. */
export function desktopBrowsers(invoke: Invoke | undefined = shellInvoke()): VaultBrowsers | undefined {
  if (!invoke) return undefined;
  return {
    async install() {
      const raw = await invoke("install_chrome_extension");
      const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
      if (typeof r["extensionDir"] !== "string" || !Array.isArray(r["browsers"]))
        throw new Error("Vyre could not tell where it put the extension.");
      return {
        extensionDir: r["extensionDir"],
        version: typeof r["version"] === "string" ? r["version"] : "",
        browsers: r["browsers"].filter((b): b is string => typeof b === "string"),
      };
    },
    async openExtensionsPage() {
      await invoke("open_chrome_extensions");
    },
    async revealFolder() {
      await invoke("reveal_chrome_extension");
    },
  };
}

/** The Vault calls whose contract asks for an idempotencyKey. The place's own sheets do not write one, so the shell mints one per attempt when it is missing (the daemon refuses the call without it: "/idempotencyKey: required"). */
export const NEEDS_KEY: ReadonlySet<string> = new Set([
  "vault.export_env",
  "vault.folders.create",
  "vault.import",
  "vault.item.put",
  "vault.items.export_mine",
  "vault.request",
  "vault.share",
  "providers.add",
  "providers.custom_add",
  "providers.subscription_start",
]);

export function withKeys(call: ShellRuntime["call"]): ShellRuntime["call"] {
  return ((cap: string, input?: unknown, opts?: unknown) => {
    const plain = input !== null && typeof input === "object" && !Array.isArray(input);
    const keyed =
      NEEDS_KEY.has(cap) && plain && (input as Record<string, unknown>)["idempotencyKey"] === undefined
        ? { ...(input as Record<string, unknown>), idempotencyKey: attemptKey() }
        : input;
    return (call as (c: string, i?: unknown, o?: unknown) => Promise<unknown>)(cap, keyed, opts);
  }) as ShellRuntime["call"];
}

export function vaultData(
  rt: ShellRuntime,
  browsers: VaultBrowsers | undefined = desktopBrowsers(),
  viewer: Viewer | null = null,
): VaultData {
  // a door to a Console page exists only for a person who can open that page (reach): a Member sees no Backups or Outside actors link
  const door = (page: string, screen: string): { open(): void } | null => {
    const r = viewer === null ? null : reach({ kind: "console", page }, viewer);
    return r !== null && r.to === "open" ? { open: () => rt.open(adminTarget(screen)) } : null;
  };
  const backups = door("backups", "console.backups");
  const actors = door("actors", "console.outside-actors");
  return {
    screens: rt.screens,
    ...(rt.assistant.id === NO_AGENT_ID ? {} : { assistantId: rt.assistant.id }),
    call: withKeys(rt.call),
    connection: rt.connection,
    principals: rt.principals,
    me: rt.me,
    spaceName: rt.space.name,
    ...(rt.space.kind === "personal" ? { personal: true } : {}),
    nav: {
      openShare: (itemId) => rt.open({ screen: "vault.layout", args: { share: itemId } }),
      openExport: (folderId) => rt.open({ screen: "vault.export", args: { folderId } }),
      openAdvanced: () => rt.open({ screen: "vault.layout", args: { advanced: true } }),
      ...(backups ? { openBackups: backups.open } : {}),
      openDevices: () => rt.open({ screen: "devices.mine" }),
      ...(actors ? { openOutsideActors: actors.open } : {}),
      openPolicy: () => rt.open({ screen: "vault.layout", args: { policy: true } }),
      openRequests: () => rt.open({ screen: "vault_requests.list" }),
      openSelection: (sel) => rt.open({ screen: "vault.layout", args: selectionArgs(sel) }),
      openAgent: (agentId) => rt.open({ screen: "chats.agent-page", args: { agentId } }),
      ask: (agentId, _mode, about) => openAsk(rt, agentId, about),
      addToAutomations: (item) =>
        openAsk(
          rt,
          "assistant",
          { kind: "vault_item", id: item.id, title: item.name },
          undefined,
          connectorOpening(item),
        ),
      syncToRecords: (item) =>
        openAsk(rt, "assistant", { kind: "vault_item", id: item.id, title: item.name }, undefined, syncOpening(item)),
      openAutomation: (automationId) => rt.open({ screen: "automations.canvas", args: { automationId } }),
      openAddProvider: () => rt.open({ screen: "vault.layout", args: { addProvider: "true" } }),
      openConnections: () => rt.open(connectionsTarget()),
      // Google and Microsoft's cards: the company connection (Console, Connect your company); a person's own mail, calendar and files are in Settings
      // a Personal Space's cards lead to the person's own mail settings; a team Space's lead to Connect your company, and only a person who can open that page (reach) is shown the way in
      ...(rt.space.kind === "personal"
        ? { openCompany: () => rt.open({ screen: "settings.page", args: { page: "mail" } }) }
        : door("company", "company.setup")
          ? { openCompany: () => rt.open({ screen: "company.setup" }) }
          : {}),
    },
    clock: () => ({ now: rt.clock().now }),
    ...(browsers ? { browsers } : {}),
    ...(rt.serverKey ? { serverKey: rt.serverKey } : {}),
    ...(rt.aiHome ? { aiHome: rt.aiHome } : {}),
  };
}

export default function VaultPlace(_props: { place: string }): ReactElement {
  const rt = useOptionalShellRuntime();
  const { target, opened } = usePlaceHash();
  const viewer = useViewer(rt);
  const data = useMemo(() => (rt ? vaultData(rt, desktopBrowsers(), viewer) : null), [rt, viewer]);
  const route = useMemo(() => vaultRoute(target), [target]);
  return data ? (
    <VaultLayout
      data={data}
      route={route}
      {...(route.surface === "layout" && route.addProvider
        ? { sheet: { addProvider: true as const } }
        : route.surface === "layout" && route.addApp
          ? { sheet: { add: { app: route.addApp } } }
          : {})}
      onRouteClose={() => opened({ screen: "vault.layout" })}
    />
  ) : (
    <VaultLoading />
  );
}
