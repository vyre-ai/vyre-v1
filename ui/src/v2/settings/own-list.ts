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

export const OWN_PARTS: readonly OwnDef[] = [partProfile, partProfileMemory, partSignin, partSigninDevices, partSigninRules, partApprovalRules, partAuditLog, partAccessAsks];
export const OWN_MAPS: readonly Maps[] = [mapsProfile, mapsProfileMemory, mapsSignin, mapsSigninDevices, mapsSigninRules, mapsApprovalRules, mapsAuditLog, mapsAccessAsks, mapsInviteStart];
