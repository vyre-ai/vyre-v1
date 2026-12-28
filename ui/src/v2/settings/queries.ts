// Every piece of data the Settings surface reads and every action it takes, as typed names (surface contract, BUILD-2.0-SURFACE-LANES.md).
// A read is `ctx.data.get(name)`; an action is `ctx.data.act(name, input)`. The surface calls nothing else.
import type { SettingsLoad } from "./sample.ts";
import type { SysLoad } from "./sys-sample.ts";
import type { UsageWeek } from "./usage.ts";

export type Queries = {
  /** The whole Settings page: servers, storage, services, AI accounts, people, roles, approvals, keys, teams, menu choices and what each currently is. */
  "settings.load": { in: void; out: SettingsLoad };
  /** AI accounts, devices and the Network key, what is kept, the running light, the box image. */
  "sys.load": { in: void; out: SysLoad };
  /** The week's real spend by project and tool, subscriptions without dollars, then the person's own time (L59). */
  "usage.week": { in: void; out: UsageWeek };
  /** Whether this person may give a key to the whole company. */
  "settings.may-share": { in: void; out: { mayShare: boolean; spaceKeyId: string } };
  "sys.may-share": { in: void; out: { mayShare: boolean; spaceKeyId: string } };
  "sys.talk": { in: void; out: { provider: string; source: string; spaceOn: boolean; mayManage: boolean } };
};

/** What the person did. Each is also told to the shell as onAction, with the same payload. */
export type SettingsAction =
  | { type: "page"; id: string }
  | { type: "set"; id: string; value: unknown }
  | { type: "main" | "removed" | "approved" | "created" | "tested" | "added" | "connected" | "renewed" | "disconnected" | "allowed" | "key-made" | "key-revoked" | "copied" | "member-removed" | "team-made" | "export-started"; id: string }
  | { type: "invited" }
  | { type: "away"; on: boolean; since: string };

export type SysAction =
  | { type: "order"; ids: string[] }
  | { type: "added" | "test" | "way"; id: string }
  | { type: "erase"; name: string }
  | { type: "export" | "report" | "rollback" | "update" };

export type Actions = {
  [K in SettingsAction as `settings.${K["type"]}`]: { in: K; out: void };
} & {
  [K in SysAction as `sys.${K["type"]}`]: { in: K; out: void };
} & {
  /** Copy text for the person (the address, a key name they asked to copy). The surface never touches the clipboard itself. */
  "settings.clipboard": { in: { text: string }; out: void };
  "sys.clipboard": { in: { text: string }; out: void };
};
