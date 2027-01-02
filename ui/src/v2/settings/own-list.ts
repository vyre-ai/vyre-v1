// Every part of Settings with a module of its own, in the order each page shows them.
import type { OwnDef, Maps } from "./own-parts.ts";
import { mapsProfile, partProfile } from "./profile.ts";
import { mapsProfileMemory, partProfileMemory } from "./profile-memory.ts";
import { mapsSignin, partSignin } from "./signin.ts";
import { mapsSigninDevices, partSigninDevices } from "./signin-devices.ts";
import { mapsSigninRules, partSigninRules } from "./signin-rules.ts";
import { mapsApprovalRules, partApprovalRules } from "./approval-rules.ts";
import { mapsAuditLog, partAuditLog } from "./audit-log.ts";
import { mapsAccessAsks, partAccessAsks } from "./access-asks.ts";
import { mapsInviteStart } from "./invite-start.ts";

import { mapsOutsideAgents, partOutsideAgents } from "./outside-agents.ts";
import { mapsDeveloperKeys, partDeveloperKeys } from "./developer-keys.ts";
import { mapsTeamDevices, partTeamDevices } from "./team-devices.ts";
import { mapsSpaceEnd, partSpaceEnd } from "./space-end.ts";
import { mapsAccessCheck, partAccessCheck } from "./access-check.ts";
import { mapsHookRules, partHookRules } from "./hooks.ts";
import { mapsPlugins, partPlugins } from "./plugins.ts";
import { mapsGithubApp, partGithubApp } from "./github-app.ts";
import { mapsDataLabels, partDataLabels } from "./data-labels.ts";
import { mapsRecordTypes, partRecordTypes } from "./record-types.ts";
import { mapsCompanyConnect, partCompanyConnect } from "./company-connect.ts";
import { mapsEmailSetup, partEmailSetup } from "./email-setup.ts";
import { mapsSharedInboxes, partSharedInboxes } from "./shared-inboxes.ts";
import { mapsSendRules, partSendRules } from "./send-rules.ts";
import { mapsDoNotContact, partDoNotContact } from "./do-not-contact.ts";
import { mapsTextingRegistration, partTextingRegistration } from "./texting-registration.ts";
import { mapsPersonAgents, partPersonAgents } from "./person-agents.ts";
import { mapsAgentDefaults, partAgentDefaults } from "./agent-defaults.ts";
import { mapsIncidents, partIncidents } from "./incidents.ts";
import { mapsReviewSampling, partReviewSampling } from "./review-sampling.ts";
import { mapsUpdates, partUpdates } from "./updates.ts";
import { mapsServerHealth, partServerHealth } from "./server-health.ts";
import { mapsServerLogs, partServerLogs } from "./server-logs.ts";
import { mapsVoiceKey, partVoiceKey } from "./voice-key.ts";

export const OWN_PARTS: readonly OwnDef[] = [partProfile, partProfileMemory, partSignin, partSigninDevices, partSigninRules, partApprovalRules, partAuditLog, partAccessAsks, partOutsideAgents, partPlugins, partDeveloperKeys, partTeamDevices, partSpaceEnd, partHookRules, partAccessCheck, partGithubApp, partDataLabels, partRecordTypes, partCompanyConnect, partEmailSetup, partSharedInboxes, partSendRules, partDoNotContact, partTextingRegistration, partPersonAgents, partAgentDefaults, partIncidents, partReviewSampling, partUpdates, partServerHealth, partServerLogs, partVoiceKey];
export const OWN_MAPS: readonly Maps[] = [mapsProfile, mapsProfileMemory, mapsSignin, mapsSigninDevices, mapsSigninRules, mapsApprovalRules, mapsAuditLog, mapsAccessAsks, mapsInviteStart, mapsOutsideAgents, mapsDeveloperKeys, mapsTeamDevices, mapsSpaceEnd, mapsHookRules, mapsAccessCheck, mapsPlugins, mapsGithubApp, mapsDataLabels, mapsRecordTypes, mapsCompanyConnect, mapsEmailSetup, mapsSharedInboxes, mapsSendRules, mapsDoNotContact, mapsTextingRegistration, mapsPersonAgents, mapsAgentDefaults, mapsIncidents, mapsReviewSampling, mapsUpdates, mapsServerHealth, mapsServerLogs, mapsVoiceKey];
