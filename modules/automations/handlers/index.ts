// One handler per automations capability. Definitions, versions, Groups, alerts, followers, webhook and Promote live in defs.ts; Runs and triggers in triggers.ts. An OpenAPI draft lives in draft-connector.ts.
import {
  alertsGet,
  alertsSet,
  create,
  followersAdd,
  followersRemove,
  get,
  groupsCreate,
  groupsDelete,
  groupsList,
  groupsRename,
  list,
  makePersonalCopy,
  move,
  previewPromote,
  promote,
  remove,
  restoreVersion,
  senders,
  setEnabled,
  draftSave,
  draftDiscard,
  makeLive,
  setOwner,
  stepsList,
  triggersList,
  undelete,
  update,
  validate,
  versions,
  webhookGet,
  webhookRotate,
  runsAsGet,
} from "./defs.ts";
import { isSystemCall } from "../../../lib/trust.ts";
import { accountPicks } from "./accounts.ts";
import { draftConnector } from "./draft-connector.ts";
import { acceptConnectorOffer, connectorOffers, declineConnectorOffer } from "./connector-offer.ts";
import { httpRead, httpSend } from "./http-step.ts";
import { openDocument } from "./open-document.ts";
import { openMcp } from "./open-mcp.ts";
import { readDocs } from "./read-docs.ts";
import { connectorCard } from "./connector-card.ts";
import { keyHostsAllow, keyHostsList, keyHostsPending, keyHostsPendingBind, keyHostsRemove } from "./key-hosts.ts";
import { vaultUsage } from "./vault-usage.ts";
import { allLevels } from "../connector-level.ts";
import type { LevelDb } from "../connector-level.ts";
import { propose, proposalAccept, proposalDiscard } from "./propose.ts";
import { raise } from "../projections.ts";
import type { AutoCtx } from "../projections.ts";

/** Which connector actions were tried against the real app: the picker marks the ones that were not. */
const connectorLevels = (ctx: AutoCtx): { levels: { actionKey: string; level: "draft" | "tested" }[] } => ({
  levels: allLevels(ctx.db as LevelDb),
});
import { connectorShares, shareConnector } from "./connector-share.ts";
import { tryConnectorRead } from "./try-read.ts";
import { migrateRuns, migrationPreview } from "./migrate.ts";
import { exportPackage, importPackage, packagesList } from "./packages.ts";
import { analytics, dependencies, templatesList, templatesUse } from "./studio.ts";
import { scheduleChoose } from "./schedule.ts";
import {
  check as watchCheck,
  list as watchesList,
  remove as watchRemove,
  report as watchReport,
  save as watchSave,
} from "./watches.ts";
import { connectOptions, home } from "./home.ts";
import { fire, replay, retry, run, stop, test, testEvents } from "./triggers.ts";
import { readiness, stageOffers, whyNot, wouldRun } from "./clear.ts";
import { guarded } from "../shut.ts";
import { canView } from "./defs.ts";

import { confirmMine } from "./confirm-mine.ts";

const all = {
  "automations.confirm_mine": confirmMine,
  "automations.watches.check": watchCheck,
  "automations.watches.list": watchesList,
  "automations.watches.remove": watchRemove,
  "automations.watches.report": watchReport,
  "automations.watches.save": watchSave,
  "automations.account_picks": accountPicks,
  "automations.analytics": analytics,
  "automations.dependencies": dependencies,
  "automations.templates.list": templatesList,
  "automations.templates.use": templatesUse,
  "automations.alerts.get": alertsGet,
  "automations.alerts.set": alertsSet,
  "automations.create": create,
  "automations.delete": remove,
  "automations.set_owner": setOwner,
  "automations.draft_connector": draftConnector,
  "automations.http_read": httpRead,
  "automations.http_send": httpSend,
  "automations.open_document": openDocument,
  "automations.connector_offers": connectorOffers,
  "automations.connector_offer.decline": declineConnectorOffer,
  "automations.connector_offer.accept": acceptConnectorOffer,
  "automations.open_mcp": openMcp,
  "automations.try_read": tryConnectorRead,
  "automations.key_hosts.list": keyHostsList,
  "automations.key_hosts.allow": keyHostsAllow,
  "automations.key_hosts.remove": keyHostsRemove,
  "automations.key_hosts.pending": keyHostsPending,
  "automations.key_hosts.pending_bind": keyHostsPendingBind,
  "automations.connector_share": shareConnector,
  "automations.connector_shares": connectorShares,
  "automations.fire": fire,
  "automations.followers.add": followersAdd,
  "automations.followers.remove": followersRemove,
  "automations.get": get,
  "automations.senders": senders,
  "automations.groups.create": groupsCreate,
  "automations.groups.delete": groupsDelete,
  "automations.groups.list": groupsList,
  "automations.groups.rename": groupsRename,
  "automations.list": list,
  "automations.home": (ctx: AutoCtx) => home(ctx),
  "automations.connect_options": (ctx: AutoCtx) => connectOptions(ctx),
  "automations.make_personal_copy": makePersonalCopy,
  "automations.migrate_runs": migrateRuns,
  "automations.migration_preview": migrationPreview,
  "automations.move": move,
  "automations.packages.export": exportPackage,
  "automations.packages.import": importPackage,
  "automations.packages.list": packagesList,
  "automations.preview_promote": previewPromote,
  "automations.promote": promote,
  "automations.replay": replay,
  "automations.restore_version": restoreVersion,
  "automations.retry": retry,
  "automations.run": run,
  "automations.schedule_choose": scheduleChoose,
  "automations.set_enabled": setEnabled,
  "automations.steps.list": stepsList,
  "automations.stop": stop,
  "automations.test": test,
  "automations.test_events": testEvents,
  "automations.draft.save": draftSave,
  "automations.draft.discard": draftDiscard,
  "automations.make_live": makeLive,
  "automations.draft.propose": propose,
  "automations.proposal.accept": proposalAccept,
  "automations.proposal.discard": proposalDiscard,
  "automations.triggers.list": triggersList,
  "automations.undelete": undelete,
  "automations.update": update,
  "automations.vault_usage": vaultUsage,
  "automations.connector_levels": connectorLevels,
  "automations.read_docs": readDocs,
  "automations.read_link": readDocs,
  "automations.connector_card": connectorCard,
  "automations.code_reach": () => ({ ok: true }),
  "automations.step_ask": (ctx: AutoCtx) => {
    // the step engine's marker (steps-core control.ts): only a call another capability made, or the host itself, may use it; a member's or an agent's own call is refused. After a person's yes the
    // held call runs again as the asker's own, not as the server's; approvedBy is set only by that resume path, and this does nothing but answer ok, so it may pass
    if (!isSystemCall(ctx as Parameters<typeof isSystemCall>[0]) && ctx.approvedBy === undefined)
      raise(ctx, "permission.no_grant", "That is for the server's steps, not for a person or an agent.", {
        reason: "system_call",
      });
    // who said yes, kept with the answer: the step that goes on reads it back under the same key
    return { ok: true, ...(ctx.approvedBy !== undefined ? { yesOf: ctx.approvedBy } : {}) };
  },
  "automations.readiness": readiness,
  "automations.would_run": wouldRun,
  "automations.stage_offers": stageOffers,
  "automations.why_not": whyNot,
  "automations.validate": validate,
  "automations.versions": versions,
  "automations.webhook_url.get": webhookGet,
  "automations.runs_as.get": runsAsGet,
  "automations.webhook_url.rotate": webhookRotate,
};

/** Whoever may not open what an agent had read for an Automation does not get its words by any of these (shut.ts). */
export const handlers = guarded(all, canView);
