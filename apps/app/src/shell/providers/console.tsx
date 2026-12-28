import { Pressable, Text, View } from "react-native";
import { Network } from "../../console/pages/InfrastructureNetwork.tsx";
import { Speed, Usage } from "../../console/pages/InfrastructureMetrics.tsx";
import { Updates, SpaceProfile } from "../../console/pages/InfrastructureSettings.tsx";
import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { States } from "../../../../../ui/src/States/index.tsx";
import { createThemeController } from "../../../../../ui/src/theme/controller.ts";
import { ConsoleShell } from "../../console/shell/ConsoleShell.tsx";
import { ConsoleDataProvider } from "../../console/shell/data.tsx";
import type { ConsoleData } from "../../console/shell/data.tsx";
import { PAGES, pageById, pageOfScreen } from "../../console/shell/nav.ts";
import { parseConsolePage } from "../../console/shell/route.ts";
import { Server, Diagnostics, Support } from "../../console/pages/Infrastructure.tsx";
import { Backups } from "../../console/pages/Backups.tsx";
import { Devices } from "../../console/pages/Devices.tsx";
import { Policies } from "../../console/pages/Policies.tsx";
import { Reviews } from "../../console/pages/Reviews.tsx";
import { Roles } from "../../console/pages/Roles.tsx";
import { Permissions } from "../../console/pages/Permissions.tsx";
import { Grants, People } from "../../console/pages/Access.tsx";
import { Groups } from "../../console/pages/Groups.tsx";
import { Checker } from "../../console/pages/Checker.tsx";
import { AgentsRegister, AgentTemplate, OutsideActors } from "../../console/pages/Agents.tsx";
import { MachinesPage } from "../../console/pages/Machines.tsx";
import {
  DomainsPage,
  EmailPage,
  InboxesPage,
  NumbersPage,
  TemplatesPage,
  TextingPage,
} from "../../console/pages/Comms.tsx";
import { LabelsPage, SchemaPage } from "../../console/pages/Data.tsx";
import { ApiKeysPage, WebhooksPage } from "../../console/pages/Integrations.tsx";
import { SkillsPage } from "../../console/pages/Skills.tsx";
import { HooksPage } from "../../console/pages/Hooks.tsx";
import { PluginsPage } from "../../console/pages/Plugins.tsx";
import { ConnectCompanyPage } from "../../console/pages/company/ConnectCompany.tsx";
import { GoogleWorkspacePage } from "../../console/pages/suite/GoogleWorkspace.tsx";
import { Microsoft365Page } from "../../console/pages/suite/Microsoft365.tsx";
import { Models } from "../../console/pages/Models.tsx";
import { VoiceSettings } from "../../console/pages/Voice.tsx";
import { Spend } from "../../console/pages/Spend.tsx";
import { ReviewSampling } from "../../console/pages/AiSettings.tsx";
import { Incidents } from "../../console/pages/Incidents.tsx";
import { AiPolicy } from "../../console/pages/AiPolicy.tsx";
import { InternetAccess } from "../../console/pages/InternetAccess.tsx";
import { GateRules } from "../../console/pages/GateRules.tsx";
import { Retention } from "../../console/pages/Retention.tsx";
import { Holds } from "../../console/pages/Holds.tsx";
import { ErasePerson } from "../../console/pages/ErasePerson.tsx";
import { AiAccountsPage } from "../../console/pages/AiAccounts.tsx";
import { AiSeePage } from "../../console/pages/AiSee.tsx";
import { RequestsPage } from "../../console/pages/Requests.tsx";
import { ActivityPage } from "../../console/pages/Activity.tsx";
import { AppsPage } from "../../console/pages/AppsList.tsx";
import { ServersPage } from "../../console/pages/Servers.tsx";
import { AgentComputersPage } from "../../console/pages/AgentComputersPage.tsx";
import { CiRunnersPage } from "../../console/pages/CiRunners.tsx";
import { GithubAppPage } from "../../console/pages/GithubApp.tsx";
import { SpaceDeletePage } from "../../console/pages/SpaceDelete.tsx";
import { StartFreshPage } from "../../console/pages/StartFresh.tsx";
import { ExportPage } from "../../console/pages/ExportPage.tsx";
import { SendRulesPage } from "../../console/pages/SendRules.tsx";
import { DncPage } from "../../console/pages/Dnc.tsx";
import { AutomationUsagePage, EventLogPage } from "../../console/pages/AutomationLogs.tsx";
import { Assistant } from "../../console/Assistant.tsx";
import { Audit } from "../../console/pages/audit/Audit.tsx";
import { Overview } from "../../console/pages/overview/Overview.tsx";
import { usePlaceHash } from "../hash/context.tsx";
import { settingsData } from "./settings.tsx";
import { SettingsDataProvider } from "../../places/settings/data.tsx";
import { SpaceDefaults } from "../../places/settings/SpacePages.tsx";
import type { SpacePage } from "../../places/settings/model.ts";
import { onConsoleHost, useConsoleAlone } from "../console-host.ts";
import { nameLookup } from "./records-live.ts";
import { useOptionalShellRuntime } from "./runtime.tsx";
import type { ShellRuntime } from "./runtime.tsx";
import { Quiet } from "../../../../../ui/src/States/Quiet.tsx";

export function consolePagesFromNav(out: { groups: Array<{ pages: Array<{ key: string }> }> }): ReadonlySet<string> {
  return new Set(out.groups.flatMap((group) => group.pages.map((page) => page.key)));
}

export function consolePageFor(id: string, args: Record<string, string | undefined>): ReactElement {
  const aiPage = aiDataPageFor(id);
  if (aiPage) return aiPage;
  if (id === "aiaccounts") return <AiAccountsPage />;
  if (id === "aisee") return <AiSeePage />;
  if (id === "requests") return <RequestsPage />;
  if (id === "activity") return <ActivityPage />;
  if (id === "apps") return <AppsPage />;
  if (id === "servers") return <ServersPage />;
  if (id === "agentcomputers") return <AgentComputersPage computerId={args["computerId"]} />;
  if (id === "ci") return <CiRunnersPage />;
  if (id === "ghapp") return <GithubAppPage />;
  if (id === "spacedel") return <SpaceDeletePage />;
  if (id === "startfresh") return <StartFreshPage />;
  if (id === "export") return <ExportPage />;
  if (id === "sendrules") return <SendRulesPage />;
  if (id === "dnc") return <DncPage />;
  if (id === "eventlog") return <EventLogPage />;
  if (id === "autousage") return <AutomationUsagePage />;
  if (id === "network") return <Network />;
  if (id === "speed") return <Speed />;
  if (id === "updates") return <Updates />;
  if (id === "space") return <SpaceProfile />;
  if (id === "server") return <Server />;
  if (id === "diagnostics") return <Diagnostics />;
  if (id === "support") return <Support />;
  if (id === "backups") return <Backups />;
  if (id === "sessions") return <Devices />;
  if (id === "people")
    return (
      <People
        {...(args.personId ? { initialPersonId: args.personId } : {})}
        {...(args["invite"] === "1" ? { openInvite: true } : {})}
      />
    );
  if (id === "policies") return <Policies {...(args.policyId ? { initialId: args.policyId } : {})} />;
  if (id === "reviews") return <Reviews {...(args.reviewId ? { initialId: args.reviewId } : {})} />;
  if (id === "permissions") return <Permissions />;
  if (id === "roles") return <Roles {...(args.roleId ? { initialId: args.roleId } : {})} />;
  if (id === "groups") return <Groups {...(args.groupId ? { initialId: args.groupId } : {})} />;
  if (id === "grants")
    return (
      <Grants
        {...(args.resourceType && args.resourceId
          ? { initialResource: { type: args.resourceType, id: args.resourceId } }
          : {})}
      />
    );
  if (id === "checker") return <Checker />;
  if (id === "agents")
    return (
      <AgentsRegister key={args.agentId ?? "agents-list"} {...(args.agentId ? { initialAgentId: args.agentId } : {})} />
    );
  if (id === "actors")
    return (
      <OutsideActors key={args.actorId ?? "actors-list"} {...(args.actorId ? { initialActorId: args.actorId } : {})} />
    );
  if (id === "machines")
    return (
      <MachinesPage
        key={args["machineId"] ?? "machines-list"}
        {...(args["machineId"] ? { initialId: args["machineId"] } : {})}
      />
    );
  if (id === "template") return <AgentTemplate />;
  if (id === "skills") return <SkillsPage />;
  if (id === "hooks") return <HooksPage />;
  if (id === "plugins") return <PluginsPage />;
  if (id === "schema") return <SchemaPage />;
  if (id === "labels") return <LabelsPage />;
  if (id === "email") return <EmailPage />;
  if (id === "domains")
    return (
      <DomainsPage
        {...(args["domainId"] ? { initialId: args["domainId"] } : {})}
        {...(args["create"] === "true" ? { initialCreate: true } : {})}
      />
    );
  if (id === "numbers") return <NumbersPage {...(args["numberId"] ? { initialId: args["numberId"] } : {})} />;
  if (id === "inboxes") return <InboxesPage {...(args["mailboxId"] ? { initialId: args["mailboxId"] } : {})} />;
  if (id === "templates")
    return <TemplatesPage {...(args["templateKey"] ? { initialKey: args["templateKey"] } : {})} />;
  if (id === "texting") return <TextingPage />;
  if (id === "company") return <ConnectCompanyPage />;
  if (id === "google") return <GoogleWorkspacePage />;
  if (id === "microsoft") return <Microsoft365Page />;
  if (id === "webhooks") return <WebhooksPage {...(args["webhookId"] ? { initialId: args["webhookId"] } : {})} />;
  if (id === "keys") return <ApiKeysPage {...(args.sessionId ? { initialSessionId: args.sessionId } : {})} />;
  return <States kind="error" message={`${pageById(id)?.title ?? id} is not implemented in this candidate yet.`} />;
}
export function aiDataPageFor(id: string): ReactElement | null {
  if (id === "models") return <Models />;
  if (id === "voice") return <VoiceSettings />;
  if (id === "spend") return <Spend />;
  if (id === "usage") return <Usage />;
  if (id === "review") return <ReviewSampling />;
  if (id === "incidents") return <Incidents />;
  if (id === "aipolicy") return <AiPolicy />;
  if (id === "internet") return <InternetAccess />;
  if (id === "gate") return <GateRules />;
  if (id === "retention") return <Retention />;
  if (id === "holds") return <Holds />;
  if (id === "erase") return <ErasePerson />;
  return null;
}
/** What every Console page reads, for the person and the pages they may open. */
function consoleData(
  rt: ShellRuntime,
  allowed: ReadonlySet<string>,
  openPage: ConsoleData["nav"]["openPage"],
): ConsoleData {
  return {
    screens: rt.screens,
    call: rt.call,
    connection: rt.connection,
    ...(rt.createRecordsPreview ? { createRecordsPreview: rt.createRecordsPreview } : {}),
    me: { id: rt.me.id, name: rt.me.name, role: "" },
    space: { id: rt.space.id, name: rt.space.name, address: "" },
    can: (permission) =>
      permission === "console.access" || PAGES.some((page) => page.needs === permission && allowed.has(page.screen)),
    allowedScreens: allowed,
    name: nameLookup(rt),
    agentName: (id: string) => {
      const q = rt.principals.getSnapshot();
      const p = q.status === "ready" ? q.data.find((x) => x.id === id) : undefined;
      return p ? (p.agentName ?? p.name) : undefined;
    },
    clock: rt.clock,
    nav: { openApp: (target) => rt.open(target ?? { screen: "chats.conversation" }), openPage },
  };
}

const DEFAULTS: Readonly<Record<string, SpacePage | "memory" | "memlearn">> = {
  memlearn: "memlearn",
  "def-access": "people",
  "def-agents": "agents",
  "def-memory": "memory",
  "def-data": "data",
  "def-apps": "apps",
  "def-advanced": "advanced",
};

/** Space defaults are drawn by the rows Settings shows in a Personal Space, so one row has one home in each kind of Space. */
function spaceDefaults(rt: ShellRuntime, id: string, flush = false): ReactElement | null {
  const page = DEFAULTS[id];
  return page ? (
    <SettingsDataProvider value={settingsData(rt)}>
      <SpaceDefaults page={page} flush={flush} />
    </SettingsDataProvider>
  ) : null;
}

export default function ConsolePlace(): ReactElement {
  const rt = useOptionalShellRuntime();
  const alone = useConsoleAlone();
  const { target } = usePlaceHash();
  const [allowed, setAllowed] = useState<ReadonlySet<string> | null>(null);
  const [failed, setFailed] = useState(false);
  const [refused, setRefused] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [skin, setSkin] = useState("system");
  useEffect(() => {
    if (!rt || rt.space.kind === "personal") return;
    let live = true;
    void rt.call("console.nav", {}).then(
      (out) => {
        if (live) {
          setAllowed(consolePagesFromNav(out as Parameters<typeof consolePagesFromNav>[0]));
          setFailed(false);
          setRefused(false);
        }
      },
      (e: unknown) => {
        if (live) {
          setAllowed(null);
          setRefused(String((e as { code?: unknown } | null)?.code ?? "").startsWith("permission."));
          setFailed(true);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [rt, attempt, target.screen]);
  const theme = useMemo(() => {
    const doc = (globalThis as { document?: Document }).document;
    if (!rt || !doc) return null;
    const root = doc.documentElement;
    let storage: Storage | null = null;
    try {
      storage = globalThis.localStorage ?? null;
    } catch {
      /* blocked storage keeps the theme in this window */
    }
    return createThemeController({
      personId: rt.me.id,
      spaceId: rt.space.id,
      spaceSkin: { [rt.space.id]: root.getAttribute("data-skin") ?? "system" },
      prefersDark: globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false,
      storage,
      root: {
        setAttribute: (key, value) => root.setAttribute(key, value),
        setProperty: (key, value) => root.style.setProperty(key, value),
        removeProperty: (key) => root.style.removeProperty(key),
      },
    });
  }, [rt]);
  const data = useMemo<ConsoleData | null>(
    () =>
      rt && allowed
        ? consoleData(rt, allowed, (id, args) => {
            const page = pageById(id);
            if (page) rt.open({ screen: page.screen, args: { ...args, page: id } });
          })
        : null,
    [rt, allowed],
  );
  // no door leads here from a Personal Space and the shell sends a stale address Home; if this page is ever shown it follows the theme and has a way back
  if (rt?.space.kind === "personal")
    return (
      <OutsideShell rt={rt ?? null} testID="console-needs-team">
        <States kind="empty" title="Needs a Team Space" icon="search" />
      </OutsideShell>
    );
  // the way back is the state's own button, in the middle under the words (K5, 13 Nov 2026: it hung at the bottom edge of the window)
  if (failed && refused)
    return (
      <OutsideShell rt={rt ?? null} testID="console-refused" noBack>
        <States
          kind="empty"
          title="Console is for admins and owners"
          icon="search"
          {...(rt && !onConsoleHost()
            ? { action: { label: "Back to Vyre", onPress: () => rt.open({ screen: "home.today-starred-ask" }) } }
            : {})}
        />
      </OutsideShell>
    );
  if (failed)
    return (
      <OutsideShell rt={rt ?? null}>
        <States
          kind="error"
          message="Couldn’t open the Console"
          cause="You may not have console access, or the server is unavailable."
          retryable
          onRetry={() => setAttempt((n) => n + 1)}
        />
      </OutsideShell>
    );
  if (!rt || !data)
    return (
      <OutsideShell rt={rt ?? null}>
        <Quiet />
      </OutsideShell>
    );
  // console.page opens any page by name, machines~<id> with a machine selected; any other screen opens the page that draws it
  const routed = target.screen === "console.page" ? parseConsolePage(target.args.page) : null;
  const requestedPage = routed
    ? pageById(routed.page)
      ? routed.page
      : null
    : target.args.page && pageById(target.args.page)?.screen === target.screen
      ? target.args.page
      : null;
  const page = requestedPage ?? pageOfScreen(target.screen ?? "")?.id ?? "overview";
  const pageArgs = { ...target.args, ...(routed?.args ?? {}) };
  return (
    <ConsoleDataProvider value={data}>
      <ConsoleShell
        initialPage={page}
        embedded={!alone}
        {...(onConsoleHost() ? { noApp: true } : {})}
        skin={skin}
        onSkin={(id) => {
          theme?.setSkin(id);
          setSkin(id);
        }}
        assistant={<Assistant rt={rt} page={target.screen ?? "console.overview"} />}
        renderPage={(id, state) =>
          spaceDefaults(rt, id, state["extra"] === true) ?? consolePageFor(id, { ...pageArgs, ...stringState(state) })
        }
      />
    </ConsoleDataProvider>
  );
}

/** The states of the Console that are not the Console itself keep the theme and a way back to the app. */
function OutsideShell({
  rt,
  testID,
  noBack = false,
  children,
}: {
  rt: ShellRuntime | null;
  testID?: string;
  noBack?: boolean;
  children: ReactElement;
}): ReactElement {
  return (
    <View
      {...(testID ? { testID } : {})}
      style={{
        flex: 1,
        backgroundColor: "var(--win)" as string,
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
      }}
    >
      {children}
      {rt && !onConsoleHost() && !noBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to Vyre"
          testID="console-back-home"
          onPress={() => rt.open({ screen: "home.today-starred-ask" })}
          style={{
            paddingHorizontal: 14,
            paddingVertical: 8,
            borderRadius: 8,
            backgroundColor: "var(--raised)" as string,
          }}
        >
          <Text style={{ color: "var(--ink)" as string, fontSize: 13 }}>Back to Vyre</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * What a page was opened with from another page (openPage("people", { invite: "1" })), as the string arguments a page reads from a link. Only the arguments a page takes this way
 * are carried: a page's own state (the role that was open, a filter) must not outlive the link that names where the person is now, or a link to the list would open the last row.
 */
export function stringState(state: Record<string, unknown>): Record<string, string> {
  return state["invite"] === "1" ? { invite: "1" } : {};
}
