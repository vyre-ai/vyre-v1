import { createInternetHost, type InternetHost } from "./internet-host.ts";
import { forumAsk } from "./forum-ask.ts";
import { bindOthers } from "../../../lib/others-here.ts";
import { carriedYeses } from "../gateway/carried-yes.ts";
import { cosMorning } from "../seams/cos-morning.ts";
import { NoHostCall } from "../../../lib/host-call.ts";
import { lentFolder } from "../../../lib/lent-folder.ts";
import { namedKeys } from "../../../lib/named-keys.ts";
import type { WiderPost } from "./forum-ask.ts";
import { peekReads, readPlace, shutTo } from "../seams/answer-reads.ts";
import { ownChat } from "../seams/own-chat.ts";
import { strangersElsewhere } from "../gateway/chat-words.ts";
import { insidePass } from "./pass-context.ts";
import { outsideChats } from "../../../lib/text-from.ts";
import { alsoShown, foldersOver, closedBut, pagesShowing, showsOutside } from "../../../lib/page-files.ts";
import { keysGiven, oldAgentKeyEvents } from "./agent-keys.ts";
import { fillMakers, makerReader } from "./makers.ts";
import { sitesAsHost } from "../seams/sites-as-host.ts";
import { WORK_WITHOUT_ASKING, chainMode, levelChain } from "../../../lib/chat-mode.ts";
import type { ModeRow } from "../../../lib/chat-mode.ts";
import { keyHostLine } from "../../../lib/words/failure.ts";
import { truncateWal, truncateWalAsync } from "../../../lib/wal.ts";
import { turns } from "../../../lib/yield-loop.ts";
import { wipeFreePages } from "../../../lib/wipe-free.ts";
import { bootBegin, bootMark } from "./boot-timing.ts";
import { startCheckpointer } from "./checkpointer.ts";
import { UNIT_MS, loopTurn, loopYield } from "../../../lib/loop-budget.ts";
import { protectionHolds } from "../../../lib/key-target.ts";
import { allowsLocal, clearLocalServices, setLocalServices } from "../../../lib/local-services.ts";
import type { LocalService } from "../../../lib/local-services.ts";
import type { SiteFacts } from "../../../lib/key-target.ts";
import { workspaceInTurn } from "./workspace-turns.ts";
import { chatOf } from "./chat-of.ts";
import { activeCodeBuiltins } from "../../../lib/builtin-connectors.ts";
import { channelMoveOut, threadHome, threadMoveInto, underChannelOf } from "../gateway/resources.ts";
import { postingGrants } from "../gateway/automation-posts.ts";
import { aloneHome } from "../gateway/task-alone.ts";
import { agentsBefore, taskMove, taskPlacesOf, tasksAndChats } from "../gateway/task-home.ts";
import { opensPrivate } from "../gateway/task-opens.ts";
import { withPages } from "../gateway/words-land.ts";
import { privateAutomationRows } from "./private-automations.ts";
import { handOnLeftAutomations } from "./left-automations.ts";
import { settleRegistration } from "../gateway/settle.ts";
import { onlyMeRecord, ownsSubject } from "./own-subject.ts";
import { automationOwnerOf, savedAutomation } from "./saved-automation.ts";
import { goalAt, goalHeld, goalOpeners, landsOn, readersHook } from "./lands-on.ts";
import { mayMean } from "../../../lib/person-handle.ts";
import { isExportItself, waitForQuiet } from "./export-quiet.ts";
import { createChoiceSource } from "./forms-choices.ts";
import { syncEndpointOrigin } from "./sync-endpoint.ts";
import { collectSpaceExport, SpaceExportError } from "../seams/space-export.ts";
import { createOwnerArchives } from "./owner-archives.ts";
// vyred (ARCH 1.2): the one binary. `startDaemon` boots a host in one or both roles.
//   space   events.db (kernel, single writer) -> access snapshot -> module loader (modules.json + registry) -> invoke pipeline -> gateway and live socket on one HTTP server,
//           modules.db for every module's tables, the log sink, the supervisor and scheduler, host probes and the two command queues the Console writes.
//   device  the person's computer: supervisor, scheduler, the disk and clock probes, and the local HTTP face (/healthz) the desktop shell and the CLI reach. Local turns, the vault filler and
//           the Chrome bridge register as supervised services (`options.services`) when their lanes land.
// Nothing here knows a module's internals: module code only ever sees the ctx the loader builds.
import fs from "node:fs";
import { formUploadAllowed } from "./forms-authority.ts";
import { createOwnedExports } from "./owned-exports.ts";
import { createUnsubscribeRoute } from "../routes/unsubscribe.ts";
import type http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authorize, mayShareWithEveryone, sharedThrough } from "../../../kernel/src/authorize/index.ts";
import type { AccessSnapshot, ResourceRow } from "../../../kernel/src/authorize/index.ts";
import { LogClient } from "../../../kernel/src/log/index.ts";
import type { NewEvent } from "../../../kernel/src/log/index.ts";
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import { registry } from "../../../generated/registry.ts";
import { routes } from "../../../generated/routes.ts";
import { validateEvent, validateInput } from "../../../generated/validators.ts";
import { onUndeclared, withoutUndeclared } from "./declared-input.ts";
import type { EventEnvelope } from "../../../packages/contracts/src/envelope.ts";
import type { CapabilityDef } from "../../../packages/contracts/src/types.ts";
import { createCtxSeal } from "../ctx/seal.ts";
import { createReportsHost } from "../seams/reports.ts";
import { ScheduleQueue } from "../ctx/schedule.ts";
import type { ScheduledCall } from "../ctx/schedule.ts";
import { createBlobStore } from "../ctx/blobs.ts";
import { createSpacePorts } from "../seams/space-ports.ts";
import { createNotifyMailer } from "../seams/notify-mail.ts";
import type { NoticeEmail } from "../seams/notify-mail.ts";
import { rawDbOf, scopedDb } from "../ctx/db.ts";
import { createBlobRoute } from "../routes/blobs.ts";
import { createPortalLinkRoute } from "../routes/portal-link.ts";
import { createPortalFileRoute } from "../routes/portal-file.ts";
import type { OpenedFile } from "../routes/portal-file.ts";
import { createShareRoute } from "../routes/share.ts";
import type { SharedView } from "../routes/share.ts";
import { createFormsPageRoute } from "../routes/forms-page.ts";
import { createTvRoute } from "../routes/tv.ts";
import { tvService } from "../../../lib/tv-service.ts";
import { createPublicPathRoute } from "../routes/public-path.ts";
import { createSignRoute } from "../routes/sign-route.ts";
import { signAsset, signShell } from "../routes/sign-page.ts";
import type { PublicPathDeps, ServedSite } from "../routes/public-path.ts";
import { createDomainEdge, createSitesHost, dnsPointsAt, mimeOf } from "../seams/sites-host.ts";
import {
  agentCaller,
  agentSubnetsOf,
  clientOnNetwork,
  createSiteHostRoute,
  createSiteSigninPage,
} from "../routes/site-host.ts";
import { createArtifactHostRoute, HOST_CHECK_PATH } from "../routes/artifact-host.ts";
import { createServiceHostRoute } from "../routes/service-host.ts";
import type { SiteHostDeps } from "../routes/site-host.ts";
import { CaddyAdmin, CaddyError, CaddyRouter, ingressHostOf, startAccessSink } from "../caddy/index.ts";
import type { AccessSink } from "../caddy/index.ts";
import { blobAllow } from "../routes/blobs.ts";
import type { PublicFormView } from "../routes/forms-page.ts";
import { deferredCaps, deferredModules } from "../routes/deferred.ts";
import { hostServices, invokeRunner } from "../ctx/services.ts";
import { HTTP_WRITER_MODULES } from "./http-writers.ts";
import { createGateway, indexRoutes } from "../gateway.ts";
import { withEventIds } from "../ids.ts";
import { createEventChats } from "./event-chats.ts";
import type { GatewayDeps, RouteRec, SessionInfo } from "../gateway.ts";
import { createInvoke, createRateLimiter, fail, HostError, indexCapabilities, makeError, personalMatrix } from "../invoke.ts";
import type { AuditRow, CtxSeed, Handler, Invoke, InvokeDeps } from "../invoke.ts";
import { fileExportsImporter, fileImporter, fileSeamImporter, loadHost, readModuleList } from "../loader.ts";
import type { RegistryLike } from "../loader.ts";
import { LogSink, invokeLogs, jobRanLog } from "../logsink/index.ts";
import { dockerVersionViaRunner, nodePlatform } from "../platform/index.ts";

/** Who a question about a chat is judged as: the person an agent works for, else the caller. */
const personBehind = (who: Pick<CtxSeed, "principal" | "actingFor">): { kind: "person" | "agent" | "service"; id: string } =>
  who.actingFor === undefined
    ? (who.principal as { kind: "person" | "agent" | "service"; id: string })
    : { kind: "person", id: who.actingFor };

/** The chat capabilities that end a membership: their access.unshare of a chat: grant runs as the host (see the handler wrapper). */
/** The channel calls a project's role changes make on its own channel, and the read that tells whether it is gone; they run as the host (see the projects wrapper). */
const CHANNEL_FOLLOWS = new Set([
  "channels.members.add",
  "channels.members.remove",
  "channels.agents.add",
  "channels.agents.remove",
  "channels.get",
]);
/** Of those, the ones where somebody else ends it: the right to manage the channel ends with it (access.taken_out). */
const CHAT_TAKES_OUT = new Set(["threads.members.remove", "channels.members.remove"]);
const CHAT_LEAVES = new Set([
  "threads.members.remove",
  "channels.members.remove",
  "channels.leave",
  "channels.agents.remove",
  "threads.remove_agent",
  "threads.outside_agent.remove",
]);
/**
 * The chat calls that change who reads a chat, or make an agent in one: what the chat gives its readers (grants tagged chat:<thread> on the chat's own agents and their files folders) is written
 * as the host, because the person adding someone, or making the agent, may not manage the agent's folder. Access lets the host write chat: grants only on a chat's own agents and their folders
 * (modules/access/handlers/share.ts hostWritesChatGrant), and set who a folder is open to only for a folder (audience_set). The calls themselves were authorized as the caller.
 */
const CHAT_GIVES = new Set([
  "threads.agent.create",
  "threads.members.add",
  "channels.members.add",
  "channels.join",
  "channels.update",
]);
// making an agent raises only the folder's audience: its first grants to the chat's readers are the maker's own act (the agent carries no grant of the chat yet for the host to follow)
const chatHostCall = (name: string, input: unknown, leaves: boolean, cap = ""): boolean => {
  const i = (input ?? {}) as { source?: unknown; resource?: { type?: unknown } };
  if (String(i.source ?? "").startsWith("chat:"))
    return (
      name === "access.unshare" ||
      (!leaves && (name === "access.grants.list" || (name === "access.share" && cap !== "threads.agent.create")))
    );
  return !leaves && name === "access.audience_set" && (i.resource?.type === "folder" || i.resource?.type === "agent");
};
/** Files an agent made on its computer, said in the chat the work was for: one message with a file card each (four at most, the rest counted), posted as the agent for the person it works for. */

export function createMadeFilesAnnouncer(a: {
  db: { all(sql: string, ...args: unknown[]): unknown[] };
  call: (agentId: string, cap: string, input: unknown) => Promise<unknown>;
  log: (msg: string, attrs?: Record<string, unknown>) => void;
}) {
  return async (m: {
    agentId: string;
    computerId: string;
    files: Array<{ fileId: string; name: string; kind: string; size: number; version: number }>;
  }): Promise<boolean> => {
    const t = a.db.all(
      "SELECT thread_id FROM computers_timeline WHERE computer_id = ? AND thread_id IS NOT NULL ORDER BY idx DESC LIMIT 1",
      m.computerId,
    )[0] as { thread_id?: string } | undefined;
    if (!t?.thread_id) {
      a.log("made files with no chat to say it in yet", { computerId: m.computerId, count: m.files.length });
      return false;
    }
    const shown = m.files.slice(0, 4),
      more = m.files.length - shown.length;
    await a.call(m.agentId, "chat.post", {
      threadId: t.thread_id,
      body: more > 0 ? `and ${more} more in Files` : "",
      mentions: [],
      blocks: shown.map((f) => ({
        type: "file",
        v: 1,
        data: {
          fileId: f.fileId,
          name: f.name,
          kind: f.kind,
          size: f.size,
          version: f.version,
          thumb: f.kind === "image",
        },
      })),
      idempotencyKey: `made:${m.computerId}:${shown.map((f) => `${f.fileId}.${f.version}`).join(",")}`,
    });
    return true;
  };
}

/** An agent's own reports on its own task: what an outside-started Automation Run may do in Ask first without a card (ownTaskReport). */
const OWN_TASK_REPORTS: ReadonlySet<string> = new Set([
  "tasks.submit",
  "tasks.ask",
  "tasks.block",
  "tasks.working_notes.set",
  "chat.post",
]);

export function createAgentHomeCaller(a: {
  db: { all(sql: string, ...args: unknown[]): unknown[] };
  spaceId: string;
  invoke: Invoke;
}) {
  return async (agentId: string, cap: string, input: unknown): Promise<unknown> => {
    const owner = a.db.all("SELECT ownerId FROM agents_agent WHERE id = ? AND deletedAt IS NULL", agentId)[0] as
      | { ownerId?: string }
      | undefined;
    if (!owner?.ownerId) throw new Error("agent has no active owner");
    const r = await a.invoke(cap, input, {
      space: a.spaceId,
      principal: { kind: "agent", id: agentId },
      actingFor: owner.ownerId,
      origin: "computers",
    });
    if (r.status !== "ok") throw new Error(`${cap} was held for approval`);
    return r.output;
  };
}
import type { FetchLike } from "../ctx/http.ts";
import type { Platform } from "../platform/index.ts";
import * as probes from "../platform/probes.ts";
import type { FetchFn, ProbeName, ProbeResult } from "../platform/probes.ts";
import { Scheduler } from "../scheduler/index.ts";
import { endOfDeadJob } from "./dead-jobs.ts";
import { endRefusedRun } from "./hand-in-refused.ts";
import { loopLag } from "../scheduler/looplag.ts";
import { Supervisor } from "../supervisor/index.ts";
import type { RunningUnit, ServiceSpec, UnitExit } from "../supervisor/index.ts";
import { createReadAs } from "./read-as.ts";
import { taskShared } from "../gateway/task-shared.ts";
import { insideOf, textsOf } from "../gateway/handed-on.ts";
import { noteFileWrite, readsOfFiles } from "../seams/file-reads.ts";
import { factsOrAll, handedShut } from "../gateway/handed-shut.ts";
import type { HandedFact } from "../gateway/handed-shut.ts";
import type { TaskAlong, TaskShared } from "../gateway/task-shared.ts";
import {
  moduleStands,
  pinnedDeploy,
  moduleOutward,
  moduleWhens,
  ownAddress,
  payloadHash,
} from "./gate-hook.ts";
import { goalMay } from "./goal-gives.ts";
import { newChangers, newReaders, pagesWiden } from "./save-widens.ts";
import { createMoveLook } from "./move-look.ts";
import { createRecordFileLock, namesOf } from "./record-file-lock.ts";
import { redactedChange } from "./redacted-change.ts";
import { besidesItself } from "../../../lib/answer-closed.ts";
import type { MoveReach } from "./save-widens.ts";
import { pinnedMeeting } from "./meeting-pin.ts";
import { SIGN_IN_FOLDER } from "../../../lib/company-keys.ts";
import { bindPayloadHash } from "../../../lib/payload-hasher.ts";
import { withGateNesting } from "./gate-nesting.ts";
import { FILL_PATH, createComputersFillHost, createFillRoute } from "../seams/computers.ts";
import { homeCallAllowed, homeScopeOf } from "./home-confine.ts";
import { createComputersHost } from "../seams/computers-host.ts";
import { releaseImage } from "../seams/release-images.ts";
import { createTerminalHostSeam } from "../seams/terminal-host.ts";
import { deviceShellFor } from "./device-shell-option.ts";
import { terminalLinks } from "./terminal-links.ts";
import { personVaultMay } from "./vault-person-may.ts";
import { agentPersonIn } from "../seams/agent-beside.ts";
import { chatLabel } from "../seams/chat-label.ts";
import { createEngineSessionHost } from "../seams/engine-session.ts";
import { createStepBudgetPort, withBudgetDoor } from "./step-budget-port.ts";
import { gateTeamAgents } from "../seams/team-vault.ts";
import { createTextSource } from "../seams/text-source.ts";
import { isOutsideTrigger } from "../../../lib/automation-content.ts";
import type { LookupSource, TeamItem } from "../seams/team-vault.ts";
import { findDockerSocket } from "../seams/docker-socket.ts";
import { READER_LOSS, createEngineHost } from "../seams/engine.ts";
import { createEmailAskDriver, createFormAskDriver } from "../seams/email-ask.ts";
import { createEventsHost } from "../seams/events-ports.ts";
import { createModelHistory } from "../seams/model-history.ts";
import {
  applyPendingRestore,
  clearRestoredTombstones,
  createBackupHost,
  oweRewrite,
  readRestoredTombstones,
  rewriteDatabases,
  rewriteIsDone,
  rewriteIsOwed,
  scrubRestoredDatabases,
} from "../seams/backup.ts";
import { createModelFiles } from "../seams/memory-meaning.ts";
import { createKitsHost } from "../seams/kits.ts";
import { createTelemetryRecorder } from "../seams/telemetry.ts";
import { connectorReadSender } from "../seams/connector-read.ts";
import { createRelayHooksCheck } from "../seams/relay-hooks.ts";
import {
  adoptPersonBindings,
  handleOfItem,
  keyHostListed,
  resolveKeyRef,
  syncSpecHostAllowed,
} from "../seams/key-ref.ts";
import type { KeyHostCheck } from "../seams/connectors.ts";
import { documentPin } from "../seams/document-pin.ts";
import type { DocumentFetch } from "../seams/document-pin.ts";
import { createConnectorsHost } from "../seams/connectors.ts";
import { createProviderSignin } from "../seams/provider-signin.ts";
import { claudeCliDep } from "../seams/claude-cli-wiring.ts";
import type { SigninProvider } from "../seams/provider-signin.ts";
import { localSigninsPresent, readLocalSignin } from "../seams/local-signin.ts";
import { createSigninRefresh } from "../seams/signin-refresh.ts";
import { createSigninRenew } from "../seams/signin-renew.ts";
import { withoutRenewingKey } from "../seams/signin-shapes.ts";
import { createLeftSignins } from "../seams/signin-left.ts";
import type { ConnectorNetwork } from "../seams/connectors.ts";
import { beginRecorder, createAuditRecorder } from "../seams/audit.ts";
import { INVITE_TRIES, inviteKeyOf, loadRelayKeys, startRelayBox } from "../seams/relay.ts";
import { createPeerService, joinWithCode } from "../peers/service.ts";
import type { PeerService } from "../peers/service.ts";
import type { CreateCells, PeerAccessEvent, PeerAccessPort } from "../peers/sync.ts";
import { PEER_ACCESS, accessCheck, sameContent } from "../peers/sync.ts";
import { applyPeerJoin } from "../peers/join.ts";
import { createAppFilesRoute, defaultAppDir } from "../routes/app-files.ts";
import { createRelayWorkerRoute } from "../routes/relay-worker.ts";
import type { RelayBox } from "../seams/relay.ts";
import { createSyncLiveBridge, createSyncSeam } from "../seams/sync.ts";
import { createVaultExportRoute } from "../routes/vault-export.ts";
import { createWebhookRoute } from "../routes/webhooks.ts";
import { createComputeRoute } from "../routes/compute.ts";
import { createComputeStream } from "../routes/compute-stream.ts";
import { createBrowserStream } from "../routes/browser-stream.ts";
import { createTerminalStream } from "../routes/terminal-stream.ts";
import type { TerminalStreamDeps } from "../routes/terminal-stream.ts";
import { createReporter } from "../machines/reporter.ts";
import { createSampler, realDeps } from "../machines/sample.ts";
import type { SampleDeps } from "../machines/sample.ts";
import { machineProbe, writeMachineProbe } from "../machines/probe.ts";
import type { Report } from "../machines/report.ts";
import { isFix, runFix } from "./machine-fix.ts";
import { relayVersionWatch, storeInfo } from "./relay-version.ts";
import { runDoctor } from "./doctor.ts";
import { createLocalWork, createLocalWorkRoute } from "../routes/local-work.ts";
import { createChromeAgentsRoute } from "../routes/chrome-agents.ts";
import { createChromeDirectRoute } from "../routes/chrome-direct.ts";
import { bindPersonalChrome } from "../../../lib/personal-chrome.ts";
import { createBridgePort } from "../../../lib/personal-chrome-bridge.ts";
import { createSocketRoute } from "../../../lib/personal-chrome-socket.ts";
import { composePorts, createRemotePort } from "../../../lib/personal-chrome-remote.ts";
import { createTeamLinksRoute } from "../routes/team-links.ts";
import type { TeamLink } from "../routes/team-links.ts";
import type { ComputeStream } from "../routes/compute-stream.ts";
import { createRunsHost } from "../seams/runs.ts";
import type { WebhookAccept } from "../routes/webhooks.ts";
import { sha256b64 } from "../../../kernel/src/seal/index.ts";
import { createLocalKeyRoute } from "../routes/local-key.ts";
import { createMcpRoute } from "../routes/mcp.ts";
import { takeVisitor } from "../seams/visitor-proof.ts";
import { errorLine, guardRequest, guardUpgrade, installRejectionBackstop, installCrashNote } from "./safe-request.ts";
import type { OnError } from "./safe-request.ts";
import type { McpRuntime } from "../routes/mcp.ts";
import { createKeyring } from "../seams/keyring.ts";
import { machineKey } from "../seams/machine-key.ts";
import { privateKeyOf, publicKeyOf } from "../seams/person-keys.ts";
import { WRAP_POLICY, createKeyWraps } from "../seams/key-wraps.ts";
import { createCarryDoor } from "../routes/carry-door.ts";
import { createGithubSignInRoute } from "../routes/github-signin.ts";
import { createGithubConnectRoute } from "../routes/github-connect.ts";
import { ownOriginOf } from "../routes/own-origin.ts";
import { createGithubTickets } from "../seams/github-tickets.ts";
import { createSsoSignInRoute, createSsoTickets } from "../routes/sso-signin.ts";
import {
  createPeopleExtras,
  githubOAuthFromEnv,
  linkSso,
  matchProvenAddress,
  ssoProvidersIn,
} from "../seams/people.ts";
import { leadGone } from "../seams/lead-gone.ts";
import { rolePerson, seatRule, takesOver, triesAsPerson } from "../seams/project-chat-people.ts";
import type { Seat } from "../seams/project-chat-people.ts";
import { createRecoveryCommit } from "../seams/recovery.ts";
import { LEAVER_CAPS, callForLeaver } from "../seams/leaver.ts";
import type { GithubOAuth } from "../seams/people.ts";
import { createSpaceAdmin } from "../seams/spaceadmin.ts";
import { preAuthSession } from "./preauth.ts";
import { createFiller } from "../seams/filler.ts";
import { cloneTokens } from "../seams/plugins.ts";
import { createGitProxy } from "../seams/git-proxy.ts";
import type { GitProxyPort } from "../seams/git-proxy.ts";
import { createProviderProbe, createVaultService, refuseModelAddress, resolveVaultItem } from "../seams/vault.ts";
import type { PostFetch } from "../seams/events-ports.ts";
import { signedInDevice } from "./signed-in.ts";
import { createPushService, pushServiceUrl } from "../seams/push-service.ts";
import { createDocumentsHost, createPushPort, defaultFetch, wireSeams } from "../seams/index.ts";
import { createGuestStreams, createHuddlesHost } from "../seams/huddles.ts";
import type { HuddlesHostSeam } from "../seams/huddles.ts";
import { createTurnRelay } from "../seams/turn.ts";
import type { TurnOptions } from "../seams/turn.ts";
import { createGuestRoute } from "../routes/huddle-guest.ts";
import { createPortalHost } from "../seams/comms.ts";
import { createUpdatesHost } from "../seams/updates.ts";
import { createDaemonLicense } from "../license-daemon.ts";
import { isOwnComputer, onePerson } from "../license-free.ts";
import { createOwnGit } from "../seams/own-git.ts";
import { coveredFor, coveredWhenFull, coveredWithout, heldByInvites, nobodyElse, peopleInPlaces, takesPlace } from "../license-places.ts";
import { realClock } from "../../../kernel/src/clock/index.ts";
import { recordOrigin, remindUpgrade } from "../license-upgrade.ts";
import { createGuardedFetch } from "../../../lib/net-guard.ts";
import type { PushTransportDeps, SeamDeps, SeamDriver, SeamSetters, VaultPort, WiredSeams } from "../seams/index.ts";
import { createLiveHub } from "../ws.ts";
import type { LiveHub, SyncHubPort } from "../ws.ts";
import { bootstrapSpace, mintOwner } from "./bootstrap.ts";
import { nameForUnnamed } from "./space-name.ts";
import {
  createAccess,
  createAccessRun,
  createLogReader,
  hostOwned,
  hostOwnedMarks,
  isAccessEvent,
  narrowsAccess,
  spaceOwned,
  isMemberOrGuest,
  toAccessEvent,
  touchesAccess,
} from "./access.ts";
import { forgetKept } from "../../../lib/kept-results.ts";
import { ADMIN_DEVICE, createSessionResolver, issueSessionToken, sessionLive } from "./session.ts";
import {
  announcementVis,
  createResourceRegistrar,
  lateEventPlace,
  missingAgentResources,
} from "../gateway/resources.ts";
import {
  createPrincipalRegistrar,
  lowAgentUpgradeEvents,
  missingAgentHomeEvents,
  oldAgentShareEvents,
  missingAgentPrincipalEvents,
  ownPlaceChange,
} from "../gateway/principals.ts";
import type { OwnPlaceAgent } from "../gateway/principals.ts";
import { liveGrants, pendingHomeChanges } from "../gateway/agent-homes.ts";
import { letInByName, namedChanges } from "../gateway/task-named.ts";
import { aloneInOf, chatDoor, readsChatOf } from "./chat-door.ts";
import { closedBoxes, isMail, mailOpen as mailOpenIn } from "../seams/mail-closed.ts";
import type { LetsIn } from "./chat-door.ts";
import { fromStored, toNew } from "./commit.ts";
import { createOwedEvents } from "./owed-events.ts";
import { announcementSeed, announcementSpec, replayAnnouncements } from "./record-announce.ts";
import { createCheckedGateHook, createLooker, NOT_COMMANDS, readOutside } from "./check-hook.ts";
import { workBehind } from "./work-behind.ts";
import { collectHooks, createHookRunner, SYSTEM_PRINCIPAL } from "./consumers.ts";
import { automationAnswer } from "../seams/automation-answer.ts";
import type { AnswerDeps } from "../seams/automation-answer.ts";
import { madeInChat } from "../seams/made-in-chat.ts";
import { repeatSkill } from "../seams/repeat-skill.ts";
import { bindStateKinds } from "../seams/state.ts";
import { createRecordsVaultHost } from "../seams/records-vault.ts";
import { isErased } from "../../../kernel/src/events/compact.ts";
import type { HookRunner, ModuleHooks } from "./consumers.ts";
import { createSpaceStore, spaceStoreDrivers, spaceStorePath } from "./store.ts";
import { createViewAs } from "./view-as.ts";
import { createRecordAccess } from "./record-access.ts";
import { HIDE_SETTING, hidingSince } from "../../../lib/hide-said.ts";
import { createAgentGate } from "../seams/agent-read.ts";
import { createRunReads } from "../seams/run-reads.ts";
import { shownTo, touchedBy } from "../seams/run-looked.ts";
import type { FieldsRef } from "../../../packages/contracts/src/ctx.ts";
import { privateFiling } from "../seams/private-filing.ts";
import { createArchivedGuard } from "./archived-guard.ts";
import { createGoalGuard, type GoalGuard } from "./goal-guard.ts";
import { createProjectAbove } from "./project-above.ts";
import type { Sight } from "../gateway/unseen-ids.ts";
import { guestKeptOut } from "../seams/guest-sees.ts";
import { createSourceGuard } from "./connector-source-guard.ts";
import { createPageFilesGuard } from "./page-files-guard.ts";
import { unwatchedChange } from "./computer-guard.ts";
import { coreOf, createSyncEngine } from "./syncengine.ts";
import { collectProjections, createProjectionRunner } from "./projections.ts";
import type { ProjectionRunner } from "./projections.ts";
import { managedNetworkPort } from "./network-driver.ts";
import { askArtifactHost, validArtifactHost } from "./artifact-check.ts";
import {
  artifactHostOf as deriveArtifactHost,
  artifactMarkerOf,
  publicOriginOf,
  spaceBaseOf,
} from "./public-origin.ts";
import { pollCommands } from "./commands.ts";
import { createPhonePort } from "./phone.ts";
import type { NetworkPort, PhonePort } from "./commands.ts";
import { alive, clearInfo, ensureAdminToken, ensureDirs, pathsFor, readInfo, writeInfo } from "./config.ts";
import type { DaemonConfig, DaemonPaths, Role } from "./config.ts";
import { migrate } from "./hosttables.ts";
import { backupBeforeUpgrade, markCleanStop, markDataFormat, markOpening, prunePreUpgradeCopies, removeAllPreUpgradeCopies } from "./upgrade-backup.ts";
import { runUpgradeSteps } from "./upgrade-1-to-2.ts";
import { requestListener } from "./http.ts";
import { NO_TRUST, noteForwarded, parseTrust, setTrust, strayForwarders } from "./proxy-trust.ts";
import { matchAddress, reachedAt, runReachedAt } from "./own-addresses.ts";
import { desktopCors } from "./desktop-cors.ts";
import { createLiveTicketRoute, createLiveTickets } from "../routes/live-ticket.ts";
import { createChromeBridge } from "../bridge/chrome.ts";
import { createChromeApp, gatewayCall } from "../../../lib/chrome-app.ts";
import type { ChromeBridge } from "../bridge/chrome.ts";
import { coerceQuery } from "./query.ts";
import type { PropSchema } from "./query.ts";
import { openDb, readLogMeta } from "./sqlite.ts";
import { asksAccess, handedIn, keepReadsIn, onlyOpened } from "../seams/answer-kept.ts";
import type { Unseen } from "../seams/answer-kept.ts";
import { openInviteHashes } from "./invite-hashes.ts";
import { bindSpacePorts, unbindSpacePorts } from "./module-ports.ts";
import type { HostDb } from "./sqlite.ts";
import { requestTargetOk } from "../safe-url.ts";
import { ignoreTestSwitches } from "../test-mode.ts";
import { inSeat } from "../../../lib/seat.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** The repo (or install) root that holds generated/, modules/ and host/modules.json. */
/**
 * How long a stop waits for the hook pass in flight before it lets the consumer go (host/src/daemon/consumers.ts close). Above the engine closer's 10 s, so it is not the wait most likely to fire.
 * A whole stop's bounded waits add up to about 30 s (this, the engine closer's 10 s, the Runs' 5 s); what stops the daemon waits longer: compose stop_grace_period 60 s
 * (images/vyred/compose.server.yml, compose.device.yml), systemd TimeoutStopSec 150 s for `vyre-server stop` (scripts/install/linux/units/vyre-server.service), the desktop app's update 60 s
 * before it kills (apps/desktop/src-tauri/src/updater.rs STOP_WAIT).
 */
export const HOOKS_STOP_MS = 15_000;
/** How long a stop waits for the steps of Runs that are in progress. */
const RUNS_STOP_MS = 5_000;
export const CODE_ROOT = path.resolve(HERE, "../../..");
/** the subject each event type names (a resource type and a pointer to its id in the payload), for the event log's read rule: an event about a thing is read only by someone who may view the thing */
const eventSubjects: ReadonlyMap<string, { type: string; id: string }> = new Map(
  (registry as unknown as { events: Array<{ name: string; subject?: { type: string; id: string } }> }).events.flatMap(
    (e) => (e.subject ? [[e.name, e.subject] as const] : []),
  ),
);
/** What a device compares its registry with at hello (sync): the hash of registry.json, which the generated module no longer exports (ci: no global hash). */
const registryHash = sha256Hex(fs.readFileSync(new URL("../../../generated/registry.json", import.meta.url)));
const ZERO_TRACE = "0".repeat(32);
/** How long a module's answer to "may this person read this chat or agent" is kept for the event log's read rule. */
const EVENT_VIEW_TTL_MS = 10_000;
const eventViewVerdicts = new Map<string, { at: number; ok: boolean }>();
const RING = 5000;
/** A probe whose state and detail are unchanged is written again after this long (health calls a scheduler report older than 90 s stale). */
const PROBE_REFRESH_MS = 60_000;

const repairPayload = (payload: unknown): unknown => {
  if (!(payload instanceof Uint8Array)) return payload;
  try {
    return JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return undefined;
  }
};
const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_key, item) =>
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );
export const repairEventMatches = (
  stored: {
    id: string;
    type: string;
    sv: number;
    trace_id: string;
    span_id?: string;
    actor: string;
    vis: string;
    entity?: string;
    entity_id?: string;
    on_behalf?: string;
    device?: string;
    run_id?: string;
    cause?: string;
    origin?: string;
    depth: number;
    fields?: readonly string[];
    label: number;
    enc: number;
    key_id?: string;
    nonce?: string;
    payload: unknown;
  },
  intended: {
    id?: string;
    type: string;
    sv: number;
    trace_id: string;
    span_id?: string;
    actor: string;
    vis: string;
    entity?: string;
    entity_id?: string;
    on_behalf?: string;
    device?: string;
    run_id?: string;
    cause?: string;
    origin?: string;
    depth?: number;
    fields?: readonly string[];
    label?: number;
    enc?: number;
    key_id?: string;
    nonce?: string;
    payload: unknown;
  },
): boolean =>
  stored.id === intended.id &&
  stored.type === intended.type &&
  stored.sv === intended.sv &&
  stored.trace_id === intended.trace_id &&
  stored.span_id === intended.span_id &&
  stored.actor === intended.actor &&
  stored.vis === intended.vis &&
  stored.entity === intended.entity &&
  stored.entity_id === intended.entity_id &&
  stored.on_behalf === intended.on_behalf &&
  stored.device === intended.device &&
  stored.run_id === intended.run_id &&
  stored.cause === intended.cause &&
  stored.origin === intended.origin &&
  stored.depth === (intended.depth ?? 0) &&
  stableJson(stored.fields) === stableJson(intended.fields) &&
  stored.label === (intended.label ?? 0) &&
  stored.enc === (intended.enc ?? 0) &&
  stored.key_id === intended.key_id &&
  stored.nonce === intended.nonce &&
  stableJson(repairPayload(stored.payload)) === stableJson(intended.payload);

const refusingVault: VaultPort = {
  secret: () => Promise.reject(new Error("The Vault is not live on this server.")),
  signRs256: () => Promise.reject(new Error("The Vault is not live on this server.")),
};
const noSigninSecret: NonNullable<VaultPort["signinSecret"]> = () =>
  Promise.reject(new Error("The Vault is not live on this server."));

/** The seal key lives beside the event log, readable by this user only; it is created at the first start and never printed or logged. */
/** identity.whoami also lists the capabilities this server defers (ruling 60): the one bootstrap a signed-in client already makes, so the app can hide a deferred place. */
function whoamiWithDeferred(cap: string, h: Handler | undefined): Handler | undefined {
  if (!h || cap !== "identity.whoami") return h;
  return (async (ctx, input) => ({
    ...((await h(ctx, input)) as object),
    deferred: deferredCaps(),
    deferredModules: deferredModules(registry.capabilities),
  })) as Handler;
}

function sealKeyFile(file: string): string {
  try {
    const t = fs.readFileSync(file, "utf8").trim();
    if (t.length >= 32) return t;
  } catch {
    /* first start */
  }
  const t = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  fs.writeFileSync(file, `${t}\n`, { mode: 0o600 });
  return t;
}

export interface DaemonOptions {
  /** Tests: where the git proxy forwards to instead of github.com (host/src/seams/git-proxy.ts). */
  gitUpstream?: string;
  /** Tests: the home folder whose git is asked for its GitHub sign-in, and GitHub's API (host/src/seams/own-git.ts). */
  gitOwn?: { home: string; api: string };
  /** Tests: how long a push waits for the person's OK; ten minutes when absent. */
  gitParkMs?: number;
  /** Lets the process entry resolve after an authenticated HTTP shutdown as well as a signal. */
  onStopped?: () => void;
  /** Tests: how often the computers of a Personal Space sync (host/src/peers/sync.ts); 5 s when absent. */
  peerRoundMs?: number;
  /** Tests: how long the scheduled-work lease lasts (host/src/peers/runner.ts); 90 s when absent. */
  peerLeaseMs?: number;
  /** GitHub sign-in (default: VYRE_GH_OAUTH_CLIENT_ID and VYRE_GH_OAUTH_CLIENT_SECRET from the environment; null: not set up) */
  githubOAuth?: GithubOAuth | null;
  /** where the GitHub app an admin saves in the app talks to (default: github.com; only a test points these at a stand-in) */
  githubEndpoints?: Pick<GithubOAuth, "authorizeUrl" | "tokenUrl" | "userUrl" | "fetch">;
  config: DaemonConfig;
  /** The app's web export the gateway serves at its own address (default: VYRE_APP_DIR, else apps/app/dist when it was exported; null: none) */
  appDir?: string | null;
  codeRoot?: string;
  platform?: Platform;
  fetch?: FetchFn;
  network?: NetworkPort;
  /** replace a probe (P-L7b_04 supplies the recorded-output disk check) */
  probes?: { diskEncrypted?: () => Promise<ProbeResult>; indexLag?: () => number | null };
  /** The Personal Space gate (the sync module's createPersonalHost(...).gate) asked first for every capability; omitted on a Team Space. */
  personal?: InvokeDeps["personal"];
  /** For tests: the build, the way to Vyre, and the environment the license reads (host/src/license-daemon.ts). */
  license?: Partial<Pick<import("../license-daemon.ts").DaemonLicenseDeps, "build" | "send" | "env" | "fetch">>;
  /** more supervised services: Caddy, the vault filler, the Chrome bridge, local turns */
  services?: ServiceSpec[];
  /** capabilities, routes, handlers and event names beyond the generated registry (tests register example.echo; later lanes register host-only calls) */
  extra?: { caps?: CapabilityDef[]; routes?: RouteRec[]; handlers?: Record<string, Handler>; events?: string[] };
  /** the network under ctx.http (each module still reaches only its connector's domains); tests answer provider calls with it. Omitted: the global fetch. */
  http?: FetchLike;
  /** Replace only DNS/pinned transport in connector fixtures; policy checks remain active. */
  connectorNetwork?: ConnectorNetwork;
  /** A test's stand-in for the public internet of automation steps (an HTTP request step, a document fetch). Absent: the real network, pinned (seams/document-pin.ts). */
  documentNetwork?: DocumentFetch;
  /** A test's stand-in for the providers an AI key is checked against (providers.test, the Space AI key). Absent: the real network. */
  providerFetch?: typeof fetch;
  /** The Vault, as the connector seams use it. Without one the seams that need a secret refuse, which is right until the Vault module is live. */
  vault?: VaultPort;
  /** The Space ports the Google, Microsoft and IMAP seams read, and (for tests) setters that replace the ones the modules export as `hostSeams`. Omitted ports refuse. */
  /** The Space's own TURN relay for huddles (host/src/seams/turn.ts). Default: on the port VYRE_TURN_PORT or 3478, at the host name the Space is reached at; tests give an address and port 0. */
  turn?: TurnOptions;
  seams?: {
    setters?: SeamSetters;
    /** more drivers by setter name (a module's own `configureX`), added to the built-in and daemon ones */
    drivers?: Record<string, SeamDriver>;
    /** the APNs/FCM transport behind the notifications push port; omitted: pushes are recorded as not pushed */
    push?: PushTransportDeps;
    /** the domains a signed webhook may reach; omitted: none */
    webhookAllow?: () => readonly string[];
    /** Tests: the WebSocket class the relay links use (default: the platform's). */
    relayWebSocket?: typeof WebSocket;
    postFetch?: PostFetch;
    /** where a vault value may be filled, by kind (git_credential, container_env, env...): each receives the value for one call and must not keep or log it */
    vaultSinks?: Record<
      string,
      (f: { value: string; ref: string; handle: string; field: string; itemId: string }) => Promise<void> | void
    >;
  } & Partial<Omit<SeamDeps, "vault" | "drivers" | "owners">>;
  /** Tests: the fetch Report a problem reaches reports.vyre.run with (default: the platform's). */
  reportsFetch?: FetchLike;
  /** Tests: extra environment for every git command the git module runs (GIT_CONFIG_COUNT entries that point a remote address at a local repository). */
  gitEnv?: Record<string, string>;
  /** The address an agent computer reaches this daemon at (its container is not on localhost). Default http://host.docker.internal:<port>. */
  computersBaseUrl?: string;
  /** How often an agent computer mirrors its home with Files while it runs (tests set it long and trigger passes by waking and sleeping). Default 1 s. */
  computersHomeIntervalMs?: number;
  /** How long an agent workspace is idle before it sleeps, in ms (default 10 minutes); tests shorten it. */
  workspaceIdleMs?: number;
  /** A test of workspaces on a server that joined: this Space has no container runtime of its own, whatever the machine has. */
  workspaceRuntimeOff?: boolean;
  /** A test of agent computers: what the host says it can hold (memory, CPUs, disk) instead of the machine's own figures, so room does not depend on what else runs on the runner. */
  computersCapacity?: { totalMb: number; freeMb: number; cpus: number; os: string; diskFreeMb?: number };
  /** The container engine socket the agent computers module talks to (default: the system one); tests point it somewhere nothing listens. */
  computersSocketPath?: string;
  /** The sites runner's socket (host/src/sites-runner; default VYRE_SITES_RUNNER) and, beside it, its token file. Vyre never holds the Docker socket itself. */
  sitesRunnerSocket?: string;
  /** How long a computer that joined has to answer a job before it is handed out again (default 45 s); tests shorten it. */
  computeLeaseMs?: number;
  /** How often a computer's live-view socket checks that its credential still stands (a test sets it low). Default 2 s. */
  computeStreamRecheckMs?: number;
  /** Tests: false leaves open live sockets to the per-frame session check alone (ws.ts `live`), so a test can prove that check without the close that ending a session also makes. Default true. */
  liveCloseOnEnd?: boolean;
  /** The host artifacts are served from, apart from the app's origin (host/src/routes/artifact-host.ts). Default: VYRE_ARTIFACT_HOST, else none. */
  artifactHost?: string;
  /** The services on this server (host and port) a site may point at. Default: the list an admin approved (lib/local-services.ts); without any, none is approved. */
  localServices?: { allows(host: string, port: number, path?: string): boolean };
  /** Tests: the relay's registry of the short names of service sites (default: the relay the Space holds a phone name at). */
  serviceSlugs?: {
    claim(slug: string): Promise<"claimed" | "taken" | "invalid" | "unavailable">;
    release(slug: string): Promise<void>;
  };
  /** Tests: decide whether a node's link counts as private (default: TLS, or a peer on this machine). */
  computeStreamSecure?: (req: import("node:http").IncomingMessage) => boolean;
  /**
   * A device-role daemon's links to the Team Spaces its person is signed in to (routes/team-links.ts, compute/device-link.ts): the launcher their engines start with, the engines it says it runs,
   * the name it shows and the socket it dials with. Default: the engine module's own launcher in this computer's sandbox, the CLI engines the sandbox can run, the host name, the platform WebSocket.
   */
  /** Shapes the machine report this daemon records or sends (tests pin the load of the machine they run on) */
  machineReport?: (r: Report) => Report;
  /** Replace the computer the machine probe reads (tests). */
  machineDeps?: SampleDeps;
  deviceLink?: {
    launcher?: import("../compute/node.ts").NodeLauncher;
    engines?: readonly string[];
    name?: string;
    socket?: (url: string, headers: Record<string, string>) => import("../compute/node.ts").NodeSocket;
    retryMs?: number;
    /** Tests: the fetch that reads a relay name's info.json, and the WebSocket its channel dials the relay with (default: the platform's). */
    fetch?: typeof fetch;
    WebSocket?: typeof WebSocket;
    homes?: import("../compute/device-link.ts").OwnHomes;
    /** Tests with their own launcher: what a folder on this computer brings (the engine module's answer when there is none). */
    brings?: (input: unknown) => Promise<unknown>;
    /** Tests: how this computer runs a command a Space sends, and whether it allows it. */
    shell?: import("../compute/device-shell.ts").DeviceShell;
    /** how often the computer reports its load (tests); default 30 s */ reportMs?: number;
  };
  /** Where CLI engines run sandboxed (modules/engine/sandbox.ts SandboxPlan). Omitted: a CLI engine refuses to start. */
  engineSandbox?: unknown;
  /** Tests: swap a CLI engine's program for a command, and expose extra read-only folders in its sandbox (modules/engine runtime `cli`). */
  engineCli?: unknown;
  /** Install a CLI engine a turn needs (Claude Code, Codex, Grok) into Vyre's own engines folder when it is missing. The daemon's entry (main.ts) turns it on; a test daemon leaves it off and never downloads. */
  engineInstall?: boolean;
  /** Tests: a scripted session opener in place of the real one (the engine runtime's `openSession`), for proofs of what the engine puts in front of a model without running one. */
  engineOpenSession?: unknown;
  /** Tests and measurements: told the engine's API tool set (the real tool list, preloads and runner of a turn) when the runtime builds it, so a real driver session can be given the very context the engine would give it. */
  engineApiTools?: unknown;
  /** The fetch outside-tool (MCP) servers are reached with. Omitted: the network guard, which refuses a private address; a test that runs a server on this machine passes a guard that allows it. */
  mcpFetch?: unknown;
  /** replace the consumers and periodic jobs read from the live modules' exports (tests) */
  hooks?: ModuleHooks[];
  /** The key behind ctx.seal. Omitted: a random 32-byte key kept in <data dir>/seal.key (0600). */
  sealKey?: { key: Uint8Array | string; keyId: string };
  /** replace the default session (the local admin token) */
  session?: GatewayDeps["session"];
  /** Sync's live hub (createSyncLiveHub) for the live socket: sockets then speak the sync protocol (full hello_ok, filtered ev batches). `onHub` receives the host hub, which is the port for sync's setLiveHub (purge, purgeDevice). */
  liveSync?: { hub: SyncHubPort; onHub?(hub: LiveHub): void };
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** A scheduled job that has not settled after this long is ended as failed and retried (ctx/schedule.ts). Default 5 min; a test shortens it. */
  scheduleDeadlineMs?: number;
  /** intervals in ms; tests shorten them */
  /** How long the start waits for the consumers to catch up with the log before it reports itself started (the pass goes on in the background). Default 1 s. */
  startCatchUpMs?: number;
  intervals?: {
    machines?: number;
    machineProbe?: number;
    tick?: number;
    commands?: number;
    fast?: number;
    slow?: number;
    encryption?: number;
    hooks?: number;
    sweep?: number;
    sitesPush?: number;
    sitesOps?: number;
  };
}

export interface Daemon {
  /** Resolves when the work the start leaves running after the daemon serves has finished (today: the Personal calendars of people who have none). Tests that read the log head wait for it. */
  startupWork(): Promise<void>;
  /** Runs the one-time scrub of search entries that carry text of removed fields now (the start runs it once the daemon serves) and answers when it has finished; a finished job does nothing. */
  searchScrub(): Promise<void>;
  url: string;
  /** the one-time link the owner of a fresh Space opens to claim it (ruling 71); null once claimed or when this host did not make the Space */
  claim: { url: string; expiresAt: number } | null;
  port: number;
  token: string;
  roles: Role[];
  space: string | null;
  paths: DaemonPaths;
  supervisor: Supervisor;
  scheduler: Scheduler;
  /** modules.db, space role only */
  db: HostDb | null;
  /** ctx.schedule jobs (Gate timeouts, escalations, retry-later), space role only; the daemon ticks it every second */
  schedule: ScheduleQueue | null;
  /** which host drivers were wired at boot and which setters had none, space role only */
  seams: WiredSeams | null;
  /** the module consumers and periodic jobs, space role only */
  hooks: HookRunner | null;
  /** the module ports the daemon bound at boot (`<module>.<port>`, host/src/daemon/module-ports.ts), space role only */
  boundPorts: readonly string[];
  /** the module projections (events.webhooks_out), space role only */
  projections: ProjectionRunner | null;
  sink: LogSink;
  log: LogClient | null;
  /** run probes now (all by default), write them, and return the results */
  runProbes(names?: readonly ProbeName[]): Promise<Partial<Record<ProbeName, ProbeResult>>>;
  /** do every open restart and network command now */
  pollCommands(): Promise<number>;
  /** the slow timer's ingress check now: write the own-domain route into Caddy when it is missing (waits for one already running, the boot write included) */
  ensureIngress(): Promise<void>;
  /** The Chrome bridge behind /chrome-bridge/v1/*: agent tool calls to the extension, and the extension's requests (apps/chrome native host) */
  chromeBridge: ChromeBridge;
  /** The person's own Chrome as a place work can run, as this daemon serves it: its own extension first, then a person's computer over their device link. */
  personalChrome: import("../../../lib/personal-chrome.ts").PersonalChrome;
  /** Engine processes on computers that joined (a turn pinned to a server): start one on a node, over its live socket. */
  nodeRelay: {
    spawnProc: ComputeStream["spawnProc"];
    connected(nodeId: string): boolean;
    secure(nodeId: string): boolean;
    devices: ComputeStream["devices"];
  };
  /** A device-role daemon: the Team Spaces it links to for its person's turns (POST /local/chrome/spaces). */
  teamLinks: () => string[];
  /** The git address CLI sessions push and fetch through (git-proxy.ts); tests mint a session with it. */
  gitPort: GitProxyPort;
  /** One Personal Space on several computers (host/src/peers): null unless a Personal Space started with --peers. */
  peers: PeerService | null;
  stop(): Promise<void>;
}

/** Equal strings in time that does not depend on where they differ. */
function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const bearer = (h: string | undefined): string | null => {
  const m = /^Bearer\s+(\S+)$/i.exec(h ?? "");
  return m ? m[1]! : null;
};

const loopback = (address: string | undefined): boolean =>
  address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";

/** The events the start folds into the access snapshot, reads for agents' access and scans for owned resources. The rest of a long log (every record's created and updated) is not read at all: it is most of the log. */
const bootFoldTypes: readonly string[] = [
  "role.defined",
  "principal.created",
  "principal.role_set",
  "principal.suspended",
  "principal.reactivated",
  "member.removed",
  "group.member_added",
  "resource.created",
  "grant.created",
  "grant.revoked",
  "space.created",
  "space.ownership_transferred",
  "mailbox.privacy_changed",
  ...(registry as unknown as { events: Array<{ name: string }> }).events
    .map((e) => e.name)
    .filter((n) => n.startsWith("agent.")),
];

export async function startDaemon(o: DaemonOptions): Promise<Daemon> {
  bootBegin();
  ignoreTestSwitches();
  const cfg = o.config;
  // the hops whose forwarded headers are believed, read once; a wrong entry stops the boot with its name (proxy-trust.ts)
  // A wrong entry never takes the server down and never widens trust: the server runs with no extra trust, says so in /healthz, and the doctor names the entry.
  let proxySettingInvalid = false;
  try {
    setTrust(parseTrust(cfg.trustedProxies));
  } catch (e) {
    setTrust(NO_TRUST);
    proxySettingInvalid = true;
    process.stderr.write(
      `vyred: ${e instanceof Error ? e.message : String(e)} No proxy is trusted until it is fixed.\n`,
    );
  }
  const now = o.now ?? Date.now;
  // What holds a GitHub installation token for one use: the token is delivered once, to the git module's credential slot (a ref), and read back by the git host. It is no Vault item and is never stored.
  const gitCredentials = new Map<string, string>();
  // a GitHub token for a CLI engine's process is delivered once into this slot and read back at once by the engine (modules/engine/github-session.ts); it is never kept
  const processEnv = new Map<string, string>();
  const filler =
    o.seams?.filler ??
    createFiller(
      {
        git_credential: (ref, value) => {
          gitCredentials.set(ref, value);
        },
        git_clone: (ref, value) => {
          cloneTokens.set(ref, value);
        },
        process_env: (ref, value) => {
          processEnv.set(ref, value);
        },
      },
      now,
    );
  const githubFill = (handle: string): string | null => {
    const ref = `pe_${Math.random().toString(36).slice(2)}${now()}`;
    if (!filler.fill(handle, { kind: "process_env", ref }, now())) return null;
    const v = processEnv.get(ref) ?? null;
    processEnv.delete(ref);
    return v;
  };
  const codeRoot = o.codeRoot ?? CODE_ROOT;
  const platform = o.platform ?? nodePlatform();
  const hasSpace = cfg.roles.includes("space");
  const paths = pathsFor(cfg.dataDir);
  ensureDirs(paths);

  // before anything is touched: a server that runs here, of this release or an older one, keeps its files and its vyred.pid
  const existing = readInfo(paths);
  if (existing && existing.pid !== process.pid && alive(existing.pid))
    throw new Error(`vyred is already running for ${paths.root} (pid ${existing.pid})`);

  applyPendingRestore(paths.root); // a restore staged by backup.restore is moved into place before any database is opened
  // data an older release left is copied aside before this release opens it for the first time (upgrade-backup.ts); if the copy cannot be made the start stops, with nothing changed
  // true at the first start of this release on a folder an older one (1.x) left: the upgraded Space's 30 days (license-upgrade.ts)
  let openedByOlder = false;
  if (hasSpace) {
    const kept = backupBeforeUpgrade(paths.root, now());
    openedByOlder = kept.from === 1;
    if (kept.skipped) process.stderr.write(`vyred: an older release worked on this data, and no copy of the data could be made before this start: ${kept.why ?? ""}\n`);
    if (kept.made) process.stdout.write(`vyred: the data was copied to ${kept.dir ?? ""} before this release opened it (${kept.files} files, ${Math.ceil((kept.bytes ?? 0) / 1048576)} MB)\n`);
  }
  // a server added to a Personal Space with a one-time code (VYRE_PEER_JOIN): at its first start it copies the Space from the computer that made the code, through the relay (host/src/peers)
  if (cfg.peers && hasSpace && cfg.peerJoin) {
    await joinWithCode({
      root: paths.root,
      code: cfg.peerJoin,
      name: cfg.peerName ?? platform.hostname.replace(/\.local$/, "").slice(0, 60),
      platform: platform.os,
      now,
      log: (m, a) => process.stdout.write(`vyred: ${m} ${JSON.stringify(a ?? {})}\n`),
      ...(o.seams?.relayWebSocket ? { WebSocket: o.seams.relayWebSocket } : {}),
    });
  }
  // a computer that asked to use a Personal Space from another computer and was allowed: the copy it staged replaces the fresh Space it made on its first run (host/src/peers/join.ts)
  const joined = cfg.peers && hasSpace ? applyPeerJoin(paths.root, now) : null;

  const token = ensureAdminToken(paths);
  const sink = openLogSink(paths.logs, now, token);
  // runs last (the closers run in reverse), once the databases are closed: the log head this release leaves, so a start that finds a longer log knows an older release wrote to it (upgrade-backup.ts)
  // a start that fails half way leaves it too: it has written to the log itself, and the next try must not take that for an older release's work
  if (hasSpace) markOpening(paths.root, now());
  const closers: (() => Promise<void> | void)[] = [() => sink.close(), () => (hasSpace ? markCleanStop(paths.root, now()) : undefined)];
  // a delete for good rewrites the database files (backup.ts rewriteDatabases). One that could not, because a file was busy, is asked again every minute (erase.rewrite below) and at the next start, here before a database is opened
  let rewriteHeld = 0; // requests that delete many items: the rewrite waits for their end, and the mark on disk keeps it owed if the server stops before
  let rewriteAsked = 0;
  let rewriting: Promise<void> = Promise.resolve();
  closers.push(() => rewriting);
  const rewriteFiles = (): Promise<void> => {
    oweRewrite(paths.root);
    const mine = ++rewriteAsked;
    if (rewriteHeld > 0) return Promise.resolve();
    // one at a time, and only the last one asked takes the mark away: an earlier one has not seen what was deleted since
    rewriting = rewriting.then(async () => {
      try {
        await rewriteDatabases(paths.root);
        if (mine === rewriteAsked) rewriteIsDone(paths.root);
      } catch (e) {
        sink.log({ space: "-", level: 40, msg: "erase.rewrite_owed", place: "erase", attrs: { error: e instanceof Error ? e.message : String(e) } });
      }
    });
    return rewriting;
  };
  if (rewriteIsOwed(paths.root)) await rewriteFiles();
  // Vyre for Chrome's requests (lib/chrome-app.ts) run as the person signed in to the Vyre app on this computer, with their own session for the Space they picked (handed over by the shell,
  // teamLinks below), through that Space's gateway. Never as the owner, never with this daemon's admin token; with nobody signed in they are refused.
  let chromeApp: {
    invoke(cap: string, input: Record<string, unknown>): Promise<unknown>;
    op(op: string, input: Record<string, unknown>): Promise<unknown>;
  } | null = null;
  const chromeNotReady = (): Promise<never> =>
    Promise.reject(Object.assign(new Error("The Vyre app cannot answer that yet."), { code: "not_available" }));
  const chromeEventListeners = new Set<(e: import("../bridge/chrome.ts").AgentEvent) => void>();
  let chromePortEvents: (e: import("../bridge/chrome.ts").AgentEvent) => void = (e) => {
    for (const f of chromeEventListeners) {
      try {
        f(e);
      } catch {
        /* a listener never stops the bridge */
      }
    }
  };
  const chromeBridge = createChromeBridge({
    token,
    invoke: (cap, input) => (chromeApp ? chromeApp.invoke(cap, input) : chromeNotReady()),
    op: (op, input) => (chromeApp ? chromeApp.op(op, input) : chromeNotReady()),
    onEvent: (e) => {
      chromePortEvents(e);
      sink.log({
        space: "-",
        level: 20,
        msg: "chrome.agent_event",
        place: "chrome-bridge",
        attrs: { event: e.event, agent: typeof e["agent"] === "string" ? e["agent"] : "" },
      });
    },
  });
  closers.push(() => {
    chromeBridge.failAll();
    chromeBridge.closeStreams();
  });
  const fetchFn: FetchFn | null = o.fetch ?? (typeof fetch === "function" ? (fetch as unknown as FetchFn) : null);

  // a computer of a Personal Space on several computers is the Space its copy says, whatever id its first start was given (a server's install picks one before it joins)
  let space: string | null =
    joined?.space ??
    (cfg.peers && hasSpace ? readLogMeta(paths.events, "space") : null) ??
    cfg.space ??
    (hasSpace ? readLogMeta(paths.events, "space") : null);
  let db: HostDb | null = null;
  /** The Space's internet setting (engine.egress), for what runs outside an AI tool's own wall: agent computers and their browsers. Open only when it says public or was never set; unreadable is closed. */
  const internetOpen = (): boolean => {
    try {
      const row = db!.all("SELECT value FROM settings_value WHERE setting = ? AND scope = 'space'", "engine.egress")[0] as { value: string } | undefined;
      return row === undefined || (JSON.parse(row.value) as { mode?: unknown } | null)?.mode === "public";
    } catch {
      return false;
    }
  };
  let queue: ScheduleQueue | null = null;
  let seams: WiredSeams | null = null;
  let hooks: HookRunner | null = null;
  let closeRuns: (() => Promise<void>) | null = null;
  let boundPorts: string[] = [];
  /** False until the module seams are wired at boot. A consumer that hands work to a host half (the engine bridge) finds none before that and would skip the event, and the host moves past a skipped event. */
  let consumersReady = false;
  // large files go to the Files module in process: the slot's one-time token from files.upload_url is the only authority, and no session or bearer is involved
  const putToSlot = async (url: string, bytes: Uint8Array): Promise<void> => {
    const u = new URL(url, "http://vyred");
    const m = /^\/spaces\/([^/]+)\/blobs\/(blb_[a-f0-9]{32})$/.exec(u.pathname);
    const slot = u.searchParams.get("token");
    if (!m || !slot || decodeURIComponent(m[1] as string) !== space)
      throw new Error("that is not an upload slot of this Space");
    await hooks!.call("files.put_upload", { blobId: m[2], token: slot, base64: Buffer.from(bytes).toString("base64") });
  };
  let projections: ProjectionRunner | null = null;
  let log: LogClient | null = null;
  // the logs module's mirror of logs.db in modules.db, kept to its caps once a minute (seams/telemetry.ts)
  let capTelemetry: (() => Promise<number>) | null = null;
  /** hands on the automations of people who are gone, or of one of them; false when one could not be moved */
  let handOnLeft: ((only?: string) => Promise<boolean>) | null = null;
  /** who left by themselves while an automation of theirs could not be handed on */
  const leftBehind = new Set<string>();
  let guardExportNetworkCommands: (run: () => Promise<number>) => Promise<number> = (run) => run();
  const probeState = new Map<ProbeName, ProbeResult>();
  const recent: EventEnvelope[] = [];
  let chainBroken = false;
  let verified = { seq: 0, hash: "" };
  let hub: LiveHub | null = null;
  const liveTickets = createLiveTickets({ now });
  let knownToken: (token: string) => boolean = () => false;
  const liveTicketRoute = createLiveTicketRoute({ tickets: liveTickets, known: (t) => knownToken(t), bearer });
  let stepBudgetPort: ReturnType<typeof createStepBudgetPort> | undefined;
  let engineSeam: { forgetReaders?: () => void; typing?: (person: string, threadId: string) => void } | null = null;
  // sign-in files a CLI refreshed during a turn: the engine hands them here, the Vault module's host call takes them by ticket (seams/signin-refresh.ts); the engine's close at shutdown is waited for
  const signinRefresh = createSigninRefresh({
    call: (n, i) => (hooks ? hooks.call(n, i) : Promise.reject(new Error("The Space is not ready."))),
    log: (msg, attrs) => sink.log({ space: "-", level: 30, msg, place: "engine", ...(attrs ? { attrs } : {}) }),
  });
  // Vyre renews a Codex sign-in itself and gives the engine no renewing key (seams/signin-renew.ts)
  const signinRenew = createSigninRenew({
    fetch: o.seams?.fetch ?? defaultFetch,
    now: o.now ?? Date.now,
    save: (r) => signinRefresh.save(r),
    log: (msg, attrs) => sink.log({ space: "-", level: 30, msg, place: "engine", ...(attrs ? { attrs } : {}) }),
  });
  let engineClosing: Promise<void> | null = null;
  let hubFactory: (() => LiveHub) | null = null;
  // the sync module's live hub: it registers a lazy factory through its seam, and the socket asks for the hub only when a device connects, after every module is loaded
  const syncLive = createSyncLiveBridge((msg, attrs) =>
    sink.log({ space: "-", level: 40, msg, place: "sync", ...(attrs ? { attrs } : {}) }),
  );
  let routeIndex: ((method: string, path: string) => RouteRec | undefined) | null = null;
  let capIndex: ReturnType<typeof indexCapabilities> | null = null;
  let boundPort = cfg.port;
  let mcpRuntime: McpRuntime | null = null;
  // The Space's git address (host/src/seams/git-proxy.ts): made once the invoke pipeline is, handed to CLI engines through this port, which waits for it
  let gitProxy: ReturnType<typeof createGitProxy> | null = null;
  const gitPort: GitProxyPort = {
    mint: (a) => {
      if (!gitProxy) throw new Error("the git address is not ready");
      return gitProxy.port.mint(a);
    },
    revoke: (t) => {
      gitProxy?.port.revoke(t);
    },
    base: () => gitProxy?.port.base() ?? "",
    serve: (req, res) => gitProxy?.port.serve(req, res) ?? false,
  };
  let startMcpRuntime: ((port: number) => void) | null = null;
  let stopMcpRuntime: (() => void) | null = null;
  let claim: { url: string; expiresAt: number } | null = null;
  // Assigned once the daemon object exists. The local route acknowledges before
  // shutdown so its caller never races the HTTP response with server.close().
  // a stop asked for while the start still goes on is kept until the start is through
  let stopAsked = false;
  let requestStop: () => void = () => {
    stopAsked = true;
  };
  let peerAccess: PeerAccessPort | null = null;
  // set once the peer service exists (a Personal Space on several computers): does this computer hold the scheduled-work lease now
  let scheduledHere: () => boolean = () => true;
  let gateway: ReturnType<typeof createGateway> | null = null;
  let blobRoute: ReturnType<typeof createBlobRoute> | null = null;
  let portalLinkRoute: ReturnType<typeof createPortalLinkRoute> | null = null;
  let shareRoute: ReturnType<typeof createShareRoute> | null = null;
  let portalFileRoute: ReturnType<typeof createPortalFileRoute> | null = null;
  let formsPageRoute: ReturnType<typeof createFormsPageRoute> | null = null;
  let tvRoute: ReturnType<typeof createTvRoute> | null = null;
  // /p/sign/<token>/: a person with no account signing a document (built-in signing). Set once the pipeline is up
  let signRoute: ReturnType<typeof createSignRoute> | null = null;
  // /p/huddle/<token>/: a guest with no account in a huddle; the streams they hold open are shared with the huddles host seam, which sends them the room's frames
  const huddleStreams = createGuestStreams();
  // the relay behind it starts the first time a huddle asks for credentials, and stops with the daemon
  const turnHostOf = (): string | null => {
    if (process.env["VYRE_TURN"] === "off") return null;
    const origin = publicOrigin()?.origin ?? null;
    const base = origin ?? spaceBase();
    try {
      const h = new URL(base).hostname;
      return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" ? null : h;
    } catch {
      return null;
    }
  };
  // may someone open a chat, asked as the host itself (a huddle asks it about people other than the caller); set once the Space is up
  let mayOpenThread: ((person: string, threadId: string) => Promise<boolean>) | null = null;
  // every agent, and a line posted in a person's name, for the huddle's room; set once the Space is up
  let huddleAsks: Pick<HuddlesHostSeam, "agents" | "postAs"> | null = null;
  let relayCheck: ((huddleId: string, who: string) => Promise<boolean>) | null = null;
  let relaySecret: (() => Promise<string>) | null = null;
  const turnRelay = createTurnRelay({
    // each request a device makes to the relay asks the huddles module whether that person is still in; until the Space is ready the answer is no
    allow: (huddleId, who) => (relayCheck ? relayCheck(huddleId, who) : false),
    // the secret its credentials are made under is kept sealed in the Space, so a restart does not end a call
    secret: () => (relaySecret ? relaySecret() : Promise.reject(new Error("The Space is not ready."))),
    ...(process.env["VYRE_TURN_TCP"] === "1" ? { tcp: true } : {}),
    ...(process.env["VYRE_TURN_PORT"] ? { port: Number(process.env["VYRE_TURN_PORT"]) } : {}),
    address: turnHostOf,
    // the ports the relay's audio uses, for a firewall: VYRE_TURN_PORT_RANGE=49152-49252
    ...(/^(\d{1,5})-(\d{1,5})$/.test(process.env["VYRE_TURN_PORT_RANGE"] ?? "") ? { portRange: process.env["VYRE_TURN_PORT_RANGE"]!.split("-").map(Number) as [number, number] } : {}),
    ...(o.turn ?? {}),
  });
  closers.push(() => turnRelay.stop());
  let huddleGuestRoute: ReturnType<typeof createGuestRoute> | null = null;
  // /u/<token>: a person with no account leaving a mailing. Set once the pipeline is up; until then the route says it could not, and the person is still subscribed
  let leaveMailing: (token: string) => Promise<boolean> = () => Promise.reject(new Error("the server is starting"));
  const unsubscribeRoute = createUnsubscribeRoute({ unsubscribe: (token) => leaveMailing(token) });
  // the invites open now, newest first: a device hello under one of their keys opens an invite channel (seams/relay.ts)
  const openInvites = (): string[] => {
    // the earlier code of a replayed invite too, so the first link opens on a phone address as it does on a computer (daemon/invite-hashes.ts)
    return openInviteHashes(db, now(), INVITE_TRIES);
  };
  const phoneClaimed = (): boolean => {
    try {
      return (
        (db?.all("SELECT state FROM network_phone WHERE id = 1")[0] as { state?: string } | undefined)?.state ===
        "claimed"
      );
    } catch {
      return false;
    }
  };
  /** The pages that may frame or ask this Space's artifact and service hosts: the first public address, the extra addresses (VYRE_ALSO_ADDRESS), and the desktop app's own origins. */
  const appOriginsNow = (): string[] =>
    [
      publicOrigin()?.origin ?? "",
      ...(cfg.alsoAddresses ?? []),
      "tauri://localhost",
      "http://tauri.localhost",
      "https://tauri.localhost",
    ].filter((x, i, all) => x !== "" && all.indexOf(x) === i);
  // every public link starts here: the address this Space was given, else the phone name it holds at the relay
  const relayCarriesHooks = createRelayHooksCheck(fetchFn);
  const publicOrigin = (): { origin: string; relay: boolean } | null => {
    let claimed: { name?: string; state?: string } | undefined;
    try {
      claimed = db?.all("SELECT name, state FROM network_phone WHERE id = 1")[0] as typeof claimed;
    } catch {
      /* the table comes with the network module */
    }
    return publicOriginOf(cfg.address, claimed?.state === "claimed" ? claimed.name : null);
  };
  /** This Space's base address, always one a URL can be made from (public-origin.ts spaceBaseOf). */
  const spaceBase = (): string => {
    let claimed: { name?: string; state?: string } | undefined;
    try {
      claimed = db?.all("SELECT name, state FROM network_phone WHERE id = 1")[0] as typeof claimed;
    } catch {
      /* the table comes with the network module */
    }
    return spaceBaseOf(cfg.address, claimed?.state === "claimed" ? claimed.name : null, cfg.host, boundPort);
  };
  // sites: what the module answers and where the bytes go; set once the modules are loaded and the stream exists
  let sitesServing: Partial<PublicPathDeps> & {
    artifactSession?: (siteId: string, token: string) => Promise<ServedSite | null>;
    artifactExchange?: (code: string) => Promise<{ siteId: string; token: string; maxAgeSeconds: number } | null>;
  } = {};
  // the host artifacts are served from, apart from the app's origin (artifact-host.ts); none until one is set up (VYRE_ARTIFACT_HOST), and artifacts then open at their keyed address as before
  // explicit setting first (the option or VYRE_ARTIFACT_HOST; "off" turns it off), else derived from the Space's address: <name>-a.vyre.run for a relay name, a.<domain> for an own domain
  const artifactHostOf = (): string | null => {
    const set = o.artifactHost ?? (process.env["VYRE_ARTIFACT_HOST"] || null);
    if (set !== null) return set === "off" ? null : set;
    let claimed: { name?: string; state?: string } | undefined;
    try {
      claimed = db?.all("SELECT name, state FROM network_phone WHERE id = 1")[0] as typeof claimed;
    } catch {
      /* the table comes with the network module */
    }
    const derived = deriveArtifactHost(cfg.address, claimed?.state === "claimed" ? claimed.name : null);
    if (derived || cfg.address || claimed?.state === "claimed") return derived;
    // a Space on this computer alone: browsers send *.localhost to loopback, so a.localhost:<port> is a separate origin with the same cookie flow
    return /^(127\.0\.0\.1|localhost|\[::1\])$/.test(cfg.host) ? `a.localhost:${boundPort}` : null;
  };
  // The artifact host this server hands out is one it has found answering: a request to HOST_CHECK_PATH on that host must come back with this Space's own marker. A name that was never routed to this server
  // (13 Nov 2026: northwind-a.vyre.run fell to the relay's wildcard and answered 404) fails here, and no address is given out for it: an artifact says so plainly and Console, Health says what to add. A Space reached
  // through the relay is reached by its control link, which carries the artifact host's own paths only, so it is not asked over HTTP; its held phone name is the fact. A Space on this computer (a.localhost) needs no DNS.
  type ArtifactHostState = { host: string; ok: boolean; at: number; why: string };
  let artifactHostState: ArtifactHostState | null = null;
  let artifactHostRun: Promise<void> | null = null;
  const ARTIFACT_HOST_OK_MS = 3 * 60_000;
  const ARTIFACT_HOST_RETRY_MS = 10_000;
  const artifactMarker = (): string => artifactMarkerOf(space ?? "-").slice("vyre-artifact-host ".length);
  const checkArtifactHost = (atStart = false): Promise<void> => {
    if (artifactHostRun) return artifactHostRun;
    const run = (async (): Promise<void> => {
      const host = artifactHostOf();
      if (!host) {
        artifactHostState = null;
        return;
      }
      let ok = false;
      let why = "";
      if (/^a\.localhost(:\d+)?$/.test(host) || (publicOrigin()?.relay === true && host.endsWith("-a.vyre.run"))) {
        ok = true;
      } else {
        try {
          if (!fetchFn) throw new Error("no HTTP client");
          const r = await askArtifactHost(fetchFn, host, HOST_CHECK_PATH);
          ok = r.ok && r.body === `vyre-artifact-host ${artifactMarker()}`;
          why = ok ? "" : r.ok ? "another server answered" : `answered ${r.status}`;
        } catch (e) {
          why = (e instanceof Error ? e.message : String(e)).slice(0, 120);
        }
      }
      const changed = artifactHostState?.host !== host || artifactHostState.ok !== ok;
      // the start's check often runs before Caddy has the route or the certificate: a miss then is not held against the first person who opens a page
      artifactHostState = { host, ok, at: atStart && !ok ? 0 : now(), why };
      if (changed)
        sink.log({
          space: space ?? "-",
          level: ok ? 30 : 40,
          msg: ok ? "artifacts.host_answering" : "artifacts.host_not_answering",
          place: "sites",
          attrs: { host, ...(ok ? {} : { why }) },
        });
    })().finally(() => {
      artifactHostRun = null;
    });
    artifactHostRun = run;
    return run;
  };
  /** The artifact host to hand out: the configured one, once it has answered with this Space's marker. A failed answer is asked again after 10 seconds (at the next open or the slow timer), a good one after 3 minutes. */
  const artifactHostWorking = async (): Promise<string | null> => {
    const host = artifactHostOf();
    if (!host) return null;
    const s = artifactHostState;
    if (!(s && s.host === host && now() - s.at < (s.ok ? ARTIFACT_HOST_OK_MS : ARTIFACT_HOST_RETRY_MS)))
      await checkArtifactHost();
    return artifactHostState?.host === host && artifactHostState.ok ? host : null;
  };
  /** Console, Health: one plain line, with what to do while the artifact host does not answer. Nothing where no artifact host is set up. */
  const artifactHostFinding = async (): Promise<{
    key: string;
    state: "healthy" | "degraded";
    detail: string;
    next: string;
  } | null> => {
    const host = artifactHostOf();
    if (!host) return null;
    await artifactHostWorking();
    const s = artifactHostState;
    if (s?.host === host && s.ok)
      return {
        key: "host.artifact_host",
        state: "healthy",
        detail: `Artifact pages are served from ${host}, apart from the Space's own address.`,
        next: "No action needed.",
      };
    return {
      key: "host.artifact_host",
      state: "degraded",
      detail: `Artifact pages cannot open yet: ${host} does not reach this server. Add this DNS record: ${host} pointing at this server.`,
      next: `Add the record, then wait a minute: this server checks ${host} again by itself and the pages open there once it answers.`,
    };
  };
  let refreshDomains: () => Promise<void> = () => Promise.resolve();
  // sites Vyre deploys, at addresses of their own: set once the sites module is loaded (configureRoutes); until then no host is a site
  let siteHosts: SiteHostDeps | null = null;
  let internetHost: InternetHost | undefined;
  let siteGuard: (localAddress: string | undefined, remoteAddress: string | undefined) => boolean = () => false;
  let computerSubnetsOf: () => string[] = () => [];
  // the runner's socket and token, shared by sites and agent computers; the token is new at each runner start, so it is read again on every call
  const computersRunnerSocket = (): string | undefined =>
    o.sitesRunnerSocket ?? process.env["VYRE_SITES_RUNNER"] ?? undefined;
  const computersRunnerToken = (): string => {
    try {
      return fs
        .readFileSync(
          process.env["VYRE_SITES_RUNNER_TOKEN_FILE"] ??
            path.join(path.dirname(computersRunnerSocket() as string), "token"),
          "utf8",
        )
        .trim();
    } catch {
      return "";
    }
  };
  // the container vyred runs in (compose sets it as vyre.ingress): it joins each computer's network, so agentd can post to the Vault channel
  /** The container runtime agent workspaces use: a socket named for the Space, the runner beside a Team server's vyred, or the one the person's own computer has (Docker Desktop, Colima, OrbStack ...). Null: none, and the agent's commands go where its turn runs. */
  const workspaceRuntime = (): { socketPath: string } | { runner: { socket: string; token(): string } } | null => {
    if (o.workspaceRuntimeOff === true) return null;
    if (o.computersSocketPath !== undefined) return { socketPath: o.computersSocketPath };
    if (cfg.spaceKind !== "personal" && computersRunnerSocket())
      return { runner: { socket: computersRunnerSocket() as string, token: computersRunnerToken } };
    const found = findDockerSocket();
    return found ? { socketPath: found.path } : null;
  };
  const ingressContainer = (): string | undefined =>
    process.env["VYRE_INGRESS_CONTAINER"] ?? (fs.existsSync("/.dockerenv") ? process.env["HOSTNAME"] : undefined);
  let sitesTick: () => Promise<void> = () => Promise.resolve();
  /** site logs, CPU and memory, jobs and workers (modules/sites/ops): a short tick of its own, since a log is followed live */
  let sitesOps: () => Promise<void> = () => Promise.resolve();
  let sitesTickRunning = false;
  let sitesTickAgain = false;
  /** Run the sites tick now. One at a time: a call while one runs asks for one more run after it, however many calls came. */
  const nudgeSites = (): void => {
    if (sitesTickRunning) {
      sitesTickAgain = true;
      return;
    }
    sitesTickRunning = true;
    void (async () => {
      try {
        do {
          sitesTickAgain = false;
          await sitesTick().catch(() => undefined);
        } while (sitesTickAgain);
      } finally {
        sitesTickRunning = false;
      }
    })();
  };
  const siteHostRoute = createSiteHostRoute({
    own: (h) => siteHosts?.own(h) ?? true,
    site: (h) => siteHosts?.site(h) ?? null,
    ticket: (id, t) => siteHosts?.ticket(id, t) ?? Promise.resolve(null),
    spendLink: (id, t) => siteHosts?.spendLink(id, t) ?? Promise.resolve(null),
    may: (p, x) => siteHosts?.may(p, x) ?? false,
    checkPassword: (g, h) => siteHosts?.checkPassword(g, h) ?? Promise.resolve(false),
    newSession: (id, p) => (siteHosts ? siteHosts.newSession(id, p) : Promise.reject(new Error("not ready"))),
    address: (c) => siteHosts?.address(c) ?? Promise.resolve(null),
    origin: () => publicOrigin()?.origin ?? null,
  });
  const siteSigninPage = createSiteSigninPage();
  // the services on this server a site may point at: the list an admin approved (network.local_service_add), read at every request so a removal applies on the next one (host/src/seams/sites-host.ts).
  // A service site is dialled over plain http, so it is the http approval of that host and port that counts.
  const localServices = o.localServices ?? {
    allows: (host: string, port: number, path = "/"): boolean => allowsLocal(host, port, path, "http"),
  };
  const artifactHostRoute = createArtifactHostRoute({
    host: artifactHostOf,
    marker: artifactMarker,
    appOrigin: () => publicOrigin()?.origin ?? null,
    appOrigins: () => appOriginsNow(),
    exchange: (code) => sitesServing.artifactExchange?.(code) ?? Promise.resolve(null),
    artifact: (id, token) => sitesServing.artifactSession?.(id, token) ?? Promise.resolve(null),
    serving: {
      forms: () => null,
      origin: () => publicOrigin()?.origin ?? null,
      fetch: (t, r, sink) =>
        sitesServing.fetch ? sitesServing.fetch(t, r, sink) : Promise.resolve(sink.fail("Not available.")),
      file: (f, rel) => sitesServing.file?.(f, rel) ?? Promise.resolve(null),
    },
  });
  const serviceHostRoute = createServiceHostRoute({
    artifactHost: artifactHostOf,
    marker: artifactMarker,
    appOrigin: () => publicOrigin()?.origin ?? null,
    appOrigins: () => appOriginsNow(),
    siteIdOf: (slug) => {
      try {
        const rows = db?.all("SELECT id FROM sites_site WHERE service_slug = ? AND deleted_at IS NULL", slug) as
          | { id: string }[]
          | undefined;
        return rows?.length === 1 ? (rows[0]!.id as string) : null;
      } catch {
        return null;
      }
    },
    exchange: (code) => sitesServing.artifactExchange?.(code) ?? Promise.resolve(null),
    session: (id, token) => sitesServing.artifactSession?.(id, token) ?? Promise.resolve(null),
    fetch: (t, r, sink) =>
      sitesServing.fetch ? sitesServing.fetch(t, r, sink) : Promise.resolve(sink.fail("Not available.")),
  });
  // a value the Vault filled for a deploy (sites, kind container_env): held for one deploy, never logged, gone after ten minutes whether taken or not
  const siteSecrets = new Map<string, { value: string; at: number }>();
  const takeSiteSecret = (ref: string): string | undefined => {
    const t = Date.now();
    for (const [k, v] of siteSecrets) if (t - v.at > 600_000) siteSecrets.delete(k);
    const got = siteSecrets.get(ref);
    siteSecrets.delete(ref);
    return got?.value;
  };
  // a database address the Vault filled for mounts.database_add: taken once by the call that asked for it
  const databaseAddresses = new Map<string, string>();
  const publicPath = createPublicPathRoute({
    forms: () => formsPageRoute,
    unsubscribe: () => unsubscribeRoute,
    share: () => shareRoute,
    sign: () => signRoute,
    huddle: () => huddleGuestRoute,
    origin: () => publicOrigin()?.origin ?? null,
    site: (slug) => sitesServing.site?.(slug) ?? null,
    fetch: (t, r, sink) =>
      sitesServing.fetch ? sitesServing.fetch(t, r, sink) : Promise.resolve(sink.fail("Not available.")),
    file: (f, rel) => sitesServing.file?.(f, rel) ?? Promise.resolve(null),
  });
  // GET /exports/<id>?token= (P-L7_16): the vault module checks the token; until it is configured every pull is refused
  let pullVaultExport: (exportId: string, token: string) => string = () => {
    throw new Error("the Vault is not live on this server");
  };
  const exportRoute = createVaultExportRoute({ pull: (id, t) => pullVaultExport(id, t) });
  // POST /hooks/<connector> (P-L5_17): a provider's signed webhook; the connector module's host call `<connector>.accept_webhook` verifies the signature and records the event once
  let webhooks: {
    has(c: string): boolean;
    accept(c: string, a: WebhookAccept): Promise<unknown>;
    automation(a: {
      automationId: string;
      secret: string;
      payload: unknown;
      idempotencyKey?: string;
    }): Promise<unknown>;
  } = {
    has: () => false,
    accept: () => Promise.reject(new Error("webhooks are not ready")),
    automation: () => Promise.resolve(null),
  };
  // POST /compute/poll: a computer that joined the Space reports in with its credential; the network module's host call decides (it knows only the credential's hash)
  let computePoll: (
    credential: string,
    report: { docker?: boolean; version?: string },
  ) => Promise<{ serverId: string; owner?: string } | null> = () => Promise.resolve(null);
  let computeJobs: (nodeId: string, running: string[]) => Promise<unknown[]> = () => Promise.resolve([]);
  let computeResult: (
    nodeId: string,
    a: { jobId: string; ok: boolean; result?: unknown; error?: string },
  ) => Promise<{ status: string }> = () => Promise.resolve({ status: "unknown" });
  let computeHome: (
    nodeId: string,
    a: { token: string; computerId: string; cap: string; input: unknown },
  ) => Promise<{ ok: true; output: unknown } | null> = () => Promise.resolve(null);
  let computeStreamOpen: (
    ticket: string,
    computerId: string,
  ) => Promise<{ nodeId: string; personId: string; input: boolean } | null> = () => Promise.resolve(null);
  let computeStreamSees: (computerId: string, personId: string) => Promise<boolean> = () => Promise.resolve(false);
  let computeStreamInput: (computerId: string, personId: string) => Promise<boolean> = () => Promise.resolve(false);
  // the live view of an agent's browser in the Space browser, relayed (host/src/routes/browser-stream.ts); the computers module spends the ticket
  let browserOpen: (
    ticket: string,
    agentId: string,
  ) => Promise<{ url: string; ws: string; personId: string; input: boolean } | null> = () => Promise.resolve(null);
  let browserSees: (agentId: string, personId: string) => Promise<boolean> = () => Promise.resolve(false);
  let browserInput: (agentId: string, personId: string) => Promise<boolean> = () => Promise.resolve(false);
  const browserStream = createBrowserStream({
    open: (t, a) => browserOpen(t, a),
    maySee: (a, p) => browserSees(a, p),
    mayInput: (a, p) => browserInput(a, p),
  });
  // the live stream of a terminal's screen, relayed (host/src/routes/terminal-stream.ts); the terminal module spends the ticket and keeps one watcher per terminal (modules/terminal/watch.ts)
  let terminalOpen: TerminalStreamDeps["open"] = () => Promise.resolve(null);
  let terminalSees: TerminalStreamDeps["maySee"] = () => Promise.resolve(false);
  const terminalStream = createTerminalStream({
    open: (t, k, r, send) => terminalOpen(t, k, r, send),
    maySee: (t, p) => terminalSees(t, p),
  });
  // a person's own computer links with their signed-in session (lane l-runson); who it is comes from the same resolver as the gateway, once the Space is open
  let closeIdleSessions: (person?: string) => Promise<number> = () => Promise.resolve(0);
  let idleSessions: (person?: string) => number = () => 0;
  let machinesSync: () => void = () => undefined;
  let machinesIngest: (
    from: {
      nodeId: string;
      serverId?: string;
      owner?: string;
      device?: { deviceId: string; person: string; name?: string };
      latencyMs?: number;
    },
    report: unknown,
  ) => void = () => undefined;
  let deviceReporter: ReturnType<typeof createReporter> | undefined;
  let deviceOfToken: (
    token: string,
  ) => Promise<{ person: string; device: string; name?: string; sessionId?: string } | null> = () =>
    Promise.resolve(null);
  let streamRef: {
    devices(p?: string): { nodeId: string; person: string }[];
    ask(n: string, k: string, i: unknown, t?: number): Promise<unknown>;
  } | null = null;
  let remoteChrome: ReturnType<typeof createRemotePort>;
  const computeStream = createComputeStream({
    procsChanged: () => machinesSync(),
    chromeEvent: (link, e) => remoteChrome.onEvent({ nodeId: link.nodeId, person: link.person }, e),
    poll: (c) => computePoll(c, {}),
    device: (t) => deviceOfToken(t),
    report: (from, r) => machinesIngest(from, r),
    open: (t, c) => computeStreamOpen(t, c),
    maySee: (c, p) => computeStreamSees(c, p),
    mayInput: (c, p) => computeStreamInput(c, p),
    ...(o.computeStreamRecheckMs !== undefined ? { recheckMs: o.computeStreamRecheckMs } : {}),
    ...(o.computeStreamSecure ? { secure: o.computeStreamSecure } : {}),
  });
  streamRef = computeStream;
  // the sessions this daemon has seen end (newest kept): an ended session never comes back, so a socket that still holds one is cut off from memory, without a database read per publish
  const endedSessions = new Set<string>();
  const ENDED_KEPT = 50_000;
  /**
   * A session ended (`person` set when known: whose it was), or a person can no longer act (`everyone`: suspended, removed). Everything live that the session or person holds closes now:
   * the app's sockets (ws.ts endSessions; each also refuses any frame on its own), the person's own computer link to this Space, and the live views of computers and browsers they opened by
   * ticket. A view is not tied to one session, so ending any session of the person closes their views; they open again with a new ticket.
   */
  const endLive = (m: { sessionId?: string; person?: string }, everyone: boolean): void => {
    if (m.sessionId) {
      endedSessions.add(m.sessionId);
      if (endedSessions.size > ENDED_KEPT) endedSessions.delete(endedSessions.values().next().value!);
    }
    if (o.liveCloseOnEnd !== false)
      hub?.endSessions?.(everyone ? { person: m.person! } : { ...(m.sessionId ? { sessionId: m.sessionId } : {}) });
    computeStream.endSessions(
      everyone ? { person: m.person! } : { ...(m.sessionId ? { sessionId: m.sessionId } : {}) },
      m.person,
    );
    if (m.person) browserStream.endPerson(m.person);
    if (m.person) terminalStream.endPerson(m.person);
    // the cookie sessions of artifacts and sites a person opened (sites_ticket rows of theirs) hold no session id: they end with any session end of the person, as the live views do
    if (m.person) {
      try {
        db?.run("DELETE FROM sites_ticket WHERE principal = ?", m.person);
      } catch {
        /* no sites tables in this Space */
      }
    }
  };
  closers.push(() => computeStream.close());
  // the live views of browsers and terminals end with the Space, so a viewer sees it go at once and opens again
  closers.push(() => void browserStream.endAll());
  closers.push(() => void terminalStream.endAll());
  // A device-role daemon (the Vyre app's, on the person's own computer) links to each Team Space its person is signed in to here, so their chats there can run on this computer (lane l-runson).
  // A daemon that hosts a Space does not: its Space is here, and its turns already run here.
  const shellFor = deviceShellFor(o.deviceLink?.shell, paths.root);
  const linkDevice = async (l: TeamLink, signal: AbortSignal): Promise<void> => {
    const { runDeviceLink } = await import("../compute/device-link.ts");
    const { platformSocket } = await import("../compute/node.ts");
    type EngineLauncher = import("../compute/node.ts").NodeLauncher & {
      workFolder(person: string, proc: string): string;
    };
    type EngineExports = {
      nodeCliLauncher?: (dataDir: string, deps?: { install?: boolean }) => EngineLauncher;
      nodeCliReport?: () => { sandbox: { ok: boolean } };
      nodeFolderBrings?: (input: unknown, dataDir: string) => Promise<unknown>;
    };
    const engine =
      o.deviceLink?.launcher && o.deviceLink.engines
        ? undefined
        : ((await fileExportsImporter(codeRoot)("engine")) as EngineExports | undefined);
    let made: EngineLauncher | undefined;
    const launcher: import("../compute/node.ts").NodeLauncher = o.deviceLink?.launcher ?? {
      spawn: (spec) => {
        if (!engine?.nodeCliLauncher)
          return Promise.reject(
            Object.assign(new Error("this computer has no engine module"), { code: "engine.cli_failed" }),
          );
        made ??= engine.nodeCliLauncher(paths.root, { install: o.engineInstall === true });
        return made.spawn(spec);
      },
      // the engine module's folder layout (short hashed folders on Windows), which its own sandbox accepts
      ...(engine?.nodeCliLauncher
        ? {
            workFolder: (person: string, proc: string) => {
              made ??= engine.nodeCliLauncher!(paths.root, { install: o.engineInstall === true });
              return made.workFolder(person, proc);
            },
          }
        : {}),
    };
    // the CLI engines: Vyre installs a missing one the first time a turn needs it, so what decides is whether this computer can sandbox an engine at all (Windows waits for lane l-winengine)
    const engines =
      o.deviceLink?.engines ?? (engine?.nodeCliReport?.().sandbox.ok === true ? ["claude_code", "codex", "grok"] : []);
    // A Space on Vyre's relay (larkin.vyre.run) answers a plain WebSocket or request with its shell page: this computer reaches it through a loopback address that carries both over the box's channel
    const relayed = await (async () => {
      const { relaySpaceOf, serveRelaySpace } = await import("../peers/relay-space.ts");
      const t = await relaySpaceOf(l.address, o.deviceLink?.fetch ? { fetch: o.deviceLink.fetch } : {});
      return t
        ? serveRelaySpace(t, {
            ...(o.deviceLink?.WebSocket ? { WebSocket: o.deviceLink.WebSocket } : {}),
            log: (line) =>
              sink.log({ space: l.id, level: 20, msg: "team.link", place: "relay-proxy", attrs: { line } }),
          })
        : null;
    })().catch(() => null);
    try {
      await runDeviceLink({
        server: relayed?.origin ?? l.address,
        token: l.token,
        dataDir: paths.root,
        name: o.deviceLink?.name ?? platform.hostname,
        engines,
        launcher,
        ...shellFor(l),
        ...(o.deviceLink?.brings
          ? { brings: o.deviceLink.brings }
          : engine?.nodeFolderBrings
            ? { brings: (input: unknown) => engine.nodeFolderBrings!(input, paths.root) }
            : {}),
        chrome: {
          // the Space's questions about this computer's Chrome, answered with the same port a local turn uses (the person signed in to the extension, the Space they picked, opened to agents)
          answer: async (kind, input) => {
            const i = (input ?? {}) as Record<string, any>;
            switch (kind) {
              case "chrome.available":
                return chromePort.port.available({ space: String(i["space"]), person: String(i["person"]) });
              case "chrome.call":
                if (!(await chromePort.port.available({ space: String(i["space"]), person: String(i["person"]) })))
                  throw new Error("This Chrome is not open to agents for you here.");
                return chromePort.port.call({
                  tool: String(i["tool"]),
                  args: (i["args"] ?? {}) as Record<string, unknown>,
                  agent: i["agent"] as { id: string; name: string },
                  space: String(i["space"]),
                  ...(i["thread"] ? { thread: String(i["thread"]) } : {}),
                  timeoutMs: Number(i["timeoutMs"]) || 30_000,
                  person: String(i["person"]),
                });
              case "chrome.drop":
                chromePort.port.drop(String(i["heldId"]), String(i["person"]));
                return true;
              case "chrome.takeover":
                chromePort.port.takeOver(String(i["agentId"]), String(i["person"]));
                return true;
              case "chrome.done":
                chromePort.port.jobDone(String(i["agentId"]));
                return true;
              case "chrome.watch":
                chromePort.port.watch(String(i["agentId"]), String(i["person"]));
                return true;
              case "chrome.hold":
                chromePort.port.linkHold(String(i["person"]), String(i["heldId"]), String(i["taskId"]), String(i["holdId"]));
                return true;
              default:
                throw new Error("Not a Chrome question.");
            }
          },
          onEvent: (f) => {
            chromeEventListeners.add(f as never);
            return () => {
              chromeEventListeners.delete(f as never);
            };
          },
        },
        fix: (fix, service) =>
          isFix(fix) ? runFix(fix, service, { dataDir: paths.root, now }) : Promise.reject(new Error("unknown fix")),
        ...(o.deviceLink?.reportMs !== undefined ? { reportMs: o.deviceLink.reportMs } : {}),
        report: (now) =>
          (o.machineReport ?? ((r: Report) => r))(
            (deviceReporter ??= createReporter({
              dataDir: paths.root,
              version: cfg.version,
              runs: () => ({ turns: 0, agentComputers: 0, sites: 0, automations: 0 }),
              engines: () => engines,
              chrome: () => chromeBridge.connected > 0,
              computer: {},
            })).report({ turns: now.turns }),
          ),
        socket: o.deviceLink?.socket ?? platformSocket,
        signal,
        ...(o.deviceLink?.retryMs !== undefined ? { retryMs: o.deviceLink.retryMs } : {}),
        ...(o.deviceLink?.homes ? { homes: o.deviceLink.homes } : {}),
        sleep: (ms, sig) =>
          new Promise<void>((resolve, reject) => {
            const t = setTimeout(resolve, ms);
            t.unref?.();
            sig.addEventListener(
              "abort",
              () => {
                clearTimeout(t);
                reject(new Error("stopped"));
              },
              { once: true },
            );
          }),
        log: (line) => sink.log({ space: l.id, level: 20, msg: "team.link", place: "device-link", attrs: { line } }),
      });
    } finally {
      relayed?.stop();
    }
  };
  const teamLinks = createTeamLinksRoute({
    token,
    sameToken,
    log: (msg, attrs) => sink.log({ space: "-", level: 20, msg, place: "device-link", attrs }),
    start: (l) => {
      if (hasSpace || !cfg.roles.includes("device")) return () => undefined;
      const abort = new AbortController();
      const running = linkDevice(l, abort.signal).catch((e: unknown) =>
        sink.log({
          space: l.id,
          level: 40,
          msg: "team.link_failed",
          place: "device-link",
          attrs: { error: e instanceof Error ? e.message : String(e) },
        }),
      );
      // stopping waits for the link to end and its engines to exit: an engine still running holds its work folder (Windows will not remove a folder a process works in)
      // bounded, so a socket that never reports its close cannot hold the daemon's stop
      return () => {
        abort.abort();
        let t: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<void>((r) => {
          t = setTimeout(() => {
            sink.log({ space: l.id, level: 40, msg: "team.link_stop_slow", place: "device-link" });
            r();
          }, 15_000);
        });
        return Promise.race([running, late]).finally(() => clearTimeout(t));
      };
    },
  });
  closers.push(() => teamLinks.close());
  chromeApp = createChromeApp({
    sessions: () => teamLinks.sessions(),
    call: (s, cap, input) => gatewayCall(s, cap, input),
    push: (m) => {
      chromeBridge.push(m);
    },
    appVersion: cfg.version,
  });
  // The person's own Chrome as a place the Chrome tools can run: only for an agent working for the person signed in to it, in the Space they picked, once they opened Chrome to agents (POST /local/chrome/agents).
  // a Team Space server reaches the person's Chrome over their device link (their computer's daemon owns the bridge)
  remoteChrome = createRemotePort({
    devices: (p) => streamRef?.devices(p) ?? [],
    ask: (n, k, i, t) => (streamRef ? streamRef.ask(n, k, i, t) : Promise.reject(new Error("no link"))),
  });
  const agentNames = new Map<string, string>();
  const chromePort = createBridgePort({
    bridge: chromeBridge,
    whoami: async () =>
      chromeApp ? ((await chromeApp.op("whoami", {})) as { person?: string; spaceId?: string }) : {},
    agentName: async (id) => {
      if (chromeApp && !agentNames.has(id)) {
        try {
          for (const a of ((await chromeApp.op("agents.list", {})) as { agents?: { id: string; name: string }[] })
            .agents ?? [])
            agentNames.set(a.id, a.name);
        } catch {
          /* the id will do */
        }
      }
      return agentNames.get(id) ?? id;
    },
  });
  chromeEventListeners.add(chromePort.onEvent);
  // the hash a held call's approval is bound to, handed to the Gate module so editing a held message can bind the approval to the new words (modules/gate/handlers/revise.ts)
  bindPayloadHash((capName, capVersion, input, principal, actingFor) =>
    payloadHash({ name: capName, v: capVersion }, input, {
      principal: principal as { kind: "person" | "agent" | "actor" | "service"; id: string },
      ...(actingFor !== undefined ? { actingFor } : {}),
    }),
  );
  closers.push(() => bindPayloadHash(null));
  // the third route: the extension signed in straight to this Space over its own socket, for a person with no desktop app. Used only when the desktop bridge and the device link have nothing for that person,
  // for that person alone, and only after they opened their Chrome to agents from the extension (lib/personal-chrome-socket.ts)
  const socketChrome = createSocketRoute({
    bridgeOf: (person) => chromeDirect.socket.bridgeOf(person),
    sessionOf: (person) => chromeDirect.socket.sessionOf(person),
    agentName: async (id) => agentNames.get(id) ?? id,
  });
  const composedChrome = composePorts(chromePort.port, remoteChrome.port, socketChrome.port);
  bindPersonalChrome(composedChrome);
  closers.push(() => bindPersonalChrome(null));
  // Vyre for Chrome connected straight to this Space, with no Vyre app on the person's computer (routes/chrome-direct.ts): a socket per signed-in extension, every call made as
  // that person through this daemon's own gateway. The admin token is never a session here.
  let chromeSession: (t: string) => import("../../../lib/chrome-socket.ts").DirectSession | null = () => null;
  let chromeSpaceName: () => Promise<string> = () => Promise.resolve(cfg.spaceName ?? "Space");
  const chromeDirect = createChromeDirectRoute({
    resolve: (t) => chromeSession(t),
    spaceName: () => chromeSpaceName(),
    address: () => spaceBase(),
    gateway: () => `http://${/^(0\.0\.0\.0|::|\[::\])$/.test(cfg.host) ? "127.0.0.1" : cfg.host}:${boundPort}`,
    appVersion: cfg.version,
    onEvent: (s, e) => {
      socketChrome.onEvent(s, e);
      sink.log({
        space: s.space,
        level: 20,
        msg: "chrome.agent_event",
        place: "chrome-direct",
        attrs: { event: e.event, agent: typeof e["agent"] === "string" ? e["agent"] : "" },
      });
    },
  });
  closers.push(() => chromeDirect.close());
  const chromeAgentsRoute = createChromeAgentsRoute({
    token,
    optIn: (spaces) => chromeBridge.optIn(spaces, "personal"),
    opened: () => chromeBridge.opened?.spaces ?? [],
    sameToken,
  });
  let computeRecording: (
    nodeId: string,
    a: { token: string; computerId: string; url: string; bytes: Buffer },
  ) => Promise<boolean> = () => Promise.resolve(false);
  // GET /local/daemon/busy and POST /local/daemon/drain: what runs on this computer now, asked by the desktop shell before it stops this daemon to update the app (routes/local-work.ts).
  // The engine module reports its running turns through its seam (turns below); a link that runs a person's Team Space turns here adds itself as a source that hands over on drain.
  const localWork = createLocalWork();
  let engineTurns = 0;
  const engineSource: import("../routes/local-work.ts").LocalWorkSource = {
    name: "engine",
    running: () => engineTurns,
  };
  localWork.add(engineSource);
  const localWorkRoute = createLocalWorkRoute({ token, work: localWork, sameToken });
  const computeRoute = createComputeRoute({
    poll: (c, r) => computePoll(c, r),
    jobs: (n, r) => computeJobs(n, r),
    result: (n, a) => computeResult(n, a),
    home: (n, a) => computeHome(n, a),
    recording: (n, a) => computeRecording(n, a),
  });
  const webhookRoute = createWebhookRoute({
    has: (c) => webhooks.has(c),
    accept: (c, a) => webhooks.accept(c, a),
    automation: (a) => webhooks.automation(a),
    publicBase: () => spaceBase(),
  });
  // Ruling 62: the person's own key, handed over by their client on their own node (POST /local/vault/key/unlock, loopback only), held in memory only. A device-role daemon is the computer of whoever signs in on it;
  // a Space server holds the key of its owner alone.
  let ownerOfSpace: () => string | null = () => cfg.owner;
  let callerOf: (h: http.IncomingHttpHeaders) => Promise<{ person: string; sessionId?: string } | null> = () =>
    Promise.resolve(null);
  const ownNode = (p: string): boolean => cfg.roles.includes("device") || p === ownerOfSpace();
  // a key goes only to a host a person approved for it: the connector port asks this before every request a call makes after a Vault fill (the read as a person is wired once invoke exists)
  let keyHostCallAs: ((cap: string, input: unknown, person: string) => Promise<unknown>) | null = null;
  // the update's one-time adoption of connector hosts (set once the modules are loaded, run once after the scheduler starts)
  let adoptBindingsOnce: (() => Promise<void>) | null = null;
  // the connectors module's tables in the Space store (set once that store is open): the sync-spec path below reads its own spec there
  let connectorTables: { all(sql: string, ...a: unknown[]): unknown[] } | null = null;
  /**
   * rc.25 behaviour, kept for rc.26 on the sync-spec path ONLY (lead, 12 Nov 2026): bringing a CRM in through a sync spec sends the key to the spec's own domain with no per-key host check,
   * as before. Two cases and nothing else: the spec's sample and survey probe (connector "sync_spec", connection "probe"; the port already holds it to the spec's domain), and a connection
   * that sync_specs.apply made, going to exactly its own spec's app.domain. Nothing is recorded. Every other connector and host keeps the rule. The approval card for a key's first use on
   * a new host in the CRM flow is rc.27 (BACKLOG: "Key card for the CRM flow"); remove this then.
   */
  const syncSpecOwnHost = (k: { connector: string; connectionId: string }, host: string): boolean =>
    syncSpecHostAllowed(connectorTables, k, host);
  const keyHostCheck: KeyHostCheck = async (keys, host, caller) => {
    const h = db;
    if (!h) return "The Vault is not open, so the request was not sent.";
    const person = caller.actingFor?.startsWith("usr_")
      ? caller.actingFor
      : caller.principal.kind === "person"
        ? caller.principal.id
        : undefined;
    for (const k of keys) {
      const id = k.itemId;
      if (keyHostListed(h, id, host)) continue;
      if (syncSpecOwnHost(k, host)) continue;
      if (person && keyHostCallAs && (await ownAddress(keyHostCallAs, person, id, host))) continue;
      return keyHostLine(handleOfItem(h, id), host);
    }
    return null;
  };
  const connectorPort = createConnectorsHost({
    keyHost: (ids, host, caller, domains) => keyHostCheck(ids, host, caller, domains),
    publicBase: () => spaceBase(),
    own: (caller) => ownNode(caller.actingFor ?? caller.principal.id),
    ...(o.connectorNetwork ? { network: o.connectorNetwork } : {}),
  });
  // Owner ruling 3 Nov (R62 amended): a Space server also holds a person's key for as long as the signed-in session that handed it over is live, so a member's own AI account runs their own turns on the
  // Space. Without a session (the local admin token) only the person's own node takes it.
  const sessionAlive = (id: string): boolean => (db ? sessionLive(db, id) : false);
  // after a restart or a deploy, a person still signed in through Google, Microsoft or GitHub gets their key back from the server's wrap with nothing to type (key-wraps.ts); bound once the wraps exist
  let reopenWrap: (p: string, since?: number) => { key: Uint8Array; sessions: string[] } | null = () => null;
  const keyring = createKeyring({
    allowed: (p, sessionId) => ownNode(p) || (sessionId !== undefined && sessionAlive(sessionId)),
    live: sessionAlive,
    reopen: (p, since) => reopenWrap(p, since),
  });
  closers.push(() => keyring.clearAll());
  const fillRoute = createFillRoute();
  // GitHub sign-in: the server environment first, then the app an admin saved (members.sign_in_github.set; its secret is read from the Vault by handle and kept in memory only)
  let spaceGithub: GithubOAuth | null = null;
  let reloadSpaceGithub: () => Promise<void> = async () => undefined;
  const githubNow = (): GithubOAuth | null =>
    (o.githubOAuth !== undefined ? o.githubOAuth : githubOAuthFromEnv(process.env)) ?? spaceGithub;
  const signInOrigin = (r: http.IncomingMessage): string | null => ownOriginOf(r, () => publicOrigin()?.origin ?? null);
  const githubSignInRoute = createGithubSignInRoute({ oauth: githubNow, origin: signInOrigin });
  const githubConnectRoute = createGithubConnectRoute({ origin: signInOrigin });
  const githubTickets = createGithubTickets(); // what connecting GitHub and signing in with GitHub hand each other
  // Sign in with the firm's own Google or Microsoft app: the providers come from the members policy, the client secret from the Vault (bound once the Vault exists), the tickets are shared with identity
  const ssoTickets = createSsoTickets();
  // a proven address is matched to its person by the company connection, through the module's host call (bound once the hook runner exists)
  let matchProven: (
    key: string,
    who: { email: string; link: { tenant: string; subject: string } },
    person: string,
  ) => void = () => undefined;
  let ssoSecret: (handle: string) => Promise<string> = () =>
    Promise.reject(new Error("The Vault is not live on this server."));
  const ssoSignInRoute = createSsoSignInRoute({
    providers: async () => (db ? ssoProvidersIn(db) : []),
    secret: (h) => ssoSecret(h),
    fetch: o.seams?.fetch ?? defaultFetch,
    tickets: ssoTickets,
    origin: signInOrigin,
    bind: (key, who, person) => {
      const bound = db ? linkSso(db, key, who, person) : false;
      if (bound) matchProven(key, who, person);
      return bound;
    },
    log: (why, attrs) => sink.log({ space: space ?? "-", level: 30, msg: why, place: "sso", attrs }),
  });
  // A Space server keeps a wrap of a member's key that opens after their Google, Microsoft or GitHub sign-in (host/src/seams/key-wraps.ts), unless an owner turned the policy off. Never on a person's own computer.
  const wrapsOn = (): boolean => {
    try {
      const r = db?.all(`SELECT value FROM access_policies WHERE key = ? AND scope = 'space'`, WRAP_POLICY)[0] as
        | { value?: string }
        | undefined;
      return r?.value === undefined || JSON.parse(r.value) !== false;
    } catch {
      return true;
    }
  };
  const keyWraps = cfg.roles.includes("device")
    ? null
    : createKeyWraps({
        db: () => db,
        space: () => space ?? "-",
        secret: () =>
          Buffer.from(machineKey({ dataDir: paths.root, keyDir: cfg.keyDir, name: "person-wrap.key" }), "hex"),
        enabled: wrapsOn,
      });
  // a person's live sessions, whatever signed them in (password, SSO or GitHub): the ones the wrap may open for after a restart (rc.49, ruling 87: every Space stays signed in across an update). Only a session made after the person pressed Lock counts.
  const provenSessions = (p: string, since = 0): string[] => {
    try {
      // a session's age never ends it (identity_sessions.expires_at is enforced nowhere): every live proven session counts
      return (
        (db?.all(
          // After the person signed out everywhere (the wrap is closed) only a provider's proof (SSO, GitHub) reopens it: a password sign-in hands its own key over at the unlock, and is locked until it does (ruling 87).
          `SELECT id FROM identity_sessions WHERE person_id = ? AND revoked_at IS NULL AND created_at > ?${keyWraps?.closed(p) ? " AND method IN ('sso', 'github')" : ""}`,
          p,
          since,
        ) as Array<{ id: string }>) ?? []
      )
        .map((r) => r.id)
        .filter(sessionAlive);
    } catch {
      return [];
    }
  };
  let auditReopen: (p: string, sessions: string[]) => void = () => undefined;
  if (keyWraps)
    reopenWrap = (p, since) => {
      const sessions = provenSessions(p, Math.max(since ?? 0, keyWraps.lockedAt(p)));
      if (sessions.length === 0) return null;
      const key = keyWraps.open(p);
      if (!key) return null;
      sink.log({
        space: space ?? "-",
        level: 30,
        msg: "vault.key_reopened",
        place: "vault",
        attrs: { person: p, sessions: sessions.length },
      });
      auditReopen(p, sessions);
      return { key, sessions };
    };
  const localKeyRoute = createLocalKeyRoute({
    caller: (h) => callerOf(h),
    keyring,
    allowed: (p, sessionId) => ownNode(p) || (sessionId !== undefined && sessionAlive(sessionId)),
    log: (msg, attrs) => sink.log({ space: space ?? "-", level: 30, msg, place: "vault", attrs }),
    ...(keyWraps
      ? {
          handed: (p: string, key: Uint8Array) => {
            if (keyWraps.make(p, key))
              sink.log({
                space: space ?? "-",
                level: 30,
                msg: "vault.wrap_made",
                place: "vault",
                attrs: { person: p },
              });
          },
          wraps: keyWraps,
        }
      : {}),
  });
  /** the chats agents made their newest changes in, for the listeners of those changes */
  const eventChats = createEventChats();
  let headSeq = 0;
  let sawSpace = false,
    hostMadeSpace = false;
  let claimIssue: () => Promise<{ code: string; expiresAt: number } | null> = async () => null;
  /** Ruling 86: every person has one local Personal calendar, made through calendar.create_calendar in the pipeline as that person so the calendar resource registers in the same commit. Set once the pipeline exists; a no-op before. */
  let ensurePersonalCalendar: (person: string) => Promise<void> = async () => {};
  /** Starts the pass that gives everyone who has none their Personal calendar; set with ensurePersonalCalendar, run once the daemon serves (never holds the start up). */
  let startPersonalCalendars: () => void = () => {};
  // the license renewal, set once the Space is open (host/src/license-daemon.ts); the scheduler below ticks it
  let licenseRenew: (o?: { starting?: boolean }) => Promise<unknown> = async () => null;
  let upgradeReminder: () => Promise<void> = async () => {};
  /** After a stop between a record and its announcement (host/src/daemon/record-announce.ts): the missing record.created events are made once the daemon serves. */
  let startRecordAnnouncements: (startedAtMs: number) => void = () => {};
  let announceSweep: Promise<void> = Promise.resolve();
  /** The one-time scrub of search entries that carry text of removed fields (modules/search/handlers/scrub.ts): started once the daemon serves, a slice at a time, and done for good when its row says so. */
  let startSearchScrub: () => void = () => {};
  /** Makes the changed-since index of the big record types, set where the Space store is made, run before the server listens. */
  let prepareSinceIndexes: () => Promise<void> = async () => {};
  let searchScrub: Promise<void> = Promise.resolve();
  let startupWork: () => Promise<void> = async () => {};
  // a helper is held to its makers: access asks the agent record who made it (makers.ts keeps the answer for a moment)
  const access = createAccess(
    makerReader(() => db ?? undefined),
    (automationId) => (db ? automationOwnerOf(db, automationId) : undefined),
  );
  // Declared with access, not further down: the gate asks for it while the Space is still starting (a webhook left pending by a crash is sent then).
  // anyone else who is or ever was in the Space: what they wrote is still here after they are gone
  bindOthers((person) => db!.all(`SELECT 1 FROM access_principals WHERE "kind" = 'person' AND "id" != ? LIMIT 1`, person).length > 0);
  const owner = (): string => access.owner() ?? cfg.owner ?? "usr_owner";
  // Ruling 70: authorize answers from the access module's snapshot. The log's access events wait here until the module has folded them; `syncAccess` (set once the hooks run)
  // hands them over, adopts the snapshot it answers and runs after every commit that may have changed access, so the next call already sees a join, a role change, a share or a removal.
  let accessPending: { seq: number; type: string; payload: unknown }[] = [];
  /** The last log seq the access module has been handed (in order) and folded; the next sync reads the log after it. Set after the boot read, which hands the log over up to it. */
  let accessFedTo = 0;
  let syncAccess: (force?: boolean) => Promise<void> = async () => {};
  /** One access sync with nothing after it (the healing pass below uses it, so it never waits for itself). */
  let syncPlain: (force?: boolean) => Promise<void> = async () => {};
  /** Commits being written (to their sync and the passes after it). A call that meets a thing made by one of them waits for it here, so what a person can already read is never ahead of what access knows (F76). */
  const commitsInFlight = new Set<Promise<unknown>>();
  /** Agents found to be Guests after a heal, and when: for half a minute their calls skip the heal (a Guest by right would otherwise pay for it on every call). */
  const guestByRight = new Map<string, number>();
  const trackCommit =
    <A extends unknown[], R>(commit: (...a: A) => Promise<R>) =>
    (...a: A): Promise<R> => {
      const run = commit(...a);
      const mark: Promise<unknown> = run.then(
        () => undefined,
        () => undefined,
      );
      commitsInFlight.add(mark);
      void mark.then(() => commitsInFlight.delete(mark));
      return run;
    };
  /** Is this the folder the server made for this artifact? (see adoptArtifactFolder) */
  const serverMadeFolder = (
    folderId: string,
    siteId: string,
    resource: { owner_id?: string | null | undefined; parent_id?: string | null | undefined },
  ): boolean => {
    if (!db) return false;
    try {
      const site = db.all(
        "SELECT settings, target_folder FROM sites_site WHERE id = ? AND kind = 'artifact'",
        siteId,
      )[0] as { settings?: string | null; target_folder?: string | null } | undefined;
      if (!site || site.target_folder !== folderId) return false;
      // the folder is under the server's own Artifacts path for this artifact (a path alone is not enough: a person can name a folder anything)
      const f = db.all("SELECT path FROM files_folder WHERE id = ?", folderId)[0] as { path?: string } | undefined;
      if (!new RegExp(`^Deployments/Artifacts/[^/]+ \\(${siteId.slice(-6)}\\)$`).test(f?.path ?? "")) return false;
      // and the server made it: either it is still registered as the server's (a service owns it), or it already sits under this artifact (adopted when it was made)
      if (
        resource.parent_id !== siteId &&
        !(typeof resource.owner_id === "string" && resource.owner_id.startsWith("svc_"))
      )
        return false;
      const kept: unknown = JSON.parse(site.settings ?? "{}");
      const marked =
        kept !== null && typeof kept === "object" && (kept as { serverFolder?: unknown }).serverFolder === folderId;
      // an artifact made before the marker has none: the service owner and the path are what only the server can have made
      return marked || (typeof resource.owner_id === "string" && resource.owner_id.startsWith("svc_"));
    } catch {
      return false;
    }
  };
  /**
   * An artifact's files are the artifact's own (F56, 14 Nov 2026): its folder sits under the site in the access tree, not under the Space, so who may read the files is who may read the artifact (the owner, what it is
   * shared with, the Space when its access is the Space's). Without this a member found a private artifact's page by searching its words. Returns true when the folder was moved.
   */
  const adoptArtifactFolder = async (
    folderId: string,
    siteId: string,
    ownerId: string,
    via?: LogClient,
  ): Promise<boolean> => {
    const row = access.snap.resource(folderId);
    const into = via ?? log;
    if (!into || !row || !access.snap.resource(siteId)) return false;
    // only the folder the server itself made for the artifact is adopted: one a caller named (artifact_publish with a folderId) belongs to its owner and stays as it is. The server marks the folder it makes
    // in the artifact's own record (settings.serverFolder); an artifact made before the mark is recognised by what a person cannot make: a folder owned by the server (a service) at the server's own path for this artifact.
    if (!serverMadeFolder(folderId, siteId, row)) return false;
    // the server has just proven the folder is its own: an artifact made before the marker gets it now, so a later publish is recognised after the folder is registered to the person
    try {
      const at = db!.all("SELECT settings FROM sites_site WHERE id = ?", siteId)[0] as
        | { settings?: string | null }
        | undefined;
      const kept: unknown = JSON.parse(at?.settings ?? "{}");
      if (kept !== null && typeof kept === "object" && (kept as { serverFolder?: unknown }).serverFolder !== folderId)
        db!.run(
          "UPDATE sites_site SET settings = ? WHERE id = ?",
          JSON.stringify({ ...kept, serverFolder: folderId }),
          siteId,
        );
    } catch {
      /* no sites table, or settings unreadable: the next start tries again */
    }
    let changed = false;
    const person = /^usr_[a-z0-9]+$/.test(ownerId) ? ownerId : null;
    if (row.parent_id !== siteId) {
      const r = await into.appendResult({
        id: `evt_res_artfolder_${folderId.slice(-12)}_${Date.now()}`,
        type: "resource.created",
        sv: 1,
        trace_id: "c0".repeat(16),
        actor: "svc_host",
        vis: "space",
        entity: "resource",
        entity_id: folderId,
        payload: {
          id: folderId,
          type: row.type,
          parent_id: siteId,
          label: row.label,
          owner_id: person ?? row.owner_id,
          holds: row.holds,
        },
      });
      if (r.ok && !r.duplicate) {
        access.fold(r.event);
        accessPending.push(toAccessEvent(r.event));
        changed = true;
      }
    }
    // the pages are the server's files (the server wrote them), and ownership is not inherited down the tree: so its owner, who reaches the artifact and its folder by owning them, read none of its pages. Each page
    // and sub folder of the artifact is registered as the person's, where it sits, so who reads the pages is who reads the artifact (r-auto2 re-run, F62, 14 Nov 2026).
    if (person !== null && db) {
      try {
        const top = db.all("SELECT path FROM files_folder WHERE id = ?", folderId)[0] as { path?: string } | undefined;
        const like = `${String(top?.path ?? "\u0000").replace(/[\\%_]/g, "\\$&")}/%`;
        const folders = db.all(
          "SELECT id FROM files_folder WHERE id = ? OR path LIKE ? ESCAPE '\\'",
          folderId,
          like,
        ) as { id: string }[];
        const mine: { id: string }[] = [...folders];
        for (const f of folders)
          for (const x of db.all("SELECT id FROM files_file WHERE folder_id = ?", f.id) as { id: string }[])
            mine.push(x);
        for (const x of mine) {
          const have = access.snap.resource(x.id);
          if (!have || have.owner_id === person || x.id === folderId) continue;
          const w = await into.appendResult({
            id: `evt_res_artpage_${x.id.slice(-12)}_${Date.now()}`,
            type: "resource.created",
            sv: 1,
            trace_id: "c0".repeat(16),
            actor: "svc_host",
            vis: "space",
            entity: "resource",
            entity_id: x.id,
            payload: {
              id: x.id,
              type: have.type,
              parent_id: have.parent_id,
              label: have.label,
              owner_id: person,
              holds: have.holds,
            },
          });
          if (w.ok && !w.duplicate) {
            access.fold(w.event);
            accessPending.push(toAccessEvent(w.event));
            changed = true;
          }
        }
      } catch {
        // no files tables yet: nothing to register
      }
    }
    if (changed) await syncAccess(true);
    return changed;
  };
  let accessStale = false,
    kicking = false,
    noAccessModule = false;
  /** Agents born Guest (their maker was not yet active in the snapshot) become Member agents once the maker may edit the Space (see lowAgentUpgradeEvents). Runs after each access sync and at boot. */
  let healRun: Promise<void> | null = null;
  let healAgain = false;
  let healAgents: () => Promise<void> = async () => {};
  const startHealing = (
    appendResult: (e: Parameters<LogClient["appendResult"]>[0]) => ReturnType<LogClient["appendResult"]>,
    spaceId: string,
  ): void => {
    // F76: a request that arrives while a pass is running is not dropped (the running pass may have read the Space before the change that makes the agent upgradable): the pass runs again, and
    // every caller waits for the whole run, so a call made after a sync returns already sees the agent healed.
    const healOnce = async (): Promise<void> => {
      const levelOf = (person: string, scope: string): "edit" | "view" | "none" => {
        const may = (level: "edit" | "view"): boolean =>
          authorize(access.snap, {
            principal: person,
            action: { perm: null, level },
            resource: { type: "space", id: scope },
            now: now(),
          }).effect === "allow";
        return may("edit") ? "edit" : may("view") ? "view" : "none";
      };
      const agents = [...access.snap.allPrincipals()]
        .filter((p) => p.kind === "agent" && p.owner)
        .map((p) => ({ id: p.id, owner: p.owner as string, roleNames: access.snap.info(p.id)?.roleNames ?? "" }));
      let changed = false;
      for (const e of lowAgentUpgradeEvents({ space: spaceId, agents, levelOf })) {
        const r = await appendResult({
          id: `evt_agent_grown_${e.type.replace(".", "_")}_${e.id}`,
          type: e.type,
          sv: 1,
          trace_id: "c0".repeat(16),
          actor: "svc_host",
          vis: "space",
          entity: e.entity,
          entity_id: e.id,
          payload: e.payload,
        });
        if (r.ok && !r.duplicate) {
          access.fold(r.event);
          accessPending.push(toAccessEvent(r.event));
          changed = true;
          sink.log({
            space: spaceId,
            level: 20,
            msg: "access.agent_grown",
            place: "boot",
            entity: "agent",
            entity_id: e.id,
          });
        }
      }
      if (changed) await syncPlain(true);
    };
    healAgents = () => {
      if (healRun) {
        healAgain = true;
        return healRun;
      }
      healRun = (async () => {
        try {
          do {
            healAgain = false;
            await healOnce();
          } while (healAgain);
        } finally {
          healRun = null;
        }
      })();
      return healRun;
    };
  };
  /** While the snapshot is stale only the owner is answered, and each refused call tries the sync again, so the Space heals itself as soon as the module can take the events. */
  const staleFor = (principal: string): boolean => {
    if (!accessStale) return false;
    // the owner is answered from the last snapshot, but a stale one never heals by itself, so the owner's calls kick the retry too (rc.22 bug 15: a chat made while a sync failed stayed "not found" to its owner)
    if (!kicking) {
      kicking = true;
      void syncAccess(true)
        .catch(() => {})
        .finally(() => {
          kicking = false;
        });
    }
    return principal !== (access.owner() ?? cfg.owner);
  };
  // may this person read this chat, by the chat's own rule; nobody until the chat module is there to ask
  let chatReader: ((person: string, chat: { type: string; id: string | null }) => boolean) | null = null;
  const readsChat = (person: string, chat: { type: string; id: string | null }): boolean => !staleFor(person) && chatReader?.(person, chat) === true;
  // access files mail under the whole Space, so whoever asks who may open it asks its mailboxes too
  const mailOpen = (person: string, r: { type: string; id: string | null }): boolean =>
    !staleFor(person) &&
    mailOpenIn(db!, (p, box) => authorize(access.snap, { principal: p, action: { perm: null, level: "view" }, resource: box, now: now() }).effect === "allow", person, r);
  let chatAlone: ((person: string, threadId: string, from?: string) => boolean) | null = null;
  const aloneIn = (person: string, threadId: string, from?: string): boolean => chatAlone?.(person, threadId, from) === true;
  /** Every active person, for a check that must hold for all of them. A list that is out of date can miss somebody, so it is no answer. */
  const everyone = (): string[] => {
    if (accessStale)
      throw fail("internal.unavailable", ZERO_TRACE, { message: "Access is being re-checked on this server. Try again in a moment." });
    return [...access.snap.allPrincipals()].filter((p) => p.kind === "person" && p.status === "active").map((p) => p.id);
  };
  /** The GitHub sign-in this computer's git already has: only where one person alone uses Vyre on their own computer. Somebody on the way in counts as a second person. */
  const ownGit = createOwnGit({
    device: () => db != null && isOwnComputer({ os: platform.os, host: cfg.host, peerKind: cfg.peerKind }) && onePerson(access.snap, db),
    owner: () => access.owner() ?? null,
    everyone,
    now,
    ...o.gitOwn,
  });

  /** Everybody who may open the company itself. A guest may open what was shared with them, also one whose role has some rights of its own. */
  const members = (): string[] =>
    everyone().filter((p) => access.snap.info(p)?.guest === false && authorize(access.snap, { principal: p, action: { perm: null, level: "view" }, resource: { type: "space", id: space }, now: now() }).effect === "allow");
  /** May this person open it, on their own grants? For mail the mailbox decides too. */
  let opensFields: ReturnType<typeof createRecordAccess>["opensFields"] = () => false;
  let missesNothing: ReturnType<typeof createRecordAccess>["nothingMissing"] = () => false;
  let unseenBy: ReturnType<typeof createRecordAccess>["unseenBy"] = () => null;
  /** Does nobody of these people open this record with a field missing (record-access.ts)? A check that can not run says no. */
  const nothingMissing = (people: readonly string[], record: { type: string; id: string | null; unseen?: Unseen }, askers: readonly string[]): boolean => {
    try {
      return record.id !== null && ![...people, ...askers].some(staleFor) && missesNothing(people, record.id, askers, record.unseen);
    } catch {
      return false;
    }
  };
  const mayOpen = (p: string, action: Parameters<typeof authorize>[1]["action"], resource: FieldsRef): boolean =>
    resource.fields
      ? resource.id !== null && opensFields(p, resource.id, resource.fields, resource.fieldsOnly)
      : authorize(access.snap, { principal: p, action, resource, now: now() }).effect === "allow" && (!isMail(resource) || mailOpen(p, resource));
  const saveReach: MoveReach = {
    everyone,
    members,
    pagesOn: (id) => pagesShowing(db!, id),
    opens: (p, resource) => mayOpen(p, { perm: null, level: "view" }, resource),
    changes: (p, resource) => mayOpen(p, { perm: "files.write", level: "edit" }, resource),
  };
  /** People for a question: when they are every member, it says so instead of naming them one by one. */
  const grouped = (found: string[], asker: string): { kind: string; id: string }[] => {
    const all = members();
    if (all.length < 3 || !all.every((p) => p === asker || found.includes(p))) return found.map((id) => ({ kind: "person", id }));
    return [{ kind: "group", id: "grp_everyone" }, ...found.filter((p) => !all.includes(p)).map((id) => ({ kind: "person", id }))];
  };
  /** made with the door below; the event filter asks it too */
  let goalGuard: GoalGuard | undefined;
  const openersOfGoal = (goalId: string): readonly string[] | null =>
    goalOpeners(db!, goalId, {
      everyone,
      opens: (p, r) => mayOpen(p, { perm: null, level: "view" }, r) && (r.type !== "thread" || readsChat(p, r)),
      admin: (p) => mayOpen(p, { perm: "policy.manage", level: "manage" }, { type: "space", id: space }),
    });
  const topOf = (folderId: string): string | undefined => foldersOver(db!, folderId).at(-1);
  const others = (folderId: string): { type: string; id: string }[] => [...access.snap.allResources()].filter((r) => r.type !== "file" && r.type !== "folder" && access.snap.chain(r.id)?.some((x) => x.id === folderId) === true).map((r) => ({ type: r.type, id: r.id }));
  const moveLook = createMoveLook({
    topOf,
    reach: saveReach,
    db: () => db!,
    grouped,
    named: ({ id }) => {
      const at = now();
      const live = (access.snap.chain(id) ?? []).filter((r) => r.type !== "space").flatMap((r) => access.snap.grantsOn(r.id) ?? []).filter((g) => at < g.exp && at >= g.nb && at <= g.na);
      // people count through all they hold (reach), whichever way they got it
      const byName = live.filter((g) => g.row.subject_kind === "actor").map((g) => ({ kind: access.snap.principal(g.row.subject_id)?.kind ?? "link", id: g.row.subject_id, level: g.row.level })).filter((n) => n.kind !== "person");
      // an agent can also be in a group or have a role. What is open to the whole Space says so once, as everyone
      const shared = live.filter((g) => g.row.subject_kind !== "actor" && g.key !== "group:grp_everyone" && g.key !== "role:rol_member");
      const agents = shared.length === 0 ? [] : [...access.snap.allPrincipals()].filter((p) => p.kind !== "person" && p.status === "active");
      return [...byName, ...shared.flatMap((g) => agents.filter((p) => access.snap.info(p.id)?.keys.has(g.key)).map((p) => ({ kind: p.kind, id: p.id, level: g.row.level })))];
    },
    others,
  });

  // what each probe last wrote: a scheduled probe whose state and detail have not changed writes again only once a minute, inside the 90 s after which health calls a report stale
  const probeWritten = new Map<ProbeName, { state: string; detail: string | undefined; at: number }>();
  const writeProbe = (name: ProbeName, r: ProbeResult, force = true): void => {
    probeState.set(name, r);
    const last = probeWritten.get(name),
      t = now();
    if (!force && last && last.state === r.state && last.detail === r.detail && t - last.at < PROBE_REFRESH_MS) return;
    probeWritten.set(name, { state: r.state, detail: r.detail, at: t });
    db?.run(
      "INSERT INTO health_probe (name, state, detail, latency_ms, values_json, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET state = excluded.state, detail = excluded.detail, latency_ms = excluded.latency_ms, values_json = excluded.values_json, at = excluded.at",
      name,
      r.state,
      r.detail ?? null,
      r.latencyMs ?? null,
      r.values ? JSON.stringify(r.values) : null,
      now(),
    );
  };

  const supervisor = new Supervisor({
    now,
    ...(o.sleep ? { sleep: o.sleep } : {}),
    log: sink.logger({ space: space ?? "-", place: "supervisor" }),
    report: (s) => {
      db?.run(
        "INSERT INTO health_service (name, state, started_at, restarts) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET state = excluded.state, started_at = excluded.started_at, restarts = excluded.restarts",
        s.name,
        s.state,
        s.startedAt,
        s.restarts,
      );
      sink.log({
        space: space ?? "-",
        level: s.state === "down" ? 30 : 20,
        msg: "service.state",
        place: "supervisor",
        entity: "service",
        entity_id: s.name,
        attrs: { state: s.state, phase: s.phase, restarts: s.restarts },
      });
    },
  });
  const scheduler = new Scheduler({
    now,
    stagger: true,
    tickMs: o.intervals?.tick ?? 1000,
    log: sink.logger({ space: space ?? "-", place: "scheduler" }),
    onRun: jobRanLog(sink, () => space ?? "-"),
  });
  // the event-loop lag guard: a block over 200 ms is warned with the jobs in flight, and the worst lag rides in the machines report
  loopLag({
    running: () => scheduler.runningNames(),
    warn: (msg, attrs) => sink.log({ space: space ?? "-", level: 40, msg, place: "scheduler", attrs }),
  });

  /** The terminal module's first read of the agent workspaces' subnets, awaited before the server listens (third look T5). */
  let workspacesReady: (() => Promise<void>) | null = null;
  let leftSignins: ReturnType<typeof createLeftSignins> | null = null;
  /** The Space itself calling a capability (the data steps of an upgrade, upgrade-1-to-2.ts); set when the invoke pipeline is built. */
  let spaceCall: ((cap: string, input: Record<string, unknown>) => Promise<unknown>) | null = null;
  /** The check that removes the copy made before an upgrade when it is old or an erase has run since (set once the server has started; the six-hourly job and the end of an erase both run it). */
  let pruneCopiesNow: (() => Promise<void>) | null = null;
  try {
    if (hasSpace) {
      // ---- the Space: modules.db, events.db, access, handlers, invoke, gateway
      db = openDb(paths.modules);
      closers.push(() => db?.close());
      // "Services on this server": the endpoints a Space admin approved (network.local_service_add) are read from the module's table each time the guard asks, so an approval or a removal applies at once
      const approved = db;
      const readApproved = (): LocalService[] =>
        (
          approved.all("SELECT scheme, host, port, path_prefix FROM network_local_service") as Array<{
            scheme: string;
            host: string;
            port: number;
            path_prefix: string | null;
          }>
        ).map(
          (r): LocalService => ({
            scheme: r.scheme === "https" ? "https" : "http",
            host: r.host,
            port: Number(r.port),
            ...(r.path_prefix ? { pathPrefix: r.path_prefix } : {}),
          }),
        );
      setLocalServices(readApproved);
      closers.push(() => clearLocalServices(readApproved));
      // modules.db is checkpointed by a worker thread, not by the commit that crosses 1,000 pages on this one (pushed after the close, so it stops first: the closers run in reverse)
      const checkpointer = startCheckpointer(db, paths.modules);
      closers.push(() => checkpointer.stop());
      bootMark("before migrations");
      migrate(db, codeRoot, now);
      bootMark("migrations");
      keepReadsIn(db, asksAccess(staleFor, (p, r) => mayOpen(p, { perm: null, level: "view" }, r) && ((r.type !== "thread" && r.type !== "channel") || readsChat(p, r))), {
        unseenBy: (p, id) => (staleFor(p) ? null : unseenBy(p, id)),
        seesAll: (p, r) => nothingMissing([p], r, r.askers ?? [p]),
      }, openersOfGoal);
      closers.push(() => keepReadsIn(null));
      const owed = createOwedEvents({
        db,
        say: (msg, attrs) => sink.log({ space: space ?? "-", level: 30, msg, place: "boot", attrs }),
      });
      closers.push(() => owed.stop());
      await loopYield(UNIT_MS);
      if (!space) throw new Error("this data directory has no Space yet: pass --space <id> to create one");
      log = await LogClient.open({ path: paths.events, space });
      bootMark("open events.db");
      await loopYield(UNIT_MS);
      closers.push(() => log?.close());
      // The chain is checked from the point the last start left (host_chain_checkpoint) to the head: the start waits for the tail only, not for every event of a Space with a long history. A tail that does
      // not verify is checked again from the start, and the whole chain is checked again in the background after every start (the commit gate closes if it fails), so nothing is skipped for good.
      db.run(
        `CREATE TABLE IF NOT EXISTS host_chain_checkpoint ("id" INTEGER PRIMARY KEY CHECK ("id" = 1), "seq" INTEGER NOT NULL, "hash" TEXT NOT NULL)`,
      );
      const point = db.all(`SELECT "seq", "hash" FROM host_chain_checkpoint WHERE "id" = 1`)[0] as
        | { seq: number; hash: string }
        | undefined;
      let first = point && point.seq > 0 ? await log.verify({ from: point.seq, prev: point.hash }) : await log.verify();
      if (!first.ok && point) first = await log.verify();
      if (first.ok) {
        verified = { seq: first.seq, hash: first.head };
        db.run(
          `INSERT INTO host_chain_checkpoint ("id", "seq", "hash") VALUES (1, ?, ?) ON CONFLICT("id") DO UPDATE SET "seq" = excluded."seq", "hash" = excluded."hash"`,
          first.seq,
          first.head,
        );
      } else chainBroken = true;
      if (first.ok && point && point.seq > 0)
        void log
          .verify()
          .then((all) => {
            if (!all.ok) chainBroken = true;
          })
          .catch(() => undefined);
      sink.log({
        space,
        level: first.ok ? 20 : 40,
        msg: "events.verified",
        place: "boot",
        result: first.ok ? "ok" : "broken",
        attrs: first.ok ? { seq: first.seq } : { at: first.at, why: first.why },
      });
      const agentAccessEvents: { type: string; actor?: string; payload: unknown }[] = [];
      const ownedScan: { seq: number; id: string; type: string; actor: string; payload: unknown }[] = [];
      for (let after = 0; ; ) {
        const page = await log.read({ after, limit: 5000, types: bootFoldTypes });
        let folded = 0;
        for (const e of page) {
          if (++folded % 200 === 0) await loopYield();
          if (
            e.type === "resource.created" ||
            e.type === "principal.created" ||
            e.type === "principal.role_set" ||
            e.type === "grant.created" ||
            e.type === "grant.revoked" ||
            e.type.startsWith("agent.") ||
            e.type === "mailbox.privacy_changed"
          )
            agentAccessEvents.push(e);
          access.fold(e);
          if (isAccessEvent(e.type)) accessPending.push(toAccessEvent(e));
          if (e.type === "resource.created" || e.type === "space.ownership_transferred") ownedScan.push(e);
          if (e.type === "space.created") {
            sawSpace = true;
            if (e.id.startsWith("evt_boot_")) hostMadeSpace = true;
          }
        }
        if (page.length > 0) accessFedTo = page[page.length - 1]!.seq;
        if (page.length < 5000) break;
        after = page[page.length - 1]!.seq;
      }
      // only the events the fold reads came back, so the last one is not the head: everything after it was looked at and is not access (the next sync starts from the head, not from the last access event)
      if (first.ok && first.seq > accessFedTo) accessFedTo = first.seq;
      // registrations in the Space owner's name from before the mark: marked at every start (only the mark: an existing resource keeps everything else)
      // a Vault folder is the Space's only when its row names no owner (one a person made, the Space owner included, stays theirs)
      await loopTurn(); // each scan over the folded events is one step: the loop serves a request between them
      const marks = (await hostOwnedMarks(ownedScan, space))
        .filter((m) => {
          if (m.type !== "vault_folder") return true;
          try {
            return (
              (db!.all("SELECT owner FROM vault_folder WHERE id = ?", m.id)[0] as { owner?: unknown } | undefined)
                ?.owner == null
            );
          } catch {
            return false;
          }
        })
        .map((m) => m.id);
      access.mark(marks);
      for (const id of marks)
        accessPending.push({ seq: -1, type: "resource.created", payload: { id, space_owned: true, mark_only: true } });
      // Calendars connected to Google or Outlook that were registered before the outside flag existed: flag them (idempotent), so an agent's write there is never taken for a write to the person's own private calendar
      try {
        const outside = (
          db!.all(
            `SELECT id FROM calendar_list WHERE provider IS NOT NULL AND provider != 'local' AND deleted_at IS NULL`,
          ) as {
            id: string;
          }[]
        ).map((r) => r.id);
        access.markOutside(outside);
        for (const id of outside)
          accessPending.push({ seq: -1, type: "resource.created", payload: { id, outside_only: true } });
      } catch {
        /* a fresh store has no calendars yet */
      }
      // Files and folders that were put in Trash before the access module kept the Trash mark on its own rows: Files' Trash rows are read at every start and the mark is set where it is missing (idempotent, only the mark)
      try {
        const bin = db!.all(`SELECT id, root_id FROM files_trash`) as { id: string; root_id: string }[];
        for (const t of bin)
          accessPending.push({
            seq: -1,
            type: "resource.created",
            payload: { id: t.id, trash_root: t.root_id, trash_only: true },
          });
      } catch {
        /* a fresh store has no Files tables yet */
      }
      // Ruling 71: an empty log is a fresh install. The host makes the Space once, with an owner who claims it through a one-time link.
      if (!sawSpace) {
        const made = await bootstrapSpace(log, { space, name: cfg.spaceName ?? space, owner: mintOwner(cfg.owner) });
        if (made) {
          hostMadeSpace = true;
          for (const e of made.events) {
            access.fold(e);
            accessPending.push(toAccessEvent(e));
          }
        }
      }
      // Before the generic registrar existed, imported and prototype logs could have a valid
      // agent.created without its access resource. Repair only from that birth event, never
      // from an arbitrary later event (which may run as svc_host and has no owner authority).
      if (!chainBroken) {
        const appendRepair = async (event: Parameters<LogClient["appendResult"]>[0]) => {
          const repaired = await log.appendResult(event);
          if (!repaired.ok)
            throw new Error(
              `could not reconcile agent access ${event.entity_id ?? event.id ?? "event"}: ${repaired.message}`,
            );
          if (repaired.duplicate && !repairEventMatches(repaired.event, event))
            throw new Error(`reconciliation event ID collision for ${event.id ?? "event"}`);
          return repaired;
        };
        await loopTurn();
        for (const row of missingAgentResources({ space, events: agentAccessEvents })) {
          const repaired = await appendRepair({
            id: `evt_res_${row.id}`,
            type: "resource.created",
            sv: 1,
            trace_id: "c0".repeat(16),
            actor: "svc_host",
            vis: "space",
            entity: "resource",
            entity_id: row.id,
            payload: row,
          });
          if (!repaired.duplicate) {
            access.fold(repaired.event);
            accessPending.push(toAccessEvent(repaired.event));
            sink.log({
              space,
              level: 20,
              msg: "access.agent_resource_reconciled",
              place: "boot",
              entity: "agent",
              entity_id: row.id,
              attrs: { owner: row.owner_id },
            });
          }
        }
        // A project's teammate lives in its project in the access tree (15 Nov 2026): the teammates made before this build sit under the Space, and are moved at every start (a row already under its project is left).
        try {
          for (const t of db!.all(
            `SELECT "id", "projectId" FROM agents_agent WHERE "kind" = 'teammate' AND "projectId" LIKE 'prj\\_%' ESCAPE '\\' AND "deletedAt" IS NULL`,
          ) as { id: string; projectId: string }[]) {
            const row = access.snap.resource(t.id);
            if (!row || row.parent_id === t.projectId || !access.snap.resource(t.projectId)) continue;
            const moved = await appendRepair({
              id: `evt_res_teammate_${t.id.slice(-12)}_${t.projectId.slice(-12)}`,
              type: "resource.created",
              sv: 1,
              trace_id: "c0".repeat(16),
              actor: "svc_host",
              vis: "space",
              entity: "resource",
              entity_id: t.id,
              payload: {
                id: t.id,
                type: row.type,
                parent_id: t.projectId,
                label: row.label,
                owner_id: row.owner_id,
                holds: row.holds,
              },
            });
            if (!moved.duplicate) {
              access.fold(moved.event);
              accessPending.push(toAccessEvent(moved.event));
            }
          }
        } catch {
          // no agents table yet: nothing to move
        }
        // A task lives in the project it is filed in and its chat under the task (task-home.ts): the ones from before this build are moved at a start, and one that is there already is left.
        const given: EventEnvelope[] = [];
        for (let after = 0; ; ) {
          const page = await log.read({ after, limit: 5000, types: ["task.assigned"] });
          given.push(...page);
          if (page.length < 5000) break;
          after = page[page.length - 1]!.seq!;
          await loopYield();
        }
        const had = agentsBefore(given);
        const taskPlaces = { ...taskPlacesOf(db!, (agentId) => access.snap.openToEveryone(agentId, now())), hadBy: (id: string) => had.get(id) ?? [] };
        for (const id of new Set([...had.keys(), ...tasksAndChats(db!)])) {
          await loopYield(UNIT_MS);
          const row = taskMove(taskPlaces, (x) => access.snap.resource(x), id);
          // a request for a yes is read by grants alone, so what is missing of them is made at every start, also when it is closed already
          const asks = taskPlaces.askingOf?.(id) ? access.snap.resource(id) : undefined;
          const alone = aloneHome(taskPlaces, (x) => access.snap.resource(x), id) !== null;
          if (!row && !asks && !alone) continue;
          if (row) {
            const moved = await appendRepair({
              id: `evt_res_taskhome_${id.slice(-12)}_${(row.parent_id ?? row.owner_id ?? "").slice(-12)}_${now()}`,
              type: "resource.created",
              sv: 1,
              trace_id: "c0".repeat(16),
              actor: "svc_host",
              vis: "space",
              entity: "resource",
              entity_id: id,
              payload: row,
            });
            access.fold(moved.event);
            accessPending.push(toAccessEvent(moved.event));
          }
          // whoever is on a task that comes under its agent now could see it until this start, and still can
          const task = row ?? asks ?? access.snap.resource(id);
          if (!task || task.type !== "task" || (task.parent_id === null && !asks && !alone)) continue;
          const world = {
            namedOn: (x: string) => taskPlaces.namedOn(x),
            askingOf: (x: string) => taskPlaces.askingOf?.(x) ?? null,
            alone: (x: string) => aloneHome(taskPlaces, (y) => access.snap.resource(y), x) !== null,
            grantsOn: (x: string) => liveGrants(access.snap, x),
            resource: (x: string) => access.snap.resource(x),
          };
          for (const g of namedChanges(world, asks ? { id, parent_id: null } : task, () => true, "svc_host", () => `gnt_${globalThis.crypto.randomUUID().replaceAll("-", "")}`)) {
            const letIn = await appendRepair({
              // the grant keeps its id when it is taken away, so that needs a name of its own: an earlier start may have given it
              id: `evt_res_named_${g.type === "grant.revoked" ? "off_" : ""}${g.id}`,
              type: g.type,
              sv: 1,
              trace_id: "c0".repeat(16),
              actor: "svc_host",
              vis: "space",
              entity: g.entity,
              entity_id: g.id,
              payload: g.payload,
            });
            access.fold(letIn.event);
            accessPending.push(toAccessEvent(letIn.event));
          }
        }
        // An inbox a person set to private (or to chosen people) before the setting was enforced is registered under the Space, so every member still reaches it (F48, 14 Nov 2026). Close it from the
        // event that set it, at every start: an inbox already closed is left as it is, so this is safe to repeat and moves no data.
        const lastPrivacy = new Map<string, { privacy: string; at: string }>();
        for (const e of agentAccessEvents)
          if (e.type === "mailbox.privacy_changed") {
            const p = (
              e.payload instanceof Uint8Array ? JSON.parse(new TextDecoder().decode(e.payload)) : e.payload
            ) as { mailboxId?: unknown; privacy?: unknown };
            if (typeof p.mailboxId === "string" && typeof p.privacy === "string")
              lastPrivacy.set(p.mailboxId, { privacy: p.privacy, at: String((e as { seq?: unknown }).seq ?? "") });
          }
        // one that was made private never said so when it was made (before 25 Dec 2026): its own row does
        for (const { id, privacy } of closedBoxes(db!)) if (!lastPrivacy.has(id)) lastPrivacy.set(id, { privacy, at: "made" });
        for (const [mailboxId, { privacy, at }] of lastPrivacy) {
          if (privacy !== "private" && privacy !== "people") continue;
          const row = access.snap.resource(mailboxId);

          if (!row || row.type !== "mailbox" || row.parent_id === null) continue;
          const closed = await appendRepair({
            id: `evt_res_private_${mailboxId}_${at}`,
            type: "resource.created",
            sv: 1,
            trace_id: "c0".repeat(16),
            actor: "svc_host",
            vis: "space",
            entity: "resource",
            entity_id: mailboxId,
            payload: {
              id: mailboxId,
              type: "mailbox",
              parent_id: null,
              label: row.label,
              owner_id: row.owner_id,
              holds: row.holds,
            },
          });
          if (!closed.duplicate) {
            access.fold(closed.event);
            accessPending.push(toAccessEvent(closed.event));
            sink.log({
              space,
              level: 20,
              msg: "access.mailbox_privacy_reconciled",
              place: "boot",
              entity: "mailbox",
              entity_id: mailboxId,
            });
          }
        }
        // A site a person set to private through sites.update, before that change was an event, is registered under the Space too: close it from the module's own row, at every start, the same way.
        let privateSites: string[] = [];
        try {
          privateSites = (
            db!.all("SELECT id FROM sites_site WHERE access = 'private' AND deleted_at IS NULL") as { id: string }[]
          ).map((r) => r.id);
        } catch {
          // no sites table yet: nothing to close
        }
        for (const siteId of privateSites) {
          const row = access.snap.resource(siteId);
          if (!row || row.type !== "site" || row.parent_id === null) continue;
          const closed = await appendRepair({
            id: `evt_res_private_${siteId.slice(-12)}_${Date.now()}`,
            type: "resource.created",
            sv: 1,
            trace_id: "c0".repeat(16),
            actor: "svc_host",
            vis: "space",
            entity: "resource",
            entity_id: siteId,
            payload: {
              id: siteId,
              type: "site",
              parent_id: null,
              label: row.label,
              owner_id: row.owner_id,
              holds: row.holds,
            },
          });
          if (!closed.duplicate) {
            access.fold(closed.event);
            accessPending.push(toAccessEvent(closed.event));
            sink.log({
              space,
              level: 20,
              msg: "access.site_privacy_reconciled",
              place: "boot",
              entity: "site",
              entity_id: siteId,
            });
          }
        }
        // An artifact's folder follows the artifact (see adoptArtifactFolder): the ones made before this build, and any whose site was not yet a resource when the folder was made, are moved at every start.
        try {
          for (const r of db!.all(
            "SELECT id, owner, target_folder FROM sites_site WHERE kind = 'artifact' AND target_folder IS NOT NULL AND deleted_at IS NULL",
          ) as { id: string; owner: string; target_folder: string }[])
            if (await adoptArtifactFolder(r.target_folder, r.id, r.owner, log))
              sink.log({
                space,
                level: 20,
                msg: "access.artifact_folder_reconciled",
                place: "boot",
                entity: "site",
                entity_id: r.id,
              });
        } catch {
          // no sites table yet: nothing to move
        }
        const levelOf = (person: string, scope: string): "edit" | "view" | "none" => {
          const may = (level: "edit" | "view"): boolean =>
            authorize(access.snap, {
              principal: person,
              action: { perm: null, level },
              resource: { type: "space", id: scope },
              now: now(),
            }).effect === "allow";
          return may("edit") ? "edit" : may("view") ? "view" : "none";
        };
        // Prototype/import logs predate both registrars.  The immutable agent.created
        // payload, not a subsequent host event, is the authority for every repair.
        await loopTurn();
        for (const repairedEvent of missingAgentPrincipalEvents({ space, events: agentAccessEvents, levelOf })) {
          const repaired = await appendRepair({
            id: `evt_agent_access_${repairedEvent.type.replace(".", "_")}_${repairedEvent.id}`,
            type: repairedEvent.type,
            sv: 1,
            trace_id: "c0".repeat(16),
            actor: "svc_host",
            vis: "space",
            entity: repairedEvent.entity,
            entity_id: repairedEvent.id,
            payload: repairedEvent.payload,
          });
          if (!repaired.duplicate) {
            access.fold(repaired.event);
            accessPending.push(toAccessEvent(repaired.event));
            sink.log({
              space,
              level: 20,
              msg: "access.agent_principal_reconciled",
              place: "boot",
              entity: "agent",
              entity_id: repairedEvent.id,
            });
          }
        }
        // Ruling 99 home grants an agent never got at birth (see missingAgentHomeEvents). The host writes them once per boot, granted by the agent's owner; the agents module's 15 s
        // boot check runs as the host and holds no grant on anyone's folder, so it no longer tries (it logged the refusal for every agent on every pass).
        // A Personal Space has no sharing, so nothing to write.
        if (cfg.spaceKind !== "personal") {
          let rows: { id: string; ownerId: string; folderId: string | null }[] = [];
          try {
            rows = db!.all(
              `SELECT "id", "ownerId", "folderId" FROM agents_agent WHERE "deletedAt" IS NULL`,
            ) as typeof rows;
          } catch {
            /* no agents table yet: nothing to repair */
          }
          // the access tables say who is here: somebody who joined by invitation is not in this start's own list, and that list does not hear that a person was suspended or left
          const hasPeople = db!.all(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'access_principals'`).length > 0;
          const people = new Map(
            (hasPeople ? (db!.all(`SELECT "id", "status" FROM access_principals WHERE "kind" = 'person'`) as { id: string; status: string | null }[]) : []).map((p) => [p.id, p.status]),
          );
          const isHere = (id: string): boolean => (people.has(id) ? people.get(id) === "active" : access.snap.info(id) !== null);
          const known = rows.filter(
            (r) =>
              access.snap.info(r.id) !== null &&
              isHere(r.ownerId) &&
              r.folderId !== null &&
              access.snap.resource(r.folderId) !== undefined,
          );
          await loopTurn();
          for (const e of missingAgentHomeEvents({ events: agentAccessEvents, agents: known })) {
            const repaired = await appendRepair({
              id: `evt_agent_home_${e.id}`,
              type: e.type,
              sv: 1,
              trace_id: "c0".repeat(16),
              actor: "svc_host",
              vis: "space",
              entity: e.entity,
              entity_id: e.id,
              payload: e.payload,
            });
            if (!repaired.duplicate) {
              access.fold(repaired.event);
              accessPending.push(toAccessEvent(repaired.event));
              sink.log({
                space,
                level: 20,
                msg: "access.agent_home_reconciled",
                place: "boot",
                entity: "agent",
                entity_id: String(e.payload["subject_id"]),
              });
            }
          }
        }
      }
      headSeq = (await log.currentHead()).seq;

      let grantOwnPlaces: ((owner: string) => Promise<void>) | null = null;
      const reg = registry as unknown as RegistryLike;
      bootMark("log check and the access fold");
      await loopYield(UNIT_MS);
      const loaded = await loadHost({
        registry: reg,
        modulesJson: readModuleList(path.join(codeRoot, "host/modules.json")),
        routes,
        importer: fileImporter(codeRoot),
        seamImporter: fileSeamImporter(codeRoot),
        exportsImporter: fileExportsImporter(codeRoot),
        db,
        ...(o.http ? { fetch: o.http } : {}),
      });
      bootMark("load modules");
      await loopYield(UNIT_MS);
      const engineExports = loaded.moduleExports.get("engine") as
        | { leftSignins?: (dataDir: string) => ReturnType<Parameters<typeof createLeftSignins>[0]["find"]> }
        | undefined;
      leftSignins = createLeftSignins({
        find: () => engineExports?.leftSignins?.(cfg.dataDir) ?? [],
        ask: (asker, files, signinNo) => signinRefresh.left(asker, files, signinNo),
        log: (level, msg, attrs) => sink.log({ space, level, msg, place: "engine", attrs }),
      });
      workspacesReady = (): Promise<void> =>
        (
          loaded.moduleExports.get("terminal") as { workspacesReady?: () => Promise<void> } | undefined
        )?.workspacesReady?.() ?? Promise.resolve();
      const telemetry = createTelemetryRecorder({
        space,
        db,
        module: loaded.moduleExports.get("logs"),
        now,
        secrets: () => [token],
        capabilities: registry.capabilities.map((cap) => cap.name),
      });
      if (telemetry) {
        sink.setObserver(telemetry.write, telemetry.position(sink.sourceId));
        capTelemetry = () => telemetry.cap();
      }
      closers.push(() => {
        try {
          sink.flush();
        } catch {
          /* The committed native source replays on the next boot. */
        } finally {
          sink.setObserver(undefined);
        }
      });
      const registryCaps = registry.capabilities as unknown as CapabilityDef[];
      const readCaps = new Set<string>(registryCaps.filter((c) => c.effects === "read").map((c) => c.name));
      // consumers and periodic jobs the live modules export (ruling 32): each runs through the invoke pipeline as a host-only capability that may emit what its module's capabilities emit
      // the Vault the connector seams read from: the vault module's own port once it is live and configured, else a refusal
      let vaultImpl: (VaultPort & { pullExport?(exportId: string, token: string): string }) | null = null;
      const vaultPort: VaultPort = {
        // whatever asks, by whatever name, gets a sign-in without its renewing key: only Vyre's own renewal (signinSecret) reads the whole item
        secret: async (h, sp, asker) => withoutRenewingKey(await (vaultImpl ?? refusingVault).secret(h, sp, asker)),
        signRs256: (h, sp, d) => (vaultImpl ?? refusingVault).signRs256(h, sp, d),
        signinNo: (itemId) => vaultImpl?.signinNo?.(itemId) ?? "",
        signinSecret: (itemId, h, asker) => signinRenew.hand(itemId, () => (vaultImpl?.signinSecret ?? noSigninSecret)(itemId, h, asker)),
      };
      // "Internet address" (731): only where vyred is a container beside the runner can it join each agent box's private network and be its one way out
      if (o.computersSocketPath === undefined && computersRunnerSocket() && ingressContainer()) {
        const terminalExport = (name: string): ((...a: never[]) => unknown) | undefined =>
          loaded.moduleExports.get("terminal")?.[name] as ((...a: never[]) => unknown) | undefined;
        internetHost = createInternetHost({
          db: db!,
          secret: (handle) => vaultPort.secret(handle, spaceId),
          agentSubnets: () => computerSubnetsOf(),
          workspaceSubnets: () => (terminalExport("agentSubnets")?.() as string[] | undefined) ?? [],
          applyWorkspaces: async () => terminalExport("applyInternetAddress")?.(),
          closeWorkspaces: async () => terminalExport("closeOpenWorkspaces")?.() as Promise<number> | undefined,
          alias: "vyre-host",
          log: (level, msg, attrs) =>
            sink.log({ space: spaceId, level: level === "warn" ? 40 : 30, msg, place: "computers", ...(attrs ? { attrs } : {}) }),
        });
        closers.push(() => internetHost!.close());
      }
      ssoSecret = (handle) => vaultPort.secret(handle, spaceId);
      let peopleExtras: ReturnType<typeof createPeopleExtras> | null = null; // set once the hook runner exists
      let eventLog: ReturnType<typeof createEventsHost>["events"] | null = null; // set with the events module's port
      let previews: ReturnType<typeof createViewAs> | null = null;
      let invokeRef: Invoke = () => Promise.reject(new Error("the invoke pipeline is not ready"));
      const firstCapOf = new Map<string, (typeof registryCaps)[number] | undefined>();
      const emitsByModule = new Map<string, string[]>();
      /** The task a thread is about, when an Automation's Run made it: its automation, the trigger kind, and whether a stranger could have started it (email, form, webhook). */
      const automationTaskOfThread = async (
        threadId: string,
      ): Promise<{ taskId: string; automationId: string; trigger: string; outside: boolean } | null> => {
        try {
          // read as the server itself (capabilities, not host calls)
          const read = async (cap: string, input: Record<string, unknown>): Promise<unknown> => {
            const r = await invokeRef(cap, input, {
              space: spaceId,
              principal: { ...SYSTEM_PRINCIPAL },
              preAuth: true,
              origin: "seam",
            });
            return r.status === "ok" ? r.output : null;
          };
          const th = (
            (await read("threads.get", { threadId })) as { thread?: { scopeType?: string; scopeId?: string } } | null
          )?.thread;
          if (th?.scopeType !== "task" || typeof th.scopeId !== "string") return null;
          const t = (
            (await read("tasks.get", { taskId: th.scopeId })) as {
              task?: { createdBy?: string; workingNotes?: Record<string, string> };
            } | null
          )?.task;
          const automationId = t?.workingNotes?.["automation.id"],
            trigger = t?.workingNotes?.["automation.trigger"] ?? "";
          if (
            typeof automationId !== "string" ||
            !/^aut_[a-z0-9]+$/.test(automationId) ||
            t?.createdBy !== `svc_${automationId.slice(4)}`
          )
            return null;
          return { taskId: th.scopeId, automationId, trigger, outside: isOutsideTrigger(trigger) };
        } catch {
          return null;
        }
      };
      const recordFiles = createRecordFileLock({
        newReaders: (file, place, asker) => newReaders(saveReach, file, place, asker),
        guest: (person) => access.snap.info(person)?.guest !== false,
        opens: saveReach.opens,
        pagesWiden: (file, folderId, asker) => pagesWiden(saveReach, file, folderId, asker),
        reads: peekReads,
        wordsOpen: async ({ reads, readers, agent, asker, place }) => {
          const to = readers.map((id) => ({ kind: "person", id }));
          return (await hookRunner.call("tasks.words_shut", { taskIds: [], to, reads: besidesItself(reads, agent), home: place, agent, asker }, { principal: { kind: "person", id: asker } })) === "open";
        },
        saved: () => Promise.all([...commitsInFlight]),
        names: (people, asker) =>
          namesOf(people, members(), asker, async (cap, input, person) => {
            const r = await invoke(cap, input, { space: space!, principal: { kind: "person", id: person }, origin: "hook" });
            return r.status === "ok" ? r.output : null;
          }),
        warn: (msg, attrs) => sink.log({ space: space ?? "-", level: 40, msg, place: "projects", attrs }),
      });
      const answerDeps: AnswerDeps = {
        call: (name, input) => hookRunner.call(name, input),
        asPerson: async (cap, input, person) => {
          const r = await invokeRef(cap, input, { space: spaceId, principal: { kind: "person", id: person }, origin: "hook" });
          if (r.status !== "ok") throw new Error(`${cap} did not answer`);
          return r.output;
        },
        chain: (id) => threadChain(id),
        mark: async (threads, source) => {
          if (loaded.serving.get("gate") !== "live") return;
          const r = await invokeRef("gate.taint.mark", { threads, source }, { space: spaceId, principal: { ...SYSTEM_PRINCIPAL }, preAuth: true, origin: "gate" });
          if (r.status !== "ok") throw new Error("the mark was not saved");
        },
      };
      const hookRunner = createHookRunner({
        space,
        chatOfEvent: eventChats.of,
        ...workBehind((sql, ...v) => db!.all(sql, ...v), (id) => threadChain(id)),
        mayOpenFile: recordFiles.mayOpen,
        now,
        db,
        // a hooks override stands in for the module hooks, except the access module's: authorize reads its snapshot (ruling 70), so its host calls are never replaced
        hooks: o.hooks
          ? [
              ...o.hooks,
              ...[...loaded.moduleExports].filter(([id]) => id === "access").map(([id, ns]) => collectHooks(id, ns)),
            ]
          : [
              ...[...loaded.moduleExports].map(([id, ns]) => collectHooks(id, ns)),
              leadGone({
                call: (n, i, as) => hookRunner.call(n, i, as),
                access: () => access.snap,
                spaceOwner: () => access.owner() ?? null,
                asPerson: async (cap, input, person) => {
                  const r = await invoke(cap, input, { space: space!, principal: { kind: "person", id: person }, origin: "seam" });
                  if (r.status !== "ok") throw new Error(`${cap} was held for approval`);
                  return r.output;
                },
                warn: (msg, attrs) => sink.log({ space: space!, level: 40, msg, place: "projects", attrs }),
              }),
              cosMorning({
                call: (n, i) => hookRunner.call(n, i),
                asPerson: async (cap, input, person) => {
                  const r = await invoke(cap, input, { space: space!, principal: { kind: "person", id: person }, origin: "seam" });
                  if (r.status !== "ok") throw new Error(`${cap} was held for approval`);
                  return r.output;
                },
                active: (person) => access.snap.info(person)?.p.status === "active",
                mark: (threadId) => answerDeps.mark([threadId], "agents.look.get"),
                warn: (msg, attrs) => sink.log({ space: space!, level: 40, msg, place: "people", attrs }),
              }),
              {
                module: "automations",
                periodic: [],
                consumers: [
                  repeatSkill({
                    call: (n, i, as) => hookRunner.call(n, i, as),
                    asPerson: async (cap, input, person) => {
                      const r = await invoke(cap, input, { space: space!, principal: { kind: "person", id: person }, origin: "seam" });
                      if (r.status !== "ok") throw new Error(`${cap} was held for approval`);
                      return r.output;
                    },
                    warn: (msg, attrs) => sink.log({ space: space!, level: 40, msg, place: "people", attrs }),
                  }),
                ],
              },
              { module: "chat", periodic: [], consumers: [madeInChat({ call: (n, i, as) => hookRunner.call(n, i, as), access: () => access.snap, refresh: () => syncAccess(true) }), automationAnswer(answerDeps)] },
            ],
        log: { read: (q) => log!.read(q), currentHead: () => log!.currentHead() },
        // a guest is a person with no View on the Space (kernel/src/authorize/snapshot.ts); a consumer reads that from the event, it never asks
        outsiderOf: (actor) => actor.startsWith("usr_") && access.snap.info(actor)?.guest === true,
        invoke: (cap, input, seed) => invokeRef(cap, input, seed),
        // once per module (it was asked for each of its hundred hooks, and each time went through every capability: 24 ms in one stretch of the start)
        emitsOf: (m) => {
          let got = emitsByModule.get(m);
          if (!got) {
            got = [
              ...new Set(
                registryCaps.filter((c) => (c as { module?: string }).module === m).flatMap((c) => c.emits as string[]),
              ),
            ];
            emitsByModule.set(m, got);
          }
          return [...got];
        },
        // the first capability of each module, looked up once (a search of every capability on every module call was a fifteenth of a write)
        capOf: (m) => {
          if (!firstCapOf.has(m))
            firstCapOf.set(
              m,
              registryCaps.find((c) => (c as { module?: string }).module === m),
            );
          return firstCapOf.get(m);
        },
        warn: (msg, attrs) => sink.log({ space: space!, level: 30, msg, place: "hooks", ...(attrs ? { attrs } : {}) }),
        info: (msg, attrs) => sink.log({ space: space!, level: 20, msg, place: "hooks", ...(attrs ? { attrs } : {}) }),
      });
      hooks = hookRunner;
      // each reopen of a person's key from the server's wrap is an audit row for them, as a fresh provider sign-in's is
      auditReopen = (p, sessions) => {
        void invokeRef(
          "audit.append",
          {
            action: "vault.key_reopened_after_restart",
            class: "sign_in",
            onBehalfOf: { kind: "person", id: p },
            detail: { sessions: sessions.length },
          },
          { space: space!, principal: { ...SYSTEM_PRINCIPAL }, preAuth: true, origin: "seam" },
        ).catch(() => undefined);
      };
      const runsHost = createRunsHost({
        call: (n, i, as) => hookRunner.call(n, i, as),
        typeOf: (id) => access.snap.resource(id)?.type,
        log: (msg, attrs) => sink.log({ space: spaceId, level: 40, msg, place: "runs", attrs }),
      });
      closeRuns = () => runsHost.close(RUNS_STOP_MS);
      closers.push(closeRuns); // stop() has done it already; this covers a boot that fails part way
      const acceptors = new Set(
        [...loaded.moduleExports].flatMap(([id, ns]) =>
          ns["hostCalls"] &&
          typeof ns["hostCalls"] === "object" &&
          `${id}.accept_webhook` in (ns["hostCalls"] as object)
            ? [id]
            : [],
        ),
      );
      webhooks = {
        has: (c) => acceptors.has(c),
        accept: async (c, a) => {
          const out = await hookRunner.call(`${c}.accept_webhook`, a);
          // a delivery that asks for work is run now, not at the next minute (one tick at a time: one that is running is not stacked)
          if (c === "sites" && (out as { nudge?: boolean } | null)?.nudge === true) nudgeSites();
          return out;
        },
        automation: (a) => hookRunner.call("automations.accept_hook", a),
      };
      computePoll = (credential, report) =>
        hookRunner.call("network.node_poll", { credential, report }) as Promise<{
          serverId: string;
          owner?: string;
        } | null>;
      // what a computer that joined is asked to do (the computers module's jobs), what it answers, and the one door it has into an agent's home: a job's token, as that agent, for the home calls only
      computeJobs = async (nodeId, running) =>
        (
          (await hookRunner.call("computers.node_jobs", {
            nodeId,
            running,
            ...(o.computeLeaseMs !== undefined ? { leaseMs: o.computeLeaseMs } : {}),
          })) as { jobs?: unknown[] } | null
        )?.jobs ?? [];
      computeResult = async (nodeId, a) =>
        (await hookRunner.call("computers.node_result", { nodeId, ...a })) as { status: string };
      computeRecording = async (nodeId, a) => {
        if (
          !(await hookRunner.call("computers.node_recording_check", {
            nodeId,
            token: a.token,
            computerId: a.computerId,
          }))
        )
          return false;
        await putToSlot(a.url, a.bytes);
        return true;
      };
      const onTakeOver = loaded.moduleExports.get("computers")?.["onTakeOver"] as
        | ((end: (id: string, holder: string) => unknown) => () => void)
        | undefined;
      if (onTakeOver)
        closers.push(onTakeOver((id, holder) => browserStream.endOthers(id, holder) + computeStream.endOthers(id, holder)));
      browserOpen = async (ticket, agentId) =>
        (await hookRunner.call("computers.browser_stream_open", { ticket, agentId })) as {
          url: string;
          ws: string;
          personId: string;
          input: boolean;
        } | null;
      browserInput = async (agentId, personId) =>
        (await hookRunner.call("computers.browser_stream_input", { agentId }, { principal: { kind: "person", id: personId } })) === true;
      browserSees = async (agentId, personId) =>
        (await hookRunner.call("computers.browser_stream_sees", { agentId }, { principal: { kind: "person", id: personId } })) === true;
      terminalSees = async (terminalId, personId) =>
        (await hookRunner.call("terminal.stream_sees", { terminalId }, { principal: { kind: "person", id: personId } })) === true;
      terminalOpen = async (terminalId, ticket, since, send) => {
        const mod = loaded.moduleExports.get("terminal") as
          | {
              openScreen?: (
                db: unknown,
                t: string,
                k: string,
                r: number | undefined,
                now: number,
                send: (text: string) => void,
              ) => ReturnType<TerminalStreamDeps["open"]>;
            }
          | undefined;
        if (!mod?.openScreen || !db) return null;
        return await mod.openScreen(db, terminalId, ticket, since, now(), send);
      };
      computeStreamOpen = async (ticket, computerId) =>
        (await hookRunner.call("computers.stream_open", { ticket, computerId })) as {
          nodeId: string;
          personId: string;
          input: boolean;
        } | null;
      const pool = ():
        | { closeIdle?: (p?: string) => Promise<number>; idleCount?: (p?: string) => number }
        | undefined =>
        (
          loaded.moduleExports.get("engine") as
            | {
                openerOf?: () => {
                  pool: { closeIdle?: (p?: string) => Promise<number>; idleCount?: (p?: string) => number };
                } | null;
              }
            | undefined
        )?.openerOf?.()?.pool;
      closeIdleSessions = async (person) => (await pool()?.closeIdle?.(person)) ?? 0;
      idleSessions = (person) => pool()?.idleCount?.(person) ?? 0;
      // the Space kind for terminal and computers (unbound they assume a Team Space) and how a person's sessions here stop when they turn subscription sharing off (modules/engine extra/config.ts)
      const portDeps = {
        team: cfg.spaceKind !== "personal",
        stopSandbox: async (person: string) => {
          const p = pool();
          if (!p?.closeIdle) return false;
          await p.closeIdle(person);
          return true;
        },
      };
      // the kinds of thing that carry per-person state (modules export `stateKinds`): registered before the scheduler's first state.verify
      bindStateKinds(db!, loaded.moduleExports);
      const letsIn = loaded.moduleExports.get("chat")?.["letsIn"] as LetsIn | undefined;
      if (letsIn) {
        const doorDeps = {
          space,
          db: scopedDb("chat", db!, "0".repeat(32)),
          snap: () => access.snap,
          letsIn,
          madeAt: (taskId: string) => (db!.all("SELECT created_at AS at FROM tasks_core WHERE id = ?", taskId)[0] as { at: number } | undefined)?.at ?? null,
          failed: (threadId: string, err: unknown) =>
            sink.log({ space, level: 50, msg: "access.chat_not_asked", place: "access", attrs: { threadId, error: err instanceof Error ? err.message : String(err) } }),
        };
        access.askChats(chatDoor(doorDeps));
        chatAlone = aloneInOf(db!, (id) => members().every((p) => saveReach.opens(p, { type: "project", id })));
        chatReader = readsChatOf(db!, chatDoor({ ...doorDeps, madeAt: () => Number.MAX_SAFE_INTEGER }), now);
      }
      boundPorts = bindSpacePorts(loaded.moduleExports, portDeps);
      closers.push(() => unbindSpacePorts(loaded.moduleExports, portDeps));
      // Machines (lane l-machines): a machine's report goes to the module; the Space server reads itself every 30 s; the module asks the host how many turns a connected machine runs, for the Doctor and for the Fixes
      machinesSync = () => {
        void hookRunner.call("machines.sync", {}).catch(() => undefined);
      };
      machinesIngest = (from, r) => {
        const body = r && typeof r === "object" ? (r as { runs?: Record<string, unknown> }) : null;
        const machineId = from.device ? `device:${from.device.deviceId}` : from.serverId;
        if (!body || !machineId) return;
        // the Space started the engine processes on this machine, so it knows exactly how many turns run there; the machine's own report is up to 30 s old and counts none the Space placed
        void hookRunner
          .call("machines.ingest", {
            machineId,
            kind: from.device ? "computer" : "server",
            name: from.device?.name ?? "Server",
            ...(from.device ? { ownerId: from.device.person } : from.owner ? { ownerId: from.owner } : {}),
            ...(from.latencyMs !== undefined ? { latencyMs: from.latencyMs } : {}),
            report: { ...body, runs: { ...(body.runs ?? {}), turns: computeStream.running(from.nodeId) } },
          })
          .catch(() => undefined);
      };
      {
        const reporter = createReporter({
          dataDir: paths.root,
          version: cfg.version,
          runs: () => ({
            turns: Math.max(0, engineTurns - computeStream.running()),
            agentComputers: 0,
            sites: 0,
            automations: 0,
          }),
          engines: () => ["claude_code", "codex"],
          chrome: () => chromeBridge.connected > 0,
        });
        (loaded.moduleExports.get("machines") as { bindMachines?: (h: unknown) => void } | undefined)?.bindMachines?.({
          turns: (id: string) =>
            id === "space"
              ? Math.max(0, engineTurns - computeStream.running())
              : computeStream.connected(id)
                ? computeStream.running(id)
                : undefined,
          own: async () => ({
            // the Space's own server is called what the Space is called: its host name is an inside number of the container
            name: await chromeSpaceName().catch(() => reporter.name()),
            report: (o.machineReport ?? ((r: Report) => r))(reporter.report()),
          }),
          idle: (_id: string, person?: string) => idleSessions(person),
          findings: async () => [
            ...(
              await runDoctor({
                dataDir: paths.root,
                role: "space",
                ...(cfg.diskChoice ? { diskChoice: cfg.diskChoice } : {}),
                ...(cfg.dockerRoot ? { dockerRoot: cfg.dockerRoot } : {}),
              })
            ).findings,
            ...(await artifactHostFinding()
              .catch(() => null)
              .then((f) => (f ? [f] : []))),
            // how many networks this server's Docker has left (each site takes one): the terminal module counts them, behind the runner too
            ...(await (
              (
                loaded.moduleExports.get("terminal") as
                  | {
                      networkRoomFindings?: (
                        ok: string,
                      ) => Promise<Array<{ key: string; state: "healthy" | "degraded"; detail: string; next: string }>>;
                    }
                  | undefined
              )?.networkRoomFindings?.("No action needed.") ?? Promise.resolve([])
            ).catch(() => [])),
          ],
          fix: async (id: string, fix: string, service?: string, person?: string) => {
            if (!isFix(fix)) throw new Error(`unknown fix ${fix}`);
            // a member's own computer or server: its idle sessions are the owner's, held by the Space's pool, and only theirs stop; nothing of anyone else's
            if (fix === "stop_idle" && id !== "space" && person)
              return runFix(fix, service, { dataDir: paths.root, now, closeIdle: () => closeIdleSessions(person) });
            if (id === "space")
              return runFix(fix, service, {
                dataDir: paths.root,
                now,
                closeIdle: () => closeIdleSessions(),
                restart: async (svc) => {
                  if (!supervisor.has(svc)) return false;
                  await supervisor.restart(svc);
                  return true;
                },
              });
            return String(await computeStream.ask(id, "fix", { fix, ...(service ? { service } : {}) }));
          },
        });
      }
      computeStreamInput = async (computerId, personId) =>
        (await hookRunner.call("computers.stream_input", { computerId }, { principal: { kind: "person", id: personId } })) === true;
      computeStreamSees = async (computerId, personId) =>
        (await hookRunner.call("computers.stream_sees", { computerId }, { principal: { kind: "person", id: personId } })) === true;
      computeHome = async (nodeId, a) => {
        const check = (await hookRunner.call("computers.node_home_check", {
          nodeId,
          token: a.token,
          computerId: a.computerId,
          cap: a.cap,
        })) as { agentId: string } | null;
        if (!check) return null;
        // a computer that joined is less trusted than this server: whatever it names must be the agent's own home folder or inside it, checked here against the Files tables
        if (a.cap !== "put_upload") {
          const scope = homeScopeOf(db!, check.agentId);
          if (!scope || !homeCallAllowed(db!, scope, a.cap, a.input)) return null;
        }
        if (a.cap === "made_files") {
          // the node names files; what the card shows (name, kind, size) is read here, from Files, never taken from the node. The computer is the verified one of the job's token.
          const asAgent = createAgentHomeCaller({ db: db!, spaceId, invoke });
          const ids = (a.input as { files: Array<{ fileId: string }> }).files.map((f) => f.fileId);
          const files: Array<{ fileId: string; name: string; kind: string; size: number; version: number }> = [];
          for (const fileId of ids) {
            const row = (
              (await asAgent(check.agentId, "files.get", { fileId })) as {
                file: { name: string; kind: string; size: number; version: number };
              }
            ).file;
            files.push({ fileId, name: row.name, kind: row.kind, size: row.size, version: row.version });
          }
          const said = await createMadeFilesAnnouncer({
            db: db!,
            call: asAgent,
            log: (msg, attrs) =>
              sink.log({ space: spaceId, level: 30, msg, place: "computers", ...(attrs ? { attrs } : {}) }),
          })({ agentId: check.agentId, computerId: a.computerId, files });
          return { ok: true, output: { said } };
        }
        if (a.cap === "put_upload") {
          const put = (a.input ?? {}) as { url?: unknown; base64?: unknown };
          await putToSlot(String(put.url ?? ""), Buffer.from(String(put.base64 ?? ""), "base64"));
          return { ok: true, output: {} };
        }
        return {
          ok: true,
          output: await createAgentHomeCaller({ db: db!, spaceId, invoke })(check.agentId, a.cap, a.input),
        };
      };
      // the async projections the live modules export (P-H_07): the events module's webhooks_out turns subscribed events into signed deliveries
      // crash recovery: a webhook delivery row inserted but never dispatched (the daemon died between the two) is sent again; the send is idempotent per attempt
      let dispatchSystem: ((cap: string, input: unknown) => Promise<unknown>) | null = null;
      // artifacts live under Files, in Deployments/Artifacts, written by the server: a model publishing must not depend on its own grants in Files, and who sees one is the artifact's own grants
      const artifactStore = {
        async folder(siteId: string, title: string): Promise<string> {
          const call = dispatchSystem as (cap: string, input: unknown) => Promise<unknown>;
          const roots =
            ((await call("files.tree", {})) as { roots?: { key?: string; folderId?: string }[] }).roots ?? [];
          const parent = roots.find((r) => r.key === "deployments")?.folderId;
          if (!parent) throw new Error("There is no Deployments folder.");
          const kept =
            (
              db!.all(
                "SELECT id FROM files_folder WHERE parent_id = ? AND name = 'Artifacts' AND deleted_at IS NULL",
                parent,
              )[0] as { id?: string } | undefined
            )?.id ??
            (
              (await call("files.folder.create", {
                parentId: parent,
                name: "Artifacts",
                idempotencyKey: "artifacts-root",
              })) as { folder: { folderId: string } }
            ).folder.folderId;
          const made = (
            (await call("files.folder.create", {
              parentId: kept,
              name: `${title.replaceAll("/", "-")} (${siteId.slice(-6)})`,
              idempotencyKey: `artifact-folder-${siteId}`,
            })) as { folder: { folderId: string } }
          ).folder.folderId;
          return made;
        },
        async put(folderId: string, name: string, base64: string, mime: string): Promise<void> {
          const call = dispatchSystem as (cap: string, input: unknown) => Promise<unknown>;
          const had = (
            db!.all(
              "SELECT id FROM files_file WHERE folder_id = ? AND name = ? AND deleted_at IS NULL",
              folderId,
              name,
            )[0] as { id?: string } | undefined
          )?.id;
          if (had) await call("files.write", { fileId: had, content: { base64 } });
          else
            await call("files.create", {
              folderId,
              name,
              mime,
              content: { base64 },
              idempotencyKey: `artifact-${folderId}-${name}`,
            });
        },
      };
      // one file of a folder a site or an artifact serves from: the caller already decided the visitor may see it, so this reads as the server. A folder published from disk keeps its paths flat, a/b as a__b
      const readFolderFile = async (
        folderId: string,
        rel: string,
      ): Promise<{ bytes: Uint8Array; mime: string } | null> => {
        const parts = rel.split("/").filter((p) => p !== "");
        if (!dispatchSystem || parts.length === 0 || parts.some((p) => p === "." || p === "..")) return null;
        const fileIn = (folder: string, name: string): { id: string; name: string } | undefined =>
          db!.all(
            "SELECT id, name FROM files_file WHERE folder_id = ? AND name = ? AND deleted_at IS NULL",
            folder,
            name,
          )[0] as { id: string; name: string } | undefined;
        let at = folderId;
        let hit = fileIn(at, parts.join("__"));
        if (!hit) {
          for (const dir of parts.slice(0, -1)) {
            const next = db!.all(
              "SELECT id FROM files_folder WHERE parent_id = ? AND name = ? AND deleted_at IS NULL",
              at,
              dir,
            )[0] as { id: string } | undefined;
            if (!next) return null;
            at = next.id;
          }
          hit = fileIn(at, parts[parts.length - 1] as string);
        }
        if (!hit) return null;
        const found = { fileId: hit.id, name: hit.name };
        const f = (await dispatchSystem("files.read", { fileId: found.fileId, as: "base64" })) as {
          base64?: string;
          mime?: string;
        };
        return typeof f.base64 === "string"
          ? { bytes: new Uint8Array(Buffer.from(f.base64, "base64")), mime: f.mime ?? mimeOf(found.name) }
          : null;
      };
      const dueDeliveries = loaded.moduleExports.get("events")?.["dueDeliveries"] as
        | ((
            ctx: { db: unknown },
            now: number,
            limit?: number,
          ) => { webhook_id: string; event_id: string; attempts: number; state: string; at: number }[])
        | undefined;
      const WEBHOOK_RECOVER_MS = 30_000;
      const projectionRunner = createProjectionRunner({
        now,
        db,
        ...(dueDeliveries
          ? {
              recover: [
                {
                  name: "events.webhooks_out",
                  windowMs: WEBHOOK_RECOVER_MS,
                  run: async (t: number) => {
                    if (!dispatchSystem) return 0;
                    let n = 0;
                    for (const r of dueDeliveries({ db: db! }, t, 100)) {
                      if (r.state !== "pending" || r.attempts !== 0 || r.at > t - WEBHOOK_RECOVER_MS) continue;
                      await dispatchSystem("webhooks.send_delivery", {
                        webhookId: r.webhook_id,
                        eventId: r.event_id,
                        attempt: 1,
                        idempotencyKey: `${r.webhook_id}:${r.event_id}:1`,
                      });
                      n++;
                    }
                    return n;
                  },
                },
              ],
            }
          : {}),
        log: { read: (q) => log!.read(q), currentHead: () => log!.currentHead() },
        projections: [...loaded.moduleExports.values()].flatMap((ns) => collectProjections(ns)),
        warn: (msg, attrs) =>
          sink.log({ space: space!, level: 30, msg, place: "projections", ...(attrs ? { attrs } : {}) }),
      });
      projections = projectionRunner;
      const caps = [...registryCaps, ...(o.extra?.caps ?? []), ...hookRunner.caps];
      const extraCaps = new Set([...(o.extra?.caps ?? []), ...hookRunner.caps].map((c) => c.name));
      const extraEvents = new Set([
        ...(o.extra?.events ?? []),
        ...(o.extra?.caps ?? []).flatMap((c) => c.emits as string[]),
      ]);
      const idem = log.idempotency();
      const loggedHttpWrites = new Set<string>();
      // a fast read, or the host's own periodic work and calls, is counted rather than stored per call (a client polling a dozen reads a second wrote a span each), and so is a read failing the same way again
      const invokeLog = invokeLogs(sink, space, {
        routine: (cap) =>
          readCaps.has(cap) || cap.startsWith("host.hook.periodic.") || cap.startsWith("host.hook.call."),
        read: (cap) => readCaps.has(cap),
      });
      const sinkLog = invokeLog.log;
      const undeclared = onUndeclared((fields) => sink.log({ space, level: 40, msg: "invoke.undeclared", place: "invoke", attrs: fields }));
      const spaceId = space;
      // Preserve the operational log and write the audit module’s hash chain from declared pipeline metadata.
      const appendAudit = createAuditRecorder({
        space: spaceId,
        db: db!,
        module: loaded.moduleExports.get("audit"),
        principal: (id) => access.snap.principal(id),
      });
      const recordAudit = (r: AuditRow): void => {
        sink.log({
          space: spaceId,
          level: 20,
          msg: "audit",
          trace_id: r.traceId,
          span_id: r.spanId,
          cap: r.cap,
          actor: r.principal,
          ...(r.actingFor ? { on_behalf: r.actingFor } : {}),
          result: r.class,
          attrs: { decisionId: r.decisionId, reason: r.reason },
        });
        appendAudit(r);
      };

      // ctx.schedule: jobs live in modules.db, so a restart keeps them; each runs through the invoke pipeline as the principal that scheduled it (invokeRunner)
      let runScheduled: (call: ScheduledCall) => Promise<void> = () =>
        Promise.reject(new Error("the invoke pipeline is not ready"));
      const scheduleQueue = new ScheduleQueue({
        db,
        now,
        // a sync pass the server starts runs as the person who set the sync up, and only while that person is active and may manage connectors (ctx.schedule `as`)
        mayRunAs: (person) => {
          const p = access.snap.principal(person);
          const sorry = `Syncing is paused: ${p?.name ?? "the person"} set this up and can no longer run it. An admin can take it over.`;
          if (accessStale) return "Access is being re-checked on this server. Try again in a moment.";
          if (!p || p.status !== "active") return sorry;
          return authorize(access.snap, {
            principal: person,
            action: { perm: "connectors.manage", level: "view" },
            resource: { type: "space", id: spaceId },
            now: now(),
          }).effect === "allow"
            ? null
            : sorry;
        },
        ...(o.scheduleDeadlineMs !== undefined ? { deadlineMs: o.scheduleDeadlineMs } : {}),
        run: (c) => runScheduled(c),
        onError: (c, e, final) => {
          sinkLog.warn("schedule.failed", {
            cap: c.cap,
            id: c.id,
            tries: c.tries + 1,
            final,
            error: e instanceof Error ? e.message : String(e),
          });
          // a dead job that drove a Run ends that Run failed, so its owner is told (dead-jobs.ts)
          const end = final ? endOfDeadJob(c, e) : null;
          if (end)
            void runScheduled(end).catch((err: unknown) =>
              sinkLog.error("schedule.dead_run_not_ended", {
                cap: c.cap,
                id: c.id,
                error: err instanceof Error ? err.message : String(err),
              }),
            );
        },
      });
      scheduleQueue.gateTimersToHost();
      queue = scheduleQueue;
      const sealKey = o.sealKey ?? { key: sealKeyFile(path.join(paths.root, "seal.key")), keyId: "k1" };
      const seal = createCtxSeal(sealKey);
      const blobs = createBlobStore({ dir: path.join(paths.root, "blobs", "ctx"), key: sealKey.key, now });

      const registerExport = async (
        resource: { id: string; ownerId: string },
        execution: Parameters<ReturnType<typeof createOwnedExports>["forExecution"]>[1],
      ): Promise<void> => {
        const row = { id: resource.id, type: "file", parent_id: null, label: 0, owner_id: resource.ownerId, holds: 0 };
        const result = await spaceLog.appendResult({
          id: `evt_res_${resource.id}`,
          type: "resource.created",
          sv: 1,
          trace_id: execution.trace.traceId,
          actor: execution.principal.id,
          ...(execution.actingFor ? { on_behalf: execution.actingFor } : {}),
          vis: "private",
          entity: "file",
          entity_id: resource.id,
          payload: row,
        });
        if (!result.ok) throw new Error("Could not register the private export.");
        if (!result.duplicate) {
          access.fold(result.event);
          accessPending.push(toAccessEvent(result.event));
          headSeq = Math.max(headSeq, result.event.seq);
          await syncAccess();
        }
      };
      const ownedExports = createOwnedExports({ db: db!, blobs, space: spaceId, now, register: registerExport });
      let exportMutationRevision = 0,
        exportMutationsInFlight = 0;
      const exportSnapshots = new WeakMap<object, number>();
      const publicExportCaps = new Map<string, string>(registryCaps.map((cap) => [cap.name, cap.effects] as const));
      // Host commands can change the observed Space profile outside invoke's
      // handler wrapper. Keep the same snapshot boundary until all I/O completes.
      guardExportNetworkCommands = async (run) => {
        exportMutationRevision++;
        exportMutationsInFlight++;
        try {
          return await run();
        } finally {
          exportMutationsInFlight--;
          exportMutationRevision++;
        }
      };
      const ownerArchives = createOwnerArchives({
        db: db!,
        blobs,
        space: spaceId,
        now,
        owner: () => access.owner() ?? null,
        register: (id, ctx) => registerExport({ id, ownerId: ctx.principal.id }, ctx),
        assertSnapshot: (ctx) => {
          if (exportMutationsInFlight !== 0 || exportSnapshots.get(ctx) !== exportMutationRevision)
            throw fail("validation.precondition_failed", ctx.trace.traceId, {
              message: "Shared Space data changed during export persistence. Retry the snapshot.",
            });
        },
        collect: async (ctx, assertOwner) => {
          if (!ctx.call) throw new Error("Canonical Space export reads are unavailable.");
          // a save in progress is waited for (up to twenty seconds) and the export then starts by itself; only a Space that never goes quiet answers "retry"
          if (!(await waitForQuiet(() => exportMutationsInFlight)))
            throw fail("validation.precondition_failed", ctx.trace.traceId, {
              message: "A shared Space write is still in progress. Retry after it finishes.",
            });
          const mutationBefore = exportMutationRevision;
          try {
            const result = await collectSpaceExport({
              revision: () => exportMutationRevision,
              space: spaceId,
              requester: ctx.principal.id,
              now,
              secrets: [token],
              head: async () => (await spaceLog.currentHead()).seq,
              assertOwner: async () => {
                assertOwner();
                if (exportMutationsInFlight !== 0)
                  throw new SpaceExportError("A shared Space write is still in progress. Retry after it finishes.");
              },
              read: (cap, input) => ctx.call!(cap as never, input),
              recordScope: async (_type, row) => {
                const scope = row.scope ?? row.visibility;
                if (["private", "personal", "invite"].includes(scope) || row.private === true) return "private";
                let resource = access.snap.resource(String(row.id));
                if (!resource) return "unknown";
                const seen = new Set<string>();
                while (resource) {
                  if (resource.id === spaceId && resource.type === "space") return "shared";
                  if (seen.has(resource.id)) return "unknown";
                  seen.add(resource.id);
                  if (!resource.parent_id) return resource.owner_id ? "private" : "unknown";
                  resource = access.snap.resource(resource.parent_id);
                }
                return "unknown";
              },
            });
            if (exportMutationsInFlight !== 0 || exportMutationRevision !== mutationBefore)
              throw new SpaceExportError("Shared Space data changed during collection. Retry the snapshot.");
            exportSnapshots.set(ctx, mutationBefore);
            return result.entries;
          } catch (error) {
            if (error instanceof SpaceExportError)
              throw fail("validation.precondition_failed", ctx.trace.traceId, { message: error.message });
            throw error;
          }
        },
      });
      await ownerArchives.cleanup();
      await ownedExports.cleanup();
      const exportCleanup = setInterval(() => {
        void Promise.all([ownedExports.cleanup(), ownerArchives.cleanup()]).catch(() =>
          sink.log({ space: spaceId, level: 40, msg: "exports.cleanup_failed", place: "owned-exports" }),
        );
      }, 60000);
      exportCleanup.unref();
      closers.push(() => clearInterval(exportCleanup));

      const textSubjects = new Map<string, string>(registry.events.map((e) => [e.name, e.subject.id]));
      // A chat, the one above it, and the one its work was given out from. `follows` is false where a person chose the level: the last one then counts for what was read there, and not for the level.
      const chatRow = (id: string) => {
        const row = db?.all(
          "SELECT t.modePlan, t.neverBy, t.parentThreadId, f.origin, f.own FROM chat_thread t LEFT JOIN chat_level_from f ON f.thread = t.id WHERE t.id = ?",
          id,
        )[0] as (ModeRow & { parentThreadId?: string | null; origin?: string | null; own?: number | null }) | undefined;
        return row && { ...row, id, follows: row.own !== 1, above: [row.parentThreadId, row.origin] };
      };
      // does this call open a private task to somebody? Asked at the Gate for an agent, and by the read gate for a person's call with an agent behind it
      const tasksOpened = (input: unknown): string[] =>
        opensPrivate(
          {
            places: taskPlacesOf(db!, (agentId) => access.snap.openToEveryone(agentId, now())),
            find: (id) => access.snap.resource(id),
            people: () => [...access.snap.allPrincipals()].filter((p) => p.kind === "person" && p.status === "active").map((p) => p.id),
            sees: (person, at) => authorize(access.snap, { principal: person, action: { perm: null, level: "view" }, resource: { type: at.type, id: at.id }, now: now() }).effect === "allow",
          },
          input,
        );
      const opensTask = (input: unknown): boolean => tasksOpened(input).length > 0;
      const threadChain = (id: string): string[] => {
        try {
          return [...new Set([id, ...levelChain(id, chatRow).flatMap((r) => (r ? [r.id] : []))])];
        } catch {
          return [id]; // no chat tables here: the thread alone
        }
      };
      // The Gate hook, only once the Gate module is live (a stub answers with examples, which must never decide a send). Its questions and parked calls run as the Space itself.
      adoptBindingsOnce = async () => {
        const h = db;
        if (!h) return;
        const flag = "automations.connector_hosts_adopted";
        try {
          if (h.all("SELECT 1 AS x FROM automations_policy WHERE policy_key = ?", flag).length > 0) return;
        } catch {
          return;
        }
        const asPerson = async (cap: string, input: unknown, person: string): Promise<unknown> => {
          const r = await invoke(cap, input, {
            space: spaceId,
            principal: { kind: "person", id: person },
            origin: "gate",
          });
          if (r.status !== "ok") throw new Error(`${cap} did not answer`);
          return r.output;
        };
        try {
          // every binding, read from the connectors module's own table in the Space store (its list does not carry the handles)
          // a Space whose connectors module has not made its tables yet (a fresh one) has no connections to adopt: that is zero, not a failure
          const hasTable =
            (
              spaceStore
                .open()
                .tx.all(
                  "SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'cn_connections'",
                ) as unknown[]
            ).length > 0;
          const conns = (
            hasTable
              ? (spaceStore.open().tx.all("SELECT connection_id, connector, secrets FROM cn_connections") as {
                  connection_id: string;
                  connector: string;
                  secrets: string;
                }[])
              : []
          ).map((r) => {
            let handles: string[] = [];
            try {
              handles = Object.values(JSON.parse(r.secrets) as Record<string, unknown>).filter(
                (v): v is string => typeof v === "string",
              );
            } catch {
              handles = [];
            }
            return { connectionId: r.connection_id, connector: r.connector, handles };
          });
          const adopted = await adoptPersonBindings({
            db: h,
            log,
            connections: conns,
            domainsOf: async (key) =>
              ((await system("connectors.get", { key })) as { connector?: { domains?: unknown } } | null)?.connector
                ?.domains,
            isBuiltin: (key) => {
              try {
                return (
                  (
                    spaceStore.open().tx.all("SELECT builtin FROM cn_connectors WHERE key = ?", key)[0] as
                      | { builtin?: number }
                      | undefined
                  )?.builtin === 1
                );
              } catch {
                return false;
              }
            },
            liveVersion: (key) => {
              try {
                return (
                  (
                    spaceStore
                      .open()
                      .tx.all("SELECT version FROM cn_connectors WHERE key = ? AND state = 'live'", key)[0] as
                      | { version?: string }
                      | undefined
                  )?.version ?? null
                );
              } catch {
                return null;
              }
            },
            usableBy: async (person) =>
              (
                (await asPerson("vault.items.list", { limit: 500 }, person)) as {
                  items?: { id?: unknown; handle?: unknown; yourLevel?: unknown }[];
                } | null
              )?.items ?? [],
            now: now(),
          });
          h.run("INSERT OR REPLACE INTO automations_policy (policy_key, policy_value) VALUES (?, ?)", flag, "true");
          sink.log({
            space: spaceId,
            level: 30,
            msg: "automations.connector_hosts_adopted",
            place: "boot",
            attrs: { adopted },
          });
        } catch (e) {
          sink.log({
            space: spaceId,
            level: 40,
            msg: "automations.connector_hosts_adopt_failed",
            place: "boot",
            attrs: { error: e instanceof Error ? e.message : String(e) },
          });
        }
      };
      const readAs = createReadAs({ spaceId, reads: new Set(registry.capabilities.filter((c) => c.effects === "read").map((c) => c.name)), invoke: (c, i, o) => invoke(c, i, o) });
      const wordsAlong = async (person: string, cap: string, input: unknown): Promise<TaskAlong[]> => {
        const shared = taskShared(cap, input);
        const taskIds = shared === null ? [] : tasksIn(shared);
        if (shared === null || taskIds.length === 0) return [];
        return (await hookRunner.call("tasks.words_along", { taskIds, to: shared.to }, { principal: { kind: "person", id: person } })) as TaskAlong[];
      };
      const gateCall = async (cap: string, input: unknown, trace?: { traceId: string; spanId: string }): Promise<unknown> => {
        const r = await invoke(cap, input, {
          space: spaceId,
          principal: { kind: "person", id: owner() },
          origin: "gate",
          ...(trace ? { trace } : {}),
        });
        if (r.status === "held")
          throw fail("internal.unavailable", r.traceId, {
            message: "Approvals are not available right now.",
          });
        return r.output;
      };
      const holdsOutside = readOutside((sql, ...a) => db!.all(sql, ...a));
      const looker = createLooker(
        {
          space: spaceId,
          check: async (step) => {
            const r = await invoke("gate.check", step, { space: spaceId, principal: { kind: "person", id: step.person }, origin: "gate" });
            return r.status === "ok" ? (r.output as { verdict: "go" | "stop" | "ask"; saidYes?: boolean }) : { verdict: "ask" };
          },
          file: async (person, fileId) => {
            const r = await invoke("files.read", { fileId, as: "base64" }, { space: spaceId, principal: { kind: "person", id: person }, origin: "gate" });
            const out = r.status === "ok" ? (r.output as { base64?: string; truncated: boolean }) : null;
            return out?.base64 !== undefined && !out.truncated ? Buffer.from(out.base64, "base64") : null;
          },
        },
        threadChain,
        readOutside((sql, ...a) => db!.all(sql, ...a), NOT_COMMANDS),
      );
      const gate =
        loaded.serving.get("gate") === "live"
          ? withGateNesting(
              createCheckedGateHook({
                shapes: registry.$defs,
                call: async (cap, input, trace) => {
                  const r = await invoke(cap, input, {
                    space: spaceId,
                    principal: { kind: "person", id: owner() },
                    origin: "gate",
                    ...(trace ? { trace } : {}),
                  });
                  if (r.status === "held")
                    throw fail("internal.unavailable", r.traceId, {
                      message: "Approvals are not available right now.",
                    });
                  return r.output;
                },
                unseal: (s) => seal.unseal(s),
                now,
                holdsRole: (person, role) => {
                  const keys = access.snap.info(person)?.keys;
                  return keys?.has(`role:${role}`) === true || keys?.has(`role:${role.slice("rol_".length)}`) === true;
                },
                asPerson: async (cap, input, person) => keyHostCallAs?.(cap, input, person) ?? null,
                judge: async (step, person) => {
                  const r = await invoke("gate.judge", step, { space: spaceId, principal: { kind: "person", id: person }, origin: "gate" });
                  return r.status === "ok" && (r.output as { allow?: unknown }).allow === true;
                },
                // a held deploy that names no commit is pinned to the branch's head at hold time
                pin: pinnedMeeting(
                  () => keyHostCallAs,
                  (seed, id) => authorize(access.snap, { principal: seed.principal.id, actingFor: seed.actingFor, provider: seed.provider, action: { perm: null, level: "edit" }, resource: { type: "calendar", id }, now: now() }).effect !== "deny",
                  pinnedDeploy(() => keyHostCallAs, undefined, (goalId) => goalMay(db, goalId)),
                ),
                callAs: (cap, input, person) => keyHostCallAs!(cap, input, person),
                evaluators: moduleWhens(
                  loaded.moduleExports,
                  () => db,
                  (cap, input) => system(cap, input),
                  (keyHostCallAs = async (cap, input, person) => {
                    const r = await invoke(cap, input, {
                      space: spaceId,
                      principal: { kind: "person", id: person },
                      origin: "gate",
                    });
                    if (r.status !== "ok") throw new Error(`${cap} did not answer`);
                    return r.output;
                  }),
                  (connectionId) => {
                    try {
                      const row = spaceStore
                        .open()
                        .tx.all(
                          "SELECT connector, secrets FROM cn_connections WHERE connection_id = ?",
                          connectionId,
                        )[0] as { connector?: string; secrets?: string } | undefined;
                      if (!row?.connector) return null;
                      return {
                        connector: row.connector,
                        handles: Object.values(JSON.parse(row.secrets ?? "{}") as Record<string, unknown>).filter(
                          (v): v is string => typeof v === "string",
                        ),
                      };
                    } catch {
                      return null;
                    }
                  },
                  threadChain,
                  opensTask,
                  (seed, id, level) => authorize(access.snap, { principal: seed.principal.id, actingFor: seed.actingFor, action: { perm: null, level }, resource: { type: "agent", id }, now: now() }).effect !== "deny",
                  { ...saveReach, deleted: async (type, id) => (await spaceStore.open().store.get(type, id, { include_deleted: true }))?.data ?? null },
                  (seed, itemId) => {
                    const { thread, actingFor } = seed;
                    if (seed.principal.kind !== "agent" || thread === undefined || actingFor === undefined) return false;
                    const named = keysNamedIn(thread, seed.principal.id, actingFor);
                    return named.includes(itemId) && authorize(access.snap, { principal: seed.principal.id, actingFor, action: { perm: null, level: "use" }, resource: { type: "vault_item", id: itemId }, named, now: now() }).effect === "allow";
                  },
                ),
                outward: moduleOutward(loaded.moduleExports),
                stands: moduleStands(loaded.moduleExports, readAs, gateCall, { wordsAlong, moveLook }),
                tasksOpened,
                threads: threadChain,
                // an uncleared Automation mark on the thread or one above it; when the table cannot be read, held only for a thread that belongs to an Automation's outside-started Run
                hasLeft: (person, cap) =>
                  db!.all("SELECT 1 FROM gate_left WHERE person = ? AND what = 'refused' AND cap = ? LIMIT 1", person, cap).length > 0,
                madeSince: (threadId, at) => {
                  try {
                    const r = db!.all(`SELECT "createdAt" AS c FROM chat_thread WHERE id = ?`, threadId)[0] as
                      | { c?: number }
                      | undefined;
                    return typeof r?.c === "number" && r.c >= at;
                  } catch {
                    return false;
                  }
                },
                madeOutside: (ids) => showsOutside(db!, ids),
                alsoShown: (folderId) => alsoShown(db!, folderId),
                newReaders: (from, place, asker) => grouped(newReaders(saveReach, from, place, asker), asker),
                topOf,
                newChangers: (from, place, asker) => grouped(newChangers(saveReach, from, place, asker), asker),
                holdsOutside,
                automationMarked: async (ids) => {
                  if (ids.length === 0) return null;
                  try {
                    return (
                      (
                        db!.all(
                          `SELECT source FROM gate_taint WHERE thread_id IN (${ids.map(() => "?").join(", ")}) AND cleared_at IS NULL AND source LIKE 'automation:%' LIMIT 1`,
                          ...ids,
                        )[0] as { source?: string } | undefined
                      )?.source ?? null
                    );
                  } catch {
                    for (const id of ids) {
                      const at = await automationTaskOfThread(id);
                      if (at?.outside) return `automation:${at.automationId}:${at.trigger}:`;
                    }
                    return null;
                  }
                },
                mode: (id, person) => {
                  // lib/chat-mode.ts has the rule: a Job is never looser than the chat above it, work given out never looser than the chat it came from, and Never ask is only for the person who turned it on
                  try {
                    const rows = levelChain(id, (t) => {
                      const row = chatRow(t);
                      return row && { ...row, above: row.follows ? row.above : [row.parentThreadId] };
                    });
                    if (rows[0] === undefined) return undefined;
                    const mode = chainMode(rows, person ?? "").mode;
                    if (mode !== "never") return mode;
                    // the Space can switch working without asking off: read here, so it holds from the very next call, also before the chats say so
                    const off = db!.all("SELECT value FROM settings_value WHERE setting = ? AND scope = 'space'", WORK_WITHOUT_ASKING)[0] as
                      | { value: string }
                      | undefined;
                    return off === undefined || off.value === "true" ? "never" : "auto";
                  } catch {
                    return undefined;
                  }
                },
                holdState: (taskId) => (db?.all("SELECT state FROM gate_holds WHERE task_id = ?", taskId)[0] as { state: string } | undefined)?.state,
                hold: (id) => {
                  const r = db?.all(
                    "SELECT state, principal_kind, principal_id, acting_for, run_id, thread_id, payload_hash, json_extract(asked_by, '$.id') AS asked_by, json_extract(step, '$.once') AS once, json_extract(rule, '$.closedWords') AS closed_words FROM gate_holds WHERE id = ?",
                    id,
                  )[0] as
                    | {
                        state: string;
                        principal_kind: string;
                        principal_id: string;
                        acting_for: string | null;
                        run_id: string | null;
                        thread_id: string | null;
                        asked_by: string | null;
                        once: string | null;
                        closed_words: number | null;
                        payload_hash: string;
                      }
                    | undefined;
                  return r
                    ? {
                        state: r.state,
                        principalKind: r.principal_kind,
                        principalId: r.principal_id,
                        askedBy: r.asked_by ?? undefined,
                        once: r.once ?? undefined,
                        closedWords: r.closed_words === 1,
                        actingFor: r.acting_for ?? undefined,
                        run: r.run_id ?? undefined,
                        thread: r.thread_id ?? undefined,
                        payloadHash: r.payload_hash,
                      }
                    : null;
                },
              }, looker),
            )
          : undefined;

      // the Personal Space gate (P-H_19): a test or boot may pass one; otherwise the matrix over the registry's teamOnly rows, which refuses while cfg.spaceKind is "personal"
      const personal =
        o.personal ??
        personalMatrix({
          kind: () => cfg.spaceKind ?? "team",
          caps: registryCaps as unknown as Array<{ name: string; teamOnly?: boolean }>,
          owns: (subject, person) => (db ? ownsSubject(db, subject, person) : false),
          onlyMe: (recordId) => (db ? onlyMeRecord(db, recordId) : false),
        });
      // the Vyre license (LICENSING.md): the keeper, the door hook, the Settings drivers and the renewal tick
      const lic = createDaemonLicense({
        dir: paths.root,
        rootKey: sealKey.key,
        clock: { now, ...(realClock.monotonic ? { monotonic: realClock.monotonic } : {}) },
        version: cfg.version,
        seats: () => peopleInPlaces(access.snap, db ?? undefined).size,
        free: () => db != null && isOwnComputer({ os: platform.os, host: cfg.host, peerKind: cfg.peerKind }) && onePerson(access.snap, db),
        env: process.env,
        // AbortSignal.timeout is the request deadline of a call out, not waiting in product logic
        fetch: async (url, init) => createGuardedFetch({ own: false })(url, { ...init, signal: AbortSignal.timeout(15_000) }),
        ...(o.license ?? {}),
        changed: async (state) => {
          if (!log || !space) return;
          await log.append({ id: `evt_license_${globalThis.crypto.randomUUID().replaceAll("-", "")}`, type: "license.changed", sv: 1, trace_id: ZERO_TRACE, actor: "svc_host", vis: "space", entity: "entity", entity_id: `space/${space}`, payload: { state } });
        },
      });
      recordOrigin({ db, keeper: lic.keeper, openedByOlder, people: [...access.snap.allPrincipals()].filter((p) => p.kind === "person" && p.status === "active").length });
      licenseRenew = lic.renewTick;
      const projectAbove = createProjectAbove({ dbs: [{ all: (sql, ...args) => db!.all(sql, ...args) }, { all: (sql, ...args) => spaceStore.open().tx.all(sql, ...args) }], chain: (id) => access.snap.chain(id) });
      /** The task a call opens, or the tasks with words from somewhere else in the place it opens. */
      const tasksIn = ({ type, id }: TaskShared): string[] => {
        if (type === "task") return [id];
        const under = (taskId: string): boolean => [taskId, ...projectAbove.projectsOver([{ kind: "task", id: taskId }])].some((x) => x === id || access.snap.chain(x)?.some((r) => r.id === id) === true);
        return projectAbove.rows("tasks_read", "SELECT DISTINCT task_id AS id FROM tasks_read").flatMap((r) => (under(String(r["id"])) ? [String(r["id"])] : []));
      };
      const maySee = (what: { type: string; id: string }, who: CtxSeed): boolean =>
        authorize(access.snap, { principal: who.principal.id, actingFor: who.actingFor, action: { perm: null, level: "view" }, resource: what, now: now() }).effect === "allow";
      upgradeReminder = () =>
        spaceCall
          ? remindUpgrade({
              keeper: lic.keeper,
              admins: () => [...access.snap.allPrincipals()].filter((p) => p.kind === "person" && p.status === "active" && access.snap.info(p.id)?.perms.has("server.update")).map((p) => p.id),
              call: spaceCall,
            })
          : Promise.resolve();
      const isLetInTv = (id: string): boolean => {
        if (!/^svc_[0-9a-f]{32}$/.test(id)) return false;
        try {
          const rows = db!.all("SELECT id FROM tv_screen WHERE paired_by IS NOT NULL") as { id: string }[];
          return rows.some((r) => tvService(r.id) === id);
        } catch {
          return false; // no TV was ever set up: the table is made on first use
        }
      };
      // the table is made when the first agent is: before that no agent has any id
      const agentRow = (id: string): boolean =>
        db!.all(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agents_agent'`).length > 0 && db!.all(`SELECT 1 FROM agents_agent WHERE "id" = ?`, id).length > 0;
      const ownAutomation = (id: string, person: string): boolean =>
        db!.all(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'automations_defs'`).length > 0 && db!.all(`SELECT 1 FROM automations_defs WHERE "id" = ? AND "owner_id" = ?`, id, person).length > 0;
      /** Who a question about a call is asked as: the person an agent works for, else the caller. */
      const behindCall = (who: { principal: { kind: string; id: string }; actingFor?: string | undefined }) => ({
        principal:
          who.actingFor === undefined
            ? (who.principal as { kind: "agent" | "person" | "service"; id: string })
            : { kind: "person" as const, id: who.actingFor },
      });
      const agentHidden = (id: string, principal: string, actingFor?: string): boolean => {
        const sees = (who: string, forWhom?: string): boolean =>
          authorize(access.snap, {
            principal: who,
            actingFor: forWhom,
            action: { perm: null, level: "view" },
            resource: { type: "agent", id },
            now: now(),
          }).effect === "allow";
        const row = access.snap.chain(id)?.[0] as { home?: string } | undefined;
        return !sees(actingFor ?? principal) || (row?.home !== undefined && !sees(principal, actingFor));
      };
      const chatsSeen = ownChat((asker) => {
        const as = { space: spaceId, principal: { kind: "person", id: asker } as unknown as typeof SYSTEM_PRINCIPAL, preAuth: true, origin: "hook" as const };
        return async (cap, input) => {
          const r = await invoke(cap, input, as);
          return r.status === "ok" ? r.output : undefined;
        };
      }, aloneIn, {
        everyone,
        readsChat: (people, chat) => people.every((person) => readsChat(person, chat)),
        nothingMissing,
        mayAll: (people, action, resource) =>
          people.every((person) => {
            try {
              return !staleFor(person) && mayOpen(person, action, resource);
            } catch {
              return false;
            }
          }),
      }, {
        // on their own access, unlike the calls above: what this person would get if they asked
        callAs: async (person, cap, input) => {
          if (staleFor(person)) return undefined;
          const r = await invoke(cap, input, { space: spaceId, principal: { kind: "person", id: person } as unknown as typeof SYSTEM_PRINCIPAL, origin: "hook" });
          return r.status === "ok" ? r.output : undefined;
        },
        madeIn: (id) => (db!.all("SELECT thread FROM automations_made_in WHERE automation_id = ?", id)[0] as { thread?: string } | undefined)?.thread,
      });
      // before the engine and chat have made their tables nothing was named
      const keysNamedIn = (threadId: string, agent: string, person: string): string[] => {
        try {
          return namedKeys({ all: (sql, ...args) => db!.all(sql, ...args) }, threadId, agent, person);
        } catch {
          return [];
        }
      };
      const invoke = createInvoke({
        owed,
        secrets: () => [token],
        scheduledHere: () => scheduledHere(),
        caps: indexCapabilities(caps),
        terminalSignIn: (person, device) =>
          (db!.all("SELECT class FROM devices_device WHERE id = ? AND person = ?", device, person)[0] as { class?: string } | undefined)?.class === "daemon",
        validateInput: (cap, v, input) => (extraCaps.has(cap) ? [] : validateInput(cap, v, input)),
        declared: (c, input, own) => {
          const kept = c.input ? withoutUndeclared(input, c.input, registry.$defs, (fields) => undeclared(c.name, fields)) : input;
          return own ? input : kept;
        },
        validateEvent: (name, payload) => (extraEvents.has(name) ? [] : validateEvent(name, payload)),
        authorize: (r) => {
          if (staleFor(r.principal))
            throw fail("internal.unavailable", ZERO_TRACE, {
              message: "Access is being re-checked on this server. Try again in a moment.",
            });
          return authorize(access.snap, r);
        },
        namedKeys: keysNamedIn,
        // before the chat module has made its tables there is no lent folder, and a read that fails lends nothing
        lentFolder: (threadId) => {
          try {
            return lentFolder({ all: (sql, ...args) => db!.all(sql, ...args) }, threadId);
          } catch {
            return undefined;
          }
        },
        inSeat: (seat, id) => !staleFor(id) && inSeat(access.snap, seat, id),
        namedOn: (taskId, id) => !staleFor(id) && letInByName(access.snap.grantsOn(taskId) ?? [], id, now()),
        everyone,
        members,
        readsChat,
        mailOpen,
        opensFields: (...a) => opensFields(...a),
        nothingMissing,
        aloneIn,
        membership: (principal, actingFor) =>
          (isMemberOrGuest(access.snap, principal) &&
            (actingFor === undefined || isMemberOrGuest(access.snap, actingFor))) ||
          // a TV that was let in may ask what its slides say even when they name no list; what it may count is still only what was shared with it
          (actingFor === undefined && isLetInTv(principal)),
        privateAgent: (agentId) => {
          try {
            const r = db!.all(
              `SELECT "kind", "runtime" FROM agents_agent WHERE "id" = ? AND "deletedAt" IS NULL`,
              agentId,
            )[0] as { kind?: string; runtime?: string } | undefined;
            return r !== undefined && (r.kind === "assistant" || r.runtime === "outside");
          } catch {
            return false;
          }
        },
        // an agent the person behind the call may not view, or one made in a private chat that the calling agent may not: it reads as not found (invoke.ts)
        // an agent's own folder hangs beside it and names it (gateway/agent-homes.ts)
        keptUnder: (id) => {
          for (const r of (access.snap.chain(id) ?? []) as { id: string; type: string; agent_home?: string }[]) {
            if (r.agent_home !== undefined) return r.agent_home;
            if (r.type === "agent" && r.id !== id) return r.id;
          }
          return undefined;
        },
        hidden: (resource, principal, actingFor) => resource.type === "agent" && resource.id !== null && agentHidden(resource.id, principal, actingFor),
        shapes: registry.$defs,
        // is a chat, run or agent that a call names there, and may this caller know of it (invoke.ts)? Each module says it of its own, judged as the person an agent works for
        sight: async (named, who, stops, seats) => {
          const as = behindCall(who);
          if (named.type === "agent") {
            if (named.id === who.principal.id) return "open";
            if (!agentRow(named.id)) return "gone";
            if (!agentHidden(named.id, who.principal.id, who.actingFor)) return "open";
            // a private agent that was brought into a chat is known to everybody who can open that chat
            return (await hookRunner.call("chat.agent_beside_me", { agentId: named.id }, as)) === true ? "open" : "shut";
          }
          if (named.type === "run")
            return (await hookRunner.call("runs.sight", { runId: named.id, stops, ...(who.principal.kind === "agent" ? { agent: who.principal.id } : {}) }, as)) as Sight;
          if (named.type === "task") return (await hookRunner.call("tasks.sight", { taskId: named.id }, as)) as Sight;
          const reaches = (): boolean =>
            authorize(access.snap, { principal: as.principal.id, action: { perm: null, level: "view" }, resource: { type: named.type, id: named.id }, now: now() }).effect === "allow";
          if (named.type === "automation") {
            if (access.snap.resource(named.id) !== undefined) return reaches() ? "open" : "shut";
            // a deleted one is its owner's to bring back
            return ownAutomation(named.id, as.principal.id) ? "open" : "gone";
          }
          if (named.type === "channel") {
            const seen = (await hookRunner.call("chat.channel_sight", { channelId: named.id, ...(seats ? { seats } : {}) }, as)) as Sight;
            return seen === "open" && guestKeptOut(access.snap, as.principal.id, { type: "channel", id: named.id }, now()) ? "shut" : seen;
          }
          const chat = named.type === "thread" ? named.id : chatOf(db!, named.type, named.id);
          if (chat === null) return "gone";
          const seen = (await hookRunner.call("chat.sight", { threadId: chat, ...(seats && named.type === "thread" ? { seats } : {}) }, as)) as Sight;
          if (seen === "open" && guestKeptOut(access.snap, as.principal.id, { type: "thread", id: chat }, now())) return "shut";
          // a reply or message whose chat is not there is nobody's to read
          return seen === "gone" && named.type !== "thread" ? "shut" : seen;
        },
        // work in a chat that keeps this caller out reads as not found (invoke.ts): the runs module knows the chat of a run, a reply and a helper
        chatShut: async (runId, who) =>
          who.principal.kind !== "service" &&
          (await hookRunner.call("runs.shut_to_me", { runId }, behindCall(who))) === true,
        // the read gate (Redaction for AI): every call an agent is behind hands back the redacted rendition of a file, or a refusal
        runReads: createRunReads((n, i) => hookRunner.call(n, i)),
        runTouches: async (runId, cap, input) => {
          const things = touchedBy(cap, input, (id) => access.snap.resource(id)?.type);
          if (things.length > 0) await hookRunner.call("runs.note_looked", { runId, things });
        },
        runShown: async (runId, cap, about, answer) => void (await hookRunner.call("runs.note_looked", { runId, things: shownTo(cap, about, answer, (id) => access.snap.resource(id)?.type) })),
        agentGate: createAgentGate({
          call: (n, i) => hookRunner.call(n, i),
          // settings.get is a capability, not a host call; anything but a plain "off" hides
          hiding: async () =>
            (await hidingSince(async () => {
              const r = await invokeRef("settings.get", { key: HIDE_SETTING }, { space: spaceId, principal: { ...SYSTEM_PRINCIPAL }, preAuth: true, origin: "hook" });
              if (r.status !== "ok") throw new Error("settings.get did not answer");
              return r.output;
            })) !== null,
          filing: privateFiling(opensTask),
          aloneIn,
          askedWords: async ({ person, ...a }) =>
            ((await hookRunner.call("engine.asked_words", { ...a, person }, { principal: { kind: "person", id: person } })) as { words: string[] }).words,
          warn: (msg, attrs) => sink.log({ space: spaceId, level: 40, msg, place: "agent-read", attrs }),
        }),
        typeOf: (id) => access.snap.resource(id)?.type,
        inClosedProject: (id, who) => {
          const kind = access.snap.chain(id)?.[0]?.type;
          if ((kind !== "task" && kind !== "file" && kind !== "folder" && kind !== "record") || maySee({ type: kind, id }, who)) return false;
          return projectAbove.projectsOver([{ kind, id }]).some((over) => !maySee({ type: "project", id: over }, who));
        },
        archived: createArchivedGuard({ over: projectAbove, sees: maySee }),
        goals: (goalGuard = createGoalGuard({ over: projectAbove, may: (person, level, id) => authorize(access.snap, { principal: person, action: { perm: null, level }, resource: { type: "project", id }, now: now() }).effect === "allow", sees: (person, id) => authorize(access.snap, { principal: person, action: { perm: null, level: "view" }, resource: { type: "folder", id }, now: now() }).effect === "allow", leftTo: (person, owner) => !everyone().includes(owner) && authorize(access.snap, { principal: person, action: { perm: "policy.manage", level: "manage" }, resource: { type: "space", id: space }, now: now() }).effect === "allow" })),
        taskWordsShut: async (shared, seed) => {
          const { type, to } = shared ?? { type: "task", to: null };
          const taskIds = shared === null ? [] : tasksIn(shared);
          if (shared !== null && taskIds.length === 0) return "open";
          const verdict = await hookRunner.call("tasks.words_shut", { taskIds, to, place: type === "task" ? readPlace(seed) : undefined, agent: seed.principal.id, asker: seed.actingFor }, behindCall(seed));
          return verdict === "open" || verdict === "ask" ? verdict : "shut";
        },
        agentOwner: (agentId) =>
          (db!.all("SELECT ownerId FROM agents_agent WHERE id = ? AND deletedAt IS NULL", agentId)[0] as { ownerId?: string } | undefined)?.ownerId,
        readAlone: async (seed, thread) => seed.actingFor !== undefined && chatsSeen.readAlone(seed.actingFor, thread),
        readByOthers: async (seed, thread) => seed.actingFor !== undefined && chatsSeen.othersRead(seed.actingFor, thread),
        closedThere: (asker, thread, things) => chatsSeen.closed(asker, thread, things),
        worksOn: (taskId, agent, chats) => {
          const at = taskPlacesOf(db!, () => false);
          return at.namedOn(taskId).some((n) => n.id === agent) || chats.includes(at.workerThreadOf?.(taskId) ?? "");
        },
        chatIsFor: (taskId, chats) => chats.includes(taskPlacesOf(db!, () => false).workerThreadOf?.(taskId) ?? "") || chats.some((chat) => access.snap.resource(chat)?.parent_id === taskId),
        namedThere: (asker, thread, id) => chatsSeen.named(asker, thread, id),
        noteOwnChat: async ({ principal, actingFor: asker, thread }) => {
          if (thread !== undefined && asker !== undefined) await chatsSeen.note(principal.id, asker, thread);
        },
        onlyOpened: (seed, goalId) => {
          const place = readPlace(seed);
          return place === undefined ? [] : onlyOpened(place, seed.principal.id, goalId, () => openersOfGoal(goalId));
        },
        goalOpeners: openersOfGoal,
        carriedYeses: carriedYeses(() => db!, now),
        chatPeople: (chat) => (db!.all("SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL ORDER BY principal", chat) as { principal: string }[]).map((r) => r.principal).join(","),
        goalAt: (goalId) => goalAt(db!, goalId),
        carriedReads: (seed) => {
          const place = readPlace(seed);
          if (place === undefined || seed.actingFor === undefined) return [];
          return peekReads(place, seed.principal.id, seed.actingFor).filter((r) => r.type !== "*").map((r) => `${r.type}:${r.id ?? ""}`);
        },
        siteAccess: (id) => (db!.all("SELECT access FROM sites_site WHERE id = ?", id)[0] as { access?: string } | undefined)?.access,
        siteOpenToOthers: (id, person) => {
          const site = db!.all("SELECT access, owner FROM sites_site WHERE id = ?", id)[0] as { access?: string; owner?: string } | undefined;
          return site?.access !== "private" || (site.owner !== person && site.owner?.startsWith("usr_") === true) || everyone().some((p) => p !== person && saveReach.opens(p, { type: "site", id }));
        },
        theirsAlone: (id, person, agentId) => {
          everyone(); // a list that is out of date is no answer
          const others = [...access.snap.allPrincipals()].filter((p) => (p.kind === "person" || p.kind === "agent") && p.status === "active" && p.id !== person && p.id !== agentId);
          // an agent on its own opens nothing, so a share with one is read from the shares themselves, on the thing and on what it is in
          const sharedOn = (at: string): boolean => (access.snap.chain(at) ?? []).filter((r) => r.type !== "space").flatMap((r) => access.snap.grantsOn(r.id) ?? []).some((g) => now() < g.exp && now() >= g.nb && now() <= g.na && (g.row.subject_kind === "actor" ? g.row.subject_id !== person && g.row.subject_id !== agentId : others.some((p) => access.snap.info(p.id)?.keys.has(g.key))));
          return closedBut(db!, id, person, (type, at) => !sharedOn(at) && !others.some((p) => saveReach.opens(p.id, { type, id: at })));
        },
        meant: (words) => everyone().filter((p) => mayMean(words, access.snap.info(p)?.p.name ?? "", p)),
        savedAutomation: (id) => savedAutomation(db!, id, everyone, (person) => authorize(access.snap, { principal: person, action: { perm: null, level: "view" }, resource: { type: "automation", id }, now: now() }).effect === "allow"),
        landsOn: (cap, input, seed, person) =>
          landsOn(db!, (name, x) => invoke(name, x, { space: spaceId, ...behindCall(seed), origin: "hook" }).then((r) => (r.status === "ok" ? r.output : Promise.reject(new Error(`${name} was held for approval`)))), cap, input, [person, seed.principal.id]),
        goalHeld: (goalId) => goalHeld(db!, goalId),
        widerPost: async (seed, input) => {
          const { actingFor: person } = seed;
          if (person === undefined) return null;
          // words from outside read in this chat, or above it (kernel law 6): such a post is not sent on the agent's own say, its person sees one card with the words and who reads them
          const outside = seed.outside !== undefined || (loaded.serving.get("gate") === "live" && [seed.thread, seed.from].some((t) => t !== undefined && outsideChats(db!, threadChain(t)).size > 0));
          const w = (await hookRunner.call("forum.wider", { person, agent: seed.principal.id, ...(seed.thread === undefined ? {} : { thread: seed.thread }), input }, behindCall(seed))) as WiderPost | null;
          return w === null ? null : { input: w.input, readers: w.readers, ...(outside ? { what: forumAsk(w, person, (id) => access.snap.info(id)?.p.name ?? "someone") } : {}) };
        },
        shutToAsker: async (seed) => {
          const { id: agent } = seed.principal;
          const { actingFor: asker } = seed;
          const place = readPlace(seed);
          // the quick look first: it also counts what the exact rule lets through (a team agent's own browser), never less
          if (place === undefined || asker === undefined || !shutTo(place, agent, asker)) return false;
          return (await hookRunner.call("tasks.words_shut", { taskIds: [], to: [{ kind: "person", id: asker }], place, agent, asker, seen: [`agent:${agent}`] }, behindCall(seed))) !== "open";
        },
        stepReadsShut: async (seed, { person, reads, land }) => {
          const under = Object.fromEntries([...(land?.places ?? []), ...reads].flatMap((p) => (p.id === null || !(p.type === "file" || p.type === "folder") ? [] : [[p.id, foldersOver(db!, p.id)]])));
          const agent = seed.step?.chosen?.agentId ?? seed.step?.wrote?.agentId ?? "";
          return (await hookRunner.call("tasks.words_shut", { taskIds: [], to: [], company: true, land: withPages(land, (id) => pagesShowing(db!, id)), under, agent, asker: person, reads }, { principal: { kind: "person", id: person } })) !== "open";
        },
        wroteFile: (cap, input, answer, by) => noteFileWrite(db!, cap, input, answer, by),
        carriedWordsShut: async (seed, ask) => {
          const { id: agent } = seed.principal;
          const { actingFor: asker } = seed;
          const place = readPlace(seed);
          if (place === undefined || asker === undefined) return "open";
          const seen = ask.seen ?? [];
          const reads = peekReads(place, agent, asker).filter((r) => !seen.includes(`${r.type}:${r.id ?? ""}`));
          const handed = (ask.closed || ask.factsOnly === true) && ask.counted !== undefined && handedIn(place, agent).length > 0;
          // what the writers of a file that goes along had read, in whatever chat (seams/file-reads.ts)
          const kept = readsOfFiles(db!, ask.from?.files ?? []).filter((r) => !seen.includes(`${r.type}:${r.id ?? ""}`));
          if (reads.length === 0 && !handed && kept.length === 0) return "open";
          // a Forum post, or a goal check-in, is read by the people of its place, who may be far fewer than the company
          const chat = ask.into ?? ask.inChat;
          const forum = ask.post === undefined ? null : ask.post.cap.startsWith("memory.") ? ((await hookRunner.call("memory.readers", ask.post.input, { principal: { kind: "person", id: asker } })) as string[] | null) : ask.post.readers !== undefined ? ask.post.readers : ((await hookRunner.call(readersHook(ask.post.cap), { ...ask.post, person: asker, agent, ...(seed.thread === undefined ? {} : { thread: seed.thread }) }, behindCall(seed))) as string[] | null);
          const readers = chat === undefined ? { company: true, land: withPages(ask.land, (id) => pagesShowing(db!, id)), ...(forum === null ? {} : { readers: forum }) } : { chat };
          const under = Object.fromEntries([...(ask.land?.places ?? []), ...reads, ...kept].flatMap((p) => (p.id === null || !(p.type === "file" || p.type === "folder") ? [] : [[p.id, foldersOver(db!, p.id)]])));
          const verdict = ask.closed && reads.length > 0 ? await hookRunner.call("tasks.words_shut", { taskIds: [], to: [], ...readers, under, home: seed.thread, place, agent, asker, seen }, behindCall(seed)) : "open";
          if (verdict !== "open" && verdict !== "ask") return "shut";
          const remembered = kept.length === 0 ? "open" : await hookRunner.call("tasks.words_shut", { taskIds: [], to: [], ...readers, under, home: seed.thread, agent, asker, reads: kept }, behindCall(seed));
          if (remembered !== "open" && remembered !== "ask") return "shut";
          if (handed) {
            const along = await textsOf(ask.from, insideOf(db!, others), (fileId, versionId) => dispatchSystem!("files.read", { fileId, ...(versionId === undefined ? {} : { versionId }), as: "text" }));
            // asked as the person: only they can open what memory keeps private for them. When it can not be asked, everything counts
            const facts = await factsOrAll(
              () => hookRunner.call("memory.handed_in", { place, agent, input: { said: ask.input, along: along.texts }, unread: along.unread }, { principal: { kind: "person", id: asker } }),
              (error) => sink.log({ space: spaceId, level: 40, msg: "the facts an agent was handed could not be compared with its words", place: "agent-read", attrs: { error } }),
            );
            const judge = async (thing: HandedFact["thing"]) => {
              const over = { ...under, ...(thing.type === "folder" && thing.id !== null ? { [thing.id]: foldersOver(db!, thing.id) } : {}) };
              const v = await hookRunner.call("tasks.words_shut", { taskIds: [], to: [], ...readers, under: over, home: seed.thread, agent, asker, reads: [thing] }, behindCall(seed));
              return v === "open" || v === "ask" ? v : ("shut" as const);
            };
            const found = await handedShut(facts, { seen, space: spaceId, spoken: ask.into !== undefined, judge });
            ask.counted?.(found.keys, found.words);
            // a yes to the fact does not cover what else was read: where the action would refuse that after the yes, nobody is asked
            const refusedAfter = async (): Promise<boolean> => {
              if (ask.checkedBy?.startsWith("tasks.")) return (await hookRunner.call("tasks.would_refuse", { cap: ask.checkedBy, input: ask.input, place, thread: seed.thread, agent, asker }, behindCall(seed))) === true;
              const at = ask.checkedIn !== undefined ? { chat: ask.checkedIn } : ask.checkedBy?.startsWith("memory.") && forum !== null ? { company: true, readers: forum } : null;
              if (at === null || peekReads(place, agent, asker).length === 0) return false;
              return (await hookRunner.call("tasks.words_shut", { taskIds: [], to: [], ...at, home: seed.thread, place, agent, asker }, behindCall(seed))) !== "open";
            };
            if (found.verdict === "ask" && (await refusedAfter())) return "shut";
            if (found.verdict !== "open") return found.verdict;
          }
          if (verdict === "ask" || remembered === "ask") return "ask";
          // a stranger's words leave the stranger's chat only on a yes: for an agent from outside, as for its posts
          return ask.guest && seed.readIn !== undefined && strangersElsewhere(db!, reads, ask.chat, threadChain) ? "ask" : "open";
        },
        handInRefused: (taskId, seed) => {
          const as = (who: ReturnType<typeof behindCall>, preAuth: boolean) => (cap: string, input: unknown) =>
            invoke(cap, input, { space: spaceId, ...who, preAuth, origin: "hook" }).then((r) => (r.status === "ok" ? r.output : Promise.reject(new Error(`${cap} was held for approval`))));
          return endRefusedRun({ asPerson: as(behindCall(seed), false), asVyre: as({ principal: { ...SYSTEM_PRINCIPAL } }, true) }, taskId, { agentId: seed.principal.id, thread: seed.thread }).catch((e: unknown) =>
            sink.log({ space: spaceId, level: 40, msg: "a run whose hand-in was refused could not be ended", place: "agent-read", attrs: { taskId, error: e instanceof Error ? e.message : String(e) } }),
          );
        },
        chatWordsShut: async (threadId, seed) => {
          const { id: agent } = seed.principal;
          const { actingFor: asker } = seed;
          const place = readPlace(seed);
          if (place === undefined || asker === undefined) return "shut";
          const reads = peekReads(place, agent, asker);
          if (reads.length === 0) return "open";
          const verdict = await hookRunner.call("tasks.words_shut", { taskIds: [], to: [], chat: threadId, place, agent, asker }, behindCall(seed));
          if (verdict !== "open") return verdict === "ask" ? "ask" : "shut";
          return strangersElsewhere(db!, reads, threadId, threadChain) ? "ask" : "open";
        },
        ...(loaded.serving.get("gate") === "live"
          ? {
              textSource: createTextSource({
                db: { all: (sql, ...args) => db!.all(sql, ...args), run: (sql, ...args) => db!.run(sql, ...args) },
                records: { all: (sql, ...args) => spaceStore.open().tx.all(sql, ...args) },
                now,
                guest: (who) => {
                  const info = access.snap.info(who);
                  return info?.guest === true ? (info.p.name ?? "") : undefined;
                },
                subject: (type) => textSubjects.get(type),
                threads: threadChain,
                mark: async (threads, source) => {
                  const r = await invokeRef("gate.taint.mark", { threads, source }, { space: spaceId, principal: { ...SYSTEM_PRINCIPAL }, preAuth: true, origin: "gate" });
                  if (r.status !== "ok") throw new Error("the mark was not saved");
                },
              }),
            }
          : {}),
        ...(loaded.serving.get("gate") === "live"
          ? {
              unwatched: unwatchedChange({ chain: threadChain, outside: readOutside((sql, ...a) => db!.all(sql, ...a)), all: (sql, ...a) => db!.all(sql, ...a) }),
              pageFiles: createPageFilesGuard({
                db: { all: (sql, ...args) => db!.all(sql, ...args) },
                readOutside: (thread) => outsideChats(db!, threadChain(thread)).size > 0,
                madeOutside: (ids) => showsOutside(db!, ids),
                read: (person, cap, input) => keyHostCallAs!(cap, input, person),
              }),
            }
          : {}),
        sourceGuard: createSourceGuard({
          db: { all: (sql, ...args) => db!.all(sql, ...args) },
          connectors: { all: (sql, ...args) => spaceStore.open().tx.all(sql, ...args) },
          authorize: (r) => authorize(access.snap, r),
          space: spaceId,
        }),
        recordAccess: createRecordAccess({
          store: () => spaceStore.open().store,
          snapshot: () => access.snap,
          now,
          fresh: () => !accessStale,
          refresh: () => syncAccess(true),
          rows: { all: (sql, ...a) => spaceStore.open().tx.all(sql, ...a) },
          warn: (info) =>
            sink.log({ space: spaceId, level: 40, msg: "records.read_mismatch", place: "read", attrs: { ...info } }),
        }),
        preview: {
          read: (token, cap, input, trace) => {
            if (!previews) throw fail("permission.no_grant", trace);
            return previews.read(token, cap, input, trace);
          },
        },
        resolveItem: (type, kind, value, person) => resolveVaultItem(db!, type, kind, value, person),
        opensForApp: (input) => connectorPort.opensForApp(input),
        // a Vault item this person cannot see: another person's Mine item (hidden even from an admin, as the Vault hides it), or one they may not use
        // an agent's own report on the task it holds, in a task thread an Automation's outside-started Run made (submit, ask, block, its notes, a post in that thread): it acts on nothing
        // outside the task, so Ask first does not stop it there (lead 12 Nov, pass 2: an outside-started Run must be able to finish); every other write in that thread still asks
        ownTaskReport: async (cap, input, seed) => {
          if (seed.principal.kind !== "agent" || !seed.thread || !OWN_TASK_REPORTS.has(cap.name)) return false;
          const at = await automationTaskOfThread(seed.thread);
          if (at === null || !at.outside) return false;
          const i = (input ?? {}) as { taskId?: unknown; threadId?: unknown };
          return cap.name === "chat.post" ? i.threadId === seed.thread : i.taskId === at.taskId;
        },
        vaultHidden: (itemId, person) => {
          try {
            const r = db!.all(
              `SELECT "scope", "owner" FROM vault_meta WHERE "id" = ? AND "deleted_at" IS NULL`,
              itemId,
            )[0] as { scope?: string; owner?: string } | undefined;
            if (!r) return "other";
            if (r.scope === "mine") return r.owner !== person ? "mine" : false;
            return authorize(access.snap, {
              principal: person,
              action: { perm: null, level: "use" },
              resource: { type: "vault_item", id: itemId },
              now: now(),
            }).effect !== "allow"
              ? "other"
              : false;
          } catch {
            return "other";
          }
        },
        // F76: the first call of an Assistant born while its person was not yet in the snapshot meets the Space it is owed, never the birth (the pass also runs after every sync; this is the read path that makes it certain)
        agentReady: async (id) => {
          const known = access.snap.info(id);
          if (known && known.roleNames !== "Guest") return;
          // an agent that is still a Guest after the heal is most likely a Guest by right (its person is one): for half a minute its calls do not pay for the heal again
          if (known && Date.now() - (guestByRight.get(id) ?? 0) < 30_000) return;
          // not in the snapshot yet: the agent is in the middle of its birth (its row can be read the instant it is written, access learns of it a moment later) only when the agents module holds it
          if (!known && (db?.all(`SELECT 1 FROM agents_agent WHERE "id" = ?`, id) ?? []).length === 0) return;
          await Promise.all([...commitsInFlight]);
          if (!access.snap.info(id)) await syncAccess();
          if (access.snap.info(id)?.roleNames === "Guest") {
            await healAgents();
            if (access.snap.info(id)?.roleNames === "Guest") guestByRight.set(id, Date.now());
            else guestByRight.delete(id);
          }
        },
        ensureResource: async (r) => {
          if (
            (r.type === "conversation" || r.type === "mail_message" || r.type === "calendar_event") &&
            r.id !== null
          ) {
            await ensureRow(r.type, r.id);
            return;
          }
          if (r.type === "thread" && r.id !== null) {
            // a thread another call has only just made: its row is there and access learns of it when that call's commit is synced. Wait for that commit (read-your-writes), not for a clock
            const threadId = r.id;
            await settleRegistration({
              known: () => access.snap.resource(threadId) !== undefined,
              rowExists: () => {
                try {
                  return (db!.all("SELECT 1 FROM chat_thread WHERE id = ?", threadId) as unknown[]).length > 0;
                } catch {
                  return false;
                }
              },
              inFlight: () => [...commitsInFlight],
              writing: () => exportMutationsInFlight > 0,
              yieldOnce: () => new Promise<void>((done) => setImmediate(done)),
            });
            await ensureThreadInChannel(r.id);
            return;
          }
          if (r.type === "channel" && r.id !== null) {
            await ensureChannelOutOfChat(r.id);
            return;
          }
          const key =
            r.type === "connector" ? r.id : r.id === null && r.type === "connection" ? (r.parent ?? null) : null;
          if (key && builtinConnectors.has(key)) await ensureBuiltinConnector(key);
        },
        askCheck: (cap) => loaded.askCheck(cap),
        handler: (cap, v) =>
          whoamiWithDeferred(
            cap,
            (() => {
              const original = o.extra?.handlers?.[cap] ?? hookRunner.handlers[cap] ?? loaded.handler(cap, v);
              // Count a public content/access mutation before its handler writes, including the interval before its log commit.
              const mutation =
                !isExportItself(cap) &&
                publicExportCaps.has(cap) &&
                publicExportCaps.get(cap) !== "read" &&
                /^(records|schema|files|chat|threads|channels|settings|spaces|access|projects|tasks|agents|esign|sources|connectors|kits|members|identity|devices|network)\./.test(
                  cap,
                );
              const h: Handler | undefined =
                original && mutation
                  ? async (ctx, input) => {
                      exportMutationRevision++;
                      exportMutationsInFlight++;
                      try {
                        return await original(ctx, input);
                      } finally {
                        exportMutationsInFlight--;
                        exportMutationRevision++;
                      }
                    }
                  : original;
              if (h && cap === "access.view_as")
                return ((ctx, input) =>
                  h(
                    {
                      ...ctx,
                      preview: {
                        issue: (person: string) => {
                          const sid = (ctx as typeof ctx & { sessionId?: string }).sessionId;
                          if (!previews || ctx.principal.kind !== "person" || ctx.actingFor || !sid || !ctx.device)
                            throw fail("permission.no_grant", ctx.trace.traceId, {
                              message: "Sign in on a device to open a shared record preview.",
                            });
                          return previews.issue(
                            { person: ctx.principal.id, sessionId: sid, device: ctx.device },
                            person,
                            ctx.trace.traceId,
                          );
                        },
                      },
                    } as typeof ctx,
                    input,
                  )) as Handler;
              if (h && ["logs.query", "logs.trace", "logs.spans", "logs.export"].includes(cap))
                return ((ctx, input) => {
                  sink.flush();
                  return cap === "logs.export"
                    ? h({ ...ctx, exports: ownedExports.forExecution(cap, ctx) } as typeof ctx, input)
                    : h(ctx, input);
                }) as Handler;
              if (h && ["logs.export", "health.support_bundle", "audit.export"].includes(cap))
                return ((ctx, input) =>
                  h({ ...ctx, exports: ownedExports.forExecution(cap, ctx) } as typeof ctx, input)) as Handler;
              if (h && ["backup.export_start", "backup.export_status"].includes(cap))
                return ((ctx, input) =>
                  h({ ...ctx, ownerArchive: ownerArchives.forExecution(cap, ctx) } as typeof ctx, input)) as Handler;
              if (h && (cap === "files.get" || cap === "files.read"))
                return (async (ctx, input) =>
                  ownedExports.has(String((input as { fileId?: unknown })?.fileId ?? ""))
                    ? ownedExports.read(cap, ctx, input)
                    : ownerArchives.has(String((input as { fileId?: unknown })?.fileId ?? ""))
                      ? ownerArchives.read(cap, ctx, input)
                      : h(ctx, input)) as Handler;
              // The one internal call a module may make with the host's own authority: devices -> sync.epoch.bump (a device was revoked, its replica must purge). The person revoking their own
              // device holds no sync grant, and a revoke that cannot purge would leave the copy on the device. Nothing else is widened: every other ctx.call keeps the caller's authority.
              const mod = h ? (capIndex?.get(cap)?.module ?? "") : "";
              // identity opens a device session at sign-in by calling devices.register, which only the server itself may do (P-SEC_08): that one call, from identity, runs as the host. Nothing else is widened.
              if (h && mod === "identity")
                return ((ctx, input) =>
                  h(
                    {
                      ...ctx,
                      ...peopleExtras?.(mod, ctx),
                      call: (name: string, callInput: unknown, opts?: unknown) =>
                        name === "devices.register"
                          ? system(name, callInput, ctx.trace)
                          : (ctx.call as (n: string, i: unknown, o?: unknown) => Promise<unknown>)(
                              name,
                              callInput,
                              opts,
                            ),
                    } as typeof ctx,
                    input,
                  )) as Handler;
              // accepting an invite: the person proved the code, and the invite's role, groups and starting places were the inviter's to give. Those join effects run as the host, not as the signed-out caller.
              if (h && cap === "members.accept")
                return (async (ctx, input) => {
                  const out = await h(
                    {
                      ...ctx,
                      ...peopleExtras?.(mod, ctx),
                      call: (name: string, callInput: unknown) => system(name, callInput, ctx.trace),
                    } as typeof ctx,
                    input,
                  );
                  // ruling 86: everyone has one local Personal calendar from the day they join
                  const person = (out as { personId?: unknown } | null)?.personId;
                  if (typeof person === "string") await ensurePersonalCalendar(person);
                  return out;
                }) as Handler;
              // somebody is suspended or removed: what follows for that one person runs as the host (seams/leaver.ts), so the right to remove people is enough to finish it
              if (h && LEAVER_CAPS.has(cap))
                return ((ctx, input) =>
                  h(
                    {
                      ...ctx,
                      ...peopleExtras?.(mod, ctx),
                      call: callForLeaver(
                        cap,
                        String((input as { personId?: unknown } | null)?.personId ?? ""),
                        ctx.call as (n: string, i: unknown, o?: unknown) => Promise<unknown>,
                        (n, i) => system(n, i, ctx.trace),
                      ),
                    } as typeof ctx,
                    input,
                  )) as Handler;
              // handing an agent to another person: ownership of the agent and its folder moves with the host's authority (ruling 88). The call itself was authorized (manage on the agent, and the Gate for a non-person);
              // only this one call from this one capability is widened, and it is the host-only access.transfer_ownership
              if (h && cap === "agents.set_owner")
                return (async (ctx, input) => {
                  // who pressed it: a private agent changes hands only when its own person did
                  const acting = (ctx as { actingFor?: string | { id: string } }).actingFor;
                  const by = (typeof acting === "string" ? acting : acting?.id) ?? ctx.principal.id;
                  const out = await h(
                    {
                      ...ctx,
                      call: (name: string, callInput: unknown, opts?: unknown) =>
                        name === "access.transfer_ownership"
                          ? hookRunner.call(name, { ...(callInput as object), by })
                          : (ctx.call as (n: string, i: unknown, o?: unknown) => Promise<unknown>)(
                              name,
                              callInput,
                              opts,
                            ),
                    } as typeof ctx,
                    input,
                  );
                  // the files inside follow in the same step
                  await syncAccess(true);
                  return out;
                }) as Handler;
              // changing a project's roles (a Lead, or a Space owner or admin who holds no grant on the project's things): the call was authorized by projects, which checked the right. The grants it writes or takes back
              // run as the host, and only a grant that carries this project's own source (project:<id>); the access module then lets the host write it only on the project or on a resource already carrying that source.
              // The project's own channel follows its roles the same way: putting a person or an agent in it, or taking them out, runs as the host, and only for this project's own channel (read from
              // the projects table, never from the input), so a project remove takes away everything the project gave whoever presses it, provided they may change the project's roles.
              // projects.teammates.create keeps its shares as the caller (who must manage the project, checked first): as the host, a share on a resource that carries no project grant yet is a
              // delegation the host cannot make. Only its calls on the project's OWN channel run as the host, so a teammate made by the owner's Assistant (Manage on the project through its person,
              // which does not reach the channel) is in the project's channel
              // projects.create the same: its first members go into the channel it just made, as the host, while its shares stay the caller's
              const sharesAsHost = cap !== "projects.teammates.create" && cap !== "projects.create";
              if (
                h &&
                (cap === "projects.members.set" ||
                  cap === "projects.members.remove" ||
                  cap === "projects.teammates.remove" ||
                  cap === "projects.teammates.create" ||
                  cap === "projects.create")
              )
                return ((ctx, input) => {
                  const projectId = String((input as { projectId?: unknown } | null)?.projectId ?? "");
                  const source = `project:${projectId}`;
                  const own = (): string | null => {
                    try {
                      return (
                        (
                          db!.all(`SELECT "channelId" FROM projects_project WHERE "projectId" = ?`, projectId)[0] as
                            | { channelId?: string | null }
                            | undefined
                        )?.channelId ?? null
                      );
                    } catch {
                      return null;
                    }
                  };
                  // projects.create has no project id yet: its own channel is the one this very call makes (channels.create, answered to it)
                  const made = new Set<string>();
                  const raised = (name: string, callInput: unknown): boolean => {
                    const i = (callInput ?? {}) as { source?: unknown; channelId?: unknown };
                    if (sharesAsHost && (name === "access.share" || name === "access.unshare") && i.source === source)
                      return true;
                    return (
                      CHANNEL_FOLLOWS.has(name) &&
                      typeof i.channelId === "string" &&
                      (made.has(i.channelId) || (projectId !== "" && i.channelId === own()))
                    );
                  };
                  const isLeadField = (name: string, callInput: unknown): boolean => {
                    if (cap !== "projects.members.set" && cap !== "projects.members.remove") return false;
                    const i = (callInput ?? {}) as { recordId?: unknown; patch?: object };
                    const lead = name === "records.update" && Object.keys(i.patch ?? {}).join() === "lead";
                    if (name !== "records.get" && !lead) return false;
                    const its = db!.all(`SELECT "recordId" FROM projects_project WHERE "projectId" = ?`, projectId);
                    return typeof i.recordId === "string" && its[0]?.["recordId"] === i.recordId;
                  };
                  const pass = ctx.call as (n: string, i: unknown, o?: unknown) => Promise<unknown>;
                  const asWhoSaidYes = async (person: string, name: string, callInput: unknown): Promise<unknown> => {
                    const by = { principal: { kind: "person" as const, id: person }, forAgent: ctx.principal.id, auditAll: true };
                    const r = await invoke(name, callInput, { space: spaceId, ...by, origin: "gate", trace: ctx.trace, depth: ctx.depth + 1, callerCap: cap, callerModule: "projects" });
                    if (r.status !== "ok") throw fail("permission.no_grant", ctx.trace.traceId);
                    return r.output;
                  };
                  // a closed chat is for the people in it: the project brings nobody in for somebody outside (host/src/seams/project-chat-people.ts)
                  const chat = own();
                  const adds = cap === "projects.members.set" ? String((input as { principal?: unknown }).principal ?? "") : undefined;
                  const seatsOne = cap === "projects.teammates.create" || (adds !== undefined && /^(usr|agt)_/.test(adds));
                  const seats =
                    chat !== null && seatsOne
                      ? seatRule({
                          ask: async () => (await hookRunner.call("chat.may_seat", { channelId: chat, ...(adds ? { adds } : {}) }, behindCall(ctx))) as Seat,
                          byPerson: ctx.principal.kind === "person",
                          callerCap: ctx.callerCap,
                          takesOver: cap === "projects.members.set" && takesOver(ctx, input),
                          traceId: ctx.trace.traceId,
                        })
                      : null;
                  return h(
                    {
                      ...ctx,
                      call: async (name: string, callInput: unknown, opts?: unknown) => {
                        await seats?.check();
                        if (raised(name, callInput)) {
                          const way = seats?.way(name) ?? "program";
                          if (way === "skip") return {};
                          if (way === "caller") return pass(name, callInput, opts);
                          return system(name, callInput, ctx.trace).catch((e: unknown) => {
                            const code = (e as { error?: { code?: string } } | null)?.error?.code;
                            const person = rolePerson(ctx);
                            if (person === undefined || !triesAsPerson({ cap, name, person, code })) throw e;
                            return ctx.principal.kind === "person" ? pass(name, callInput, opts) : asWhoSaidYes(person, name, callInput);
                          });
                        }
                        const out = await pass(name, callInput, opts).catch((e: unknown) => {
                          // a project's own page may be closed to the Lead who changes its roles: who leads is written there all the same, and nothing else is
                          const code = (e as { error?: { code?: string } } | null)?.error?.code;
                          // a Lead who just took themselves off is outside by now, so the page reads as not there
                          if ((code !== "permission.no_grant" && code !== "permission.not_found") || !isLeadField(name, callInput)) throw e;
                          return system(name, callInput, ctx.trace);
                        });
                        if (cap === "projects.create" && name === "channels.create") {
                          const id = (out as { channel?: { channelId?: unknown } } | null)?.channel?.channelId;
                          if (typeof id === "string") made.add(id);
                        }
                        return out;
                      },
                    } as typeof ctx,
                    input,
                  );
                }) as Handler;
              // leaving a chat or a channel, or being taken out of one, or an agent taken out: what the membership gave (grants tagged chat:<thread>, written when the person or agent came in) is taken
              // back as the host, because the person leaving may not be the one who gave them. The call itself was authorized; only access.unshare with a chat: source is widened (modules/chat/handlers/owned.ts).
              if (h && (CHAT_LEAVES.has(cap) || CHAT_GIVES.has(cap))) {
                const leaves = CHAT_LEAVES.has(cap);
                // the call itself was authorized (who may take people out of this channel); only this one step runs as the host. With no person who takes over, the Space's owner has the channel
                const endsManaging = async (i: { heir?: string }): Promise<unknown> => {
                  const out = await hookRunner.call("access.taken_out", { ...i, heir: i.heir ?? access.owner() ?? undefined });
                  await syncAccess(true);
                  return out;
                };
                return ((ctx, input) =>
                  h(
                    {
                      ...ctx,
                      call: (name: string, callInput: unknown, opts?: unknown) =>
                        name === "access.taken_out" && CHAT_TAKES_OUT.has(cap)
                          ? endsManaging(callInput as { heir?: string })
                          : chatHostCall(name, callInput, leaves, cap)
                          ? system(name, callInput, ctx.trace)
                          : (ctx.call as (n: string, i: unknown, o?: unknown) => Promise<unknown>)(
                              name,
                              callInput,
                              opts,
                            ),
                    } as typeof ctx,
                    input,
                  )) as Handler;
              }
              if (h && peopleExtras?.(mod, {}))
                return ((ctx, input) => h({ ...ctx, ...peopleExtras!(mod, ctx) } as typeof ctx, input)) as Handler;
              if (!h || !cap.startsWith("devices.")) return h;
              const wrapped: Handler = (ctx, input) =>
                h(
                  {
                    ...ctx,
                    call: (name, callInput, opts) =>
                      name === "sync.epoch.bump" ? system(name, callInput, ctx.trace) : ctx.call(name, callInput, opts),
                  } as typeof ctx,
                  input,
                );
              return wrapped;
            })(),
          ),
        services: hostServices({
          base: (seed, cap) => loaded.services(seed, hookRunner.serviceCap(cap)),
          seal,
          queue: scheduleQueue,
          blobs,
          readAs,
          wordsAlong,
          moveLook,
          keys: { started: () => idem.started(now()), release: (k) => idem.clearStarted(k) },
          vault: (seed) =>
            createVaultService((c, i, sd) => invokeRef(c, i, sd), spaceId, seed, {
              fill: (h, into, at) => filler.fill(h, into, at),
              now,
            }),
        }),
        idem,
        rate: createRateLimiter(),
        now,
        log: sinkLog,
        ...(gate ? { gate } : {}),
        personal,
        license: lic.door,
        // P-H_16: an object a call creates is a resource in the same commit, so it is authorizable at once
        resources: createResourceRegistrar({
          events: registry.events,
          exists: (id) => access.snap.resource(id) !== undefined,
          resource: (id) => access.snap.resource(id),
          personal: cfg.spaceKind === "personal",
          agentHome: (id) => homeScopeOf(db!, id)?.homeFolder ?? null,
          places: taskPlacesOf(db!, (agentId) => access.snap.openToEveryone(agentId, now())),
          grantsOn: (id) => liveGrants(access.snap, id),
          postingOf: (id) => postingGrants(access.snap.allGrantRecs(), id),
        }),
        madeFor: {
          clears: (agentId, resourceId) => {
            const who = access.snap.info(agentId);
            return !!who && who.p.status === "active" && access.snap.effectiveLabel(resourceId) <= who.clearance;
          },
          inMine: (resourceId) => {
            const chain = access.snap.chain(resourceId);
            const root = chain?.[chain.length - 1];
            return !!root && root.type === "vault_folder" && root.parent_id === null;
          },
        },
        principals: createPrincipalRegistrar({
          exists: (id) => access.snap.info(id) !== null,
          mayShareAll: (person) => mayShareWithEveryone(access.snap, person),
          levelOf: (person, space) => {
            const may = (level: "edit" | "view"): boolean =>
              authorize(access.snap, {
                principal: person,
                action: { perm: null, level },
                resource: { type: "space", id: space },
                now: now(),
              }).effect === "allow";
            return may("edit") ? "edit" : may("view") ? "view" : "none";
          },
        }),
        commit: trackCommit(
          withEventIds(async (b) => {
            const trace = b.events[0]?.traceId ?? ZERO_TRACE;
            if (chainBroken)
              throw fail("internal.unavailable", trace, {
                message:
                  "The event log failed verification, so this server is not accepting changes. Run vyre-server doctor.",
              });
            // before the log has them: a listener may be handed the change as soon as it is there
            if (b.thread) eventChats.note(b.events.map((e) => e.id), b.thread);
            recordFiles.note(b);
            const stored = await Promise.all(b.events.map((e) => log!.append(toNew(e))));
            const out = stored.map((s, i) => fromStored(s, b.events[i]!));
            for (const s of stored) {
              access.fold(s);
              if (isAccessEvent(s.type)) accessPending.push(toAccessEvent(s));
            }
            headSeq = Math.max(headSeq, ...out.map((e) => e.seq));
            // a change the sync is not handed (a policy, a grant edited) still forgets what agents could read again from memory
            if (stored.some((s) => touchesAccess(s.type) && !isAccessEvent(s.type))) forgetKept();
            if (stored.some((s) => touchesAccess(s.type))) await syncAccess(true);
            // a new artifact's folder follows the artifact in the access tree, now that the artifact is a resource (see adoptArtifactFolder)
            for (const e of b.events)
              if (e.type === "site.created" || e.type === "site.published") {
                const siteId = (e.payload as { siteId?: unknown }).siteId;
                const row =
                  typeof siteId === "string"
                    ? (db?.all(
                        "SELECT owner, target_folder FROM sites_site WHERE id = ? AND kind = 'artifact'",
                        siteId,
                      )[0] as { owner?: string; target_folder?: string | null } | undefined)
                    : undefined;
                if (typeof siteId === "string" && row?.target_folder)
                  await adoptArtifactFolder(row.target_folder, siteId, row.owner ?? "");
              }
            for (const e of b.events)
              if (e.type === "agent.created" || e.type === "agent.privacy_set")
                await grantOwnPlaces?.((e.payload as { ownerId?: string }).ownerId ?? "");
            if (b.audit) recordAudit(b.audit);
            return out;
          }),
        ),
        stayedClosed: recordFiles.notice,
        audit: (r) => recordAudit(r),
        // K5, fail closed: with the audit module deferred nothing that leaves the Space may begin (seams/audit.ts beginRecorder)
        begin: beginRecorder(loaded.moduleExports.get("audit"), recordAudit),
        // ctx.http is reads only for a capability not declared outward. The host records first: each non-outward capability that still writes through ctx.http is a capability that must say it leaves the Space,
        // and the door cannot enforce until they do. The list is the log lines "http write by a capability not declared outward" (once per capability and method).
        // a module that does not write through ctx.http today is enforced: its non-outward capabilities may only read. The modules that do are counted until they are moved (http-writers.ts)
        httpWrites: (c) => (HTTP_WRITER_MODULES.has((c as { module?: string }).module ?? c.name.split(".")[0]!) ? "record" : "enforce"),
        onHttpWrite: (a) => {
          const key = `${a.cap}:${a.what}`;
          if (loggedHttpWrites.has(key)) return;
          loggedHttpWrites.add(key);
          sinkLog.warn("http write by a capability not declared outward", { cap: a.cap, what: a.what });
        },
        publish: (events) => {
          // the owner claimed the Space (their keys were stored): the link is spent, so the file that held it goes too
          if (
            claim &&
            events.some(
              (e) =>
                e.type === "keys.stored" &&
                (e.payload as { personId?: string } | undefined)?.personId === access.owner(),
            )
          ) {
            claim = null;
            try {
              fs.rmSync(path.join(paths.logDir, "claim-link.txt"), { force: true });
            } catch {
              /* already gone */
            }
            // ruling 86: the claim also makes sure the owner has their Personal calendar (covers a start where the calendar module was not ready). It reads first, so nothing is duplicated.
            void ensurePersonalCalendar(access.owner() ?? "");
          }
          // an erase has started: the copy made before the upgrade holds what the person asked to have erased, so it goes now, not at the next check (upgrade-backup.ts)
          // and when it ends the check runs again, which counts this erase and so also catches a copy made after it started (the six-hourly job stays as the safety net)
          if (events.some((e) => e.type === "erase.completed"))
            void pruneCopiesNow?.().catch((e: unknown) => sink.log({ space: space ?? "-", level: 40, msg: "upgrade: the copy could not be checked after an erase", place: "upgrade", attrs: { error: e instanceof Error ? e.message : String(e) } }));
          if (events.some((e) => e.type === "erase.started"))
            void removeAllPreUpgradeCopies(paths.root)
              .then((gone) => {
                if (gone.length > 0) sink.log({ space: space ?? "-", level: 30, msg: "upgrade: the copy made before the upgrade was removed because an erase started", place: "upgrade", attrs: { copies: gone.length } });
              })
              .catch((e: unknown) => sink.log({ space: space ?? "-", level: 50, msg: "upgrade: the copy made before the upgrade could not be removed after an erase started", place: "upgrade", attrs: { error: e instanceof Error ? e.message : String(e) } }));
          recent.push(...events);
          if (recent.length > RING) recent.splice(0, recent.length - RING);
          hub?.publish(spaceId, events);
          // a session that ended, or a person who can no longer act: their open sockets close now, so no more events or answers reach them (every call frame is also checked, ws.ts `live`)
          for (const e of events) {
            const p = (e.payload ?? {}) as { sessionId?: unknown; principalId?: unknown; personId?: unknown };
            const pp = p as { person?: unknown };
            if (e.type === "session.revoked" && typeof p.sessionId === "string")
              endLive(
                { sessionId: p.sessionId, ...(typeof pp.person === "string" ? { person: pp.person } : {}) },
                false,
              );
            else if (e.type === "principal.suspended" && typeof p.principalId === "string")
              endLive({ person: p.principalId }, true);
            else if (e.type === "member.removed" && typeof p.personId === "string")
              endLive({ person: p.personId }, true);
          }
          // someone left a chat or lost a grant: whoever was watching a reply being written is asked about again before the next piece reaches them
          if (events.some((e) => READER_LOSS.test(e.type))) engineSeam?.forgetReaders?.();
          // a computer removed from the Space loses its live-view socket this instant
          for (const e of events)
            if (e.type === "network.server_removed") {
              const id = (e.payload as { serverId?: unknown } | undefined)?.serverId;
              if (typeof id === "string") computeStream.closeNode(id);
            }
          if (consumersReady)
            void hookRunner.pump().catch((e: unknown) =>
              sink.log({
                space: spaceId,
                level: 30,
                msg: "hooks.pump_failed",
                place: "hooks",
                attrs: { error: e instanceof Error ? e.message : String(e) },
              }),
            );
          void projectionRunner.pump().catch((e: unknown) =>
            sink.log({
              space: spaceId,
              level: 30,
              msg: "projections.pump_failed",
              place: "projections",
              attrs: { error: e instanceof Error ? e.message : String(e) },
            }),
          );
        },
        onSpan: invokeLog.onSpan,
      });

      // A job the host itself scheduled (a webhook retry from the events consumer) runs as the host service, which authorize does not know: it is pre-authorized like the hook that scheduled it.
      const runAsScheduled = invokeRunner(invoke);
      runScheduled = (call) =>
        call.principal.id === SYSTEM_PRINCIPAL.id
          ? invoke(call.cap, call.input, {
              space: call.space,
              principal: call.principal,
              preAuth: true,
              origin: "schedule",
              ...(call.traceId ? { trace: { traceId: call.traceId, spanId: "0".repeat(16) } } : {}),
            }).then(() => undefined)
          : runAsScheduled(call);
      invokeRef = invoke;
      spaceCall = async (cap, input) => {
        const r = await invoke(cap, input, { space: space!, principal: { ...SYSTEM_PRINCIPAL }, preAuth: true, origin: "seam" });
        if (r.status !== "ok") throw new Error(`${cap} was held for a person instead of running`);
        return r.output;
      };
      gitProxy = createGitProxy({
        spoolDir: path.join(paths.root, "git-spool"),
        space: spaceId,
        now,
        invoke: (cap, input, seed) => invokeRef(cap, input, seed),
        fill: (h) => ownGit.fill(h) ?? githubFill(h),
        ...(o.gitUpstream ? { upstream: o.gitUpstream } : {}),
        ...(o.gitParkMs ? { parkMs: o.gitParkMs } : {}),
        base: () => publicOrigin()?.origin ?? `http://127.0.0.1:${boundPort}`,
        log: (msg, attrs) => sink.log({ space: spaceId, level: 30, msg, place: "git", ...(attrs ? { attrs } : {}) }),
        gate: {
          head: async () => (log ? (await log.currentHead()).seq : 0),
          since: async (seq) =>
            log
              ? (await log.read({ type: "gate.*", after: seq, limit: 200 })).map((e) => ({
                  seq: e.seq,
                  name: e.type,
                  payload: (() => {
                    try {
                      return JSON.parse(new TextDecoder().decode(e.payload)) as Record<string, unknown>;
                    } catch {
                      return {};
                    }
                  })(),
                }))
              : [],
        },
      });
      closers.push(() => {
        gitProxy = null;
      });
      const mcpExports = loaded.moduleExports.get("mcp");
      const makeMcp = mcpExports?.["createMcpRuntime"];
      if (typeof makeMcp === "function") {
        const unbindServer = mcpExports?.["bindServer"];
        const unbindEndpoint = mcpExports?.["bindEndpoint"];
        stopMcpRuntime = () => {
          mcpRuntime = null;
          if (typeof unbindServer === "function") unbindServer(null);
          if (typeof unbindEndpoint === "function") unbindEndpoint(null);
        };
        startMcpRuntime = (port) => {
          stopMcpRuntime?.();
          const local = `http://127.0.0.1:${port}/mcp`;
          mcpRuntime = (makeMcp as (o: Record<string, unknown>) => McpRuntime)({
            db,
            space: spaceId,
            personal: cfg.spaceKind === "personal",
            invoke: invokeRef,
            now,
            // the address outside tools use: the Space's public one, which a claimed phone name can change while the daemon runs, else this computer
            endpoint: () => ({
              url: `${publicOrigin()?.origin ?? `http://127.0.0.1:${port}`}/mcp`,
              loopbackUrl: local,
            }),
            active: (agentId: string, person: string) =>
              access.snap.principal(agentId)?.status === "active" && access.snap.principal(person)?.status === "active",
            // a setup grant stops applying the moment its giver no longer holds the manage right (modules/mcp/setup-grant.ts)
            manages: (person: string) => access.snap.info(person)?.perms.has("access.manage") === true,
            spaceName: async () =>
              ((await dispatchSystem?.("spaces.get", {})) as { space?: { name?: string } } | undefined)?.space?.name ??
              cfg.spaceName ??
              "this Space",
            system: (cap: string, input: unknown) =>
              dispatchSystem ? dispatchSystem(cap, input) : Promise.reject(new Error("the server is starting")),
            // where a person allows it in a browser: an address set by hand, else this same one when the app is served from here
            ...(process.env["VYRE_WEB_APP"]
              ? { webApp: process.env["VYRE_WEB_APP"] }
              : (o.appDir !== undefined ? o.appDir : defaultAppDir())
                ? { webApp: "" }
                : {}),
          });
        };
        closers.push(() => stopMcpRuntime?.());
      }
      // the pass in flight ends, or is let go at the bound, before the databases close (stop() has already closed the runner; this covers a boot that fails part way)
      closers.push(() => hookRunner.close(HOOKS_STOP_MS).catch(() => {}));
      closers.push(() => projectionRunner.pump().catch(() => {}));
      await hookRunner.start();
      // One sync at a time. Each access.sync call reads the module's tables when it begins and returns a snapshot of what it read plus its own events; two overlapping calls each missed the other's
      // events, and whichever was adopted last could drop a record's resource, so a read that followed a create answered "Access changed while reading". Run one after another, each begins where the last ended.
      let syncChain: Promise<void> = Promise.resolve();
      // A sync that failed twice leaves the snapshot stale: whatever the Space made since (a chat, a share) is unknown to it. Try again until one succeeds, without waiting for someone to call.
      let healTimer: ReturnType<typeof setTimeout> | null = null;
      const healLater = (): void => {
        if (healTimer !== null) return;
        healTimer = setTimeout(() => {
          healTimer = null;
          void syncOnce(true).then(
            () => {
              if (accessStale) healLater();
            },
            () => healLater(),
          );
        }, 500);
        healTimer.unref?.();
      };
      closers.push(() => {
        if (healTimer !== null) {
          clearTimeout(healTimer);
          healTimer = null;
        }
      });
      // Fail closed (ruling 70) when a sync fails twice: the last snapshot may still let a revoked or removed person through, so everyone but the owner is refused until a sync succeeds.
      // what a commit made is committed before its append returns, and a new read transaction on another connection sees every commit (WAL), so this reads the log as the worker wrote it
      // a short wait on this connection: it reads on the main thread (review 3, N2)
      const accessLog = createLogReader(() => {
        const r = openDb(paths.events, { readOnly: true });
        r.exec("PRAGMA busy_timeout = 250");
        return r;
      });
      const accessLogRead = (after: number, limit: number) => accessLog.read(after, limit);
      closers.push(() => accessLog.close());
      const runSync = createAccessRun({
        take: () => {
          const held = accessPending;
          accessPending = [];
          return held;
        },
        putBack: (es) => {
          accessPending = [...es, ...accessPending];
        },
        pending: () => accessPending.length,
        trashPending: async () => {
          try {
            return Number(await hookRunner.call("access.trash_pending", {})) || 0;
          } catch {
            return 0;
          }
        },
        // read on this thread through a read-only connection: the log worker's queue (every consumer reads through it after a commit) made each access sync wait behind it
        read: (after, limit) => Promise.resolve(accessLogRead(after, limit)),
        call: async (events) => {
          // a sync whose kept store is gone (a start, or a handler wrote access rows since) would read the access tables whole, 0.3 to 4 s of blocked loop on a big Space: the module reads them in slices first and keeps what it read
          await hookRunner.call("access.prime", {}).catch(() => false);
          // a long result an agent was given is no longer readable from memory once anyone may see less (agent/src/tools/short-result.ts); asked before the sync, while a new thing is still new
          if (narrowsAccess(events, (id) => access.snap.resource(id) !== undefined)) forgetKept();
          return (await hookRunner.call("access.sync", { events })) as AccessSnapshot;
        },
        adopt: (s) => access.adopt(s),
        adopted: () => access.adopted(),
        stale: {
          get: () => accessStale,
          set: (v) => {
            accessStale = v;
          },
        },
        fedTo: {
          get: () => accessFedTo,
          set: (n) => {
            accessFedTo = n;
          },
        },
        // the seed-shaped fold answers only when the access module is not loaded at all; with access live, a missing access.sync is a failure and fails closed
        noModule: (e) => {
          const gone =
            e instanceof Error &&
            e.message.startsWith("no host call named access.sync") &&
            loaded.serving.get("access") !== "live";
          if (gone) noAccessModule = true;
          return gone;
        },
        failed: (error, adopted) => {
          forgetKept();
          sink.log({ space: spaceId, level: 50, msg: "access.sync_failed", place: "boot", attrs: { error, stale: adopted } });
        },
        healLater: () => healLater(),
      });
      const syncOnce = (force?: boolean): Promise<void> => {
        const run = syncChain.then(
          () => runSync(force),
          () => runSync(force),
        );
        syncChain = run.then(
          () => undefined,
          () => undefined,
        );
        return run;
      };
      // after every sync an agent born while its person was not yet active in the snapshot is brought up to a Member agent (it heals itself and, on a changed Space, syncs once more)
      if (log) startHealing((event) => log!.appendResult(event), spaceId);
      syncPlain = (force) => syncOnce(force);
      // a sync returns only after the agents it made upgradable are upgraded (F76): a new Assistant born before its person's role was in the snapshot is a Guest until this pass, and the call that follows must not meet that
      syncAccess = async (force) => {
        await syncOnce(force);
        await healAgents().catch(() => undefined);
        await settleAgentHomes();
      };
      // agent folders that belong to one person, or to a project, are taken off the open Agents folder (gateway/agent-homes.ts). Off until old agents have their sharing written, below
      let homesReady = false;
      const settleAgentHomes = async (atStart = false): Promise<void> => {
        if (!homesReady || cfg.spaceKind === "personal") return;
        // a read that fails here stops the start: nobody is served while it is not known which folders are private
        const changes = pendingHomeChanges(db!, access.snap, atStart);
        for (const e of changes) {
          try {
            if (!log || chainBroken) throw new Error("the event log takes no writes");
            const r = await log.appendResult({
              id: `evt_agent_home_move_${globalThis.crypto.randomUUID().replaceAll("-", "")}`,
              type: e.type,
              sv: 1,
              trace_id: "c0".repeat(16),
              actor: "svc_host",
              vis: "space",
              entity: e.entity,
              entity_id: e.id,
              payload: e.payload,
            });
            if (!r.ok) throw new Error(r.message);
            access.fold(r.event);
            accessPending.push(toAccessEvent(r.event));
          } catch (error) {
            // a folder that cannot be written as closed is closed all the same: the change is folded without the log (seq -1), and a later start writes it. One that opens a folder waits for its write
            if (e.payload.agent_home !== null) {
              const unsaved = { seq: -1, type: e.type, payload: { ...e.payload, unsaved_home: true } };
              access.fold(unsaved);
              accessPending.push(unsaved);
            }
            sink.log({
              space: spaceId,
              level: 50,
              msg: "access.agent_homes_failed",
              place: "boot",
              attrs: { error: error instanceof Error ? error.message : String(error) },
            });
          }
        }
        if (changes.length > 0) await syncOnce(true);
      };
      await syncAccess();
      await healAgents();
      // what a chat call had saved and not announced when the last server was killed: before anyone can call, so it comes ahead of whatever is said next
      await owed.replay({
        commit: invoke.commitEvents!,
        landed: (ids) => {
          const events = openDb(paths.events, { readOnly: true });
          try {
            return ids.every((id) => events.all("SELECT 1 FROM events WHERE id = ?", id).length > 0);
          } finally {
            events.close();
          }
        },
        exists: (id) => access.snap.info(id) !== null,
        spaceOwner: () => access.owner() ?? null,
      });
      if (!chainBroken) {
        // decoding every access event takes long on a large Space: the loop is given back as it goes
        const decoded: typeof agentAccessEvents = [];
        for (const e of agentAccessEvents) {
          decoded.push({ ...e, payload: repairPayload(e.payload) });
          await loopYield(UNIT_MS);
        }
        fillMakers(db!, decoded);
        await loopTurn();
      }
      // Once per Space, at the first start on the build that writes an agent's sharing with its birth (15 Nov 2026): the agents an admin or owner made before it stay shared with Everyone, as every member could use them
      // until then; a member's become their own. It runs here, after the access log is folded and the snapshot is current: who may share with Everyone and which agents already hold a grant are read from the snapshot, so an agent with ANY
      // grant is left exactly as it is. The marker says it ran, so an admin who narrows an agent later is never overruled by a start.
      if (cfg.spaceKind !== "personal" && log && !chainBroken) {
        try {
          db!.run(`CREATE TABLE IF NOT EXISTS host_passes ("key" TEXT PRIMARY KEY, "at" INTEGER)`);
          const done = db!.all(`SELECT 1 FROM host_passes WHERE "key" = 'agent-birth-share'`).length > 0;
          if (!done) {
            // a Space with no agents table yet, or with no ordinary agents, has nothing to carry over, ever: the marker is written, so a later start never runs the pass on agents made after this one
            const hasTable =
              db!.all(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agents_agent'`).length > 0;
            const old = hasTable
              ? (db!.all(
                  `SELECT "id", "ownerId" FROM agents_agent WHERE "kind" = 'agent' AND "runtime" = 'vyre' AND "deletedAt" IS NULL`,
                ) as { id: string; ownerId: string }[])
              : [];
            // only an agent born before this build: its agent.created says nothing of `shared` (an agent born on this build says true or false, and is never touched)
            const bornOnThisBuild = new Set(
              agentAccessEvents
                .filter(
                  (e) =>
                    e.type === "agent.created" &&
                    e.payload !== null &&
                    typeof e.payload === "object" &&
                    "shared" in (e.payload as object),
                )
                .map((e) => String((e.payload as { agentId?: unknown }).agentId)),
            );
            const events = oldAgentShareEvents({
              agents: old
                .filter((r) => !bornOnThisBuild.has(r.id))
                .map((r) => ({
                  id: r.id,
                  ownerId: r.ownerId,
                  underSpace: access.snap.resource(r.id)?.parent_id === spaceId,
                  // the maker's own grant on it (and the agent's on itself) is how every agent is born: only a grant to someone else counts
                  hasGrant: (access.snap.grantsOn(r.id) ?? []).some(
                    (g) =>
                      ![`actor:${r.ownerId}`, `person:${r.ownerId}`, `actor:${r.id}`, `agent:${r.id}`].includes(g.key),
                  ),
                })),
              mayShareAll: (person) => mayShareWithEveryone(access.snap, person),
            });
            let wrote = 0;
            for (const e of events) {
              const r = await log.appendResult({
                id: `evt_agent_birthshare_${e.id}`,
                type: e.type,
                sv: 1,
                trace_id: "c0".repeat(16),
                actor: "svc_host",
                vis: "space",
                entity: e.entity,
                entity_id: e.id,
                payload: e.payload,
              });
              if (r.ok && !r.duplicate) {
                access.fold(r.event);
                accessPending.push(toAccessEvent(r.event));
                wrote++;
              }
            }
            if (wrote > 0) await syncAccess(true);
            db!.run(`INSERT OR IGNORE INTO host_passes ("key", "at") VALUES ('agent-birth-share', ?)`, now());
          }
        } catch (e) {
          // a busy or damaged database: the marker is NOT written, so the next start tries again, and the failure is said
          sink.log({
            space: spaceId,
            level: 40,
            msg: "access.agent_birth_share_failed",
            place: "boot",
            attrs: { error: e instanceof Error ? e.message : String(e) },
          });
        }
        try {
          db!.run(`CREATE TABLE IF NOT EXISTS host_passes ("key" TEXT PRIMARY KEY, "at" INTEGER NOT NULL)`);
          if (db!.all(`SELECT 1 FROM host_passes WHERE "key" = 'automations-private'`).length === 0) {
            for (const row of privateAutomationRows(
              db!,
              (id) => access.snap.resource(id),
              (person) => access.snap.principal(person)?.status === "removed",
            )) {
              const r = await log.appendResult({
                id: `evt_res_private_${row.id}`,
                type: "resource.created",
                sv: 1,
                trace_id: "c0".repeat(16),
                actor: "svc_host",
                vis: "participants",
                entity: "resource",
                entity_id: row.id,
                payload: row as unknown as Record<string, unknown>,
              });
              if (!r.ok) throw new Error(r.message);
              if (!r.duplicate) {
                access.fold(r.event);
                accessPending.push(toAccessEvent(r.event));
              }
            }
            await syncAccess(true);
            db!.run(`INSERT OR IGNORE INTO host_passes ("key", "at") VALUES ('automations-private', ?)`, now());
          }
        } catch (e) {
          // not marked done, so the next start tries again, and the failure is said
          sink.log({
            space: spaceId,
            level: 40,
            msg: "access.automations_private_failed",
            place: "boot",
            attrs: { error: e instanceof Error ? e.message : String(e) },
          });
        }
      }
      // the folders that exist already get the rule of this build now, before anybody calls
      homesReady = true;
      await syncAccess();
      await settleAgentHomes(true);
      // the last scan of the boot's events is done: the lists are let go, with the payloads decoded from them (lib/decode-payload.ts keeps a decoded payload as long as its bytes live)
      agentAccessEvents.length = 0;
      ownedScan.length = 0;
      const personalRuns = new Map<string, Promise<void>>();
      ensurePersonalCalendar = (person) => {
        if (!person || loaded.serving.get("calendar") !== "live") return Promise.resolve();
        const running = personalRuns.get(person);
        if (running) return running; // the same person twice at once (a join and a start) makes one calendar
        const as = {
          space: spaceId,
          principal: { kind: "person" as const, id: person },
          preAuth: true,
          origin: "hook" as const,
        };
        const run = (async (): Promise<void> => {
          try {
            const mine = await invoke("calendar.list_calendars", { scope: "mine" }, as);
            const calendars =
              (mine.status === "ok"
                ? (mine.output as { calendars?: { personal?: boolean }[] }).calendars
                : undefined) ?? [];
            if (calendars.some((c) => c.personal === true)) return;
            // made once is enough: a Personal calendar the person deleted on purpose stays deleted (the calendar module soft-deletes, so its row still says one was made)
            try {
              if (
                (db?.all(`SELECT 1 AS x FROM calendar_list WHERE "ownerId" = ? AND personal = 1 LIMIT 1`, person) ?? [])
                  .length > 0
              )
                return;
            } catch {
              /* no calendar table yet: none was made */
            }
            await invoke(
              "calendar.create_calendar",
              { title: "Personal", personal: true, idempotencyKey: `personal-calendar:${person}:${now()}` },
              as,
            );
          } catch (e) {
            sink.log({
              space: spaceId,
              level: 40,
              msg: "calendar.personal_failed",
              place: "boot",
              attrs: { person, error: e instanceof Error ? e.message : String(e) },
            });
          }
        })().finally(() => {
          personalRuns.delete(person);
        });
        personalRuns.set(person, run);
        return run;
      };
      // people who were here before this rule (the owner of a Space this host made, members who joined on an older version) get theirs once the daemon serves, a few at a time, so a Space with many people
      // starts at once: the read-first check makes it a no-op for anyone who has one, and no migration of user data is needed
      let personalSweep: Promise<void> = Promise.resolve(),
        personalStopped = false;
      startPersonalCalendars = () => {
        const queue = [...access.snap.allPrincipals()]
          .filter((p) => p.kind === "person" && p.status === "active")
          .map((p) => p.id);
        const worker = async (): Promise<void> => {
          for (let id = queue.shift(); id !== undefined && !personalStopped; id = queue.shift())
            await ensurePersonalCalendar(id);
        };
        personalSweep = Promise.all([worker(), worker(), worker(), worker()]).then(() => undefined);
      };
      startRecordAnnouncements = (startedAtMs: number) => {
        if (loaded.serving.get("records") !== "live") return;
        announceSweep = replayAnnouncements({
          spaceDb: spaceStorePath(paths.root),
          eventsDb: paths.events,
          markFile: path.join(paths.root, "records-announced.seq"),
          repairFile: path.join(paths.root, "records-announce-repair.v1"),
          version: cfg.version,
          startedAt: startedAtMs,
          exists: (id) => access.snap.info(id) !== null,
          spaceOwner: () => access.owner() ?? null,
          commit: (p, who) =>
            invoke.commitEvents!(
              "records.bulk_upsert",
              { type: p.type },
              announcementSeed(
                p,
                spaceId,
                Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)), (b) =>
                  b.toString(16).padStart(2, "0"),
                ).join(""),
                who,
              ) as never,
              [announcementSpec(p) as never],
              { depth: p.depth ?? 0 },
            ),
          say: (msg, attrs) => sink.log({ space: spaceId, level: 30, msg, place: "boot", attrs }),
        })
          .then((made) => {
            if (!made) return;
            void hookRunner.pump().catch(() => undefined);
            void projectionRunner.pump().catch(() => undefined);
          })
          .catch((e: unknown) =>
            sink.log({
              space: spaceId,
              level: 40,
              msg: "records.announce_sweep_failed",
              place: "boot",
              attrs: { error: e instanceof Error ? e.message : String(e) },
            }),
          );
      };
      let scrubStopped = false;
      let scrubRunning = false;
      startSearchScrub = () => {
        if (loaded.serving.get("search") !== "live" || scrubRunning) return;
        scrubRunning = true;
        const say = (level: number, msg: string, attrs: Record<string, unknown>): void =>
          sink.log({ space: spaceId, level, msg, place: "boot", attrs });
        const run = async (): Promise<void> => {
          let lastSaid = 0;
          let first = true;
          for (;;) {
            if (scrubStopped) return;
            const r = (await hookRunner.call("search.scrub_removed_fields", {})) as {
              done: boolean;
              state: string;
              before: number;
              after: number;
              scanned: number;
              total: number;
              types: string[];
              waiting?: boolean;
              unreadable?: number;
            };
            if (r.done && first) return; // finished on an earlier start: nothing to say, nothing to do
            const at = performance.now();
            if (first || r.done || at - lastSaid > 5_000) {
              say(20, r.done ? "search.scrub_removed_fields.done" : "search.scrub_removed_fields.progress", {
                scanned: r.scanned,
                total: r.total,
                entriesWithRemovedText: r.before,
                entriesLeft: r.after,
                typesLeft: r.types.length,
                ...(r.unreadable ? { entriesRemovedUnreadable: r.unreadable } : {}),
              });
              lastSaid = at;
            }
            first = false;
            if (r.done) return;
            // the loop is given back after every slice; after a failed read the next try waits a moment
            await new Promise<void>((resolve) => (r.waiting ? setTimeout(resolve, 500) : setImmediate(resolve)));
          }
        };
        searchScrub = run()
          .catch((e: unknown) =>
            say(40, "search.scrub_removed_fields.failed", { error: e instanceof Error ? e.message : String(e) }),
          )
          .finally(() => {
            scrubRunning = false;
          });
      };
      closers.push(() => {
        scrubStopped = true;
        return searchScrub;
      });
      startupWork = () => Promise.all([personalSweep, announceSweep, searchScrub]).then(() => undefined);
      closers.push(() => {
        personalStopped = true;
        return personalSweep;
      });
      // the owner of a Space this host made has not claimed it until identity holds an account for them: a fresh one-time link at every start until they do
      claimIssue = async () => {
        const owner = access.owner();
        if (!hostMadeSpace || !owner || loaded.serving.get("identity") !== "live") return null;
        return (await hookRunner.call("identity.claim_issue", { personId: owner })) as {
          code: string;
          expiresAt: number;
        } | null;
      };
      // the drivers that need the daemon's own state (the Space log, the access snapshot, the pipeline); the registry in seams/ builds the rest from the Vault
      const spaceLog = log;
      // A Personal Space on several computers (host/src/peers): who and what exists, and who may do what, is this computer's own event log folded into access. Rows another computer made
      // reach here as cells; the resource, principal and grant events behind them reach here through this port, under their own ids, so each is folded once on every computer.
      peerAccess = {
        async since(after, limit) {
          const out: PeerAccessEvent[] = [];
          let cursor = after;
          for (;;) {
            const page = await spaceLog.read({ after: cursor, limit: 2000 });
            for (const e of page) {
              cursor = e.seq;
              if (!PEER_ACCESS.has(e.type) || e.enc !== 0) continue;
              let payload: unknown;
              try {
                payload = JSON.parse(new TextDecoder().decode(e.payload));
              } catch {
                continue;
              }
              out.push({
                seq: e.seq,
                id: e.id,
                type: e.type,
                sv: e.sv,
                actor: e.actor,
                vis: e.vis,
                trace_id: e.trace_id,
                ...(e.entity ? { entity: e.entity } : {}),
                ...(e.entity_id ? { entity_id: e.entity_id } : {}),
                payload,
              });
              if (out.length >= limit) return { events: out, next: cursor, more: true };
            }
            if (page.length < 2000) return { events: out, next: cursor, more: false };
          }
        },
        async fold(events) {
          let folded = 0,
            refused = 0;
          for (const e of events) {
            const why = accessCheck(e, spaceId);
            if (why) {
              refused++;
              sink.log({
                space: spaceId,
                level: 40,
                msg: "peers.access_refused",
                place: "peers",
                attrs: { id: String(e.id).slice(0, 80), type: String(e.type), why },
              });
              continue;
            }
            const r = await spaceLog.appendResult({
              id: e.id,
              type: e.type,
              sv: e.sv,
              trace_id: e.trace_id,
              actor: e.actor,
              vis: e.vis as "space",
              ...(e.entity ? { entity: e.entity } : {}),
              ...(e.entity_id ? { entity_id: e.entity_id } : {}),
              payload: e.payload,
            });
            if (!r.ok) {
              refused++;
              continue;
            }
            if (r.duplicate) {
              // the same id again: folded once already. The same id with other content is refused, never folded
              let stored: unknown = null;
              try {
                stored = JSON.parse(new TextDecoder().decode(r.event.payload));
              } catch {
                /* unreadable */
              }
              if (r.event.type !== e.type || !sameContent(stored, e.payload)) {
                refused++;
                sink.log({
                  space: spaceId,
                  level: 40,
                  msg: "peers.access_refused",
                  place: "peers",
                  attrs: { id: e.id.slice(0, 80), type: e.type, why: "an id already used for other content" },
                });
              }
              continue;
            }
            access.fold(r.event);
            accessPending.push(toAccessEvent(r.event));
            headSeq = Math.max(headSeq, r.event.seq);
            folded++;
          }
          if (folded) await syncAccess(true);
          return { folded, refused };
        },
      };
      matchProven = (key, who, person) => matchProvenAddress((n, i) => hookRunner.call(n, i), key, who, person);
      peopleExtras = createPeopleExtras({
        now,
        places: {
          // a guest takes no place, and someone already in one keeps it
          full: (role) => coveredFor(lic.keeper, role, () => peopleInPlaces(access.snap, db!).size),
          toInvite: (role) => coveredFor(lic.keeper, role, () => peopleInPlaces(access.snap, db!).size + heldByInvites(db!, now())),
          fullFor: (person) => {
            const taken = peopleInPlaces(access.snap, db!);
            if (!taken.has(person) && nobodyElse(lic.keeper)) return 0;
            return taken.has(person) || !takesPlace(access.snap.info(person)) ? null : coveredWhenFull(lic.keeper, taken.size + heldByInvites(db!, now()));
          },
          fullForGuests: (people) => coveredWithout(lic.keeper, access.snap, people, db!, heldByInvites(db!, now())),
        },
        events: () => eventLog,
        githubTickets,
        access: () => access.snap,
        stale: (id) => staleFor(id),
        db: db!,
        recoveryCommit: createRecoveryCommit({ db: db!, now }),
        call: (n, i, as) => hookRunner.call(n, i, as),
        reads: async (cap, input, as) =>
          invoke(cap, input, { space: space!, principal: as.principal, origin: "engine" }).then(
            (r) => r.status === "ok",
            (e: unknown) => {
              // refused, or not there for them, is an answer; anything else is a fault
              if (e instanceof HostError && (e.error.code === "validation.not_found" || e.error.code.startsWith("permission."))) return false;
              throw e;
            },
          ),
        asPerson: async (cap, input, person) => {
          const r = await invoke(cap, input, { space: space!, principal: { kind: "person", id: person }, origin: "seam" });
          if (r.status !== "ok") throw new Error(`${cap} was held for approval`);
          return r.output;
        },
        projectKnown: (projectId) =>
          settleRegistration(
            {
              known: () => access.snap.resource(projectId) !== undefined,
              rowExists: () => db!.all("SELECT 1 FROM projects_project WHERE projectId = ?", projectId).length > 0,
              inFlight: () => [...commitsInFlight],
              writing: () => exportMutationsInFlight > 0,
              yieldOnce: () => new Promise<void>((done) => setImmediate(done)),
            },
            200,
          ),
        warn: (msg, attrs) => sink.log({ space: space!, level: 40, msg, place: "people", ...(attrs ? { attrs } : {}) }),
        leftBehind: (person) => void leftBehind.add(person),
        keyring,
        ...(keyWraps ? { wraps: keyWraps } : {}),
        sso: { tickets: ssoTickets },
        github: githubNow,
        // an invite on a Space reached at its phone address carries an invite key, never the box key (seams/relay.ts)
        phoneInvite: {
          keyFor: async (codeHash) =>
            phoneClaimed() ? (await inviteKeyOf(loadRelayKeys(paths.root).boxPriv, codeHash)).pub : null,
        },
        githubApp: {
          envClientId: () =>
            (o.githubOAuth !== undefined ? o.githubOAuth : githubOAuthFromEnv(process.env))?.clientId ?? null,
          callbackUrl: () =>
            `${(cfg.address ? (/^https?:\/\//.test(cfg.address) ? cfg.address : `https://${cfg.address}`) : `http://${cfg.host}:${boundPort}`).replace(/\/+$/, "")}/auth/github/callback`,
          // the secret is filed in the Vault as a Space item by the admin doing this (their own Vault rights apply); only its handle comes back
          storeSecret: async (secret, as) => {
            const seed = { space: spaceId, principal: as, origin: "module" } as const;
            const ask = async (cap: string, input: unknown): Promise<any> => {
              const r = await invokeRef(cap, input, seed);
              if (r.status !== "ok") throw new Error("The Vault needs approval first.");
              return r.output;
            };
            const NAME = "GitHub sign-in client secret",
              FOLDER = SIGN_IN_FOLDER,
              field = { key: "client_secret", value: secret, secret: true };
            // Owner and Admin only: a Member's role carries Edit over the whole Space, so the folder and the item are labelled Restricted (above a Member's, a Developer's and every agent's clearance) before and after the value goes in
            const restrict = (type: "vault_folder" | "vault_item", id: string): Promise<unknown> =>
              ask("access.labels.set", { resource: { type, id }, label: "restricted" });
            const have = (
              (await ask("vault.items.list", { q: NAME })).items as {
                id: string;
                name: string;
                scope: string;
                handle: string;
                folderId?: string;
              }[]
            ).find((i) => i.name === NAME && i.scope === "shared");
            if (have) {
              await restrict("vault_item", have.id);
              if (have.folderId) await restrict("vault_folder", have.folderId);
              await ask("vault.item.update", { itemId: have.id, fieldsSet: [field] });
              return have.handle;
            }
            const folders = (await ask("vault.folders.list", { scope: "shared" })).folders as {
              id: string;
              name: string;
            }[];
            const folderId =
              folders.find((f) => f.name === FOLDER)?.id ??
              (
                await ask("vault.folders.create", {
                  name: FOLDER,
                  scope: "shared",
                  idempotencyKey: `gh-signin-folder-${spaceId}`,
                })
              ).folder.id;
            await restrict("vault_folder", folderId);
            const put = (
              await ask("vault.item.put", {
                folderId,
                name: NAME,
                kind: "api_key",
                fields: [field],
                spaceOnly: true,
                idempotencyKey: `gh-signin-secret-${Date.now()}`,
              })
            ).item as { id: string; handle: string };
            await restrict("vault_item", put.id);
            return put.handle;
          },
          reload: () => reloadSpaceGithub(),
        },
      });
      reloadSpaceGithub = async () => {
        const row = (() => {
          try {
            return db!.all("SELECT value FROM members_policy WHERE key = ?", "github_app")[0] as
              | { value: string }
              | undefined;
          } catch {
            return undefined;
          }
        })();
        if (!row) spaceGithub = null;
        else {
          const saved = JSON.parse(row.value) as { clientId: string; secretHandle: string };
          spaceGithub = {
            clientId: saved.clientId,
            clientSecret: await vaultPort.secret(saved.secretHandle, spaceId),
            ...(o.githubEndpoints ?? {}),
          };
        }
        if (loaded.serving.get("identity") === "live")
          await hookRunner.call("identity.set_github", { on: githubNow() !== null }).catch(() => undefined);
      };
      // `trace`: a call the host makes on behalf of a caller keeps that caller's trace (only the principal changes), so the events it writes stay in the caller's trace
      const system = (cap: string, input: unknown, trace?: { traceId: string; spanId: string }): Promise<unknown> =>
        invoke(cap, input, {
          space: spaceId,
          principal: { ...SYSTEM_PRINCIPAL },
          preAuth: true,
          origin: "hook",
          ...(trace ? { trace } : {}),
        }).then((r) => (r.status === "ok" ? r.output : Promise.reject(new Error(`${cap} was held for approval`))));
      // The desktop shell updating the app asks which chats the running turns are in (it tells the person which reply it waits for) and, when the wait runs out or the person says so, to end them
      // cleanly (routes/local-work.ts). The engine names what works now (engine.now) and stops a chat's agents (engine.stop_all), the same ends a person's Stop reaches.
      engineSource.chats = async () => {
        const out = (await system("engine.running_here", {})) as { turns?: Array<{ threadId: string; asker: string }> };
        const seen = new Map<string, string>();
        for (const t of out.turns ?? []) {
          if (seen.has(t.threadId)) continue;
          // the title is read as the person whose turn it is: their own chat, on their own computer
          let title = "a chat";
          try {
            title =
              (
                (await invoke(
                  "threads.get",
                  { threadId: t.threadId },
                  { space: spaceId, principal: { kind: "person", id: t.asker }, origin: "seam" },
                ).then((r) => (r.status === "ok" ? r.output : null))) as { thread?: { title?: string } } | null
              )?.thread?.title || "a chat";
          } catch {
            /* a chat that cannot be read is "a chat" */
          }
          seen.set(t.threadId, title);
        }
        return [...seen].map(([id, title]) => ({ id, title }));
      };
      engineSource.stopTurns = async () => {
        const out = (await system("engine.running_here", {})) as {
          turns?: Array<{ threadId: string; agentId: string; asker: string; turnId?: string }>;
        };
        let stopped = 0;
        const said = new Set<string>();
        for (const t of out.turns ?? []) {
          // each chat gets one quiet line, so the person who comes back knows why the reply stopped and that nothing was lost; the agent speaks for the person whose turn it was, as the engine's own posts do
          if (said.has(t.threadId) || !t.asker.startsWith("usr_")) continue;
          said.add(t.threadId);
          try {
            await invoke(
              "chat.post",
              {
                threadId: t.threadId,
                body: "",
                mentions: [],
                clientId: `msg_brg${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`,
                idempotencyKey: `brg-upd-${t.threadId}-${Date.now().toString(36)}`,
                blocks: [
                  {
                    type: "turn_status",
                    v: 1,
                    data: {
                      state: "stopped_for_update",
                      text: "Stopped for an update. Your message is kept.",
                      ...(t.turnId ? { turnId: t.turnId } : {}),
                    },
                  },
                ],
              },
              { space: spaceId, principal: { kind: "agent", id: t.agentId }, actingFor: t.asker, origin: "engine", enginePost: true },
            );
          } catch {
            /* the line is a courtesy: the stop goes on */
          }
        }
        for (const id of new Set((out.turns ?? []).map((t) => t.threadId))) {
          // reason update: the terminal leaves what these turns run in the agents' workspaces running (they outlive the app; the kept message runs again after)
          try {
            stopped +=
              ((await system("engine.stop_all", { threadId: id, reason: "update" })) as { stopped?: number }).stopped ??
              0;
          } catch {
            /* that chat ends by itself or at the stop */
          }
        }
        return stopped;
      };
      // the Space record store the L3 data modules share (P-H_08): one file in the data directory, opened by the first module that needs it, closed at shutdown
      const spaceStore = createSpaceStore({
        path: spaceStorePath(paths.root),
        space: spaceId,
        ours: (x: unknown) => {
          const r = rawDbOf(x);
          return r === null || r === db;
        },
      });
      connectorTables = { all: (sql: string, ...a: unknown[]) => spaceStore.open().tx.all(sql, ...a) };
      closers.push(() => spaceStore.close());
      // Once per Space, before anybody calls: the agents of today are given the shared keys they work with, by name (agent-keys.ts). An agent made after this starts with none.
      if (log && !chainBroken) {
        try {
          db!.run(`CREATE TABLE IF NOT EXISTS host_passes ("key" TEXT PRIMARY KEY, "at" INTEGER NOT NULL)`);
          if (db!.all(`SELECT 1 FROM host_passes WHERE "key" = 'agent-keys'`).length === 0) {
            // serverTakes asks what the agent could use until now, under the rule from before
            const could = (agent: string, key: string, actingFor: string): boolean =>
              authorize(access.snap, {
                principal: agent,
                actingFor,
                action: { perm: null, level: "use" },
                resource: { type: "vault_item", id: key },
                now: now(),
                serverTakes: true,
              }).effect === "allow";
            // the connected apps are read from their file on their own: spaceStore.open() here, before the modules are up, would refuse the parts they add to that store
            const appsFile = fs.existsSync(spaceStore.path) ? openDb(spaceStore.path, { readOnly: true }) : null;
            let grants: ReturnType<typeof oldAgentKeyEvents>;
            try {
              grants = oldAgentKeyEvents(db!, { all: (sql, ...a) => appsFile?.all(sql, ...a) ?? [] }, could);
            } finally {
              appsFile?.close();
            }
            for (const g of grants) {
              const r = await log.appendResult({
                id: g.eventId,
                type: "grant.created",
                sv: 1,
                trace_id: "c0".repeat(16),
                actor: "svc_host",
                vis: "space",
                entity: "grant",
                entity_id: g.grantId,
                payload: g.payload,
              });
              if (!r.ok) throw new Error(r.message);
              if (!r.duplicate) {
                access.fold(r.event);
                accessPending.push(toAccessEvent(r.event));
              }
            }
            db!.run(`INSERT OR IGNORE INTO host_passes ("key", "at") VALUES ('agent-keys', ?)`, now());
          }
        } catch (e) {
          // not marked done, so the next start tries again, and the failure is said
          sink.log({
            space: spaceId,
            level: 50,
            msg: "access.agent_keys_failed",
            place: "boot",
            attrs: { error: e instanceof Error ? e.message : String(e) },
          });
        }
      }
      // the index a sync's changed-since read uses is made for the big types before the server listens (prepareSinceIndexes, run with the start-up passes): no person meets the one-off build, which read 9,500 rows of 60 KB cold
      prepareSinceIndexes = async (): Promise<void> => {
        try {
          await spaceStore.open().store.prepareSinceIndexes?.();
        } catch {
          /* a Space with no store yet: the index is built on first use */
        }
      };
      // the field rule of `records.get`, for the readers that show what a record's events carried (the event log)
      const eventRecordAccess = createRecordAccess({
        store: () => spaceStore.open().store,
        snapshot: () => access.snap,
        now,
        fresh: () => !accessStale,
        rows: { all: (sql, ...a) => spaceStore.open().tx.all(sql, ...a) },
      });
      opensFields = eventRecordAccess.opensFields;
      missesNothing = eventRecordAccess.nothingMissing;
      unseenBy = eventRecordAccess.unseenBy;
      dispatchSystem = system;
      // The connectors that ship with the server (Google, Microsoft, Stripe, HubSpot...) are resources in the access projection so that a connection can be made under one: connections.create
      // authorizes against its connector, and without this every built-in connector answered "not found" to everyone. A connector someone writes becomes a resource when it is created
      // (connector.created). A built-in one is registered the first time a call names it, with an id made from its key, so a restart repeats the same event and a new Space still
      // starts with exactly its bootstrap events (ruling 71).
      const builtinConnectors = new Set([
        ...((registry as unknown as { connectors?: { key: string }[] }).connectors ?? []).map((c) => c.key),
        // built in as code (modules/connectors/builtin-code.ts): Fathom
        ...activeCodeBuiltins().map((c) => c.key),
      ]);
      const ensuringConnector = new Map<string, Promise<void>>();
      // An Inbox conversation and a mail message are resources in access (under the Space), made the first time a call names one that exists. The modules open these rows themselves, and an event whose
      // subject is an `entity` is never registered by the generic registrar, so without this every call that names one answered "not found" to everyone, the owner included. The module's own door
      // (a private mailbox, a private message) still decides who sees the content; this only makes the row nameable for the role grants of the Space.
      const ROW_TABLES: Record<string, string> = {
        conversation: "inbox_conversation",
        mail_message: "mail_message",
        calendar_event: "calendar_event",
      };
      const ensuringRow = new Map<string, Promise<void>>();
      const ensureRow = (type: string, id: string): Promise<void> => {
        if (access.snap.resource(id)) return Promise.resolve();
        let p = ensuringRow.get(id);
        if (!p) {
          p = (async () => {
            let found = false;
            // an event lives in its calendar, and is the calendar's owner's (a private Personal calendar's events are that person's alone); a deleted one is still named by Undo
            let inside: string | null = null;
            try {
              if (type === "calendar_event") {
                const rows = db!.all(`SELECT "calendarId" AS cal FROM calendar_event WHERE id = ?`, id) as {
                  cal?: unknown;
                }[];
                found = rows.length > 0;
                inside = typeof rows[0]?.cal === "string" ? rows[0].cal : null;
              } else
                found =
                  (db!.all(`SELECT id FROM ${ROW_TABLES[type]} WHERE id = ? AND deleted_at IS NULL`, id) as unknown[])
                    .length > 0;
            } catch {
              return;
            }
            if (!found) return;
            const calendar = inside === null ? undefined : access.snap.resource(inside);
            const place = lateEventPlace({
              calendar,
              spaceId,
              spaceOwner: access.owner() ?? cfg.owner ?? "usr_owner",
            });
            const r = await spaceLog.appendResult({
              id: `evt_res_${id}`,
              type: "resource.created",
              sv: 1,
              trace_id: "c0".repeat(16),
              actor: "svc_host",
              // an event inside a private calendar is announced only to those who can view it (announcementVis)
              vis: announcementVis(
                { id, type, parent_id: place.parent_id, label: 0, owner_id: place.owner_id, holds: 0 },
                (rid) => access.snap.resource(rid),
              ),
              entity: "resource",
              entity_id: id,
              payload: hostOwned(place.hostOwned, {
                id,
                type,
                parent_id: place.parent_id,
                label: 0,
                owner_id: place.owner_id /* the calendar's owner, else access.owner() (lateEventPlace) */,
                holds: 0,
              }),
            });
            if (!r.ok) throw new Error(`could not register the ${type} ${id}: ${r.message}`);
            if (!r.duplicate) {
              access.fold(r.event);
              accessPending.push(toAccessEvent(r.event));
              headSeq = Math.max(headSeq, r.event.seq);
              await syncAccess();
            }
          })().finally(() => ensuringRow.delete(id));
          ensuringRow.set(id, p);
        }
        return p;
      };
      // A channel's chat and the reply threads under its messages live in the channel (threadHome in host/src/gateway/resources.ts), so what the channel is shared with reaches them. Threads made before that were registered
      // under the Space: the first call that names one moves it into its channel, once, so a guest invited to an old channel can use it too. The same rule decides both, from the chat's own row.
      const movingThread = new Map<string, Promise<void>>();
      const ensureThreadInChannel = async (id: string): Promise<void> => {
        const known = access.snap.resource(id);
        if (known && known.type !== "thread") return;
        let row:
          | {
              kind?: string | null;
              title?: string | null;
              channelId?: string | null;
              parentThreadId?: string | null;
              parentMessageId?: string | null;
            }
          | undefined;
        try {
          row = db!.all(
            `SELECT kind, title, channelId, parentThreadId, parentMessageId FROM chat_thread WHERE id = ? AND deleted_at IS NULL`,
            id,
          )[0] as typeof row;
        } catch {
          return;
        }
        if (!row) return;
        // the chat of a channel that was made from a private chat was never registered: it comes in now, owned by who owns the channel
        const channel = !known && row.kind === "channel" && row.channelId ? access.snap.resource(row.channelId) : undefined;
        if (!known && !channel) return;
        if (row.kind === "channel" && row.channelId) await ensureChannelOutOfChat(row.channelId);
        const have = known ?? { id, type: "thread", parent_id: spaceId, label: 0, owner_id: channel!.owner_id, holds: 0 };
        // a reply thread is a titled-by-nobody thread under a message (a teammate's handoff thread always carries its note as its title)
        const reply = row.kind === "thread" && !row.title && !!row.parentMessageId;
        // a reply thread follows the thread it replies in, so that one is moved first
        if (reply && row.parentThreadId) await ensureThreadInChannel(row.parentThreadId);
        const home = threadHome(
          { kind: row.kind, channelId: row.channelId, parentThreadId: row.parentThreadId, replyThread: reply },
          (t) => underChannelOf((x) => access.snap.resource(x), t),
        );
        const moved = threadMoveInto(have, home, home !== null && access.snap.resource(home) !== undefined);
        if (moved !== null) await moveHome(moved);
      };
      // A channel made from a private chat was filed in that chat before 24 Dec 2026: the first call that names it or its chat puts it under the Space.
      const ensureChannelOutOfChat = async (id: string): Promise<void> => {
        const moved = channelMoveOut(access.snap.resource(id), spaceId);
        if (moved !== null) await moveHome(moved);
      };
      const moveHome = async (moved: ResourceRow): Promise<void> => {
        const id = moved.id;
        let p = movingThread.get(id);
        if (!p) {
          p = (async () => {
            const r = await spaceLog.appendResult({
              id: `evt_thread_home_${id}`,
              type: "resource.created",
              sv: 1,
              trace_id: "c0".repeat(16),
              actor: "svc_host",
              vis: "space",
              entity: "resource",
              entity_id: id,
              payload: moved as unknown as Record<string, unknown>,
            });
            if (!r.ok) throw new Error(`could not move the ${moved.type} ${id}: ${r.message}`);
            if (!r.duplicate) {
              access.fold(r.event);
              accessPending.push(toAccessEvent(r.event));
              headSeq = Math.max(headSeq, r.event.seq);
              await syncAccess();
            }
          })().finally(() => movingThread.delete(id));
          movingThread.set(id, p);
        }
        await p;
      };
      const ensureBuiltinConnector = (key: string): Promise<void> => {
        let p = ensuringConnector.get(key);
        if (!p) {
          p = (async () => {
            if (access.snap.resource(key)) return;
            const r = await spaceLog.appendResult({
              id: `evt_res_connector_${key}`,
              type: "resource.created",
              sv: 1,
              trace_id: "c0".repeat(16),
              actor: "svc_host",
              vis: "space",
              entity: "resource",
              entity_id: key,
              payload: spaceOwned({
                id: key,
                type: "connector",
                parent_id: spaceId,
                label: 0,
                owner_id: access.owner() ?? cfg.owner ?? "usr_owner",
                holds: 0,
              }),
            });
            if (!r.ok) throw new Error(`could not register the connector ${key}: ${r.message}`);
            if (!r.duplicate) {
              access.fold(r.event);
              accessPending.push(toAccessEvent(r.event));
              headSeq = Math.max(headSeq, r.event.seq);
              await syncAccess();
            }
          })().finally(() => ensuringConnector.delete(key));
          ensuringConnector.set(key, p);
        }
        return p;
      };
      // Local changes just happen: the agents a person holds get Edit on that person's Personal root, see ownPlaceGrant. It runs when a root first appears, when an agent is made, and on every boot for the agents made before this.
      grantOwnPlaces = async (owner) => {
        const root = (
          db!.all("SELECT id FROM files_folder WHERE root_key = ? AND deleted_at IS NULL", `personal:${owner}`)[0] as
            | { id: string }
            | undefined
        )?.id;
        if (!root) return;
        for (const agent of db!.all(
          `SELECT "id", "kind", "runtime", "chiefAt", "chiefMoves" FROM agents_agent WHERE "ownerId" = ? AND "deletedAt" IS NULL`,
          owner,
        ) as OwnPlaceAgent[]) {
          const grant = ownPlaceChange(agent, owner, cfg.spaceKind ?? "team", root);
          if (!grant) continue;
          const made = await spaceLog.appendResult({
            id: grant.eventId,
            type: grant.type,
            sv: 1,
            trace_id: "c0".repeat(16),
            actor: "svc_host",
            vis: "space",
            entity: "grant",
            entity_id: grant.grantId,
            payload: grant.payload,
          });
          if (!made.ok) {
            sink.log({
              space: spaceId,
              level: 40,
              msg: "access.own_place_failed",
              place: "access",
              entity: "agent",
              entity_id: agent.id,
              attrs: { error: made.message },
            });
            continue;
          } // the next boot tries again; Files stays up
          if (!made.duplicate) {
            access.fold(made.event);
            accessPending.push(toAccessEvent(made.event));
            headSeq = Math.max(headSeq, made.event.seq);
            await syncAccess();
          }
        }
      };
      const ensureFileRoot = async (f: {
        id: string;
        type: "folder";
        parentId: string | null;
        ownerId?: string;
        privateRoot?: boolean;
      }): Promise<void> => {
        const old = access.snap.resource(f.id);
        let privateOwner: string | undefined;
        if (f.privateRoot) {
          const row = db!.all("SELECT root_key, owner, parent_id FROM files_folder WHERE id = ?", f.id)[0] as
            | { root_key: string; owner: string; parent_id: string | null }
            | undefined;
          if (!row || row.root_key !== `personal:${row.owner}` || row.parent_id !== null)
            throw new Error("Only a canonical Personal root may stop Space inheritance.");
          privateOwner = row.owner;
          if (old?.parent_id === null) {
            await grantOwnPlaces?.(privateOwner);
            return;
          }
        }
        if (!privateOwner && old) return;
        const result = await spaceLog.appendResult({
          id: privateOwner ? `evt_private_root_${f.id}_${headSeq}` : `evt_res_${f.id}`,
          type: "resource.created",
          sv: 1,
          trace_id: "c0".repeat(16),
          actor: "svc_host",
          // a private root (a Personal files root) is announced to its owner alone
          vis: privateOwner ? "participants" : "space",
          entity: "resource",
          entity_id: f.id,
          payload: hostOwned(!privateOwner && !old && f.ownerId === undefined, {
            id: f.id,
            type: f.type,
            parent_id: privateOwner ? null : (f.parentId ?? spaceId),
            label: old?.label ?? 0,
            owner_id: old ? old.owner_id : (privateOwner ?? f.ownerId ?? access.owner() ?? cfg.owner ?? "usr_owner"),
            holds: old?.holds ?? 0,
          }),
        });
        if (!result.ok) throw new Error(`could not register the folder: ${result.message}`);
        if (!result.duplicate) {
          access.fold(result.event);
          accessPending.push(toAccessEvent(result.event));
          headSeq = Math.max(headSeq, result.event.seq);
          await syncAccess();
        }
        if (privateOwner) await grantOwnPlaces?.(privateOwner);
      };
      // A Vault folder is a resource in access (vault_folder under the Space). One resource.created per folder, with an id made from the folder's own, so a reboot repeats the same event.
      const registerVaultFolder = async (
        id: string,
        owner: string | null,
        mine = false,
        spaceFolder = owner === null,
      ): Promise<void> => {
        const old = access.snap.resource(id);
        // a Mine folder is a private root: one registered under the Space before this is moved out once, with its own event id, so the repair is not repeated
        if (old && !(mine && old.parent_id !== null && owner)) return;
        const made = await spaceLog.appendResult({
          id: old ? `evt_private_vault_${id}` : `evt_res_${id}`,
          type: "resource.created",
          sv: 1,
          trace_id: "c0".repeat(16),
          actor: "svc_host",
          // a Mine folder is a private root: announced to its owner alone
          vis: mine && owner ? "participants" : "space",
          entity: "resource",
          entity_id: id,
          payload: hostOwned(!mine && !old && spaceFolder, {
            id,
            type: "vault_folder",
            parent_id: mine && owner ? null : spaceId,
            label: old?.label ?? 0,
            owner_id: (mine ? owner : null) ?? old?.owner_id ?? owner ?? access.owner() ?? cfg.owner ?? "usr_owner",
            holds: old?.holds ?? 0,
          }),
        });
        if (made.ok && !made.duplicate) {
          access.fold(made.event);
          accessPending.push(toAccessEvent(made.event));
          headSeq = Math.max(headSeq, made.event.seq);
          await syncAccess();
        }
      };
      let sealed: ReturnType<typeof createRecordsVaultHost> | null = null;
      const sealedVault = (): ReturnType<typeof createRecordsVaultHost> =>
        (sealed ??= createRecordsVaultHost({
          system: (cap, input) => system(cap, input),
          as: (person, cap, input) =>
            invoke(cap, input, { space: spaceId, principal: { kind: "person", id: person }, origin: "seam" }).then(
              (r) => (r.status === "ok" ? r.output : Promise.reject(new Error(`${cap} was held for approval`))),
            ),
          registerFolder: (id) => registerVaultFolder(id, access.owner() ?? cfg.owner ?? null, false, true),
          scrub: (type, field) => scrubSealedFields(type, [field]),
          scrubMany: (type, fields, until) => scrubSealedFields(type, fields, { vacuum: false, until }),
        }));
      // A field was sealed: the plaintext it held is taken out of what only the host reaches. The events of the Space log that carry it lose their payloads (the chain stays), the kept answers of old writes lose the value, and the search documents of the type go and are read again from the records, which now hold references.
      // A passive checkpoint, then a truncating one: tried a few times, a few seconds apart, until the writer is idle (a truncate that finds readers answers busy and is not forced). Each try is a few milliseconds.
      const settleJournal = (
        d: { all(sql: string, ...a: unknown[]): unknown[]; run?(sql: string, ...a: unknown[]): unknown },
        tries = 8,
      ): void => {
        const timer = setTimeout(() => {
          void (async () => {
            try {
              d.all("PRAGMA wal_checkpoint(PASSIVE)");
              // the checkpoint worker looks at this file every 50 ms and holds the checkpoint lock for a moment: a truncate that meets it answers busy and truncates nothing, so it is asked again (a second or two in all) before the try is counted as failed
              if (await truncateWalAsync(d)) return;
              if (tries > 1) return settleJournal(d, tries - 1);
              // the journal could not be folded after every try: the host says so in its log and counts it for the doctor (host_journal_owed in the modules database)
              sink.log({
                space: spaceId,
                level: 40,
                msg: "journal.not_folded",
                place: "boot",
                attrs: { file: "modules.db-wal", tries: 8 },
              });
              d.run?.(
                `CREATE TABLE IF NOT EXISTS host_journal_owed (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, file TEXT NOT NULL, tries INTEGER NOT NULL)`,
              );
              d.run?.(
                "INSERT INTO host_journal_owed (at, file, tries) VALUES (?, ?, ?)",
                Date.now(),
                "modules.db-wal",
                8,
              );
            } catch {
              /* the database is closed: the next start folds it */
            }
          })();
        }, 2_000);
        timer.unref?.();
      };
      // After a delete that must leave no copy: fold the journal in and hand freed pages back a slice at a time where the file gives pages back by itself (auto_vacuum = incremental). Never a VACUUM of a live file:
      // freed pages are zeroed by secure_delete, and a file that cannot shed them waits for the planned compact.
      const reclaimFreePages = async (d: {
        exec(sql: string): unknown;
        all(sql: string, ...a: unknown[]): unknown[];
      }): Promise<void> => {
        await truncateWalAsync(d);
        const mode = Number((d.all("PRAGMA auto_vacuum")[0] as { auto_vacuum?: number } | undefined)?.auto_vacuum ?? 0);
        if (mode !== 2) return;
        for (let guard = 0; guard < 10_000; guard++) {
          d.exec("PRAGMA incremental_vacuum(256)");
          const free = Number(
            (d.all("PRAGMA freelist_count")[0] as { freelist_count?: number } | undefined)?.freelist_count ?? 0,
          );
          if (free === 0) break;
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        await truncateWalAsync(d);
      };
      // The full text index keeps the words of a removed or replaced document in its segment pages until every segment is merged into one. That is asked for in parts (a negative first
      // 'merge' starts it, FTS5), the loop given back between them, and it is done when a part changes nothing. One whole 'optimize' would hold the loop on a big index. A part
      // counts the pages it writes and not the removed entries it folds away, so it stays short only when few were removed since the last one: a clean-up of many records tidies as it goes.
      const tidySearch = async (d: { exec(sql: string): unknown; all(sql: string): unknown[] }): Promise<void> => {
        const written = (): number => Number((d.all("SELECT total_changes() AS n")[0] as { n: number }).n);
        d.exec("INSERT INTO search_fts(search_fts, rank) VALUES('merge', -32)");
        for (let guard = 0; guard < 1_000_000; guard++) {
          await new Promise<void>((resolve) => setImmediate(resolve));
          const before = written();
          d.exec("INSERT INTO search_fts(search_fts, rank) VALUES('merge', 32)");
          if (written() - before < 2) break;
        }
      };
      // the hook and projection consumers have finished the passes that were in flight and the events up to now (at most a minute: a long backlog goes on in the background). Called from inside a pass (a seal that a
      // consumer runs) there is nothing to wait for: the pass it would wait on is its own
      const consumersCaughtUp = (): Promise<void> =>
        insidePass()
          ? Promise.resolve()
          : Promise.race([
              Promise.all([hookRunner.pump(), projectionRunner.pump()]).then(
                () => undefined,
                () => undefined,
              ),
              new Promise<void>((resolve) => {
                const t = setTimeout(resolve, 60_000);
                t.unref?.();
              }),
            ]);
      // `vacuum`: a seal vacuums the modules database whole (its tests hold every byte to be gone); a purge of a possibly big type never does (it would hold the loop), and relies on secure_delete and the planned compact
      const scrubSealedFields = async (
        type: string,
        fields: readonly string[],
        o: { vacuum: boolean; until?: number | undefined } = { vacuum: true },
      ): Promise<void> => {
        const dec = new TextDecoder();
        const seqs: number[] = [];
        const ids = new Set<string>();
        const copies: NewEvent[] = [];
        const plain = (v: unknown): boolean =>
          v !== undefined &&
          v !== null &&
          !(typeof v === "object" && typeof (v as { sealed?: unknown }).sealed === "string");
        for (let after = 0; ; ) {
          // a page of 250 events (about 20 ms of parsing), the loop given back between pages
          const page = await spaceLog.read({ after, limit: 250 });
          await new Promise<void>((resolve) => setImmediate(resolve));
          for (const e of page) {
            if (!e.type.startsWith("record.") || isErased(e)) continue;
            let p: Record<string, unknown>;
            try {
              p = JSON.parse(dec.decode(e.payload)) as Record<string, unknown>;
            } catch {
              continue;
            }
            // a copy written by an earlier clean-up is as old as the entry it replaces
            const at = e.type === "record.redacted" && typeof p["at"] === "number" ? p["at"] : e.at;
            if (o.until !== undefined && at > o.until) continue;
            if (p["type"] !== type) continue;
            if (
              ["fields", "prev", "data", "before"].some((k) => {
                const part = p[k];
                return (
                  !!part && typeof part === "object" && fields.some((f) => plain((part as Record<string, unknown>)[f]))
                );
              })
            ) {
              seqs.push(e.seq);
              if (typeof p["recordId"] === "string") ids.add(p["recordId"] as string);
              const copy = redactedChange(e, p, fields);
              if (copy) copies.push(copy);
            }
          }
          if (page.length < 250) break;
          after = page[page.length - 1]!.seq;
        }
        // what each emptied change replaced is written again first, without these fields, so its run can still be undone
        for (const copy of copies) await spaceLog.appendResult(copy);
        // the log's own worker does these two; they are asked for in parts of 400 events so each part is short
        for (let i = 0; i < seqs.length; i += 400) await spaceLog.compactSeqs(seqs.slice(i, i + 400));
        for (const field of fields) await spaceLog.forgetField(type, field, o.until);
        // the search index is written by consumers that read a record and write its entry a moment later, with turns of the loop between: a pass that began before the purge scrubbed the record can write its entry (and free
        // pages) after the entries are deleted here, and a busy machine makes that late. The passes in flight are waited for first (bounded: a long backlog goes on in the background), so what the cleanup below
        // removes is what is there and nothing is written after it from before the purge
        if (db) await consumersCaughtUp();
        if (db && ids.size) {
          const mine = db;
          try {
            mine.exec("PRAGMA secure_delete = ON");
            // the documents leave in slices of at most 15 ms, the loop given back between them
            const idList = [...ids];
            let since = performance.now();
            let gone = 0;
            for (const id of idList) {
              mine.run(
                "DELETE FROM search_fts WHERE rowid IN (SELECT n FROM search_docs WHERE entity = ? AND id = ?)",
                `record:${type}`,
                id,
              );
              mine.run("DELETE FROM search_docs WHERE entity = ? AND id = ?", `record:${type}`, id);
              if (++gone % 1000 === 0) await tidySearch(mine);
              if (performance.now() - since > 15) {
                await new Promise<void>((resolve) => setImmediate(resolve));
                since = performance.now();
              }
            }
            await reclaimFreePages(mine);
            if (o.vacuum) mine.exec("VACUUM");
          } catch (e) {
            // a Space without the search index has nothing to clear; any other failure keeps the entry in Trash for the next run
            if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
          }
        }
        // the documents of the type are read again now, here, a slice at a time with the loop given back, and not left to the consumers (which a busy machine runs a minute late): whatever the index still holds (and this is so whether or not an event of the log still carried the field: a busy machine can have the event not yet written)
        // of the purged field is replaced by what the records hold now before the purge answers
        if (db) {
          try {
            let pos = "";
            for (let guard = 0; guard < 1_000_000; guard++) {
              const r = (await hookRunner.call("search.refresh_type", { type, pos })) as { next: string | null };
              if (r.next === null) break;
              pos = r.next;
              await new Promise<void>((resolve) => setImmediate(resolve));
            }
          } catch (e) {
            // a Space without the search module has nothing to read again
            if (!(e instanceof NoHostCall)) throw e;
          }
          // nothing of a removed or replaced document may stay in the index
          try {
            db.exec("PRAGMA secure_delete = ON");
            await tidySearch(db);
            await reclaimFreePages(db);
            // pages freed before now (when the field was dropped, or just above) keep their old words until they are written over
            const mine = db;
            await wipeFreePages(
              {
                exec: (sql) => mine.exec(sql),
                prepare: (sql) => ({ get: (...a) => mine.all(sql, ...a)[0], run: (...a) => mine.run(sql, ...a) }),
              },
              turns(5),
              () => realClock.monotonic!(),
            );
          } catch (e) {
            // a Space without the search index has nothing to merge; any other failure keeps the entry in Trash for the next run
            if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
          }
        }
        // the records are read again by search: the touch is an ordinary record.updated, with no values in it
        for (const id of ids) {
          await spaceLog.appendResult({
            id: `evt_seal_${type}_${fields.length === 1 ? fields[0] : `${fields.length}f`}_${id}`.slice(0, 120),
            type: "record.updated",
            sv: 1,
            trace_id: "5e".repeat(16),
            actor: "svc_host",
            vis: "space",
            entity: "record",
            entity_id: id,
            payload: { recordId: id, type, fields: {}, prev: {}, version: 0 },
          });
        }
        // the search index is folded into the journal again once the touches are in, and again a moment later when the writer is idle: the erased text is not left in the journal file
        // the touches are folded in by the consumers now, not at some later pass: the entries they write replace the old ones, and the journal is then folded into the file (a retry while another connection holds it), so the
        // erased text is in no page of the file when the purge answers. The timer below is the second look a moment later, as before.
        if (db) {
          await consumersCaughtUp();
          try {
            await truncateWalAsync(db);
          } catch {
            /* the database is closed: the next start folds it */
          }
          settleJournal(db);
        }
      };
      // a team agent's shared computer (workspace, browser profile, old desktop) holds only Vault items shared for it (host/src/seams/team-vault.ts). Every decision is the kernel's own
      // resolution at this moment (start and end, expiry, ceiling, hidden fields, filter), for the field the handle names; whatever cannot be read is a refusal.
      const vaultRow = (where: string, ...args: unknown[]): TeamItem | null => {
        try {
          const r = db!.all(
            `SELECT "id", "scope", "fieldKeys" FROM vault_meta WHERE ${where} AND "deleted_at" IS NULL`,
            ...args,
          )[0] as { id?: string; scope?: string; fieldKeys?: string } | undefined;
          if (!r?.id) return null;
          let keys: string[] = [];
          try {
            const k = JSON.parse(String(r.fieldKeys ?? "[]")) as unknown;
            if (Array.isArray(k)) keys = k.map(String);
          } catch {
            /* none known: a handle with no field is then refused (team-vault.ts decide) */
          }
          return { itemId: r.id, scope: String(r.scope ?? ""), fieldKeys: keys };
        } catch {
          return null;
        }
      };
      const teamVault = <S extends LookupSource>(src: S): S =>
        gateTeamAgents(src, {
          team: cfg.spaceKind !== "personal",
          agentOf: (agentId) => {
            try {
              const r = db!.all(
                `SELECT "kind", "ownerId" FROM agents_agent WHERE "id" = ? AND "deletedAt" IS NULL`,
                agentId,
              )[0] as { kind?: string; ownerId?: string } | undefined;
              return r ? { kind: String(r.kind ?? ""), ownerId: String(r.ownerId ?? "") } : null;
            } catch {
              return null;
            }
          },
          // the item as the Vault resolves a handle for this asker (vault.use's itemBy): their own Mine item first, else a shared one
          resolve: (handle, asker) => {
            const name = (/^#([^.]+)/.exec(handle)?.[1] ?? "").toLowerCase();
            if (name === "") return null;
            const mine = vaultRow(`lower(ltrim("handle", '#')) = ? AND "scope" = 'mine' AND "owner" = ?`, name, asker);
            if (mine) return mine;
            // a shared item counts only when the asker may see it, as the Vault's own lookup sees it: one they cannot see is not judged (and so never named back to them)
            try {
              const ids = (
                db!.all(
                  `SELECT "id" FROM vault_meta WHERE lower(ltrim("handle", '#')) = ? AND "scope" = 'shared' AND "deleted_at" IS NULL ORDER BY rowid`,
                  name,
                ) as Array<{ id?: string }>
              ).map((r) => String(r.id ?? ""));
              const seen = ids.find((id) => {
                try {
                  return (
                    authorize(access.snap, {
                      principal: asker,
                      action: { perm: null, level: "use" },
                      resource: { type: "vault_item", id },
                      now: now(),
                    }).effect === "allow"
                  );
                } catch {
                  return false;
                }
              });
              return seen ? vaultRow(`"id" = ?`, seen) : null;
            } catch {
              return null;
            }
          },
          itemById: (itemId) => vaultRow(`"id" = ?`, itemId),
          sharedWithAgent: (agentId, itemId, fields) => {
            try {
              return sharedThrough(
                access.snap,
                {
                  principal: agentId,
                  action: { perm: null, level: "use" },
                  resource: { type: "vault_item", id: itemId },
                  fields,
                  now: now(),
                },
                ["vault_item", "vault_folder"],
              );
            } catch {
              return false;
            }
          },
          // who may ask an agent: every person who may see it, which is what lets a person address it (a share at "use", the "view" a chat gives its readers, the Space's own access to a Space agent,
          // its owner); the same rule agents.get uses to show it. Read from the current snapshot each time.
          askersOf: (agentId) => {
            try {
              const out: string[] = [];
              for (const p of access.snap.allPrincipals())
                if (
                  p.kind === "person" &&
                  p.status === "active" &&
                  authorize(access.snap, {
                    principal: p.id,
                    action: { perm: null, level: "view" },
                    resource: { type: "agent", id: agentId },
                    now: now(),
                  }).effect === "allow"
                )
                  out.push(p.id);
              return out;
            } catch {
              return null;
            }
          },
          ...personVaultMay(access, () => db!, now),
          // a device is a person's own computer only when this daemon is that computer (the desktop app's daemon): its row names the person
          deviceOwner: (deviceId) => {
            if (!cfg.roles.includes("device")) return null;
            try {
              const r = db!.all(
                `SELECT "person" FROM devices_device WHERE "id" = ? AND "revokedAt" IS NULL AND "deleted_at" IS NULL`,
                deviceId,
              )[0] as { person?: string } | undefined;
              return r?.person ?? null;
            } catch {
              return null;
            }
          },
          refused: (r) => {
            void invoke(
              "audit.append",
              {
                action: "vault.use_refused",
                class: "deny",
                onBehalfOf: { kind: "person", id: r.asker },
                ...(r.itemId ? { resource: { type: "vault_item", id: r.itemId } } : {}),
                detail: { agentId: r.agentId, handle: r.handle, reason: r.reason },
              },
              { space: spaceId, principal: { ...SYSTEM_PRINCIPAL }, preAuth: true, origin: "seam" },
            ).catch(() => undefined);
          },
        });
      // the notifications module's email through the Space's own mail (seams/notify-mail.ts); the members' addresses come from the space ports wired below
      const membersPortRef: { ports: ReturnType<typeof createSpacePorts> | null } = { ports: null };
      const notifyMailer = createNotifyMailer({
        invoke: (cap, input, seed) => invoke(cap, input, seed),
        space: spaceId,
        owner: () => access.owner() ?? cfg.owner ?? null,
        emails: async () => (o.seams?.members ?? membersPortRef.ports?.members)?.emails(spaceId) ?? [],
        // the Space's own https address (the one portal links use); none on a Space only this computer reaches
        address: () => publicOrigin()?.origin ?? null,
        spaceName: async () =>
          String(
            (db?.all("SELECT name FROM identity_space WHERE id = ?", spaceId)[0] as { name?: string } | undefined)
              ?.name ??
              cfg.spaceName ??
              "",
          ),
        warn: (msg, attrs) =>
          sink.log({ space: spaceId, level: 30, msg, place: "notifications", ...(attrs ? { attrs } : {}) }),
      });
      // How a goal's number or a Watchdog rule is read: as a call of the person it belongs to, or of the agent that started it for them, so it is refused whatever they are refused.
      type ReadCtx = { space: string; trace: { traceId: string; spanId: string } };
      const readAsWriter = async (ctx: ReadCtx, who: { person: string; agent?: string; inside?: string }, cap: string, input: unknown, opts?: { madeFrom?: readonly string[] }): Promise<unknown> => {
        if (ctx.space !== spaceId) throw new Error("That belongs to another Space.");
        const principal = who.agent ? { principal: { kind: "agent" as const, id: who.agent }, actingFor: who.person } : { principal: { kind: "person" as const, id: who.person } };
        const own = who.inside === undefined ? {} : { depth: 1, callerCap: who.inside, callerModule: "goals" };
        const r = await invoke(cap, input, { space: spaceId, ...principal, ...own, origin: "engine", trace: ctx.trace, madeFrom: opts?.madeFrom });
        if (r.status !== "ok") throw new Error("Reading it waits for an approval.");
        return r.output;
      };
      const hostDrivers: Record<string, SeamDriver> = {
        // Word to PDF: LibreOffice where this machine has it, else the converter image through the machine's Docker engine, or on a Team server through the sites runner (which alone holds the socket and lets
        // only the converter image run); nothing where neither answers, and the module then sets the words in its plain look
        configureDocuments: () =>
          createDocumentsHost(
            cfg.spaceKind !== "personal" && computersRunnerSocket()
              ? { runner: { socket: computersRunnerSocket() as string, token: computersRunnerToken } }
              : {},
          ),
        // sealed fields in Records: values live in the Vault, in a Space owned folder; the folder belongs to the Space owner so the owner can reveal what is in it
        // (schema seals an existing field through the same Vault, so both setters get one driver)
        setRecordsVault: () => sealedVault(),
        setSchemaVault: () => sealedVault(),
        // the notifications module's email goes out through the Space's own mail (seams/notify-mail.ts): the service mailbox with a verified domain, or nothing and a health line; a test or a
        // host that passes its own email transport keeps it
        setPushPort: () => {
          // no address, no sender: a server says nothing to our push service until someone sets one
          const url = o.seams?.push?.send ? undefined : pushServiceUrl(process.env.VYRE_PUSH_URL);
          const service = url ? createPushService({ url, dir: paths.root }) : undefined;
          if (service) closers.push(() => service.close());
          return createPushPort({
            ...(o.seams?.push ?? {}),
            ...(service ? { send: service.send, service: { url: service.url, server: service.server } } : {}),
            // a phone that was signed out or removed is told nothing more
            signedIn: async (person: string, device: string) => {
              if (!db) throw new Error("the database is not open");
              return signedInDevice(db, person, device);
            },
            ...(o.seams?.push?.email
              ? {}
              : {
                  email: (m: NoticeEmail) => notifyMailer.email(m),
                  gaveUp: (m: { to: string; kind: string }) => notifyMailer.gaveUp(m),
                }),
          });
        },
        // portal invitations and sign-in links go out through mail.send from the service mailbox (P-L8_17)
        configurePortal: (d) =>
          createPortalHost({
            invoke: (cap, input, seed) => invoke(cap, input, seed),
            space: spaceId,
            publicUrl: o.seams?.publicUrl
              ? d.publicUrl
              : async () => {
                  // a portal link has to reach someone outside and keeps a sign-in, so it needs an address of the Space's own: not loopback, and not /p/, which carries no session
                  const outside = publicOrigin();
                  if (!outside)
                    throw new Error("This Space has no public address yet, so a portal link cannot point at it.");
                  if (outside.relay && !cfg.address)
                    throw new Error(
                      "A portal sign-in link needs the Space's own domain. A vyre.run address carries public pages, not sign-ins.",
                    );
                  return outside.origin;
                },
            owner: () => access.owner() ?? cfg.owner ?? null,
            warn: (msg, attrs) => sink.log({ space: spaceId, level: 40, msg, place: "portal", attrs }),
          }),
        // the updates module: the compiled-in release key, the GitHub Releases feed and the vyre-server installer (P-L7b_17)
        configureUpdates: () => createUpdatesHost({ version: cfg.version, dataDir: paths.root }),
        // the Vyre license calls in Settings (host/src/seams/license.ts)
        configureLicense: () => lic.host,
        // A Kit is a resource in the access projection (type "kit") so that the capabilities on it can be authorized. The module cannot create resources, so the host does: one
        // resource.created per Kit, with an id made from the Kit's own, so the same Kit is the same event after a reboot (the log refuses a duplicate id) and the fold is the same.
        setKitsHost: () =>
          createKitsHost({
            root: codeRoot,
            resources: {
              ensure: async (kitId) => {
                const r = await spaceLog.appendResult({
                  id: `evt_res_${kitId}`,
                  type: "resource.created",
                  sv: 1,
                  trace_id: "c0".repeat(16),
                  actor: "svc_host",
                  vis: "space",
                  entity: "resource",
                  entity_id: kitId,
                  payload: spaceOwned({
                    id: kitId,
                    type: "kit",
                    parent_id: spaceId,
                    label: 0,
                    owner_id: access.owner() ?? cfg.owner ?? "usr_owner",
                    holds: 0,
                  }),
                });
                if (!r.ok) throw new Error(`could not register the Kit: ${r.message}`);
                if (!r.duplicate) {
                  access.fold(r.event);
                  accessPending.push(toAccessEvent(r.event));
                  headSeq = Math.max(headSeq, r.event.seq);
                  await syncAccess();
                }
              },
            },
          }),
        // the files module's root folders are folders in the access projection (ruling 65): one resource.created each, with an id made from the folder's own, so a reboot repeats the same event
        setFilesHost: () => ({
          resources: {
            ensure: ensureFileRoot,
            setLabel: async (f: {
              id: string;
              type: "folder";
              label: "public" | "internal" | "confidential" | "restricted";
            }) => {
              const changed = await hookRunner.call("access.set_resource_label", {
                resource: { type: f.type, id: f.id },
                label: f.label,
              });
              if (changed !== true && access.snap.resource(f.id)?.label !== f.label)
                throw new Error(`could not update the folder label: ${f.id}`);
              await syncAccess();
            },
          },
        }),
        // forms build their public links from the address people reach this Space at; unset, the links stay relative
        setFormsHost: () => ({
          choiceSource: createChoiceSource({
            as: (person, cap, input) =>
              invoke(cap, input, {
                space: spaceId,
                principal: { kind: "person", id: person },
                origin: "forms-public",
              }).then((r) =>
                r.status === "ok" ? r.output : Promise.reject(new Error(`${cap} was held for approval`)),
              ),
            people: () =>
              [...access.snap.allPrincipals()]
                .filter((p) => p.kind === "person" && p.status === "active")
                .map((p) => ({ id: p.id, name: p.name ?? p.id })),
          }),
          get publicBase() {
            return publicOrigin()?.origin;
          },
          get publicPath() {
            return publicOrigin()?.relay;
          },
          schemaFields: async (type: string) => {
            const out = (await system("schema.types.get", { type })) as { type: { fields: readonly unknown[] } };
            return out.type.fields;
          },
          canUpload: (publisherId: string, formId: string, folderId: string) => {
            return formUploadAllowed(access.snap, {
              publisherId,
              formId,
              folderId,
              stale: staleFor(publisherId),
              liveLocalFolder: !!db!.all(
                "SELECT id FROM files_folder WHERE id = ? AND deleted_at IS NULL",
                folderId,
              )[0],
              now: now(),
            });
          },
        }),
        // memory's meaning search: a small embedding model on this server, fetched into the data folder the first time it is used and checked against pinned hashes
        setMemoryMeaningHost: () => ({
          files: createModelFiles({ root: process.env["VYRE_MODEL_CACHE"] ?? paths.root }),
          now,
          log: (msg: string, attrs?: Record<string, unknown>) =>
            sink.log({ space: spaceId, level: 30, msg, place: "memory-meaning", ...(attrs ? { attrs } : {}) }),
        }),
        // a person's own memory (owner ruling 3 Nov 2026): the keyring's copy of their person key while a session of theirs that handed it over is alive, and an overwrite of what a re-seal frees
        setMemoryKeyPort: () => ({
          personKey: (personId: string) => keyring.get(personId),
          wipe: <T>(fn: () => T): T => {
            db!.exec("PRAGMA secure_delete = ON");
            try {
              return fn();
            } finally {
              try {
                truncateWal(db!);
              } catch {
                /* a reader holds the log: the next checkpoint takes it */
              }
            }
          },
        }),
        // built-in signing builds its signer links from the same address; with none it hands back the path to copy
        setEsignHost: (d) => ({
          get publicBase() {
            return publicOrigin()?.origin;
          },
          // Dropbox Sign and DocuSign are built from the Space's Vault at each call, so a key added or removed takes effect at once
          secret: (handle: string) => d.vault.secret(handle, spaceId),
          http: async (
            url: string,
            init?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array },
          ) => {
            const r = await d.fetch(url, init);
            return {
              status: r.status,
              ok: r.status >= 200 && r.status < 300,
              json: async () => JSON.parse(await r.text()) as unknown,
              arrayBuffer: () => r.arrayBuffer(),
            };
          },
          // a signing mail that still waits is taken back as the one it was sent for: only they may, and a signer or the clock ends a request too
          takeBack: async (messageId: string, by: string) => {
            const kind = by.startsWith("usr_") ? "person" : by.startsWith("svc_") ? "service" : "agent";
            await invoke(
              "mail.send_cancel",
              { messageId },
              { space: spaceId, origin: "hook", principal: { kind, id: by } },
            );
          },
        }),
        // the unsubscribe link in an Automations email is built from the same address; with none the email goes out without one
        setMailLinksHost: () => ({
          get publicBase() {
            return publicOrigin()?.origin;
          },
          get publicPath() {
            return publicOrigin()?.relay;
          },
        }),
        // backups: the Space's own files, the owner from the access layer (P-SEC_07: without owner() every export refuses), exports into the blob store, S3 over the seam fetch with keys from the Vault
        setBackupHost: (d) =>
          createBackupHost({
            root: paths.root,
            space: spaceId,
            log: spaceLog,
            owner: () => access.owner() ?? cfg.owner ?? null,
            system,
            vault: d.vault,
            fetch: d.fetch,
            blobs: { put: async (bytes, type) => (await blobs.forModule("backup").put(bytes, type)).id },
            secrets: () => [token],
            backupDir: process.env["VYRE_BACKUP_DIR"],
          }),
        // the Run executor: the plan and the step runner for a Run come from the Automation and steps-core through their host calls (P-L6_24)
        setRunsHost: () => runsHost,
        // a goal's number is read as a call of its owner's own, or of the agent that started it for them: never with the server's access or that of whoever pressed refresh
        setGoalsHost: () => ({ readAs: readAsWriter }),
        // a Watchdog rule reads as the person who wrote it, never as the server's clock that looks at it
        setWatchdogHost: () => ({
          readAs: (ctx: ReadCtx, who: { person: string }, cap: string, input: unknown) => readAsWriter(ctx, { person: who.person }, cap, input),
        }),
        setEventsDispatch: () => system,
        // erase reaches the append-only log (P-CC_41): governance asks the log worker to tombstone payloads, and a restore replays the seqs it kept
        setEventsCompact: () => {
          // the sync tables keep field values of their own (sync_changes, sync_rows): blank them too, keeping the rows so device cursors and deletes still work
          const blank = loaded.moduleExports.get("sync")?.["blankErased"] as
            | ((db: unknown, scope: { ids?: readonly string[]; seqs?: readonly number[] }) => void)
            | undefined;
          const scrub = (scope: { ids?: readonly string[]; seqs?: readonly number[] }): void => {
            try {
              if (db) blank?.(db, scope);
            } catch {
              /* sync is not live here, so there are no sync tables */
            }
          };
          return {
            compact: async (subject: Parameters<typeof spaceLog.compact>[0]) => {
              const out = await spaceLog.compact(subject);
              scrub({ ids: (subject.entities ?? []).map((e) => e.id), seqs: out.erased });
              return out;
            },
            compactSeqs: async (seqs: readonly number[]) => {
              const out = await spaceLog.compactSeqs(seqs);
              scrub({ seqs: out.erased });
              return out;
            },
            forgetText: async (needles: readonly string[]) => {
              const n = await spaceLog.forgetText(needles);
              // the rows are deleted; their words can still sit in the unused parts of the files, so the files are rewritten, and the open database overwrites what it frees from now on
              db?.exec("PRAGMA secure_delete = ON");
              await rewriteFiles();
              return n;
            },
            rewriteOnce: async <T>(work: () => Promise<T>): Promise<T> => {
              rewriteHeld++;
              try {
                return await work();
              } finally {
                rewriteHeld--;
                if (rewriteIsOwed(paths.root)) await rewriteFiles();
              }
            },
          };
        },
        // identity opens a device session at sign-in: the token is minted here for that devices session, and ending a session stops it at the gateway (P-SEC_05)
        setSessionTokens: () => ({
          mint: (sessionId: string) => issueSessionToken(db!, sessionId, now),
          end: (sessionId: string) => {
            db!.run("UPDATE devices_session SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", now(), sessionId);
            const row = db!.all("SELECT person FROM devices_session WHERE id = ?", sessionId)[0] as
              | { person?: string }
              | undefined;
            endLive({ sessionId, ...(row?.person ? { person: row.person } : {}) }, false);
          },
        }),
        // sites are routes: an address pointing at a port on a computer, or at a folder in Files. Site code never runs here; only its bytes pass
        configureRoutes: () => {
          const computers = loaded.moduleExports.get("computers") as
            | {
                localComputerAddress?: (id: string) => Promise<string | null>;
                localSiteLogs?: (a: { computerId: string; slug: string; lines: number }) => Promise<string[]>;
              }
            | undefined;
          const sitesMod = loaded.moduleExports.get("sites") as
            | {
                routeBySlug?(c: { db: unknown }, slug: string): ServedSite | null;
                routeByTicket?(
                  c: { db: unknown },
                  id: string,
                  token: string,
                  now: number,
                ): Promise<{ route: ServedSite; principal: string; owner: string } | null>;
                routeByArtifactSession?(
                  c: { db: unknown },
                  id: string,
                  token: string,
                  now: number,
                ): Promise<{ route: ServedSite; principal: string; owner: string } | null>;
                exchangeArtifactCode?(
                  c: { db: unknown },
                  code: string,
                  now: number,
                ): Promise<{ siteId: string; token: string; maxAgeSeconds: number } | null>;
              }
            | undefined;
          const sitesExports = loaded.moduleExports.get("sites") as Record<string, unknown> | undefined;
          // Vyre builds and runs sites through the sites runner beside it (compose service sites-runner), which alone holds the Docker socket and refuses anything a site does not need.
          // Its token is new each time it starts and sits next to its socket, so it is read again on every call.
          const runnerSocket = o.sitesRunnerSocket ?? process.env["VYRE_SITES_RUNNER"] ?? undefined;
          const runnerToken = (): string => {
            try {
              return fs
                .readFileSync(
                  process.env["VYRE_SITES_RUNNER_TOKEN_FILE"] ??
                    path.join(path.dirname(runnerSocket as string), "token"),
                  "utf8",
                )
                .trim();
            } catch {
              return "";
            }
          };
          const runnerLink = runnerSocket ? { socketPath: runnerSocket, token: runnerToken } : undefined;
          const sitesCaddy = cfg.caddyAdmin
            ? new CaddyRouter({
                admin: new CaddyAdmin({ baseUrl: cfg.caddyAdmin, ...(o.fetch ? { fetch: o.fetch as never } : {}) }),
                space: spaceId,
                base: process.env["VYRE_CADDY_CA"] === "internal" ? { acme: { ca: "internal" } } : {},
              })
            : null;
          // sites get <slug>.<this>: VYRE_SITES_DOMAIN, or the Space's own domain once a wildcard name under it points at this server (checked now and then, never assumed)
          let wildcard: { host: string; ok: boolean; at: number } | null = null;
          const checkWildcard = async (): Promise<void> => {
            const a = cfg.address
              ? new URL(/^https?:\/\//.test(cfg.address) ? cfg.address : `https://${cfg.address}`).hostname
              : null;
            if (!a || !/\./.test(a) || /^\d+\.\d+\.\d+\.\d+$/.test(a)) {
              wildcard = null;
              return;
            }
            if (wildcard && wildcard.host === a && Date.now() - wildcard.at < 10 * 60_000) return;
            const probe = `vyre-sites-${Math.random().toString(36).slice(2, 10)}.${a}`;
            wildcard = { host: a, ok: await dnsPointsAt(probe, { hostname: a }).catch(() => false), at: Date.now() };
          };
          const sitesDomain = (): string | null =>
            process.env["VYRE_SITES_DOMAIN"]?.trim().toLowerCase() || (wildcard?.ok ? wildcard.host : null);
          type Hosted = { siteId: string; hosts: string[]; live: boolean; container?: string; port?: number };
          const hostsOf = (siteId?: string): Hosted[] =>
            (
              sitesExports?.["deployedHosts"] as
                | ((c: { db: unknown }, d: string | null, id?: string) => Hosted[])
                | undefined
            )?.({ db: db! }, sitesDomain(), siteId) ?? [];
          const containerAddress = (c: string): Promise<string | null> =>
            (sitesExports?.["containerAddress"] as ((c: string) => Promise<string | null>) | undefined)?.(c) ??
            Promise.resolve(null);
          // what each site name points at in Caddy now: auth at this daemon, then the container itself (WebSockets go through); written again when a container's address changes
          const written = new Map<string, string>();
          const writeHost = async (x: Hosted): Promise<void> => {
            if (!sitesCaddy) return;
            const address = x.container ? await containerAddress(x.container) : null;
            const app = address && x.port ? `${address}:${x.port}` : null;
            for (const h of x.hosts) {
              const want = app ?? "vyred";
              if (written.get(h) === want) continue;
              // a site with nothing running yet still answers at its name: this daemon says what is wrong
              if (app) await sitesCaddy.setDeployedSite(h, `127.0.0.1:${boundPort}`, app);
              else await sitesCaddy.setIngress(h, `127.0.0.1:${boundPort}`);
              written.set(h, want);
            }
          };
          const hostRoute = async (siteId: string, up: boolean): Promise<void> => {
            if (!sitesCaddy) return;
            for (const x of hostsOf(siteId)) {
              if (up) await writeHost(x);
              else
                for (const h of x.hosts) {
                  await sitesCaddy.removeRoute(h).catch(() => undefined);
                  written.delete(h);
                }
            }
          };
          // every module that runs agents' containers adds its networks (agentSubnets), the computers module (the Space browser, agent computers) and the terminal module (workspaces) among them
          computerSubnetsOf = agentSubnetsOf(loaded.moduleExports.values());
          void internetHost?.start();
          // sites never reach this daemon: a connection that arrives on a site network's address is closed (the ingress sits on every site's network to proxy to it)
          let subnets: { at: number; list: string[] } = { at: 0, list: [] };
          siteGuard = (address, remote) => {
            if (Date.now() - subnets.at > 10_000)
              subnets = {
                at: Date.now(),
                list:
                  (sitesExports?.["siteSubnets"] as ((c: { db: unknown }) => string[]) | undefined)?.({ db: db! }) ??
                  [],
              };
            return clientOnNetwork(address, remote, subnets.list);
          };
          const ownHosts = (): Set<string> => {
            const out = new Set(["localhost", "127.0.0.1", "[::1]"]);
            const o2 = publicOrigin()?.origin;
            if (o2) out.add(new URL(o2).hostname.toLowerCase());
            if (cfg.address) {
              try {
                out.add(
                  new URL(
                    /^https?:\/\//.test(cfg.address) ? cfg.address : `https://${cfg.address}`,
                  ).hostname.toLowerCase(),
                );
              } catch {
                /* not an address */
              }
            }
            return out;
          };
          type HostRow = {
            siteId: string;
            name: string;
            access: string;
            live: boolean;
            blocked: boolean;
            owner: string;
            passwordHash: string | null;
            target: { container?: string; port?: number };
          };
          siteHosts = {
            own: (h) => ownHosts().has(h) || /^\d+\.\d+\.\d+\.\d+$/.test(h),
            site: (h) =>
              (
                sitesExports?.["routeByHost"] as
                  | ((c: { db: unknown }, h: string, d: string | null) => HostRow | null)
                  | undefined
              )?.({ db: db! }, h, sitesDomain()) ?? null,
            ticket: async (id, t) =>
              (
                await (
                  sitesExports?.["routeByTicket"] as
                    | ((c: { db: unknown }, id: string, t: string, n: number) => Promise<{ principal: string } | null>)
                    | undefined
                )?.({ db: db! }, id, t, now())
              )?.principal ?? null,
            spendLink: async (id, t) =>
              (await (sitesExports?.["spendSigninLink"] as ((db: unknown, id: string, t: string, n: number) => Promise<string | null>) | undefined)?.(db!, id, t, now())) ?? null,
            // the same rule as an artifact's address: the owner, an active member for a Space site, or a grant on the site for a private one; asked on every request
            may: (p, x) =>
              (p === x.owner && access.snap.principal(p)?.status === "active") ||
              (x.access !== "private" && access.snap.principal(p)?.status === "active") ||
              (!staleFor(p) &&
                authorize(access.snap, {
                  principal: p,
                  action: { perm: null, level: "view" },
                  resource: { type: "site", id: x.siteId },
                  now: now(),
                }).effect === "allow"),
            checkPassword: (g, h) =>
              (sitesExports?.["checkPassword"] as (g: string, h: string) => Promise<boolean>)(g, h),
            newSession: (id, p) =>
              (
                sitesExports?.["newTicket"] as (
                  db: unknown,
                  id: string,
                  p: string,
                  ms: number,
                  n: number,
                ) => Promise<string>
              )(db!, id, p, sitesExports?.["SESSION_MS"] as number, now()),
            address: (c) =>
              (sitesExports?.["containerAddress"] as ((c: string) => Promise<string | null>) | undefined)?.(c) ??
              Promise.resolve(null),
            origin: () => publicOrigin()?.origin ?? null,
          };
          // the slow tick: the wildcard check, every deployed site's address back in Caddy, and a deploy for each site whose branch moved (run as whoever deployed it last, so the Vault checks their access)
          void checkWildcard().catch(() => undefined);
          sitesTick = async () => {
            await checkWildcard();
            await ensureAccessLog().catch((e: unknown) =>
              sink.log({
                space: spaceId,
                level: 40,
                msg: "sites.access_log_pending",
                place: "sites",
                attrs: { why: e instanceof Error ? e.message.slice(0, 160) : "" },
              }),
            );
            if (sitesCaddy)
              for (const x of hostsOf()) {
                try {
                  await writeHost(x);
                } catch (e) {
                  sink.log({
                    space: spaceId,
                    level: 40,
                    msg: "sites.host_route_pending",
                    place: "sites",
                    attrs: { site: x.siteId, why: e instanceof Error ? e.message.slice(0, 160) : "" },
                  });
                }
              }
            // what a verified GitHub delivery left (a preview to build or remove), run as whoever deployed the site last so the Vault checks their access
            const pushes =
              (
                sitesExports?.["pendingPushes"] as
                  | ((c: {
                      db: unknown;
                    }) => { id: string; siteId: string; branch: string; action: string; as: string }[])
                  | undefined
              )?.({ db: db! }) ?? [];
            for (const a of pushes) {
              const r = await invoke(
                a.action === "remove" ? "sites.preview_remove" : "sites.preview_rebuild",
                { siteId: a.siteId, branch: a.branch },
                {
                  space: spaceId,
                  principal: { kind: a.as.startsWith("agt_") ? "agent" : "person", id: a.as },
                  origin: "sites-push",
                },
              ).catch((e: unknown) => ({ status: "error", e }));
              const ok = (r as { status?: string }).status === "ok";
              // a push that ran is done; one that could not is recorded as failed, which gives its delivery id back so GitHub's redelivery takes it again
              if (ok)
                (sitesExports?.["markPushDone"] as ((c: { db: unknown }, id: string) => void) | undefined)?.(
                  { db: db! },
                  a.id,
                );
              else
                (
                  sitesExports?.["markPushFailed"] as
                    | ((c: { db: unknown }, id: string, why: string) => void)
                    | undefined
                )?.({ db: db! }, a.id, String((r as { e?: { message?: string } }).e?.message ?? "It could not run."));
              if (!ok)
                sink.log({
                  space: spaceId,
                  level: 30,
                  msg: "sites.push_preview_skipped",
                  place: "sites",
                  attrs: { site: a.siteId, branch: a.branch },
                });
            }
            // only a commit that was not deployed, and not already waiting for a person, is asked for (checked here, before the Gate)
            const autos =
              (await (
                sitesExports?.["autoDeployTargets"] as
                  | ((
                      c: { db: unknown },
                      headOf: (x: { siteId: string; as: string; repo: string; branch: string }) => Promise<{
                        head: string | null;
                        changed: boolean;
                      }>,
                    ) => Promise<{ siteId: string; as: string; branch: string; head: string | null }[]>)
                  | undefined
              )?.({ db: db! }, async (x) => {
                // the branch head, read with the site's own token as the person who deployed it last
                const r = (await invoke(
                  "sites.head_check",
                  { siteId: x.siteId },
                  {
                    space: spaceId,
                    principal: { kind: x.as.startsWith("agt_") ? "agent" : "person", id: x.as },
                    origin: "sites-push",
                  },
                ).catch(() => null)) as { status?: string; output?: { head?: string; changed?: boolean } } | null;
                return r?.status === "ok"
                  ? { head: r.output?.head ?? null, changed: r.output?.changed !== false }
                  : { head: null, changed: true };
              })) ?? [];
            for (const a of autos) {
              const r = await invoke(
                "sites.deploy",
                { siteId: a.siteId, onlyIfChanged: true, ...(a.head ? { commit: a.head } : {}) },
                {
                  space: spaceId,
                  principal: { kind: a.as.startsWith("agt_") ? "agent" : "person", id: a.as },
                  origin: "sites-push",
                },
              ).catch((e: unknown) => ({ status: "error", e }));
              if ((r as { status?: string }).status !== "ok") {
                // the site's card says why a push's deploy did not run, not only the log: in plain words, never an exception's text
                const e =
                  (
                    r as {
                      e?: { error?: { code?: string; message?: string } };
                      error?: { code?: string; message?: string };
                    }
                  ).e?.error ?? (r as { error?: { code?: string; message?: string } }).error;
                const facts = (
                  sitesExports?.["siteFacts"] as ((c: { db: unknown }, id: string) => SiteFacts | null) | undefined
                )?.({ db: db! }, a.siteId);
                const reason =
                  (r as { status?: string }).status === "held"
                    ? facts && protectionHolds(facts)
                      ? "Waiting for a person: the site holds keys and its branch is not protected on GitHub."
                      : "Waiting for a person to approve it."
                    : typeof e?.code === "string" && /^(validation|permission|conflict)\./.test(e.code) && e.message
                      ? e.message
                      : "The deploy could not run. The log says more.";
                (
                  sitesExports?.["recordDeployFailure"] as
                    | ((
                        c: { db: unknown },
                        siteId: string,
                        branch: string,
                        why: string,
                        sha: string | null,
                        taskId: string | null,
                      ) => void)
                    | undefined
                )?.({ db: db! }, a.siteId, a.branch, reason, a.head, (r as { taskId?: string }).taskId ?? null);
                sink.log({
                  space: spaceId,
                  level: 30,
                  msg: "sites.push_check_skipped",
                  place: "sites",
                  attrs: { site: a.siteId, why: reason },
                });
              }
            }
            // a database with no backup for a day gets one, as the site's owner (kept seven days, a Keep never goes)
            const owed =
              (
                sitesExports?.["dueBackupSites"] as
                  | ((c: { db: unknown }, now: number) => { siteId: string; as: string }[])
                  | undefined
              )?.({ db: db! }, Date.now()) ?? [];
            for (const o2 of owed)
              await invoke(
                "sites.backup_create",
                { siteId: o2.siteId, scheduled: true },
                { space: spaceId, principal: { kind: "person", id: o2.as }, origin: "sites-backup" },
              ).catch((e: unknown) => {
                (
                  sitesExports?.["recordSkippedBackup"] as
                    | ((c: { db: unknown }, id: string, now: number, why: string) => void)
                    | undefined
                )?.(
                  { db: db! },
                  o2.siteId,
                  Date.now(),
                  e instanceof Error ? e.message : "the site's owner can no longer make backups",
                );
                sink.log({
                  space: spaceId,
                  level: 30,
                  msg: "sites.backup_skipped",
                  place: "sites",
                  attrs: { site: o2.siteId },
                });
              });
          };
          // Caddy writes a line for each finished request of a deployed site to a loopback port here; the sites module counts them (CPU is read from Docker, requests only from here)
          let accessSink: AccessSink | null = null;
          closers.push(() => accessSink?.close());
          const ensureAccessLog = async (): Promise<void> => {
            if (!sitesCaddy) return;
            accessSink ??= await startAccessSink((line) =>
              (sitesExports?.["accessLine"] as ((c: { db: unknown }, l: string) => void) | undefined)?.(
                { db: db! },
                line,
              ),
            );
            await sitesCaddy.ensureAccessLog(accessSink.port);
          };
          sitesOps = async () => {
            await (sitesExports?.["opsTick"] as ((c: { db: unknown }) => Promise<void>) | undefined)?.({ db: db! });
          };
          const made = createSitesHost({
            localServices,
            // the short names of service sites live with the relay where the Space holds a phone name (<name>-<slug>.vyre.run); anywhere else every slug is the Space's own
            serviceSlugs: o.serviceSlugs ?? {
              claim: async (slug) => {
                let held = false;
                try {
                  held =
                    (db?.all("SELECT state FROM network_phone WHERE id = 1")[0] as { state?: string } | undefined)
                      ?.state === "claimed";
                } catch {
                  /* the table comes with the network module */
                }
                if (!held) return "claimed";
                if (!relayBox) return "unavailable";
                const r = await relayBox.host.service(slug);
                return r.status === "claimed" || r.status === "taken" || r.status === "invalid"
                  ? r.status
                  : "unavailable";
              },
              release: async (slug) => {
                await relayBox?.host.serviceRelease(slug).catch(() => undefined);
              },
            },
            containerAddress: (c) =>
              (sitesExports?.["containerAddress"] as ((c: string) => Promise<string | null>) | undefined)?.(c) ??
              Promise.resolve(null),
            deploy: {
              ...(runnerLink ? { runnerLink } : {}),
              take: takeSiteSecret,
              // what a site's own action needs and the caller's hold would only stop (the webhook secret's Vault folder, item, shares and the owner's task) is done as the host, and only that (seams/sites-as-host.ts)
              asHost: sitesAsHost((cap, input) =>
                invoke(cap, input, {
                  space: spaceId,
                  principal: { ...SYSTEM_PRINCIPAL },
                  preAuth: true,
                  origin: "seam",
                }),
              ),
              tmp: path.join(paths.root, "site-builds"),
              sitesDomain,
              domainOf: (id) =>
                (
                  db!.all("SELECT domain FROM sites_domain WHERE site_id = ? ORDER BY created_at", id)[0] as
                    | { domain?: string }
                    | undefined
                )?.domain ?? null,
              hostRoute,
            },
            artifacts: artifactStore,
            origin: publicOrigin,
            artifactHost: artifactHostWorking,
            contained: fs.existsSync("/.dockerenv"),
            nodeOf: (id) =>
              (
                db!.all("SELECT node_id FROM computers_computers WHERE computer_id = ?", id)[0] as
                  | { node_id?: string | null }
                  | undefined
              )?.node_id ?? null,
            localAddress: (id) => computers?.localComputerAddress?.(id) ?? Promise.resolve(null),
            localLogs: (computerId, slug, lines) =>
              computers?.localSiteLogs?.({ computerId, slug, lines }) ?? Promise.resolve([]),
            stream: {
              portFetch: (n, a, sink) => computeStream.portFetch(n, a, sink),
              ask: (n, k, i) => computeStream.ask(n, k, i),
              connected: (n) => computeStream.connected(n),
            },
          });
          sitesServing = {
            site: (slug) => sitesMod?.routeBySlug?.({ db: db! }, slug) ?? null,
            artifactSession: async (id, token) => {
              const got = await sitesMod?.routeByArtifactSession?.({ db: db! }, id, token, now());
              if (!got) return null;
              // access is asked on every request, so ending a share ends the session
              const may =
                (got.principal === got.owner && access.snap.principal(got.principal)?.status === "active") ||
                (got.route.access === "space" && access.snap.principal(got.principal)?.status === "active") ||
                (!staleFor(got.principal) &&
                  authorize(access.snap, {
                    principal: got.principal,
                    action: { perm: null, level: "view" },
                    resource: { type: "site", id },
                    now: now(),
                  }).effect === "allow");
              return may ? got.route : null;
            },
            artifactExchange: async (code) =>
              (await sitesMod?.exchangeArtifactCode?.({ db: db! }, code, now())) ?? null,
            fetch: (t, r, sink) => made.fetchTarget(t, r, sink),
            file: (folderId, rel) => readFolderFile(folderId, rel),
          };
          return made.host;
        },
        configureDomainEdge: () => {
          const computers = loaded.moduleExports.get("computers") as
            | { localComputerAddress?: (id: string) => Promise<string | null> }
            | undefined;
          const refresh = loaded.moduleExports.get("sites")?.["refreshDomainRoutes"] as
            | ((c: { db: unknown }, warn: (m: string, a: Record<string, unknown>) => void) => Promise<number>)
            | undefined;
          // a computer that restarted has a new address, so the routes are written again on the slow timer
          refreshDomains = async () => {
            if (refresh && db)
              await refresh({ db }, (msg, attrs) =>
                sink.log({ space: spaceId, level: 40, msg, place: "sites", attrs }),
              );
          };
          return createDomainEdge({
            origin: publicOrigin,
            contained: fs.existsSync("/.dockerenv"),
            nodeOf: (id) =>
              (
                db!.all("SELECT node_id FROM computers_computers WHERE computer_id = ?", id)[0] as
                  | { node_id?: string | null }
                  | undefined
              )?.node_id ?? null,
            localAddress: (id) => computers?.localComputerAddress?.(id) ?? Promise.resolve(null),
            localLogs: () => Promise.resolve([]),
            stream: {
              portFetch: (n, a, sink) => computeStream.portFetch(n, a, sink),
              ask: (n, k, i) => computeStream.ask(n, k, i),
              connected: (n) => computeStream.connected(n),
            },
            peerAddress: (n) => computeStream.peerAddress(n),
            router: cfg.caddyAdmin
              ? new CaddyRouter({
                  admin: new CaddyAdmin({ baseUrl: cfg.caddyAdmin, ...(o.fetch ? { fetch: o.fetch as never } : {}) }),
                  space: spaceId,
                  base: process.env["VYRE_CADDY_CA"] === "internal" ? { acme: { ca: "internal" } } : {},
                })
              : null,
          });
        },
        setInternetPort: () => internetHost,
        setComputerHost: () =>
          createComputersHost({
            internetOpen,
            ...(internetHost ? { door: internetHost.door } : {}),
            dataDir: paths.root,
            version: cfg.version,
            space: { id: spaceId, personal: cfg.spaceKind === "personal" },
            ...(o.computersSocketPath !== undefined ? { socketPath: o.computersSocketPath } : {}),
            // On a Team server vyred holds no Docker socket: agent computers are made and run through the runner beside it (the same one that runs sites), which refuses anything else
            ...(o.computersSocketPath === undefined && computersRunnerSocket()
              ? {
                  runner: {
                    socket: computersRunnerSocket() as string,
                    token: computersRunnerToken,
                    ...(ingressContainer() ? { ingress: ingressContainer() as string } : {}),
                  },
                }
              : {}),
            // the home mirror runs as the agent: the same pipeline as any call, so access, review rules and the scrubber apply
            callAs: createAgentHomeCaller({ db: db!, spaceId, invoke }),
            announce: createMadeFilesAnnouncer({
              db: db!,
              call: createAgentHomeCaller({ db: db!, spaceId, invoke }),
              log: (msg, attrs) =>
                sink.log({ space: spaceId, level: 30, msg, place: "computers", ...(attrs ? { attrs } : {}) }),
            }),
            // large files go to the Files module in process: the slot's one-time token from files.upload_url is the only authority, and no session or bearer is involved
            putBytes: (url, bytes) => putToSlot(url, bytes),
            log: (level, msg, attrs) =>
              sink.log({
                space: spaceId,
                level: level === "warn" ? 40 : 30,
                msg,
                place: "computers",
                ...(attrs ? { attrs } : {}),
              }),
            ...(o.computersHomeIntervalMs !== undefined ? { homeIntervalMs: o.computersHomeIntervalMs } : {}),
            ...(o.computersCapacity
              ? { capacity: async () => o.computersCapacity as NonNullable<typeof o.computersCapacity> }
              : {}),
          }),
        // terminals on this machine: the person's own computer when this daemon is it (the desktop app's daemon), and where a person's turn runs, read as that person
        setTerminalHost: (d) =>
          createTerminalHostSeam({
            putBytes: putToSlot,
            roles: cfg.roles,
            team: cfg.spaceKind !== "personal",
            dataDir: paths.root,
            links: terminalLinks(() => computeStream, () => db!),
            // a #Handle.field in a command is filled from the Vault: vault.use as the agent for the person (access, the label rule, the audit row), then the value, as the engine and the agent computers do
            ...(d.vault
              ? { values: teamVault(createEngineSessionHost({ invoke, vault: d.vault, space: spaceId }).source) }
              : {}),
            readAs: async (person, cap, input) => {
              const r = await invoke(cap, input, {
                space: spaceId,
                principal: { kind: "person", id: person },
                origin: "terminal",
              });
              return r.status === "ok" ? r.output : null;
            },
            // the Space on this computer was made here for its owner. Once it was handed to somebody else nobody can say whose computer it runs on; and a computer that only joined a Space is not the Space owner's
            look: (step) => looker.lock(step),
            hostOf: (terminalId) => (db!.all("SELECT host FROM terminal_sessions WHERE terminal_id = ?", terminalId)[0] as { host?: "agent_computer" | "device" } | undefined)?.host,
            deviceOwner: () => (!cfg.roles.includes("space") || access.handedOn() ? null : access.owner()),
            computerOf: (person) =>
              (
                db!.all(
                  "SELECT id FROM devices_device WHERE person = ? AND revokedAt IS NULL AND deleted_at IS NULL AND class IN ('desktop', 'daemon', 'web') ORDER BY CASE WHEN class = 'web' THEN 1 ELSE 0 END, lastSeenAt DESC, id DESC LIMIT 1",
                  person,
                )[0] as { id?: string } | undefined
              )?.id,
            // agent workspaces (6 Nov): a Team server that has a container runtime (the runner beside vyred, or a Docker socket) gives every agent a workspace, made on first use; the same engine as agent computers
            // A Personal Space has them too when the person's computer has a container runtime (Docker Desktop, Colima, OrbStack ...): the socket is found, and the image is the release's own from the registry.
            // With no runtime of its own the Space still has workspaces: they go on a server of the agent's owner that joined, is connected and has Docker (the Docker questions travel over that server's live socket).
            ...{
              workspaces: {
                ...((workspaceRuntime() ?? {}) as object),
                internetOpen,
                ...(internetHost && workspaceRuntime() && "runner" in (workspaceRuntime() as object)
                  ? { door: internetHost.door, ingress: ingressContainer() as string, alias: "vyre-host" }
                  : {}),
                ...(process.env["VYRE_KEY_HELPER_SOCKET"] ? { keyHelper: process.env["VYRE_KEY_HELPER_SOCKET"] } : {}),
                nodes: {
                  ask: (nodeId: string, kind: string, input: unknown, timeoutMs?: number) =>
                    computeStream.ask(nodeId, kind, input, timeoutMs),
                  // a Vault value goes to a workspace on a server only over a private link: the same rule, and the same answer, as an agent computer's Vault channel (setComputersFill nodeSecure)
                  secure: (nodeId: string) => computeStream.secure(nodeId),
                  joined: () => computeStream.connectedServers(),
                  place: async (agentId: string): Promise<string | null> => {
                    const owner = (
                      (await createAgentHomeCaller({ db: db!, spaceId, invoke })(agentId, "agents.get", {
                        agentId,
                      })) as { agent?: { ownerId?: string } } | null
                    )?.agent?.ownerId;
                    if (!owner) return null;
                    const r = await invoke(
                      "network.my_computers",
                      {},
                      { space: spaceId, principal: { kind: "person", id: owner }, origin: "terminal" },
                    );
                    const mine =
                      r.status === "ok"
                        ? ((
                            r.output as {
                              computers?: Array<{ serverId: string; enrollment: string; facts?: { docker?: boolean } }>;
                            }
                          ).computers ?? [])
                        : [];
                    return (
                      mine.find(
                        (c) =>
                          c.enrollment === "approved" &&
                          c.facts?.docker === true &&
                          computeStream.connected(c.serverId),
                      )?.serverId ?? null
                    );
                  },
                },
                // the setting when it names an image, else this release's own image on ghcr.io/vyre-ai (seams/release-images.ts): never a bare vyre/... name, which Docker would look for on Docker Hub
                image: releaseImage("agent-workspace", cfg.version, process.env["VYRE_WORKSPACE_IMAGE"]),
                ...(o.workspaceIdleMs !== undefined ? { idleMs: o.workspaceIdleMs } : {}),
                projectsOf: (agentId: string) =>
                  (
                    db!.all(
                      "SELECT projectId FROM projects_member WHERE principal = ? AND kind = 'agent'",
                      agentId,
                    ) as Array<{ projectId?: string }>
                  ).map((r) => String(r.projectId)),
                // what a person who uses the agent without owning it reaches of its project folders: the projects of the agent they are on, writing as Lead or Member
                projectAccessOf: (agentId: string, person: string) => {
                  try {
                    const mine = db!.all(
                      "SELECT projectId, role FROM projects_member WHERE principal = ? AND kind = 'person'",
                      person,
                    ) as Array<{ projectId?: string; role?: string }>;
                    const agents = new Set(
                      (
                        db!.all(
                          "SELECT projectId FROM projects_member WHERE principal = ? AND kind = 'agent'",
                          agentId,
                        ) as Array<{ projectId?: string }>
                      ).map((r) => String(r.projectId)),
                    );
                    return mine
                      .filter((r) => agents.has(String(r.projectId)))
                      .map((r) => ({ id: String(r.projectId), write: r.role === "lead" || r.role === "member" }));
                  } catch {
                    return [];
                  }
                },
                // the Space these workspaces are this daemon's for: another daemon on the same Docker (a device daemon beside a Personal Space one) never sleeps, removes or releases them, nor this one its
                owner: spaceId,
                ownsAgent: (agentId: string) => {
                  try {
                    return db!.all("SELECT 1 FROM agents_agent WHERE id = ?", agentId).length > 0;
                  } catch {
                    return false;
                  }
                },
                // a turn of this agent running now (started in the last 12 hours, so a row a crash left does not hold a workspace awake forever): making room passes its workspace over (lead, 12 Nov)
                inTurn: (agentId: string) => workspaceInTurn(db!, agentId, Date.now()),
                // where the Files mirrors are rooted, read from the tables (one indexed read each): a Files change brings forward only the workspaces whose folder it is in (lead, 12 Nov)
                folders: {
                  agentRoot: (agentId: string) => {
                    try {
                      return (
                        (
                          db!.all("SELECT folderId FROM agents_agent WHERE id = ?", agentId)[0] as
                            | { folderId?: string | null }
                            | undefined
                        )?.folderId ?? null
                      );
                    } catch {
                      return null;
                    }
                  },
                  projectRoot: (projectId: string) => {
                    try {
                      return (
                        (
                          db!.all("SELECT folderId FROM projects_project WHERE projectId = ?", projectId)[0] as
                            | { folderId?: string | null }
                            | undefined
                        )?.folderId ?? null
                      );
                    } catch {
                      return null;
                    }
                  },
                  ancestors: (folderId: string) => {
                    try {
                      const out: string[] = [];
                      let at: string | null = folderId;
                      while (at !== null && out.length < 64 && !out.includes(at)) {
                        const row = db!.all("SELECT parent_id FROM files_folder WHERE id = ?", at)[0] as
                          | { parent_id?: string | null }
                          | undefined;
                        if (row === undefined) return out.length === 0 ? null : out;
                        out.push(at);
                        at = row.parent_id ?? null;
                      }
                      return out;
                    } catch {
                      return null;
                    }
                  },
                  ofFile: (fileId: string) => {
                    try {
                      return (
                        (
                          db!.all("SELECT folder_id FROM files_file WHERE id = ?", fileId)[0] as
                            | { folder_id?: string | null }
                            | undefined
                        )?.folder_id ?? null
                      );
                    } catch {
                      return null;
                    }
                  },
                },
                // in Trash now: a row with deletedAt, or no row (purged from Trash); undefined when the table cannot be read (third look T2)
                inTrash: (agentId: string) => {
                  try {
                    const row = db!.all("SELECT deletedAt FROM agents_agent WHERE id = ?", agentId)[0] as
                      | { deletedAt?: unknown }
                      | undefined;
                    return row === undefined || (row.deletedAt !== null && row.deletedAt !== undefined);
                  } catch {
                    return undefined;
                  }
                },
                // an agent in Trash has no workspace: nothing makes, wakes or claims room for one (review 12 Nov, 2). Asked before every make or wake.
                admit: ({ agentId }: { agentId: string }) => {
                  let row: { deletedAt?: unknown } | undefined;
                  try {
                    row = db!.all("SELECT deletedAt FROM agents_agent WHERE id = ?", agentId)[0] as
                      | { deletedAt?: unknown }
                      | undefined;
                  } catch {
                    row = undefined;
                  }
                  // the same words as the terminal module's AGENT_GONE_LINE (modules/terminal/workspace.ts), which a host file cannot import
                  if (row !== undefined && row.deletedAt !== null && row.deletedAt !== undefined)
                    throw Object.assign(
                      new Error(
                        "That agent is in Trash, so it has no workspace. Restore it to use its terminal again.",
                      ),
                      { code: "unavailable", workspace: true },
                    );
                },
                // ~/Vyre in the workspace mirrors the agent's folder in Files: the computers module's home sync, run as the agent principal like any other writer (access, review rules and the scrubber apply)
                // room on the host: the computers module's capacity, over host calls (this module cannot import that one). A waiting workspace starts by itself when room opens, and a computer that is moved
                // to the new model gets its workspace made (stopped) by the idle pass.
                ...((): Record<string, unknown> => {
                  const comp = loaded.moduleExports.get("computers") as
                    | {
                        bindWorkspaceStart?: (f: ((agentId: string) => Promise<void>) | null) => void;
                        bindPageReader?: (
                          f: (a: { agentId: string; person: string; path: string }) => Promise<{ files: Record<string, string>; entry: string }>,
                        ) => void;
                        bindMigrationPort?: (
                          k: "ensureWorkspace",
                          f: (
                            ctx: unknown,
                            a: { agentId: string; computerId: string },
                          ) => Promise<{ workspaceId: string }>,
                        ) => void;
                      }
                    | undefined;
                  const term = loaded.moduleExports.get("terminal") as
                    | {
                        boundWorkspaces?: () => {
                          ensure(a: string): Promise<unknown>;
                          provision(a: string): Promise<{ workspaceId: string }>;
                        } | null;
                      }
                    | undefined;
                  if (!comp || !term) return {};
                  const call = (name: string, input: unknown): Promise<unknown> =>
                    hooks ? hooks.call(name, input) : Promise.reject(new Error("The Space is not ready."));
                  comp.bindWorkspaceStart?.(async (agentId) => {
                    await term.boundWorkspaces?.()?.ensure(agentId);
                  });
                  // an agent's look at its own page: the terminal module reads the folder from its workspace
                  comp.bindPageReader?.((a) => call("terminal.page_files", a) as Promise<{ files: Record<string, string>; entry: string }>);
                  comp.bindMigrationPort?.("ensureWorkspace", async (_ctx, a) => {
                    const m = term.boundWorkspaces?.();
                    if (!m) throw new Error("This Space has no agent workspaces.");
                    return m.provision(a.agentId);
                  });
                  return {
                    capacity: {
                      claim: async (agentId: string, nodeId?: string) =>
                        (await call("computers.workspace_claim", { agentId, ...(nodeId ? { nodeId } : {}) })) as {
                          state: "running" | "waiting";
                          line?: string;
                        },
                      release: async (agentId: string, nodeId?: string) => {
                        await call("computers.workspace_release", { agentId, ...(nodeId ? { nodeId } : {}) });
                      },
                      waiting: async (agentId: string) =>
                        ((await call("computers.workspace_waiting", { agentId })) as { line?: string | null }).line ??
                        null,
                    },
                  };
                })(),
                ...((): Record<string, unknown> => {
                  const comp = loaded.moduleExports.get("computers") as
                    | {
                        createHomeSync?: (o: unknown, d: unknown) => { pass(): Promise<{ failed: number }> };
                        readTar?: (t: Uint8Array) => unknown;
                      }
                    | undefined;
                  if (!comp?.createHomeSync || !comp.readTar) return {};
                  const callAs = createAgentHomeCaller({ db: db!, spaceId, invoke });
                  const deps = {
                    callAs,
                    putBytes: (url: string, bytes: Uint8Array) => putToSlot(url, bytes),
                    now: Date.now,
                    log: (level: "info" | "warn", msg: string, attrs?: Record<string, unknown>) =>
                      sink.log({
                        space: spaceId,
                        level: level === "warn" ? 40 : 30,
                        msg,
                        place: "workspaces",
                        ...(attrs ? { attrs } : {}),
                      }),
                  };
                  // a project's shared folder is mirrored with the project's folder in Files; every call is made as the agent that last worked in it, so the file's history says who changed what
                  const syncProject = (x: {
                    projectId: string;
                    agentId: string;
                    fs: unknown;
                    manifest: string;
                  }): { pass(): Promise<{ failed: number }> } | null => {
                    const folder = (
                      db!.all("SELECT folderId FROM projects_project WHERE projectId = ?", x.projectId)[0] as
                        | { folderId?: string | null }
                        | undefined
                    )?.folderId;
                    if (!folder) return null;
                    return comp.createHomeSync!(
                      {
                        agentId: x.agentId,
                        computerId: `prj_${x.projectId}`,
                        fs: x.fs,
                        manifest: x.manifest,
                        rootFolder: folder,
                        plain: true,
                        reason: "edited in a workspace",
                      },
                      deps,
                    );
                  };
                  return {
                    home: {
                      sync: (x: unknown) => comp.createHomeSync!(x, deps),
                      readTar: comp.readTar,
                      syncProject,
                      projectManifest: (id: string) =>
                        path.join(paths.root, "workspaces", "projects", id, "home-manifest.json"),
                      manifest: (a: string) => path.join(paths.root, "workspaces", a, "home-manifest.json"),
                      ...(o.computersHomeIntervalMs !== undefined ? { intervalMs: o.computersHomeIntervalMs } : {}),
                    },
                  };
                })(),
                log: (level: "info" | "warn", msg: string, attrs?: Record<string, unknown>) =>
                  sink.log({
                    space: spaceId,
                    level: level === "warn" ? 40 : 30,
                    msg,
                    place: "workspaces",
                    ...(attrs ? { attrs } : {}),
                  }),
              },
            },
          }),
        // the Vault channel of agent computers (P-L2_21): agentd posts one #Handle.field at a time to /computers/fill with its own token; without a Vault the channel is not offered
        setComputersFill: (d) =>
          d.vault
            ? createComputersFillHost({
                space: spaceId,
                invoke,
                vault: d.vault,
                now,
                gate: teamVault,
                baseUrl: () =>
                  o.computersBaseUrl ??
                  (computersRunnerSocket() && ingressContainer()
                    ? `http://vyre-host:${boundPort}`
                    : `http://host.docker.internal:${boundPort}`),
                nodeSecure: (n) => computeStream.secure(n),
                mount: (h) => fillRoute.mount(h),
                log: (u) =>
                  sink.log({ space: spaceId, level: 30, msg: "computers.fill", place: "computers", attrs: { ...u } }),
              })
            : null,
        // the turn engine: capabilities run for a person through this pipeline, the agent speaks into chat as itself, and the session opener's ports come from the Vault (P-L2_23)
        setEngineHost: (d) =>
          (engineSeam = withBudgetDoor(createEngineHost({
            space: spaceId,
            invoke,
            now,
            // every model step holds its ceiling at the Space's budget door and settles to what it cost (K9)
            outsideAddress: () => internetHost?.set() === true,
            stepBudget: (stepBudgetPort ??= createStepBudgetPort({ now, log: (msg, attrs) => sink.log({ space: spaceId, level: 40, msg, place: "engine", ...(attrs ? { attrs } : {}) }), call: system, mayUse: (person, projectId) => authorize(access.snap, { principal: person, action: { perm: null, level: "use" }, resource: { type: "project", id: projectId }, now: now() }).effect === "allow", callAs: (person, cap, input) => invoke(cap, input, { space: spaceId, principal: { kind: "person", id: person }, origin: "engine" }).then((r) => (r.status === "ok" ? r.output : Promise.reject(new Error(`${cap} was held for approval`)))) })),
            keyHeld: (p) => {
              const k = keyring.get(p);
              k?.fill(0);
              return k !== null;
            },
            rehand: async (p) => {
              const k = keyring.get(p);
              k?.fill(0);
              return k !== null;
            },
            putToSlot,
            gitProxy: gitPort,
            everyone,
            members,
            readsChat: (people, chat) => people.every((p) => readsChat(p, chat)),
            nothingMissing,
            // each person on their own grants, never as anyone's agent: the answer check of a shared chat (gap 6)
            mayAll: (people, action, resource) =>
              people.every((p) => {
                try {
                  return !staleFor(p) && mayOpen(p, action, resource);
                } catch {
                  return false;
                }
              }),
            chatLabel: (threadId) =>
              chatLabel(
                {
                  resource: (id) => access.snap.resource(id),
                  thread: (id) =>
                    db!.all("SELECT channelId, parentThreadId FROM chat_thread WHERE id = ?", id)[0] as
                      | { channelId?: string | null; parentThreadId?: string | null }
                      | undefined,
                },
                threadId,
              ),
            keysOf: (agent: string, asker: string) =>
              keysGiven(db!, (key) =>
                authorize(access.snap, { principal: agent, actingFor: asker, action: { perm: null, level: "use" }, resource: { type: "vault_item", id: key }, now: now() }).effect === "allow",
              ),
            projectOver: ({ taskId, folderId }) => {
              try {
                return projectAbove.projectsOver([
                  ...(taskId ? [{ kind: "task" as const, id: taskId }] : []),
                  ...(folderId ? [{ kind: "folder" as const, id: folderId }] : []),
                ])[0];
              } catch (e) {
                sink.log({ space: spaceId, level: 40, msg: "engine.project_over", place: "engine", attrs: { error: String(e) } });
                return undefined;
              }
            },
            agentPersonIn: (threadId, agentId) => {
              return agentPersonIn(
                {
                  parentOf: (id) =>
                    (db!.all("SELECT parentThreadId FROM chat_thread WHERE id = ?", id)[0] as { parentThreadId?: string | null } | undefined)?.parentThreadId ?? null,
                  sits: (id, agent) =>
                    db!.all('SELECT 1 FROM chat_thread_agent WHERE thread = ? AND "agentId" = ? AND deleted_at IS NULL', id, agent).length > 0,
                  people: (id) =>
                    (db!.all("SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL", id) as { principal: string }[]).map((r) => r.principal),
                  ownerOf: (agent) =>
                    (db!.all('SELECT "ownerId" FROM agents_agent WHERE id = ? AND "deletedAt" IS NULL', agent)[0] as { ownerId?: string } | undefined)?.ownerId,
                  mayUse: (person, agent) =>
                    !staleFor(person) &&
                    authorize(access.snap, { principal: person, action: { perm: null, level: "use" }, resource: { type: "agent", id: agent }, now: now() }).effect === "allow",
                  inOpenChannel: (id) =>
                    db!.all("SELECT 1 FROM chat_thread t JOIN chat_channel c ON c.id = t.channelId WHERE t.id = ? AND c.visibility = 'public'", id).length > 0,
                },
                threadId,
                agentId,
              );
            },
            publishTurn: () => (hub?.publishTurn ? hub.publishTurn.bind(hub) : null),
            publishTyping: () => (hub?.publishTurn ? hub.publishTurn.bind(hub) : null),
            log: (msg, attrs) =>
              sink.log({ space: spaceId, level: 30, msg, place: "engine", ...(attrs ? { attrs } : {}) }),
            ...(d.vault ? { vault: d.vault } : {}),
            dataDir: paths.root,
            own: ownNode,
            keyOpen: (p: string) => {
              const k = keyring.get(p);
              k?.fill(0);
              return k !== null;
            },
            ...(cfg.roles.includes("device")
              ? {}
              : {
                  keyHeld: (p: string) => {
                    const k = keyring.get(p);
                    k?.fill(0);
                    return k !== null;
                  },
                }),
            ours: (x: unknown) => {
              const r = rawDbOf(x);
              return r === null || r === db;
            },
            nodes: {
              spawn: (n, s) => computeStream.spawnProc(n, s),
              connected: (n) => computeStream.connected(n),
              secure: (n) => computeStream.secure(n),
              devices: (p) => computeStream.devices(p),
              onDevice: (f) => computeStream.onDevice(f),
              ask: (n, k, i, t) => computeStream.ask(n, k, i, t),
            },
            ...(o.engineCli !== undefined ? { cli: o.engineCli } : {}),
            ...(o.engineInstall ? { engineInstall: true } : {}),
            ...(o.engineOpenSession !== undefined ? { openSession: o.engineOpenSession } : {}),
            ...(o.engineApiTools !== undefined ? { onApiTools: o.engineApiTools } : {}),
            ...(o.mcpFetch !== undefined ? { mcpFetch: o.mcpFetch } : {}),
            ...(o.engineSandbox !== undefined ? { sandbox: o.engineSandbox } : {}),
            saveSignin: (r) => signinRefresh.save(r),
            atStop: (end) => {
              closers.push(end);
            },
            closing: (done) => {
              engineClosing = done;
            },
            turns: (n) => {
              engineTurns = n;
              machinesSync();
            },
          }))),
        // Report a problem: the bundle sources (the person's last actions from the log, the versions) and the reports.vyre.run client, signed with a key derived from this Space's seal key
        configureReports: () =>
          createReportsHost({
            space: spaceId,
            now,
            fetch: o.reportsFetch ?? ((u, i) => globalThis.fetch(u, i as RequestInit) as never),
            logs: {
              all: (sql, ...args) => {
                sink.flush();
                return sink.db.prepare(sql).all(...(args as never[])) as Array<Record<string, unknown>>;
              },
            },
            sealKey: typeof sealKey.key === "string" ? new TextEncoder().encode(sealKey.key) : sealKey.key,
            address: cfg.address ? (/^https?:\/\//.test(cfg.address) ? cfg.address : `https://${cfg.address}`) : null,
            versions: { server: cfg.version, device: process.platform },
            nameOf: (id) => (db!.all(id.startsWith("usr_") ? "SELECT name FROM identity_accounts WHERE person_id = ?" : "SELECT name FROM agents_agent WHERE id = ?", id)[0] as { name?: string } | undefined)?.name,
            // Feedback lands in a project only the admins open, also when a member sends it: the owner makes the project, the server files the task
            keep: async (cap, input) => {
              const owner = access.owner();
              if (!owner) throw new Error("this Space has no owner yet");
              // the report card is made for reports.submit, which works without a license (kernel/src/license/rule.ts): the license check has to see that
              const inReport = cap === "tasks.create" ? { depth: 1, callerCap: "reports.submit" } : {};
              const r = await invoke(cap, input, { space: spaceId, principal: { kind: "person", id: owner }, origin: "seam", ...inReport });
              if (r.status !== "ok") throw new Error(`${cap} was held for approval`);
              return r.output;
            },
          }),
        // Ask Vyre in the email builder is one real agent turn in a private Ask pane, run as the asker: their agent, model, account, spend limits and access (host/src/seams/email-ask.ts)
        configureEmailBuilder: () => ({
          ask: createEmailAskDriver({
            now,
            log: (msg, attrs) =>
              sink.log({ space: spaceId, level: 30, msg, place: "email-builder", ...(attrs ? { attrs } : {}) }),
            call: async (cap, input, who) => {
              // exactly the principal that asked, and whom it acts for: an agent is never turned into a person
              const r = await invoke(cap, input, {
                space: spaceId,
                principal: who.principal,
                ...(who.actingFor ? { actingFor: who.actingFor } : {}),
                origin: "email-ask",
              });
              if (r.status !== "ok") throw new Error(`${cap} was held for approval`);
              return r.output;
            },
          }),
        }),
        // Ask Vyre on a form's source is the same agent turn, as the asker, about a form (host/src/seams/email-ask.ts)
        configureFormsAsk: () => ({
          ask: createFormAskDriver({
            now,
            log: (msg, attrs) =>
              sink.log({ space: spaceId, level: 30, msg, place: "forms", ...(attrs ? { attrs } : {}) }),
            call: async (cap, input, who) => {
              const r = await invoke(cap, input, {
                space: spaceId,
                principal: who.principal,
                ...(who.actingFor ? { actingFor: who.actingFor } : {}),
                origin: "forms-ask",
              });
              if (r.status !== "ok") throw new Error(`${cap} was held for approval`);
              return r.output;
            },
          }),
        }),
        // the import module reads an Airtable or Notion key from the Vault by handle, for one call
        // the computers module reads the key of the search service an admin chose, from the Vault by handle, for one call
        // only a Shared Vault item of the kind API key is read for the search service, found by the id the setting saved (a handle is accepted only as the same item's own handle), never by a name that could now mean another item
        setSearchHost: (d) => ({
          secret: (saved: string) => {
            const ref = resolveKeyRef(db!, saved.trim());
            const row = ref
              ? (db!.all(`SELECT "kind", "scope" FROM vault_meta WHERE "id" = ?`, ref.id)[0] as
                  | { kind?: unknown; scope?: unknown }
                  | undefined)
              : undefined;
            if (!ref || row?.kind !== "api_key" || row?.scope !== "shared")
              return Promise.reject(new Error("The search key must be a Shared Vault item of the kind API key."));
            return d.vault.secret(`${ref.handle}${ref.field ? `.${ref.field}` : ""}`, d.space);
          },
        }),
        setImportHost: (d) => ({
          secret: (_ctx: unknown, handle: string) =>
            d.vault.secret(handle.startsWith("#") ? handle : `#${handle}`, d.space),
        }),
        setModelHistory: () => createModelHistory((q) => spaceLog.read(q)),
        // one setting, read as the program: a chat tells a guest whether passwords are hidden, and a guest may not read settings
        setSpaceHiding: () => async () => {
          const r = await invokeRef("settings.get", { key: HIDE_SETTING }, { space: spaceId, principal: { ...SYSTEM_PRINCIPAL }, preAuth: true, origin: "hook" });
          if (r.status !== "ok") throw new Error("settings.get did not answer");
          return r.output;
        },
        setEventsHost: () => {
          const h = createEventsHost({
            reader: {
              source: { read: (q) => spaceLog.read(q), head: async () => (await spaceLog.currentHead()).seq },
              access: () => access.snap,
              owner: () => access.owner() ?? cfg.owner ?? null,
              now,
              subjects: (name) => eventSubjects.get(name),
              fieldGate: (c, type, id, labels, deleted) =>
                eventRecordAccess.fieldGate(
                  { principal: c.principal, actingFor: c.actingFor, provider: c.provider },
                  type,
                  id,
                  "events",
                  labels,
                  { deleted, settle: false },
                ),
              // a chat's readers and an agent's visibility (a person's Assistant) are decided by their modules, the same reads the person's own screen makes
              moduleView: async (person, type, id) => {
                // a task of a private goal, or of a closed project's goal, shows its title in its events
                if (type === "task") return goalGuard?.shut(id, { principal: { kind: "person", id: person } } as CtxSeed) === true ? false : undefined;
                if (type !== "thread" && type !== "agent" && type !== "channel" && type !== "run") return undefined;
                // kept for a few seconds so a feed read over thousands of events asks each chat once, not once per page; a person removed from a chat stops reading its events within that time
                const k = `${spaceId}\u0000${person}\u0000${id}`,
                  t = now();
                const hit = eventViewVerdicts.get(k);
                if (hit && t - hit.at < EVENT_VIEW_TTL_MS) return hit.ok;
                let ok: boolean;
                try {
                  const as = {
                    space: spaceId,
                    principal: { kind: "person" as const, id: person },
                    origin: "engine" as const,
                  };
                  if (type === "run") {
                    // work in a private chat is as closed as the chat: its events carry its name, its result and an agent's note
                    ok = (await hookRunner.call("runs.shut_to_me", { runId: id }, { principal: as.principal })) !== true;
                  } else if (type === "channel") {
                    // the chat module's own read, as channels.list answers it (not the Console's governance view, which lets an admin see that an invite-only channel exists): a public channel is read
                    // by whoever channels.get lets in; an invite-only one only by someone who reads its main thread (a member)
                    const r = await invoke("channels.get", { channelId: id }, as);
                    const ch =
                      r.status === "ok"
                        ? (r.output as { channel?: { visibility?: string; mainThreadId?: string } }).channel
                        : undefined;
                    ok = ch !== undefined;
                    if (ok && ch!.visibility !== "public") {
                      const m =
                        ch!.mainThreadId === undefined
                          ? undefined
                          : await invoke("threads.get", { threadId: ch!.mainThreadId }, as);
                      ok = m?.status === "ok";
                    }
                  } else {
                    const r = await invoke(
                      type === "thread" ? "threads.get" : "agents.get",
                      type === "thread" ? { threadId: id } : { agentId: id },
                      as,
                    );
                    ok = r.status === "ok";
                  }
                } catch {
                  ok = false;
                }
                if (eventViewVerdicts.size > 5000)
                  for (const [key, v] of eventViewVerdicts)
                    if (t - v.at >= EVENT_VIEW_TTL_MS) eventViewVerdicts.delete(key);
                eventViewVerdicts.set(k, { at: t, ok });
                return ok;
              },
            },
            post: {
              allow: o.seams?.webhookAllow ?? (() => []),
              now,
              ...(o.seams?.postFetch ? { fetch: o.seams.postFetch } : {}),
            },
          });
          eventLog = h.events;
          return h;
        },
        // the git module: working trees under the data directory; a GitHub token arrives only through ctx.vault.fill (git_credential), which waits on the Vault module (w12a, P-L7_LIVE)
        setGitHost: () => ({
          treesDir: path.join(paths.root, "trees"),
          ...(o.gitEnv ? { env: o.gitEnv } : {}),
          takeCredential: (ref: string) => {
            const v = gitCredentials.get(ref);
            gitCredentials.delete(ref);
            return v;
          },
        }),
        setDatabaseHost: () => ({
          takeAddress: (ref: string) => {
            const v = databaseAddresses.get(ref);
            databaseAddresses.delete(ref);
            return v;
          },
        }),
        ...spaceStoreDrivers(spaceStore),
        configureSpaceAdmin: () =>
          createSpaceAdmin({
            access: () => access.snap,
            owner: () => access.owner() ?? cfg.owner ?? "usr_owner",
            space: spaceId,
            db: db!,
            system,
            headSeq: () => headSeq,
            // what this Space answers on: its first public address and the allow-listed ones, from its own settings (never from a request)
            addresses: () => [publicOrigin()?.origin ?? "", ...(cfg.alsoAddresses ?? [])].filter((x) => x !== ""),
            address: () => {
              // a person who came in at one of the Space's other listed addresses is told, and handed links on, that address (own-addresses.ts); the first address is unchanged for everyone else
              const via = reachedAt();
              if (via) return { mode: "own_domain" as const, host: new URL(via).host };
              const value = db!.all("SELECT mode, address FROM network_config WHERE id = 1")[0] as
                | { mode?: string; address?: string }
                | undefined;
              // a relay Space's own row holds this computer's loopback address: what people outside reach, an invite above all, is its phone name
              const outside = publicOrigin();
              if (outside?.relay && value?.mode === "relay")
                return { mode: "relay", host: new URL(outside.origin).host };
              if (!value?.address) return undefined;
              try {
                const url = new URL(value.address.includes("://") ? value.address : `https://${value.address}`);
                if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return undefined;
                return { mode: value.mode === "relay" ? "relay" : "own_domain", host: url.host };
              } catch {
                return undefined;
              }
            },
            changeAddress: async (mode, host) => {
              const config = db!.all("SELECT relay_address FROM network_config WHERE id = 1")[0] as
                | { relay_address?: string }
                | undefined;
              const address = mode === "own_domain" ? host : config?.relay_address;
              if (!address)
                throw fail("validation.precondition_failed", ZERO_TRACE, {
                  message: "No address is configured for this mode.",
                });
              if (mode === "own_domain") {
                const dns = await network.checkDns(address, config?.relay_address ?? null);
                if (!dns.ok)
                  throw fail("validation.precondition_failed", ZERO_TRACE, {
                    message: "DNS is not verified for this Space. Configure the domain in Network first.",
                  });
              }
              await network.applyAddress({ mode, address });
              db!.run(
                "UPDATE network_config SET address = ?, mode = ?, domain = CASE WHEN ? = 'own_domain' THEN ? ELSE domain END, reported_at = ? WHERE id = 1",
                address,
                mode,
                mode,
                address,
                now(),
              );
            },
          }),
        configureSync: () =>
          createSyncSeam({
            store: spaceStore,
            ...(loaded.serving.get("conflicts") === "live"
              ? {
                  conflicts: {
                    open: (c) => hookRunner.call("conflicts.park", c) as Promise<string>,
                    history: async (e) => {
                      await hookRunner.call("conflicts.record_history", e);
                    },
                  },
                }
              : {}),
            access: () => access.snap,
            space: spaceId,
            now,
            registryHash,
            liveHub: syncLive.seam,
            invoke: (c, i, seed) => invoke(c, i, seed),
            keyed: (c, v) => capIndex?.get(c, v)?.idempotency === "key",
            ...(cfg.address
              ? {
                  endpoints: () => {
                    const url = syncEndpointOrigin(cfg.address!);
                    return url ? [{ kind: "direct" as const, url }] : [];
                  },
                }
              : {}),
          }),
        setVaultKeyPort: () => ({
          personKey: async (personId: string) => keyring.get(personId),
          // a Mine item saved while the person's key is not here is sealed to their public key; it opens with their private key once their own client has handed the person key over (enc=3)
          publicKey: async (personId: string) => publicKeyOf(db, personId),
          privateKey: async (personId: string) => {
            const k = keyring.get(personId);
            if (!k) return null;
            try {
              return privateKeyOf(db, personId, k);
            } finally {
              k.fill(0);
            }
          },
        }),
        setVaultFillerKey: () => Buffer.from(sealKeyFile(path.join(paths.root, "vault-filler.key")), "hex"),
        configureVault: (d) => ({
          signin: createProviderSignin({
            fetch: d.fetch,
            ...claudeCliDep(cfg.spaceKind),
            ...(cfg.spaceKind === "personal"
              ? { localSignin: (p: SigninProvider) => readLocalSignin(p), localPresent: () => localSigninsPresent() }
              : {}),
          }),
          refreshed: { take: (t: string, itemId: string) => signinRefresh.take(t, itemId) },
          sinks: {
            container_env: (f: { value: string; ref: string }) => {
              siteSecrets.set(f.ref, { value: f.value, at: Date.now() });
            },
            // a field of a page in the person's own Chrome, connected straight to this Space: the value goes down that person's socket to the ref their extension minted for this
            // call, and to nobody else (lib/chrome-socket.ts fill). A fill nobody waits for is an error, never a silent success.
            browser: (
              f: { value: string; ref: string },
              execution?: { principal: { kind: string; id: string }; actingFor?: string; traceId: string },
            ) => {
              if (
                !execution ||
                !chromeDirect.socket.fill(f.ref, f.value, {
                  kind: execution.principal.kind,
                  id: execution.principal.id,
                  actingFor: execution.actingFor,
                })
              )
                throw fail("internal.unavailable", execution?.traceId ?? ZERO_TRACE, {
                  message: "No page in your Chrome is waiting for that login. Open Vyre for Chrome and try again.",
                });
            },
            database_address: (f: { value: string; ref: string }) => {
              databaseAddresses.set(f.ref, f.value);
            },
            ...o.seams?.vaultSinks,
            http_header: (
              filled: Parameters<typeof connectorPort.sink>[0],
              execution?: Parameters<typeof connectorPort.sink>[1],
            ) => {
              if (connectorPort.accepts(filled.ref)) return connectorPort.sink(filled, execution);
              const existing = o.seams?.vaultSinks?.["http_header"];
              if (existing) return existing(filled);
              throw new Error("This HTTP fill reference is unavailable.");
            },
          },
          db: db!,
          probe: createProviderProbe({ own: ownNode, ...(o.providerFetch ? { fetch: o.providerFetch } : {}) }),
          refuse: ({ address, caller }) => refuseModelAddress(address, ownNode(caller)),
          origin: () => spaceBase(),
          provide: (p: VaultPort & { pullExport?(exportId: string, token: string): string }) => {
            vaultImpl = p;
            if (p.pullExport) pullVaultExport = p.pullExport;
          },
        }),
        setConnectorsHost: () => connectorPort,
        setDocumentNetwork: () => o.documentNetwork ?? documentPin(),
        setConnectorReadSender: (d) =>
          connectorReadSender(
            d,
            (ref, asker) => resolveKeyRef(db!, ref, asker),
            // at send time the asker must still be able to use the item (a Shared item read for no one: the Space's own items only, which the Vault reader allows)
            (itemId, asker) =>
              !asker ||
              authorize(access.snap, {
                principal: asker,
                action: { perm: null, level: "use" },
                resource: { type: "vault_item", id: itemId },
                now: now(),
              }).effect === "allow",
          ),
        // the same reading of a key reference for the module (the held test read's card names the item a person approves)
        setKeyRefResolver: () => (ref: unknown, asker?: string) => resolveKeyRef(db!, ref, asker),
        setKeyUsableBy: () => async (person: string) => {
          const ids = new Map<string, string>();
          const r = await invoke(
            "vault.items.list",
            { limit: 500 },
            { space: spaceId, principal: { kind: "person", id: person }, origin: "gate" },
          );
          const items =
            r.status === "ok"
              ? ((r.output as { items?: { id?: unknown; handle?: unknown; yourLevel?: unknown }[] } | null)?.items ??
                [])
              : [];
          for (const i of items)
            if (
              typeof i.handle === "string" &&
              typeof i.id === "string" &&
              (i.yourLevel === "use" || i.yourLevel === "view" || i.yourLevel === "edit" || i.yourLevel === "manage")
            )
              ids.set(i.handle.toLowerCase(), i.id);
          return ids;
        },
        setKeyChangeableBy: () => async (person: string) => {
          const ids = new Map<string, string>();
          const r = await invoke(
            "vault.items.list",
            { limit: 500 },
            { space: spaceId, principal: { kind: "person", id: person }, origin: "gate" },
          );
          const items =
            r.status === "ok"
              ? ((r.output as { items?: { id?: unknown; handle?: unknown; yourLevel?: unknown }[] } | null)?.items ??
                [])
              : [];
          for (const i of items)
            if (
              typeof i.handle === "string" &&
              typeof i.id === "string" &&
              (i.yourLevel === "edit" || i.yourLevel === "manage")
            )
              ids.set(i.handle.toLowerCase(), i.id);
          return ids;
        },
        // the web request trigger's address: the Space's own public address. A relay (vyre.run) name is not given: the relay carries only /p/* (forms and sites), never /hooks/
        // the Space's own address carries web requests; a vyre.run name does only once the relay says it does (asked, cached)
        setPublicBase: () => () => {
          const p = publicOrigin();
          return p && (!p.relay || relayCarriesHooks(p.origin)) ? p.origin : null;
        },
        // the HTTP request step's key: the Vault fills the handle for one call through the same per-execution port connectors use (access is checked by vault.fill as the Run's principal)
        // Run code runs in bubblewrap under the data directory; where bwrap is missing the step is refused, never run in the daemon
        setCodeHost: () => ({ dataDir: paths.root }),
        setHttpStepHost: () => ({
          fill: (ctx: unknown, handle: string) =>
            connectorPort.fillItem(ctx as Parameters<typeof connectorPort.fill>[0], {
              connector: "http_request",
              connectionId: "step",
              slot: "auth",
              handle,
            }),
        }),
        // the connectors sync engine: modules/sources is the library, the Space store is one side, a connection is the other (P-H_09)
        setSyncEngine: () =>
          createSyncEngine({
            core: coreOf(loaded.moduleExports.get("sources")),
            local: { open: () => spaceStore.open(), space: spaceStore.space },
            now,
            ...(typeof loaded.moduleExports.get("connectors")?.["SYNC_PASS_TOKEN"] === "string"
              ? { unmaskToken: loaded.moduleExports.get("connectors")!["SYNC_PASS_TOKEN"] as string }
              : {}),
            ...(loaded.moduleExports.get("connectors")?.["SEALED_HELD"]
              ? (() => {
                  const h = loaded.moduleExports.get("connectors")!["SEALED_HELD"] as {
                    get(n: string, id: string): Record<string, unknown> | undefined;
                    done(n: string): void;
                  };
                  return { heldOf: (n: string, id: string) => h.get(n, id), heldDone: (n: string) => h.done(n) };
                })()
              : {}),
          }),
        // the room of a huddle speaks through the live socket (frames are ephemeral); read at call time, the hub is built after the seams
        setHuddlesHost: () =>
          createHuddlesHost({ agents: () => (huddleAsks ? huddleAsks.agents() : Promise.reject(new Error("The Space is not ready."))), postAs: (p, t, b, k) => (huddleAsks ? huddleAsks.postAs(p, t, b, k) : Promise.reject(new Error("The Space is not ready."))), mayOpen: (p, t) => (mayOpenThread ? mayOpenThread(p, t) : Promise.reject(new Error("The Space is not ready."))), live: () => hub, guests: huddleStreams, publicBase: () => publicOrigin()?.origin ?? null, turn: turnRelay }),
        ...(o.seams?.drivers ?? {}),
      };
      const setters = o.seams?.setters ?? loaded.hostSeams;
      if (Object.keys(setters).length) {
        // who the members are by work email, Space files by id, and where downloaded bytes go: built from the Space's own database and the Files module
        const spacePorts = (membersPortRef.ports = createSpacePorts({
          db: db!,
          active: (id) => access.snap.principal(id)?.status === "active",
          putToSlot,
          // the Files calls run as the server itself, through the pipeline, so the scrubber and the audit still see them
          call: async (cap, input) => {
            const r = await invoke(cap, input, {
              space: spaceId,
              principal: { ...SYSTEM_PRINCIPAL },
              preAuth: true,
              origin: "seam",
            });
            if (r.status !== "ok") throw new Error(`${cap} was held for approval`);
            return r.output;
          },
        }));
        await loopTurn(); // wiring builds the computer, terminal and report hosts in one stretch: it gets a turn to itself
        seams = wireSeams(setters, {
          vault: o.vault ?? vaultPort,
          space: spaceId,
          files: o.seams?.files ?? spacePorts.files,
          blobs: o.seams?.blobs ?? spacePorts.blobs,
          members: o.seams?.members ?? spacePorts.members,
          ...(o.seams?.fetch ? { fetch: o.seams.fetch } : {}),
          filler,
          hostCall: (n, i) => (hooks ? hooks.call(n, i) : Promise.reject(new Error("The Space is not ready."))),
          defaultGithubApp: () => githubOAuthFromEnv(process.env),
          githubTickets,
          ownGit,
          // where Mailgun posts inbound mail: the address people reach this Space at, else the local URL (read at call time, the port is known only after listen)
          publicUrl: o.seams?.publicUrl ?? (async () => spaceBase()),
          drivers: hostDrivers,
          owners: loaded.seamOwners,
        });
        closers.push(() => seams?.unwire());
        // runs before unwire (closers run last first): the engine ends its CLI sessions and saves the sign-ins they refreshed while the Vault, the hooks and the databases are still there; unwire
        // then finds it closed. Bounded, so a session that will not end cannot hold the stop.
        closers.push(async () => {
          if (!seams?.wired.includes("setEngineHost") || !seams.owns("setEngineHost")) return;
          (setters as Record<string, ((d: unknown) => void) | undefined>)["setEngineHost"]?.(null);
          if (engineClosing)
            await Promise.race([
              engineClosing,
              new Promise<void>((r) => {
                setTimeout(r, 10_000).unref();
              }),
            ]);
        });
        const gaps = seams.missing;
        for (const m of gaps)
          sink.log({
            space: spaceId,
            level: 30,
            msg: "seam.no_driver",
            place: "boot",
            attrs: { setter: m.setter, ...(m.module ? { module: m.module } : {}), reason: m.reason },
          });
        // health lists only what is missing: a Space with every driver set has no row, so the eight host probes stay the eight
        if (gaps.length) {
          const detail = `Not set up: ${gaps.map((m) => `${m.module ?? "a module"} (${m.setter})`).join(", ")}.`;
          db!.run(
            "INSERT INTO health_probe (name, state, detail, latency_ms, values_json, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET state = excluded.state, detail = excluded.detail, latency_ms = excluded.latency_ms, values_json = excluded.values_json, at = excluded.at",
            "module_drivers",
            "degraded",
            detail,
            null,
            JSON.stringify({ missing: gaps.length, wired: seams.wired.length }),
            now(),
          );
        } else db!.run("DELETE FROM health_probe WHERE name = ?", "module_drivers");
      }

      // before anything may start an automation: those of people who are gone stop working with somebody else's rights. Every start, so what a failure left behind is found too
      const leftFailed = (attrs: Record<string, unknown>, e: unknown): void =>
        sink.log({ space: spaceId, level: 40, msg: "automations.left_failed", place: "people", attrs: { ...attrs, error: e instanceof Error ? e.message : String(e) } });
      handOnLeft = async (only) => {
        if (loaded.serving.get("automations") !== "live") return true;
        let whole = true;
        try {
          await handOnLeftAutomations(
            {
              db: db!,
              resource: (id) => access.snap.resource(id),
              gone: (person) => access.snap.principal(person)?.status === "removed",
              spaceOwner: () => access.owner() ?? null,
              call: (name, input) => hookRunner.call(name, input),
              failed: (automationId, e) => {
                whole = false;
                leftFailed({ automationId }, e);
              },
            },
            only,
          );
        } catch (e) {
          whole = false;
          leftFailed({}, e);
        }
        return whole;
      };
      await handOnLeft();
      consumersReady = true; // the seams are wired: the consumers may run now (the end of boot pumps what committed meanwhile)

      // Repair legacy Personal roots before any HTTP request can use an inherited Space grant.
      for (const row of db!.all("SELECT id FROM files_folder WHERE root_key LIKE 'personal:%'") as { id: string }[])
        await ensureFileRoot({ id: row.id, type: "folder", parentId: null, privateRoot: true });

      // A Vault folder the AI provider flows made quietly (before they declared it) has rows in the Vault but no resource in access, so putting an item into it answered "not found" to its own owner.
      // Register each one that is missing, owned by the person the row names. A folder that is already registered is left alone.
      try {
        for (const row of db!.all("SELECT id, owner, scope FROM vault_folder WHERE deleted_at IS NULL") as {
          id: string;
          owner: string | null;
          scope: string | null;
        }[])
          await registerVaultFolder(row.id, row.owner, row.scope === "mine");
        // a Vault item registered under the Space before items lived in their folder moves into its folder once, so a Mine folder's privacy covers it
        for (const row of db!.all(`SELECT "id", "folderId" FROM vault_meta WHERE "folderId" IS NOT NULL`) as {
          id: string;
          folderId: string;
        }[]) {
          const r = access.snap.resource(row.id);
          if (!r || r.parent_id === row.folderId || !access.snap.resource(row.folderId)) continue;
          const moved = await spaceLog.appendResult({
            id: `evt_vault_item_home_${row.id}`,
            type: "resource.created",
            sv: 1,
            trace_id: "c0".repeat(16),
            actor: "svc_host",
            vis: "space",
            entity: "resource",
            entity_id: row.id,
            payload: { ...r, parent_id: row.folderId },
          });
          if (moved.ok && !moved.duplicate) {
            access.fold(moved.event);
            accessPending.push(toAccessEvent(moved.event));
            headSeq = Math.max(headSeq, moved.event.seq);
            await syncAccess();
          }
        }
      } catch {
        /* a Space without a Vault has no table to repair */
      }

      // Conversations opened before their births registered them (an older Space): make each nameable, as a new one is. Mail messages are registered the first time a call names one.
      try {
        for (const row of db!.all("SELECT id FROM inbox_conversation WHERE deleted_at IS NULL") as { id: string }[])
          await ensureRow("conversation", row.id);
      } catch {
        /* a Space without an Inbox has no table to repair */
      }

      // An approved act that was running when the last server stopped is a question again, with a warning on its card. Before the server listens and before Runs go on: nothing of this server is being sent yet.
      if (loaded.serving.get("gate") === "live")
        await hookRunner.call("gate.recover", {}).catch((e: unknown) =>
          sink.log({
            space: spaceId,
            level: 50,
            msg: "gate.recover_failed",
            place: "boot",
            attrs: { error: e instanceof Error ? e.message : String(e) },
          }),
        );

      // Runs the last server left queued or running are driven again from their step log (P-L6_24). Started, not awaited: boot does not wait for a Run, and shutdown waits for it.
      if (loaded.serving.get("runs") === "live") {
        const recovering = runsHost.recover().catch((e: unknown) =>
          sink.log({
            space: spaceId,
            level: 40,
            msg: "runs.recover_failed",
            place: "boot",
            attrs: { error: e instanceof Error ? e.message : String(e) },
          }),
        );
        closers.push(() => recovering);
      }

      // the Space\'s profile row, once: its name from the event that made the Space, and where people reach it
      await reloadSpaceGithub().catch((e: unknown) =>
        sink.log({
          space: spaceId,
          level: 40,
          msg: "github.signin_reload_failed",
          place: "boot",
          attrs: { error: e instanceof Error ? e.message : String(e) },
        }),
      );
      if (loaded.serving.get("identity") === "live") {
        const made = (await spaceLog.read({ after: 0, limit: 200 })).find((e) => e.type === "space.created");
        // the name as it is now (the spaces profile, after any rename), else the one the Space was made with; sign-in options show it before anyone signs in, so it is never left an id
        let current = "";
        try {
          current = String(
            (db?.all("SELECT name FROM spaces_profile WHERE id = ?", spaceId)[0] as { name?: unknown } | undefined)
              ?.name ?? "",
          ).trim();
        } catch {
          /* the profile table is made by the spaces module */
        }
        let name =
          current ||
          (made
            ? ((JSON.parse(new TextDecoder().decode(made.payload)) as { name?: string }).name ?? spaceId)
            : spaceId);
        const account = db?.all("SELECT name FROM identity_accounts WHERE person_id = ?", access.owner() ?? "")[0];
        const owned = nameForUnnamed(name, spaceId, (account as { name?: string } | undefined)?.name);
        if (owned) {
          name = owned;
          if (loaded.serving.get("spaces") === "live") await hookRunner.call("spaces.name_unnamed", { name });
        }
        await hookRunner.call("identity.ensure_space", { name, github: githubNow() !== null }).catch((e: unknown) =>
          sink.log({
            space: spaceId,
            level: 40,
            msg: "identity.space_failed",
            place: "boot",
            attrs: { error: e instanceof Error ? e.message : String(e) },
          }),
        );
      }
      if (loaded.serving.get("spaces") === "live") {
        const made = (await spaceLog.read({ after: 0, limit: 200 })).find((e) => e.type === "space.created");
        const name = made
          ? ((JSON.parse(new TextDecoder().decode(made.payload)) as { name?: string }).name ?? spaceId)
          : spaceId;
        await hookRunner
          .call("spaces.ensure_profile", { name, kind: cfg.spaceKind ?? "team", address: cfg.address })
          .catch((e: unknown) =>
            sink.log({
              space: spaceId,
              level: 40,
              msg: "spaces.profile_failed",
              place: "boot",
              attrs: { error: e instanceof Error ? e.message : String(e) },
            }),
          );
      }
      await projectionRunner.start(); // after the seams: the events module needs its dispatcher and host ports before the first event reaches webhooks_out

      // The schema module seeds the record types the manifests declare once, as a write of its own, so no read has to (P-L3_17). Each declared type is also a resource in the access
      // projection (type "record_type"), held by the Space owner, because capabilities on a type (schema.layout.set, views, grants) are authorized against it and a seeded type emits no event
      // that would register it. The set comes from the manifests, so it is folded into the snapshot at every start and not written to the log: a new Space still starts with an empty log.
      const startSchema = loaded.moduleExports.get("schema")?.["startSchema"] as
        | (() => Promise<string[] | void>)
        | undefined;
      if (startSchema) {
        await loopTurn();
        // started, not awaited: boot does not wait for the seed (most starts never touch schema), and every schema call waits for it, so none sees a half-seeded Space
        const seeding = startSchema()
          .then((pruned) => {
            if (pruned && pruned.length)
              sink.log({
                space: spaceId,
                level: 30,
                msg: "records.types_pruned",
                place: "boot",
                attrs: { types: pruned },
              });
          })
          .catch((e: unknown) => {
            sink.log({
              space: spaceId,
              level: 50,
              msg: "schema.seed_failed",
              place: "boot",
              attrs: { error: e instanceof Error ? e.message : String(e) },
            });
          });
        closers.push(() => seeding);
        for (const rt of registry.recordTypes) {
          const created = {
            type: "resource.created",
            payload: spaceOwned({
              id: rt.key,
              type: "record_type",
              parent_id: spaceId,
              label: 0,
              owner_id: access.owner() ?? cfg.owner ?? "usr_owner",
              holds: 0,
            }),
          };
          access.fold(created);
          accessPending.push({ seq: -1, ...created }); // not a log event: the module applies it at every start
        }
        await syncAccess();
      }

      // A restore brought an older Space back. What was erased since is erased again, as the host, before any request is served (spec 2.26, ARCH 7.10). If it cannot be done the Space does not open.
      const kept = loaded.serving.get("governance") === "live" ? readRestoredTombstones(paths.root) : null;
      if (kept) {
        const replayed = (await system(
          "governance.tombstones.reapply",
          { tombstones: kept.tombstones },
          kept.traceId ? { traceId: kept.traceId, spanId: "0".repeat(16) } : undefined,
        ).catch((e: unknown) => {
          // the Space does not open with an erased person still in it; say why, with the host's own log of the failing call
          const traceId = (e as { error?: { traceId?: string } } | null)?.error?.traceId;
          let why = "";
          try {
            sink.flush();
            why = traceId
              ? sink
                  .trace(traceId)
                  .logs.filter((l) => l.level >= 40)
                  .map((l) => JSON.stringify(l.attrs ?? l.msg))
                  .join(" | ")
                  .slice(0, 1500)
              : "";
          } catch {
            /* the log is a help */
          }
          throw new Error(
            `replaying the tombstones after a restore failed: ${e instanceof Error ? e.message : String(e)} ${why}`,
          );
        })) as { count?: number };
        sink.log({
          space: spaceId,
          level: 20,
          msg: "restore.tombstones_reapplied",
          place: "boot",
          attrs: { count: replayed?.count ?? 0 },
        });
        // a failure here keeps the tombstones, so the next start does both again
        if (kept.tombstones.length) scrubRestoredDatabases(paths.root);
        clearRestoredTombstones(paths.root);
      }
      // Identity comes from the bearer token alone (host/src/daemon/session.ts): a device session row gives the person and the device; the x-vyre-device header and ?device= are ignored.
      // The single admin token is the owner bootstrap path only (ensureAdminToken): it acts as the owner on the fixed device `local-admin`.
      const sessions = createSessionResolver({ db: db!, space: spaceId });
      previews = createViewAs({
        space: spaceId,
        snapshot: () => access.snap,
        store: () => spaceStore.open().store,
        now,
        sourceLive: (source) => {
          if (!db || accessStale || access.snap.principal(source.person)?.status !== "active") return false;
          try {
            return signedInDevice(db, source.person, source.device, source.sessionId);
          } catch {
            return false;
          }
        },
      });
      const identify = (t: string | null): (SessionInfo & { device: string }) | null => {
        if (!t) return null;
        if (sameToken(t, token))
          return { space: spaceId, principal: { kind: "person", id: owner() }, device: ADMIN_DEVICE };
        const s = sessions.resolve(t);
        // a session is only as good as the membership behind it: a suspended, removed or unknown person's live token stops working at once, and a fresh sign-in is needed after reactivation (suspend ends the person's devices)
        if (!s || access.snap.principal(s.person)?.status !== "active") return null;
        return {
          space: s.space,
          principal: { kind: "person", id: s.person },
          device: s.device,
          sessionId: s.sessionId,
        };
      };
      knownToken = (t) => identify(t) !== null;
      // the extension's own device session and nothing else: the admin token would act as the owner, which Vyre for Chrome never does
      chromeSession = (t) => {
        if (sameToken(t, token)) return null;
        const s = sessions.resolve(t);
        return s && access.snap.principal(s.person)?.status === "active" ? s : null;
      };
      chromeSpaceName = async () =>
        ((await dispatchSystem?.("spaces.get", {})) as { space?: { name?: string } } | undefined)?.space?.name ??
        cfg.spaceName ??
        "Space";
      const session: GatewayDeps["session"] =
        o.session ??
        ((headers) => {
          const token = bearer(headers["authorization"]);
          if (token?.startsWith("vas_")) {
            const preview = previews?.resolve(token);
            return preview
              ? {
                  space: preview.space,
                  principal: { kind: "person", id: preview.requester },
                  actingFor: preview.target,
                  device: preview.device,
                  sessionId: preview.sessionId,
                  previewToken: token,
                }
              : null;
          }
          const known = identify(token);
          if (known || !token) return known;
          // an outside tool's long-lived credential (issued by access.actors.redeem): the active actor holding it, only while the access snapshot still has that actor active
          return (async (): Promise<(SessionInfo & { device: string }) | null> => {
            const found = (await hookRunner
              .call("access.actor_by_credential", { credential: token })
              .catch(() => null)) as { actorId: string } | null;
            const actor = found ? access.snap.principal(found.actorId) : undefined;
            if (!found || actor?.status !== "active") return null;
            // the person who made the actor is its ceiling on this door too: a call runs as the actor for that person, and an actor whose person has gone does not get in
            const owner = actor.owner ? access.snap.principal(actor.owner) : undefined;
            if (!owner || owner.kind !== "person" || owner.status !== "active") return null;
            return {
              space: spaceId,
              principal: { kind: "actor", id: found.actorId },
              actingFor: owner.id,
              device: "outside-actor",
            };
          })();
        });
      ownerOfSpace = () => access.owner() ?? cfg.owner ?? null;
      deviceOfToken = async (t) => {
        if (t.startsWith("vas_") || sameToken(t, token)) return null; // a preview, or the admin token: neither is a person's computer
        const who = await session({ authorization: `Bearer ${t}` });
        if (
          !who ||
          who.principal.kind !== "person" ||
          who.previewToken !== undefined ||
          !who.device ||
          who.device === ADMIN_DEVICE
        )
          return null;
        // a phone, a browser tab or an extension runs no engine: only a desktop app or a daemon links as a computer
        let row: { class?: string; name?: string } | undefined;
        try {
          row = db!.all(
            "SELECT class, name FROM devices_device WHERE id = ? AND person = ?",
            who.device,
            who.principal.id,
          )[0] as typeof row;
        } catch {
          row = undefined;
        }
        if (row?.class !== undefined && row.class !== "desktop" && row.class !== "daemon") return null;
        return {
          person: who.principal.id,
          device: who.device,
          ...(row?.name ? { name: row.name } : {}),
          ...(who.sessionId ? { sessionId: who.sessionId } : {}),
        };
      };
      callerOf = async (h) => {
        if (bearer(h["authorization"])?.startsWith("vas_")) return null;
        const who = await session(h);
        if (!who) return null;
        const token = bearer(h["authorization"]);
        const device = token ? sessions.resolve(token) : null;
        return { person: who.principal.id, ...(device ? { sessionId: device.sessionId } : {}) };
      };
      // Ruling 73: portal invitations work without Sites. The Space's default portal is the site "sit_default". The host registers it as a resource the first time a portal call names it, not at
      // boot (ruling 71: a new Space starts with exactly six events); the event id is fixed, so the log refuses a second one.
      let defaultPortal: Promise<void> | null = null;
      const ensureDefaultPortal = (): Promise<void> =>
        (defaultPortal ??= (async () => {
          const r = await spaceLog.appendResult({
            id: "evt_res_sit_default",
            type: "resource.created",
            sv: 1,
            trace_id: "c0".repeat(16),
            actor: "svc_host",
            vis: "space",
            entity: "resource",
            entity_id: "sit_default",
            payload: spaceOwned({
              id: "sit_default",
              type: "site",
              parent_id: spaceId,
              label: 0,
              owner_id: access.owner() ?? cfg.owner ?? "usr_owner",
              holds: 0,
            }),
          });
          if (!r.ok) throw new Error(`could not register the default portal: ${r.message}`);
          if (!r.duplicate) {
            access.fold(r.event);
            accessPending.push(toAccessEvent(r.event));
            headSeq = Math.max(headSeq, r.event.seq);
            await syncAccess();
          }
        })().catch((e: unknown) => {
          defaultPortal = null;
          throw e;
        }));
      const invokeWithPortal: Invoke = async (cap, input, seed) => {
        if (
          cap.startsWith("portal.") &&
          (input as { siteId?: unknown } | null)?.siteId === "sit_default" &&
          loaded.moduleExports.has("portal")
        )
          await ensureDefaultPortal();
        return invoke(cap, input, seed);
      };
      gateway = createGateway({
        invoke: invokeWithPortal,
        caps: indexCapabilities(caps),
        routes: [...routes, ...(o.extra?.routes ?? [])],
        session,
        // callers before sign-in (the anonymous and pending capabilities): a no-one service principal named by source address, so a handler that needs a person (me()) refuses and rate limits are per address
        preAuth: (caller, headers) => preAuthSession(spaceId, caller, headers),
      });
      // GET /spaces/<space>/blobs/<id> (ruling 50): a blob is served to a caller who may read the resource its module stored it for
      blobRoute = createBlobRoute({
        space: spaceId,
        store: blobs,
        session: async (h) => {
          if (bearer(h["authorization"])?.startsWith("vas_")) return null;
          const s = await session(h);
          return s
            ? { space: s.space, principal: s.principal, ...(s.actingFor ? { actingFor: s.actingFor } : {}) }
            : null;
        },
        allow: async (c, r) =>
          !staleFor(c.principal.id) &&
          (await blobAllow(
            r,
            (check) =>
              authorize(access.snap, {
                principal: c.principal.id,
                ...(c.actingFor ? { actingFor: c.actingFor } : {}),
                ...check,
                now: now(),
              }).effect === "allow",
            async (fileId) =>
              ((await hookRunner.call("files.in_trash", { fileId })) as { trashed: boolean }).trashed,
          )),
        // the bytes of an upload slot (files.upload_url): the Files module seals them; the slot's one-time token is the authority
        put: async (a) =>
          (await hookRunner.call("files.put_upload", {
            blobId: a.blobId,
            token: a.token,
            base64: Buffer.from(a.bytes).toString("base64"),
            person: a.caller.principal.id,
            ...(a.part === undefined ? {} : { part: a.part }),
          })) as { hash: string; size: number },
        // a picture of a file an agent asks for goes through the read gate like the file itself (Redaction for AI)
        agentRead: async (c, r) => {
          const g = (await hookRunner.call("files.agent_gate", {
            phase: "after",
            cap: "previews.get",
            input: { fileId: r.id },
            output: {},
            who: { principal: c.principal, ...(c.actingFor ? { actingFor: c.actingFor } : {}) },
          })) as { refuse?: unknown } | null;
          return !(g && g.refuse);
        },
      });
      // the landing page of a portal invitation or sign-in link (P-L8_17): sites is deferred, so the Space host serves it; null while the portal module is not live
      const peekLink = loaded.moduleExports.get("portal")?.["peekLink"] as
        | ((ctx: { db: unknown }, now: number, siteId: string, token: string) => Promise<never>)
        | undefined;
      if (peekLink)
        portalLinkRoute = createPortalLinkRoute({
          peek: (siteId, token) => peekLink({ db: db! }, now(), siteId, token) as never,
          // the client is not signed in: the call is made as the host, through the pipeline, and the module's own throttling and one-use token rules decide
          signIn: async (a) => {
            const r = await invoke("portal.sign_in", a, {
              space: spaceId,
              principal: { ...SYSTEM_PRINCIPAL },
              preAuth: true,
              origin: "portal",
            });
            if (r.status !== "ok") throw new Error("held");
            return r.output as { session: string };
          },
        });
      // GET /portal/files/<token>: the download behind a file link; the portal module checks the link and what the client may see
      portalFileRoute = createPortalFileRoute({
        now,
        open: async (token) => {
          if (!dispatchSystem) return null;
          try {
            return (await dispatchSystem("portal.file_open", { token })) as OpenedFile;
          } catch {
            return null;
          }
        },
      });
      // GET /share/project/<token>: the read-only link a client opens without signing in; the projects module decides whether the token still works (P-SEC_10)
      shareRoute = createShareRoute({
        view: async (token) => {
          if (!dispatchSystem) return null;
          try {
            return (await dispatchSystem("projects.shared_view", { token })) as SharedView;
          } catch {
            return null;
          }
        },
      });
      // /p/sign/<token>/...: the signer holds no session and the token is all they have, so the host runs the three public signing calls as itself; the esign module decides what a token may do
      signRoute = createSignRoute({
        call: async (cap, input) => {
          const out = await invoke(cap, input, {
            space: spaceId,
            principal: { ...SYSTEM_PRINCIPAL },
            preAuth: true,
            origin: "hook",
          }).then((r) => (r.status === "ok" ? r.output : Promise.reject(new Error(`${cap} was held for approval`))));
          // the last signature is in: the file is saved as the sender, so it is theirs and they can open it (a file made by this door would belong to nobody). The signer never sees who or which envelope.
          const result = (out as { result?: { finish?: { envelopeId: string; person: string }; next?: { envelopeId: string; person: string; pass: string } } } | null)?.result;
          const finish = result?.finish;
          // the next signer's turn has come: they are mailed as the sender, from the sender's own mailbox. When the sender may not send any more the host asks as itself, and then the sender is only told.
          const next = result?.next;
          if (result && next) {
            delete result.next;
            const invite = (principal: { kind: "person" | "system"; id: string }, preAuth: boolean) =>
              invoke(
                "esign.invite_next",
                { envelopeId: next.envelopeId, pass: next.pass, idempotencyKey: `esign-next-${globalThis.crypto.randomUUID()}` },
                { space: spaceId, origin: "hook", principal, ...(preAuth ? { preAuth: true } : {}) } as never,
              ).then((r) => (r.status === "ok" ? r.output : Promise.reject(new Error("held"))));
            // neither may fail the signature: a turn nobody finished is told to the sender by the module's own clock
            await invite({ kind: "person", id: next.person }, false).catch(() =>
              invite({ ...SYSTEM_PRINCIPAL } as never, true).catch((error: unknown) =>
                sink.log({ space: spaceId, level: 40, msg: "esign.turn_not_passed", place: "sign", attrs: errorLine(error) }),
              ),
            );
          }
          if (result && finish) {
            delete result.finish;
            const as = { space: spaceId, origin: "hook" as const };
            const save = (principal: { kind: "person" | "system"; id: string }, preAuth: boolean) =>
              invoke(
                "esign.fetch_signed",
                { envelopeId: finish.envelopeId, idempotencyKey: `esign-finish-${finish.envelopeId}` },
                { ...as, principal, ...(preAuth ? { preAuth: true } : {}) } as never,
              ).then((r) => (r.status === "ok" ? r.output : Promise.reject(new Error("held"))));
            await save({ kind: "person", id: finish.person }, false).catch(() =>
              save({ ...SYSTEM_PRINCIPAL } as never, true).catch(() => undefined),
            );
          }
          return out;
        },
        shell: signShell,
        asset: signAsset,
      });
      // /p/huddle/<token>/...: the guest holds no session and the link is all they have, so the host runs the two guest calls as itself; the huddles module decides what a link may do
      huddleAsks = {
        agents: async () => {
          if (!hooks) throw new Error("The Space is not ready.");
          return (await hooks.call("agents.voices", {})) as Array<{ id: string; name: string; voice?: string }>;
        },
        postAs: async (personId, threadId, body, idempotencyKey) => {
          const r = await invoke("chat.post", { threadId, body, idempotencyKey }, { space: spaceId, principal: { kind: "person", id: personId } as unknown as typeof SYSTEM_PRINCIPAL, preAuth: true, origin: "hook" });
          if (r.status !== "ok") throw new Error("The line could not be posted.");
        },
      };
      mayOpenThread = async (person, threadId) => {
        // a suspended person is still on the chat's list, and the call below is made for them without signing them in, so it would not notice
        const standing = access.snap.principal(person)?.status;
        if (standing !== undefined && standing !== "active") return false;
        // asked the chat's own way, by reading the chat as them: the general access check allows every member, whoever is in the chat
        try {
          const r = await invoke("threads.get", { threadId }, { space: spaceId, principal: { kind: "person", id: person } as unknown as typeof SYSTEM_PRINCIPAL, preAuth: true, origin: "hook" });
          return r.status === "ok";
        } catch (e) {
          if (e instanceof HostError && (e.error.code === "validation.not_found" || e.error.code.startsWith("permission."))) return false;
          throw e;
        }
      };
      relaySecret = async () => {
        const r = await invoke("huddles.relay_secret", {}, { space: spaceId, principal: { ...SYSTEM_PRINCIPAL }, preAuth: true, origin: "hook" });
        if (r.status !== "ok") throw new Error("the relay secret was held");
        return (r.output as { secret: string }).secret;
      };
      relayCheck = async (huddleId, who) => {
        try {
          const r = await invoke("huddles.relay_check", { huddleId, who }, { space: spaceId, principal: { ...SYSTEM_PRINCIPAL }, preAuth: true, origin: "hook" });
          return r.status === "ok" && (r.output as { ok?: boolean }).ok === true;
        } catch {
          return false;
        }
      };
      huddleGuestRoute = createGuestRoute({
        streams: huddleStreams,
        call: (cap, input) =>
          invoke(cap, input, { space: spaceId, principal: { ...SYSTEM_PRINCIPAL }, preAuth: true, origin: "hook" }).then((r) =>
            r.status === "ok" ? r.output : Promise.reject(new Error(`${cap} was held for approval`)),
          ),
      });
      // GET /f/<slug> and /book/<slug> (P-L8_19): the public form pages. A visitor is an act_anon actor; the forms module answers for a published form of the right kind, and an upload goes to the form's Files folder
      {
        const formsNs = loaded.moduleExports.get("forms");
        const viewOf = (formsNs?.["publicFormViewTyped"] ?? formsNs?.["publicFormView"]) as
          | ((ctx: unknown, slug: string, page: "form" | "booking") => PublicFormView | Promise<PublicFormView>)
          | undefined;
        const linkOf = formsNs?.["linkView"] as
          | ((
              ctx: unknown,
              slug: string,
              token: string,
            ) => Promise<{
              fields: { field: string; step?: number }[];
              partial?: { answers: Record<string, unknown>; step?: number };
            }>)
          | undefined;
        const reserveUpload = formsNs?.["reserveUpload"] as
          | ((ctx: unknown, slug: string) => { formId: string; folderId: string })
          | undefined;
        const recordUpload = formsNs?.["recordUpload"] as
          | ((
              ctx: unknown,
              f: { slug: string; fileId: string; name: string; mime: string; size: number; token?: string | undefined },
            ) => Promise<string>)
          | undefined;
        const formCtx = (principal: { kind: string; id: string }): unknown => ({
          space: spaceId,
          principal,
          origin: "api",
          depth: 0,
          now,
          db: scopedDb("forms", db!, "0".repeat(32)),
          trace: { traceId: "0".repeat(32), spanId: "0".repeat(16) },
          log: { debug() {}, info() {}, warn() {}, error() {} },
        });
        const asHost = (cap: string, input: Record<string, unknown>, principal: { kind: "service"; id: string }) =>
          invoke(cap, input, { space: spaceId, principal, preAuth: principal.id === SYSTEM_PRINCIPAL.id, origin: "hook" }).then(
            (r) => (r.status === "ok" ? r.output : Promise.reject(new Error(`${cap} was held for approval`))),
          );
        tvRoute = createTvRoute({
          host: (cap, input) =>
            asHost(cap, cap === "tv.code" ? { ...input, idempotencyKey: globalThis.crypto.randomUUID() } : input, { ...SYSTEM_PRINCIPAL }),
          slides: (as) => asHost("tv.show", {}, { kind: "service", id: as }) as Promise<{ slides: unknown[]; today: string }>,
        });
        if (viewOf) {
          // the visitor has no session to authorize and the token is all they hold, so the host runs this as itself
          leaveMailing = async (token) => {
            const r = await invoke(
              "mail.unsubscribe",
              { token },
              { space: spaceId, principal: { ...SYSTEM_PRINCIPAL }, preAuth: true, origin: "hook" },
            ).catch((e: unknown) => {
              if ((e as { error?: { code?: string } }).error?.code === "auth.invalid_code") return null;
              throw e;
            });
            if (r === null) return false;
            if (r.status !== "ok") throw new Error("the unsubscribe did not finish");
            return true;
          };
          formsPageRoute = createFormsPageRoute({
            // a visitor has no session, so the pipeline could not authorize them: the host runs the three public capabilities as itself and the module is told which visitor (forms.visitorOf)
            call: (cap, input, _caller, trace) =>
              invoke(cap, input, {
                space: spaceId,
                principal: { ...SYSTEM_PRINCIPAL },
                preAuth: true,
                origin: "hook",
                ...(trace ? { trace } : {}),
              }).then((r) =>
                r.status === "ok" ? r.output : Promise.reject(new Error(`${cap} was held for approval`)),
              ),
            read: async (slug, page, caller) => {
              try {
                return await viewOf(formCtx(caller), slug, page);
              } catch {
                return null;
              }
            },
            ...(linkOf
              ? {
                  link: async (slug, token, caller) => {
                    try {
                      return await linkOf(formCtx(caller), slug, token);
                    } catch {
                      return null;
                    }
                  },
                }
              : {}),
            // the file is stored as the host (system), never as the visitor or the forms module; the forms module keeps the binding of the upload to this form and this visitor and issues the id the page gets back
            ...(reserveUpload && recordUpload
              ? {
                  upload: async (
                    slug: string,
                    file: { name: string; type: string; bytes: Uint8Array; folderId: string },
                    caller: { kind: string; id: string },
                    token?: string,
                  ) => {
                    const ctx = formCtx(caller);
                    reserveUpload(ctx, slug);
                    const uploadKey = sha256b64(
                      Buffer.from(
                        JSON.stringify([slug, file.folderId, caller.id, token ?? "", file.name, sha256b64(file.bytes)]),
                      ),
                    );
                    const out = (await system("files.create", {
                      idempotencyKey: `forms-upload:${uploadKey}`,
                      folderId: file.folderId,
                      name: `${uploadKey.replaceAll(/[^a-zA-Z0-9]/g, "").slice(0, 12)}-${file.name}`,
                      mime: file.type,
                      content: { base64: Buffer.from(file.bytes).toString("base64") },
                    })) as { file: { fileId: string } };
                    return recordUpload(ctx, {
                      slug,
                      fileId: out.file.fileId,
                      name: file.name,
                      mime: file.type,
                      size: file.bytes.length,
                      token,
                    });
                  },
                }
              : {}),
            now,
          });
        }
      }
      routeIndex = indexRoutes([...routes, ...(o.extra?.routes ?? [])]); // a duplicate route is a boot error, not a first-request error
      capIndex = indexCapabilities(caps);

      const mkHub = (): LiveHub =>
        createLiveHub({
          claims: (req) =>
            computeStream.claims(req) ||
            browserStream.claims(req) ||
            terminalStream.claims(req) ||
            chromeDirect.claims(req),
          // a socket shows its address to the browser console and to logs: a device with no header presents a one-time ticket, never its session token
          session: (h, url) => {
            const ticket = url.searchParams.get("ticket");
            return identify(bearer(h["authorization"]) ?? (ticket === null ? null : liveTickets.spend(ticket)));
          },
          // the same test identify makes for every HTTP request, made again for every call on an open socket: the session row and its device, and the person still active in the snapshot
          live: (s) =>
            s.principal.kind !== "person" ||
            (s.sessionId === undefined
              ? s.device === ADMIN_DEVICE
              : !endedSessions.has(s.sessionId) &&
                sessionLive(db!, s.sessionId) &&
                access.snap.principal(s.principal.id)?.status === "active"),
          // what the Space sends on its own: from memory only. Every way a session ends reaches endLive, which notes it here; suspend and remove show in the snapshot's status
          liveFast: (s) =>
            s.principal.kind !== "person" ||
            (s.sessionId === undefined
              ? s.device === ADMIN_DEVICE
              : !endedSessions.has(s.sessionId) && access.snap.principal(s.principal.id)?.status === "active"),
          invoke,
          typing: (person, threadId) => engineSeam?.typing?.(person, threadId),
          sink,
          eventsSince: (_s, cursor) =>
            recent.length && recent[0]!.seq <= cursor + 1 ? recent.filter((e) => e.seq > cursor) : [],
          head: () => headSeq,
          // an explicit hub (a test) wins; otherwise the sync module's own hub, when it offered one. Neither: the legacy socket, which never claims replication.
          ...(o.liveSync ? { sync: o.liveSync.hub } : syncLive.provided() ? { sync: syncLive.port } : {}),
        });
      hubFactory = mkHub;
    } else {
      sink.log({ space: "-", level: 20, msg: "boot.device", place: "boot" });
    }
  } catch (e) {
    for (const c of closers.reverse()) await Promise.resolve(c()).catch(() => {});
    throw e;
  }

  // ---- probes
  const events = async (): Promise<ProbeResult> => {
    if (!log) return { state: "healthy", detail: "No event log in this role." };
    const t0 = now();
    const v = await log.verify(verified.seq > 0 ? { from: verified.seq, prev: verified.hash } : {});
    if (v.ok) {
      verified = { seq: v.seq, hash: v.head };
      chainBroken = false;
      return probes.eventsDb({ ok: true, seq: v.seq, latencyMs: now() - t0 });
    }
    chainBroken = true;
    return probes.eventsDb({ ok: false, seq: verified.seq, why: `${v.why} at event ${v.at}`, latencyMs: now() - t0 });
  };
  // Docker and Caddy matter once an agent computer exists. Before that, a Space without them has nothing waiting on them, so a miss is a hint, not a failure.
  const unusedRuntime = (r: ProbeResult): ProbeResult => {
    if (r.state !== "down") return r;
    let used = true;
    try {
      used =
        Number(
          (db?.all("SELECT COUNT(*) AS n FROM computers_computers") as { n?: unknown }[] | undefined)?.[0]?.n ?? 0,
        ) > 0;
    } catch {
      used = false;
    }
    return used
      ? r
      : { ...r, state: "healthy", detail: `${r.detail ?? "Not running."} Agent computers need it; none exist yet.` };
  };
  const probeFns: Record<ProbeName, () => Promise<ProbeResult> | ProbeResult> = {
    disk_encrypted: () =>
      o.probes?.diskEncrypted ? o.probes.diskEncrypted() : probes.diskEncrypted(platform, paths.root, cfg.diskChoice),
    events_db: events,
    index_db: () => probes.indexLag(o.probes?.indexLag ? o.probes.indexLag() : null),
    scheduler: () =>
      probes.schedulerTick(
        scheduler.lastTickAt,
        now(),
        (() => {
          try {
            return queue?.waiting() ?? [];
          } catch {
            return []; // the queue's table is not readable (shutting down): the tick alone is judged
          }
        })(),
      ),
    // on a Linux server vyred holds no Docker socket (the sites runner does): the runner is asked when there is no socket here
    docker: async () => {
      const runnerSocket = computersRunnerSocket();
      return unusedRuntime(
        await probes.docker(
          platform,
          runnerSocket === undefined
            ? undefined
            : (ms) => dockerVersionViaRunner({ socketPath: runnerSocket, token: computersRunnerToken }, ms),
        ),
      );
    },
    caddy: async () =>
      unusedRuntime(
        fetchFn
          ? await probes.caddy(fetchFn, cfg.caddyAdmin, now)
          : { state: "down", detail: "No HTTP client to reach the Caddy admin API." },
      ),
    disk_space: () => probes.diskSpace(platform, paths.root),
    time_skew: () => probes.timeSkew(fetchFn, cfg.relayUrl, now),
  };
  const relevant: readonly ProbeName[] = hasSpace
    ? probes.PROBE_NAMES
    : ["disk_encrypted", "scheduler", "disk_space", "time_skew"];
  const runProbes = async (
    names: readonly ProbeName[] = relevant,
    force = true,
  ): Promise<Partial<Record<ProbeName, ProbeResult>>> => {
    const out: Partial<Record<ProbeName, ProbeResult>> = {};
    for (const name of names) {
      let r: ProbeResult;
      try {
        r = await probeFns[name]();
      } catch (e) {
        r = { state: "down", detail: `The probe failed: ${e instanceof Error ? e.message : String(e)}` };
      }
      writeProbe(name, r, force);
      out[name] = r;
    }
    return out;
  };

  // What the host knows about itself goes into the network module's tables so Console, Infrastructure, Network has something true to show: the address, this server, the direct endpoint.
  const reportNetwork = (): void => {
    if (!db) return;
    const t = now();
    const url = `http://${cfg.host}:${boundPort}`;
    const relayHost = cfg.relayUrl ? new URL(cfg.relayUrl).host : null;
    const address = cfg.address ?? url;
    const d = db;
    // one commit for the three heartbeats, not three
    d.tx(() => {
      // The installer changed how this server is reached (a new address or relay, VYRE_NETWORK_REV): apply it once. Without this the row made at the first start keeps the old way and a new domain never gets its site.
      // The row is updated, not replaced: the relay address and the domain the installer is not changing stay, so the Console's own mode switch still works afterwards, and the endpoint of the old address is marked down.
      if (cfg.networkRev) {
        const seen = (
          d.all("SELECT value FROM network_info WHERE key = 'network_rev'")[0] as { value?: string } | undefined
        )?.value;
        if (seen !== cfg.networkRev) {
          if (d.all("SELECT id FROM network_config WHERE id = 1").length) {
            d.run(
              "UPDATE network_config SET address = ?, mode = ?, domain = COALESCE(?, domain), relay_address = COALESCE(?, relay_address), public_ingress = ?, ingress_detail = ?, reported_at = ? WHERE id = 1",
              address,
              cfg.relayUrl && !cfg.address ? "relay" : "own_domain",
              cfg.address,
              relayHost,
              cfg.address || cfg.relayUrl ? 1 : 0,
              cfg.address || cfg.relayUrl ? null : "Forms and webhooks need a public address.",
              t,
            );
            d.run(
              "UPDATE network_endpoint SET state = 'down' WHERE kind = 'direct' AND url != ?",
              /^https?:\/\//.test(address) ? address : `https://${address}`,
            );
          }
          storeInfo(d, "network_rev", cfg.networkRev, t);
        }
      }
      storeInfo(d, "space_version", cfg.version, t);
      d.run(
        "INSERT INTO network_config (id, address, mode, domain, relay_address, public_ingress, ingress_detail, reported_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET reported_at = excluded.reported_at, relay_address = COALESCE(excluded.relay_address, network_config.relay_address)",
        address,
        cfg.relayUrl && !cfg.address ? "relay" : "own_domain",
        cfg.address,
        relayHost,
        cfg.address || cfg.relayUrl ? 1 : 0,
        cfg.address || cfg.relayUrl ? null : "Forms and webhooks need a public address.",
        t,
      );
      d.run(
        "INSERT INTO network_server (server_id, name, role, state, heartbeat_at) VALUES ('srv_local', ?, 'space', ?, ?) ON CONFLICT(server_id) DO UPDATE SET state = excluded.state, heartbeat_at = excluded.heartbeat_at, name = excluded.name",
        platform.hostname,
        chainBroken ? "degraded" : "healthy",
        t,
      );
      d.run(
        "INSERT INTO network_endpoint (kind, url, state, rtt_ms, heartbeat_at) VALUES ('direct', ?, 'healthy', NULL, ?) ON CONFLICT(kind, url) DO UPDATE SET state = excluded.state, heartbeat_at = excluded.heartbeat_at",
        /^https?:\/\//.test(address) ? address : `https://${address}`,
        t,
      );
    });
  };

  const network =
    o.network ??
    managedNetworkPort({
      adminUrl: cfg.caddyAdmin,
      space: space ?? "-",
      upstream: () => `127.0.0.1:${boundPort}`,
      base: process.env["VYRE_CADDY_CA"] === "internal" ? { acme: { ca: "internal" } } : {},
      ingressHost: () =>
        (
          db?.all("SELECT address FROM network_config WHERE id = 1 AND mode = 'own_domain'")[0] as
            | { address?: string }
            | undefined
        )?.address ?? null,
      relayReady: (address) =>
        !!db
          ?.all(
            "SELECT url FROM network_endpoint WHERE kind = 'relay' AND state = 'healthy' AND heartbeat_at > ?",
            now() - 60_000,
          )
          .some((raw) => {
            const url = (raw as { url?: string }).url;
            if (!url) return false;
            try {
              return new URL(url).host === address;
            } catch {
              return false;
            }
          }),
    });
  // The relay link (--relay, or the public relay once a phone address is claimed) and the phone address on it. Both are set where the daemon starts it, after boot.
  let relayBox: RelayBox | null = null;
  let startPhoneRelay: (() => RelayBox) | null = null;
  // One Personal Space on several computers (host/src/peers): asks by name, new computers, copies. Only a Personal Space started with --peers.
  // the cell engine lives in sync/ (sync/src/peers/cells.ts), which host may not import: the sync module hands it over
  const peerCells =
    cfg.peers && hasSpace
      ? (((await fileExportsImporter(codeRoot)("sync"))?.["createPeerCells"] as CreateCells | undefined) ?? null)
      : null;
  const peerService: PeerService | null =
    cfg.peers && hasSpace
      ? createPeerService({
          root: paths.root,
          db: () => db,
          space: () => space,
          enabled: true,
          name: cfg.peerName ?? platform.hostname.replace(/\.local$/, "").slice(0, 60),
          platform: platform.os,
          relayUrl: cfg.relayUrl ?? cfg.phoneRelayUrl,
          ensureBox: () => relayBox ?? startPhoneRelay?.() ?? null,
          now,
          log: (msg, attrs) =>
            sink.log({ space: space ?? "-", level: 20, msg, place: "peers", ...(attrs ? { attrs } : {}) }),
          restart: () => requestStop(),
          ...(o.seams?.relayWebSocket ? { WebSocket: o.seams.relayWebSocket } : {}),
          createCells: () => peerCells,
          access: () => peerAccess,
          ...(cfg.peerKind ? { kind: cfg.peerKind } : {}),
          changed: () => {
            if (space) hub?.poke?.(space);
          },
          ...(o.peerRoundMs ? { roundMs: o.peerRoundMs } : {}),
          ...(o.peerLeaseMs ? { leaseMs: o.peerLeaseMs } : {}),
        })
      : null;
  if (peerService) closers.push(() => peerService.stop());
  if (peerService) scheduledHere = () => peerService.sync.isRunner();
  const phone: PhonePort = createPhonePort({
    current: () => relayBox,
    start: () => startPhoneRelay?.() ?? null,
    dropped: () => {
      relayBox = null;
    },
    configured: Boolean(cfg.relayUrl),
  });
  const runCommands = (): Promise<number> => {
    if (!db) return Promise.resolve(0);
    const run = () =>
      pollCommands({
        db: db!,
        supervisor,
        network,
        phone,
        now,
        log: sink.logger({ space: space ?? "-", place: "commands" }),
        observed: async (event) => {
          if (!log) throw new Error("The event log is unavailable.");
          const stored = await log.append({
            id: event.id,
            type: event.type,
            sv: 1,
            trace_id: ZERO_TRACE,
            actor: event.actor,
            entity: "entity",
            entity_id: event.target,
            vis: "space",
            payload: event.payload,
          });
          headSeq = Math.max(headSeq, stored.seq);
        },
      });
    // Quiet polls do not change the shared export snapshot.
    return db.all("SELECT id FROM network_command WHERE done_at IS NULL LIMIT 1").length
      ? guardExportNetworkCommands(run)
      : run();
  };

  const refreshNetworkCertificate = async (): Promise<void> => {
    if (!db || !network.certificate) return;
    const row = db.all("SELECT address, mode FROM network_config WHERE id = 1")[0] as
      | { address?: string; mode?: string }
      | undefined;
    if (!row?.address || row.mode !== "own_domain" || !/^[a-z0-9.-]+\.[a-z]+$/i.test(row.address)) return;
    const result = await network.certificate(row.address);
    db.run(
      "INSERT INTO network_cert (host, expires_at, reason, reported_at) VALUES (?, ?, ?, ?) ON CONFLICT(host) DO UPDATE SET expires_at = COALESCE(excluded.expires_at, network_cert.expires_at), reason = excluded.reason, reported_at = excluded.reported_at",
      row.address,
      result.expiresAt,
      result.reason ?? null,
      now(),
    );
  };
  // The Space's own-domain route in Caddy. A Space started with an address (install.sh --domain) must answer at it without anyone opening Console, so the route is written at boot
  // and put back on the slow timer when it is missing. Only a missing route is written then: every write reloads Caddy. Caddy that is not up yet (it starts after vyred) is
  // tried again on the next slow tick, and a failure never stops the daemon. Relay Spaces have no route here.
  let ingressRun: Promise<void> | null = null;
  let ingressFailing: string | null = null;
  const ensureIngress = (replace: boolean): Promise<void> => {
    if (ingressRun) return ingressRun;
    const run = async (): Promise<void> => {
      let host: string | null = null;
      try {
        if (!hasSpace || !db || !network.ensureIngress) return;
        const row = db.all("SELECT address, mode FROM network_config WHERE id = 1")[0] as
          | { address?: string; mode?: string }
          | undefined;
        host = row?.mode === "own_domain" ? ingressHostOf(row.address) : null;
        if (!host) return;
        const wrote = await network.ensureIngress(host, { replace });
        // artifacts are served from a.<domain>, its own origin: the same upstream, its own certificate
        const art = artifactHostOf();
        // a host set by hand (VYRE_ARTIFACT_HOST) gets its route too, whatever it is under: the person chose it, and without a route it can never answer
        const setByHand = (o.artifactHost ?? (process.env["VYRE_ARTIFACT_HOST"] || null)) !== null;
        if (
          art &&
          art !== host &&
          validArtifactHost(art) &&
          !/^a\.localhost(:\d+)?$/.test(art) &&
          (setByHand || art.endsWith(`.${host}`))
        )
          await network.ensureIngress(art, { replace });
        if (wrote)
          sink.log({
            space: space ?? "-",
            level: 30,
            msg: "network.ingress_written",
            place: "network",
            attrs: { host, at: replace ? "boot" : "missing" },
          });
        ingressFailing = null;
      } catch (e) {
        const why = (e instanceof Error ? e.message : String(e)).slice(0, 200);
        // said once per cause, not every minute; Caddy not answering yet is expected for a moment after a start, Caddy refusing the route is not
        if (why !== ingressFailing) {
          try {
            sink.log({
              space: space ?? "-",
              level: e instanceof CaddyError && e.status === 0 ? 30 : 40,
              msg: "network.ingress_pending",
              place: "network",
              attrs: { host, why },
            });
          } catch {
            /* stopping */
          }
        }
        ingressFailing = why;
      }
    };
    const p = run().finally(() => {
      ingressRun = null;
    });
    ingressRun = p;
    return p;
  };
  const fast = o.intervals?.fast ?? 15_000,
    slow = o.intervals?.slow ?? 60_000;
  const group = (names: ProbeName[]): ProbeName[] => names.filter((n) => relevant.includes(n));
  // an online Space asks Vyre for a fresh license file once a day; the activation keeps its own gap, so the tick is cheap
  scheduler.add({
    name: "erase.rewrite",
    schedule: { everyMs: 60_000 },
    run: async () => {
      if (rewriteIsOwed(paths.root)) await rewriteFiles();
    },
  });
  scheduler.add({ name: "license.renew", schedule: { everyMs: 3_600_000 }, run: async () => void (await licenseRenew()) });
  scheduler.add({ name: "license.upgrade_reminder", schedule: { everyMs: 6 * 3_600_000 }, run: async () => upgradeReminder() });
  // a signed-out person's key leaves memory within the interval, not whenever someone next reads it
  scheduler.add({
    name: "keyring.sweep",
    schedule: { everyMs: o.intervals?.sweep ?? 30_000 },
    run: () => {
      keyring.sweep();
      void leftSignins?.run();
      // an owner turned "Members' AI sign-ins open after Google or GitHub sign-in" off: every wrap goes
      const n = keyWraps?.enforce() ?? 0;
      if (n > 0)
        sink.log({ space: space ?? "-", level: 30, msg: "vault.wraps_dropped", place: "vault", attrs: { count: n } });
    },
  });
  scheduler.add({
    name: "probes.fast",
    schedule: { everyMs: fast },
    run: async () => {
      await runProbes(group(["events_db", "index_db", "scheduler", "disk_space"]), false);
    },
  });
  scheduler.add({
    name: "probes.slow",
    schedule: { everyMs: slow },
    run: async () => {
      await runProbes(group(["docker", "caddy", "time_skew"]), false);
      reportNetwork();
      await ensureIngress(false);
      await refreshNetworkCertificate();
      // the artifact host's self-check: a failed answer is asked again here, a good one is kept fresh
      await artifactHostWorking().catch(() => null);
    },
  });
  // CPU, memory and disk for the Console's Infrastructure page: the health_probe row named machine, read by the one sampler the machine report uses, once a minute and once at start
  const machineSampler = createSampler(o.machineDeps ?? realDeps({ dataDir: paths.root, can: () => [] }));
  machineSampler.load(); // primes the CPU reading: the first call has no earlier sample to compare with
  const sampleMachine = (): void => {
    if (db) writeMachineProbe(db, now(), machineProbe(machineSampler));
  };
  scheduler.add({
    name: "probes.machine",
    schedule: { everyMs: o.intervals?.machineProbe ?? 60_000 },
    run: () => {
      sampleMachine();
    },
  });
  scheduler.add({
    name: "probes.encryption",
    schedule: { everyMs: o.intervals?.encryption ?? 300_000 },
    run: async () => {
      await runProbes(group(["disk_encrypted"]), false);
    },
  });
  if (hasSpace) {
    scheduler.add({
      name: "commands.poll",
      schedule: { everyMs: o.intervals?.commands ?? 1000 },
      run: async () => {
        await runCommands();
      },
    });
    scheduler.add({
      name: "schedule.tick",
      schedule: { everyMs: o.intervals?.tick ?? 1000 },
      run: async () => {
        await queue?.tick();
      },
    });
    scheduler.add({
      name: "sites.domain_routes",
      schedule: { everyMs: o.intervals?.slow ?? 60_000 },
      run: async () => {
        await refreshDomains();
      },
    });
    scheduler.add({
      name: "sites.ops",
      schedule: { everyMs: o.intervals?.sitesOps ?? 2_000 },
      run: async () => {
        await sitesOps();
      },
    });
    scheduler.add({
      name: "sites.deployed",
      schedule: { everyMs: o.intervals?.sitesPush ?? 60_000 },
      run: async () => {
        await sitesTick();
      },
    });
    const catchUpBound = (): Promise<void> =>
      new Promise<void>((resolve) => setTimeout(resolve, o.startCatchUpMs ?? 1_000).unref());
    scheduler.add({
      name: "projections.pump",
      schedule: { everyMs: o.intervals?.hooks ?? 5000 },
      run: async () => {
        await Promise.race([projections?.pump(), catchUpBound()]); // a long backlog goes on in the background (one pass at a time): the scheduler's first pass, which the start waits for, does not wait for all of it
      },
    });
    scheduler.add({
      name: "hooks.pump",
      schedule: { everyMs: o.intervals?.hooks ?? 5000 },
      run: async () => {
        await Promise.race([hooks?.pump(), catchUpBound()]);
      },
    }); // the backstop for a consumer that failed, and for events committed by another process
    // A Personal Space on several computers runs its scheduled work on one of them at a time (host/src/peers/runner.ts); the jobs that look after this computer's own state run on each.
    for (const p of hooks?.periodic ?? [])
      scheduler.add({
        name: `hook.${p.name}`,
        schedule: {
          everyMs: p.everyMs,
          ...(p.immediate ? { immediate: true } : {}),
          ...(p.exact ? { exact: true } : {}),
        },
        run: async () => {
          if (peerService && !peerService.mayRun(p.name)) return;
          const did = await hooks?.runPeriodic(p.name);
          // an agent that was given a folder: it was born closed, and no event says that the agent has it now, so it gets its place here
          if (p.name === "agents.agent_files" && Array.isArray(did) && did.length > 0) await syncAccess();
        },
      });
    scheduler.add({
      name: "automations.left",
      schedule: { everyMs: o.intervals?.slow ?? 60_000 },
      run: async () => {
        for (const person of [...leftBehind]) {
          if (access.snap.principal(person)?.status !== "removed" || !(await handOnLeft?.(person))) continue;
          leftBehind.delete(person);
          await hooks?.runPeriodic("automations.handed_on_tell"); // the new owner hears now, not at the next look
        }
      },
    });
    scheduler.add({
      name: "logs.cap",
      schedule: { everyMs: 60_000 },
      run: async () => {
        await capTelemetry?.();
      },
    });
    scheduler.add({
      name: "idempotency.purge",
      schedule: { daily: { hour: 4, minute: 0 } },
      run: async () => {
        await log?.purgeIdempotency();
      },
    });
  }

  // ---- services
  const startedAt = now();
  const health = (): unknown => ({
    ok: !chainBroken,
    version: cfg.version,
    roles: cfg.roles,
    space,
    head: headSeq,
    startedAt,
    services: supervisor.status().map((s) => ({ name: s.name, state: s.state, restarts: s.restarts })),
    probes: Object.fromEntries([...probeState].map(([k, v]) => [k, v.state])),
    drivers: { wired: seams?.wired ?? [], missing: seams?.missing ?? [] },
    // counts only: no address leaves here (this answer is public). The doctor reads it.
    proxy: {
      untrusted_forwarded: strayForwarders().reduce((n, s) => n + s.count, 0),
      setting_invalid: proxySettingInvalid,
    },
  });

  const coerce = (method: string, p: string, query: Record<string, string>): Record<string, unknown> => {
    const route = routeIndex?.(method, p);
    const cap = route ? capIndex?.get(route.cap, route.v) : undefined;
    return coerceQuery(
      query,
      (cap as unknown as { input?: { properties?: Record<string, PropSchema> } } | undefined)?.input?.properties,
    );
  };

  const httpLog = sink.logger({ space: space ?? "-", place: "http" });
  const gatewayUnit = async (): Promise<RunningUnit> => {
    const h = hubFactory ? hubFactory() : createLiveHub({ session: () => null });
    hub = h;
    o.liveSync?.onHub?.(h);
    syncLive.setHost(h);
    const server = h.server;
    if (hubFactory)
      server.on(
        "upgrade",
        guardUpgrade(
          (req, socket, head) => {
            // r40: a bad address closes that one socket with a 400
            socket.on("error", () => socket.destroy());
            if (!requestTargetOk(req.url)) {
              socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n");
              return;
            }
            takeVisitor(req); // the relay's visitor headers are read and removed here too (seams/visitor-proof.ts)
            if (computeStream.claims(req)) computeStream.upgrade(req, socket, head);
            else if (browserStream.claims(req)) browserStream.upgrade(req, socket, head);
            else if (terminalStream.claims(req)) terminalStream.upgrade(req, socket, head);
            else if (chromeDirect.claims(req)) chromeDirect.upgrade(req, socket, head);
          },
          (where, error) =>
            sink
              .logger({ space: space ?? "-", place: "http" })
              .error("http.handler_threw", { where, ...errorLine(error) }),
        ),
      );
    server.removeAllListeners("request");
    /** The listed address this request came in at when it is not the first one (own-addresses.ts): the links the Space writes for this person use it. Never the raw Host, only a lookup in the Space's own list. */
    const reachedFor = (req: http.IncomingMessage): string | null => {
      const first = publicOrigin()?.origin ?? "";
      const at = matchAddress(
        req,
        [first, ...(cfg.alsoAddresses ?? [])].filter((x) => x !== ""),
      );
      return at !== null && at !== first ? at : null;
    };
    // a site's container reaches this machine only through its own network; a connection on that network's address is a site trying the Space's API, and is closed at once
    server.on("connection", (sock) => {
      if (siteGuard(sock.localAddress, sock.remoteAddress) || internetHost?.blocks(sock.localAddress, sock.remoteAddress)) sock.destroy();
    });
    const listener = requestListener({
      health,
      coerce,
      gateway:
        gateway ??
        (() =>
          Promise.resolve({
            status: 404,
            headers: {},
            body: {
              error: makeError("validation.unknown_capability", ZERO_TRACE, {
                message: "This daemon runs the device role only; it has no Space API.",
              }),
            },
          })),
    });
    // The address a request reached. A token is bound to it, so it never comes from the Host header alone: only a connection from this computer that names this computer is the loopback address; everything else, the relay included, is the public one.
    const mcpOrigin = (req: http.IncomingMessage): string | null => {
      const host = String(req.headers.host ?? "").toLowerCase();
      if (
        req.headers["x-vyre-via"] !== "relay" &&
        loopback(req.socket.remoteAddress) &&
        /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)
      )
        return `http://${host}`;
      return publicOrigin()?.origin ?? null;
    };
    const mcpRoute = createMcpRoute({ runtime: () => mcpRuntime, origin: mcpOrigin });
    // rc.17: another Space's web page bringing the account ("I already have a Vyre account"): a carry token, never a session, and CORS for those few calls only (routes/carry-door.ts)
    const carryDoor = createCarryDoor({
      ownOrigin: () => publicOrigin()?.origin ?? null,
      call: (n, i) => (hooks ? hooks.call(n, i) : Promise.reject(new Error("no Space here"))),
    });
    // the app itself, last of all: a browser at the Space's address, or at a join link, gets the web export this image carries (routes/app-files.ts)
    const relayWorkerRoute = createRelayWorkerRoute();
    const appFiles = createAppFilesRoute({ dir: () => (o.appDir !== undefined ? o.appDir : defaultAppDir()) });
    const onHttpError: OnError = (where, error) => httpLog.error("http.handler_threw", { where, ...errorLine(error) });
    const detachBackstop = installRejectionBackstop((error) =>
      httpLog.error("process.unhandled_rejection", errorLine(error)),
    );
    server.once("close", detachBackstop);
    server.once(
      "close",
      installCrashNote((error) => httpLog.error("process.crashed", errorLine(error))),
    );
    server.on(
      "request",
      guardRequest(
        (req, res) =>
          runReachedAt(reachedFor(req), () => {
            noteForwarded(req);
            // the visitor the relay vouched for is read once, here, and the two headers that carried it are removed: they exist only on the relay-to-daemon hop (seams/visitor-proof.ts)
            takeVisitor(req);
            // r40 (a scanner's `//` ended a client's daemon): a request address that is not an origin-form path is answered 400 before any route reads it
            if (!requestTargetOk(req.url)) {
              res.writeHead(400, {
                "content-type": "application/json; charset=utf-8",
                "cache-control": "no-store",
                connection: "close",
              });
              res.end(
                JSON.stringify({
                  error: { code: "validation.bad_input", message: "That request address is not valid." },
                }),
              );
              return;
            }
            // an agent computer reaches this daemon only on its own network, and there only the Vault channel agentd posts to: nothing else of the Space's API
            // decided by where the request comes from (review 12 Nov): a page in an agent's browser may call any address of this host, so the address it arrived on proves nothing
            const onComputerNet = agentCaller(req.socket.localAddress, req.socket.remoteAddress, computerSubnetsOf());
            if (onComputerNet && !(req.method === "POST" && (req.url ?? "").split("?")[0] === FILL_PATH)) {
              res.writeHead(403, { "content-type": "application/json" });
              res.end(JSON.stringify({ code: "refused", message: "A computer reaches only the Vault channel." }));
              return;
            }
            if (carryDoor.handle(req, res)) return;
            if (relayWorkerRoute.handle(req, res)) return;
            if (desktopCors(req, res)) return;
            if (bearer(req.headers.authorization)?.startsWith("vas_")) {
              // Do not hand a preview to public share/forms, MCP, sync, uploads,
              // exports or local credential routes, including one-time upload slots.
              if ((req.url ?? "").startsWith("/v1/")) listener(req, res);
              else {
                res.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
                res.end(
                  JSON.stringify({
                    error: {
                      code: "auth.unauthenticated",
                      message: "This route is unavailable in a shared record preview.",
                    },
                  }),
                );
              }
              return;
            }
            const stop = req.method === "POST" && req.url === "/local/daemon/stop";
            if (stop) {
              if (!loopback(req.socket.remoteAddress) || !sameToken(bearer(req.headers.authorization) ?? "", token)) {
                res.writeHead(401, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
                res.end(
                  JSON.stringify({ error: { code: "auth.unauthenticated", message: "Authentication is required." } }),
                );
                return;
              }
              res.writeHead(202, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
              res.end(JSON.stringify({ data: { stopping: true } }));
              res.once("finish", () => {
                setImmediate(requestStop);
              });
              return;
            }
            if (artifactHostRoute.handle(req, res)) return;
            if (serviceHostRoute.handle(req, res)) return;
            if (siteHostRoute.handle(req, res)) return;
            if (peerService?.handle(req, res)) return;
            if (
              liveTicketRoute.handle(req, res) ||
              browserStream.handle(req, res) ||
              publicPath.handle(req, res) ||
              siteSigninPage.handle(req, res) ||
              mcpRoute.handle(req, res) ||
              (gitProxy?.handle(req, res) ?? false) ||
              chromeBridge.handle(req, res) ||
              chromeAgentsRoute.handle(req, res) ||
              githubSignInRoute.handle(req, res) ||
              githubConnectRoute.handle(req, res) ||
              ssoSignInRoute.handle(req, res) ||
              blobRoute?.handle(req, res) ||
              formsPageRoute?.handle(req, res) ||
              unsubscribeRoute.handle(req, res) ||
              tvRoute?.handle(req, res) ||
              shareRoute?.handle(req, res) ||
              portalLinkRoute?.handle(req, res) ||
              portalFileRoute?.handle(req, res) ||
              exportRoute.handle(req, res) ||
              webhookRoute.handle(req, res) ||
              computeRoute.handle(req, res) ||
              computeStream.handle(req, res) ||
              localWorkRoute.handle(req, res) ||
              teamLinks.handle(req, res) ||
              fillRoute.handle(req, res) ||
              localKeyRoute.handle(req, res) ||
              appFiles.handle(req, res)
            )
              return;
            return listener(req, res);
          }),
        onHttpError,
      ),
    );
    // the agent workspaces' subnets are read before the first call, so the guard refuses one left running by the process before this one at once (third look T5); a Docker that does not answer
    // within 5 s does not hold the start, and they are read again at the first sweep
    await Promise.race([
      workspacesReady?.() ?? Promise.resolve(),
      new Promise<void>((r) => setTimeout(r, 5000).unref?.()),
    ]).catch(() => undefined);
    // sign-in files a crash left behind go before the first turn; one whose person's Vault is closed waits, and the keyring's sweep asks again
    await leftSignins?.run();
    bootMark("wiring and start-up passes");
    await prepareSinceIndexes();
    bootMark("since indexes");
    await loopYield(UNIT_MS);
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error): void => reject(err);
      server.once("error", onError);
      server.listen(boundPort, cfg.host, () => {
        server.off("error", onError);
        resolve();
      });
    });
    boundPort = (server.address() as { port: number }).port;
    bootMark("listen");
    // A step after the listen that throws (the MCP runtime reads its tool table here) must close the listener it leaves behind, or every restart of this unit meets EADDRINUSE on its own port and the
    // supervisor ends up reporting that instead of the real cause.
    try {
      startMcpRuntime?.(boundPort);
    } catch (e) {
      await h.close().catch(() => {});
      throw e;
    }
    const exited = new Promise<UnitExit>((resolve) => {
      server.once("close", () => resolve({ code: 0 }));
      server.on("error", (err) => resolve({ error: err.message }));
    });
    return { exited, stop: () => h.close() };
  };
  const schedulerUnit = async (): Promise<RunningUnit> => {
    await scheduler.start();
    // the update's one-time step: a connector a person published, bound to a key by a person who may use it, keeps its hosts; nothing else is adopted, now or at request time
    void adoptBindingsOnce?.();
    // The hourly job first runs an hour from now, and a Space that is closed sooner would never renew. Ask once now, without
    // holding up the start: a Space with no way out waits for its request to time out.
    void licenseRenew({ starting: true }).catch((e) => sink.log({ space: space ?? "-", level: 40, msg: "license.renew_failed", place: "license", attrs: { error: String((e as Error).message) } }));
    return Promise.resolve({ exited: new Promise<UnitExit>(() => {}), stop: () => scheduler.stop() });
  };

  supervisor.add({ name: "gateway", start: gatewayUnit });
  supervisor.add({ name: "scheduler", start: schedulerUnit });
  for (const s of o.services ?? []) supervisor.add(s);
  closers.push(() => supervisor.stopAll());

  try {
    await supervisor.startAll({ once: ["gateway"] }); // a gateway that cannot listen is a boot that cannot go on: no backoff, the cause comes straight out
    if (supervisor.status("gateway")[0]?.phase !== "running") {
      const g = supervisor.status("gateway")[0];
      throw new Error(
        `the gateway did not start on ${cfg.host}:${cfg.port}${g?.lastExit?.error ? `: ${g.lastExit.error}` : ""}`,
      );
    }
    await runProbes();
    // the server started cleanly: the data folder is now in this release's format (a failed start leaves the older mark, so the next start finds the first copy and tries again), and the data steps of an
    // upgrade (chats under their projects, reply chains folded) run in the background; each is resumable and writes its mark only when it finished (upgrade-1-to-2.ts)
    if (hasSpace && db && spaceCall) {
      const stepDb = db;
      const call = spaceCall;
      await markDataFormat(paths.root, now());
      // the copy made before the upgrade goes after 30 days, and sooner if someone was erased since it was made (the copy still holds them); checked now and every six hours
      const pruneCopies = async (): Promise<void> => {
        // an erase counts when it ran (governance.erase.list), whether or not it left a tombstone: a record erased into the trash leaves none, and the copy still holds it
        const newest = async (cap: string, key: "erasures" | "tombstones"): Promise<number> => {
          const out = (await call(cap, { limit: 500 }).catch((e: unknown) => {
            sink.log({ space: space ?? "-", level: 40, msg: "upgrade: the erasures could not be read, so the copy was kept", place: "upgrade", attrs: { cap, error: e instanceof Error ? e.message : String(e) } });
            return null;
          })) as Record<string, Array<{ at?: number }> | undefined> | null;
          return (out?.[key] ?? []).reduce((m, t) => Math.max(m, typeof t.at === "number" ? t.at : 0), 0);
        };
        const newestErase = Math.max(await newest("governance.erase.list", "erasures"), await newest("governance.tombstones.list", "tombstones"));
        const gone = prunePreUpgradeCopies(paths.root, now(), newestErase);
        if (gone.length > 0) sink.log({ space: space ?? "-", level: 30, msg: "upgrade: the copy made before the upgrade was removed", place: "upgrade", attrs: { copies: gone.length } });
      };
      pruneCopiesNow = pruneCopies;
      void pruneCopies().catch((e: unknown) => sink.log({ space: space ?? "-", level: 40, msg: "upgrade: the copy could not be checked for removal", place: "upgrade", attrs: { error: e instanceof Error ? e.message : String(e) } }));
      scheduler.add({ name: "upgrade.copy_prune", schedule: { everyMs: 6 * 3_600_000 }, run: pruneCopies });
      void upgradeReminder().catch((e: unknown) => sink.log({ space: space ?? "-", level: 40, msg: "license: the upgrade reminder could not be sent", place: "upgrade", attrs: { error: e instanceof Error ? e.message : String(e) } }));
      void runUpgradeSteps({
        db: stepDb,
        invoke: call,
        now,
        log: (msg, attrs) => sink.log({ space: space ?? "-", level: 30, msg, place: "upgrade", ...(attrs ? { attrs } : {}) }),
        pause: () => loopYield(UNIT_MS),
      }).catch((e: unknown) =>
        sink.log({ space: space ?? "-", level: 50, msg: "upgrade: the data steps could not run", place: "upgrade", attrs: { error: e instanceof Error ? e.message : String(e) } }),
      );
    }
    sampleMachine();
    reportNetwork();
    // the gateway is bound, so the upstream port is known; not awaited, so a Caddy that does not answer yet never holds up the start
    void ensureIngress(true);
    void checkArtifactHost(true).catch(() => undefined);
    // The boot checks (the scheduler's first pass) have committed events, and the consumers that react to them run after the commit. Finish that chain before the daemon reports itself started,
    // so nothing writes in the first moments after /healthz answers: a caller that reads the head at once sees the head it will keep.
    // A Space with a long backlog (an import just ended, or the server was stopped mid-way: 140,000 records to index took 140 s) must not hold the start for all of it. The wait is bounded; the
    // pass goes on in the background (each pump is one pass at a time, and the scheduler's own pumps join it), and every consumer keeps its cursor, so a stop in the middle resumes where it was.
    if (hasSpace) {
      const caught = Promise.all([hooks?.pump(), projections?.pump()]).then(() => true);
      await Promise.race([
        caught,
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), o.startCatchUpMs ?? 1_000).unref()),
      ]);
      void caught.catch(() => undefined);
    }
    // A relay is configured (--relay or VYRE_RELAY_URL): keep one outbound connection to it so a phone or another computer reaches this Space without a public address. The relay row in
    // network_endpoint follows the link, so network.endpoints lists it after the direct ones and reads it down when the link drops (P-L7b_16).
    if (hasSpace && db) {
      const relayDb = db;
      const relayAt = (url: string): RelayBox => {
        // the relay says its version on /health; read it on the link, about every five minutes, beside this Space server's own
        const watchRelay = relayVersionWatch({ relay: url, fetch: fetchFn, db: relayDb, now });
        const box = startRelayBox({
          relayUrl: url,
          dataDir: paths.root,
          localPort: () => boundPort,
          invites: openInvites,
          onSigninAsk: (loc, s) => peerService?.onAsk(loc, s),
          log: (m) =>
            sink.log({ space: space ?? "-", level: 30, msg: "relay.link", place: "relay", attrs: { note: m } }),
          ...(o.seams?.relayWebSocket ? { WebSocket: o.seams.relayWebSocket } : {}),
          onState: (st) => {
            if (st.state === "healthy") watchRelay();
            void box.ready.then(
              (r) => {
                try {
                  relayDb.run(
                    "INSERT INTO network_endpoint (kind, url, state, rtt_ms, heartbeat_at) VALUES ('relay', ?, ?, ?, ?) ON CONFLICT(kind, url) DO UPDATE SET state = excluded.state, rtt_ms = excluded.rtt_ms, heartbeat_at = excluded.heartbeat_at",
                    r.deviceUrl,
                    st.state,
                    st.rttMs ?? null,
                    st.at,
                  );
                } catch {
                  /* the database closed while the daemon was stopping */
                }
              },
              () => {},
            );
          },
        });
        closers.push(() => box.stop());
        return box;
      };
      if (cfg.relayUrl) relayBox = relayAt(cfg.relayUrl);
      // A computer that claimed a phone address keeps the link up across restarts, to the public relay unless a relay is configured.
      else if (
        (relayDb.all("SELECT state FROM network_phone WHERE id = 1")[0] as { state?: string } | undefined)?.state ===
        "claimed"
      )
        relayBox = relayAt(cfg.phoneRelayUrl);
      startPhoneRelay = () => (relayBox ??= relayAt(cfg.phoneRelayUrl));
    }
    if (peerService) void peerService.tick().catch(() => {});
    if (hasSpace) {
      const issued = await claimIssue();
      if (issued) {
        const base = cfg.address
          ? /^https?:\/\//.test(cfg.address)
            ? cfg.address
            : `https://${cfg.address}`
          : `http://${cfg.host}:${boundPort}`;
        const fp = String(
          (
            db?.all("SELECT fingerprint FROM identity_space WHERE id = ?", space)[0] as
              | { fingerprint?: string }
              | undefined
          )?.fingerprint ?? "",
        ).replace(/\s/g, "");
        // the Space's name, so the claim page can say what is being set up before anyone has signed in (not a credential; the link is still private). A Space named only by its id sends no name: the page says "Set up your Space" rather than show an id
        const name = String(
          (db?.all("SELECT name FROM identity_space WHERE id = ?", space)[0] as { name?: string } | undefined)?.name ??
            cfg.spaceName ??
            "",
        );
        claim = {
          url: `${base.replace(/\/$/, "")}/claim/${issued.code}#${fp ? `fp=${fp}&` : ""}s=${encodeURIComponent(space ?? "")}${name && name !== space ? `&n=${encodeURIComponent(name)}` : ""}`,
          expiresAt: issued.expiresAt,
        };
        fs.writeFileSync(path.join(paths.logDir, "claim-link.txt"), `${claim.url}\n`, { mode: 0o600 });
        // the link is a credential: it goes to the console and the 0600 file only, never to the shared log stream, the log export or the support bundle
        sink.log({
          space: space ?? "-",
          level: 20,
          msg: "claim link issued, see logs/claim-link.txt",
          place: "boot",
          attrs: { expiresAt: issued.expiresAt },
        });
      }
    }
    writeInfo(paths, {
      pid: process.pid,
      url: `http://${cfg.host}:${boundPort}`,
      port: boundPort,
      roles: cfg.roles,
      space,
      version: cfg.version,
      startedAt,
    });
    sink.log({
      space: space ?? "-",
      level: 20,
      msg: "daemon.started",
      place: "boot",
      attrs: { roles: cfg.roles, port: boundPort, version: cfg.version },
    });
    startPersonalCalendars();
    startRecordAnnouncements(startedAt);
    startSearchScrub();
  } catch (e) {
    for (const c of closers.reverse()) await Promise.resolve(c()).catch(() => {});
    clearInfo(paths);
    throw e;
  }

  // a second stop (the stop route, then the app quitting) waits for the first: it returns only once every closer has run and every file is let go
  let stopping: Promise<void> | null = null;
  const stop = (): Promise<void> => {
    stopping ??= (async () => {
      sink.log({ space: space ?? "-", level: 20, msg: "daemon.stopping", place: "boot" });
      // the scheduler first, before anything else closes: its periodic jobs read the databases, and one that starts after they close fails with "database is not open". Nothing new starts from here;
      // supervisor.stopAll below waits for what runs (including the first pass of a start that is still going on).
      scheduler.close();
      // first the hooks: no consumer is handed another event while the services close under it (what commits from here on is delivered by the next start, from the stored cursor), and the
      // pass in flight ends before the engine and the seams go. Bounded: a consumer still running at HOOKS_STOP_MS is let go (its answer is dropped and its cursor stays, so the next start runs it
      // again on the same event), and nothing waits for it after that, so one slow consumer never holds an update. Its earlier writes stay and its later ones are refused once the databases
      // close; its events are lost (consumers.ts close).
      // The Runs at the same time: a step that lost the store under it was saved as a Run that failed for good.
      for (const r of await Promise.allSettled([hooks?.close(HOOKS_STOP_MS), closeRuns?.()]))
        if (r.status === "rejected") // the stop goes on, whatever one part says
          sink.log({ space: space ?? "-", level: 40, msg: "daemon.stop_part_failed", place: "boot", attrs: { error: r.reason instanceof Error ? r.reason.message : String(r.reason) } });
      for (const c of closers.reverse())
        await Promise.resolve()
          .then(c)
          .catch(() => {});
      clearInfo(paths);
      o.onStopped?.();
    })();
    return stopping;
  };
  requestStop = () => {
    void stop();
  };
  if (stopAsked) setImmediate(requestStop);

  return {
    url: `http://${cfg.host}:${boundPort}`,
    gitPort,
    claim,
    port: boundPort,
    token,
    roles: cfg.roles,
    space,
    paths,
    supervisor,
    scheduler,
    db,
    schedule: queue,
    seams,
    hooks,
    boundPorts,
    projections,
    sink,
    log,
    chromeBridge,
    personalChrome: composedChrome,
    nodeRelay: {
      spawnProc: (n, s) => computeStream.spawnProc(n, s),
      connected: (n) => computeStream.connected(n),
      secure: (n) => computeStream.secure(n),
      devices: (p) => computeStream.devices(p),
    },
    teamLinks: () => teamLinks.ids(),
    runProbes: (names) => runProbes(names),
    pollCommands: runCommands,
    ensureIngress: () => ensureIngress(false),
    peers: peerService,
    startupWork: () => startupWork(),
    searchScrub: () => {
      startSearchScrub();
      return searchScrub;
    },
    stop,
  };
}

/**
 * The log sink, which never stops a Space from starting. logs.db holds only diagnostics: when it cannot be opened (a power loss or a forced restart left it malformed), it is moved
 * aside as logs.db.corrupt-<time> with its journal files, a fresh one is made, and the move is the new file's first line. If even that fails, the sink keeps its rows in memory.
 */
export function openLogSink(file: string, now: () => number, token: string): LogSink {
  const aside = `${file}.corrupt-${now()}`;
  let moved = false;
  const moveAside = (): void => {
    if (moved) return;
    fs.renameSync(file, aside);
    for (const ext of ["-wal", "-shm", "-journal"]) {
      try {
        fs.renameSync(file + ext, aside + ext);
      } catch {
        /* not there */
      }
    }
    moved = true;
  };
  try {
    return LogSink.openFile({ path: file, now, secrets: () => [token] }, moveAside);
  } catch (first) {
    try {
      moveAside();
    } catch {
      /* nothing to move, or no right to: fall through to memory */
    }
    const why = first instanceof Error ? first.message.slice(0, 160) : "unknown";
    try {
      if (!moved) throw first;
      const sink = new LogSink({ path: file, now, secrets: () => [token] });
      sink.log({
        space: "-",
        level: 40,
        msg: "logs.reset",
        place: "daemon",
        attrs: { aside: path.basename(aside), why },
      });
      return sink;
    } catch {
      const sink = new LogSink({ now, secrets: () => [token] });
      sink.log({ space: "-", level: 50, msg: "logs.memory_only", place: "daemon", attrs: { why } });
      return sink;
    }
  }
}
