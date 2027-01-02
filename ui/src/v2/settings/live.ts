// Settings on the real product: each query and action of queries.ts mapped to the capability that answers it (ui/src/v2/provider/types.ts LiveMaps).
// The live provider never answers from a sample: a name with no map here reads null or rejects, and is listed in GAPS.md. The surface holds no token and no sign-in logic: the AI sign-in is
// the capabilities the app's own flow calls (providers.subscription_start and providers.subscription_complete), and a key goes once to providers.add.
import { careMaps } from "./computers-care.ts";
import { servicesMaps } from "./services.ts";
import type { LiveMap, LiveMaps } from "../provider/types.ts";
import { accountsFromProviders, usageFromProviders } from "./overlay.ts";
import { inviteLink } from "./people-words.ts";
import { draftInvites } from "../../invite-link.ts";
import { OWN_MAPS } from "./own-list.ts";
import { signinMaps } from "../aisignin/maps.ts";
import { networkMaps } from "./network.ts";
import { privacyMaps } from "./privacy.ts";
import { messagingMaps } from "./messaging.ts";
import { numberMaps } from "./numbers.ts";
import { speedMaps } from "./speed.ts";

const KEY_PROVIDER: Record<string, string> = { Anthropic: "anthropic", OpenAI: "openai", Google: "google", xAI: "xai", OpenRouter: "openrouter" };
/** The provider keys of the sign-in buttons (SIGNIN_BUTTONS in apps/app/src/ai-signin/flow.ts), by the name the page shows. */
const SIGNIN_KEY: Record<string, string> = { Anthropic: "claude-code", Claude: "claude-code", claude: "claude-code", OpenAI: "codex", ChatGPT: "codex", chatgpt: "codex", xAI: "grok", Grok: "grok" };
/** What a key's first letters say it is (apps/app/src/ai-signin/key-prefix.ts, most specific first). */
const PREFIX: readonly [string, string][] = [["sk-ant-", "anthropic"], ["sk-or-", "openrouter"], ["xai-", "xai"], ["AIza", "google"], ["sk-", "openai"]];

type In = Record<string, unknown>;
const asIn = (i: unknown): In => (i && typeof i === "object" ? (i as In) : {});

export const addKey = (i: unknown): unknown => {
  const x = asIn(i);
  const apiKey = String(x.key ?? "");
  const providerKey = KEY_PROVIDER[String(x.provider ?? "")] ?? PREFIX.find(([p]) => apiKey.trim().startsWith(p))?.[1] ?? "";
  return { providerKey, connection: "api_key", apiKey, scope: "mine", idempotencyKey: String(x.idempotencyKey ?? "") };
};
/** An OpenAI-compatible endpoint is registered and connected through the existing custom endpoint step; a local model is a plain local_model account with an address and no key. */
const addCustom = (i: unknown): unknown => {
  const x = asIn(i);
  const key = String(x.key ?? "").trim();
  return { name: String(x.name ?? "Compatible endpoint"), baseUrl: String(x.address ?? ""), ...(key ? { apiKey: key } : {}), scope: "mine", idempotencyKey: String(x.idempotencyKey ?? "") };
};
const addLocal = (i: unknown): unknown => {
  const x = asIn(i);
  return { providerKey: "local", connection: "local_model", address: String(x.address ?? ""), scope: "mine", idempotencyKey: String(x.idempotencyKey ?? "") };
};

/** A key for everyone goes to the company key, which every member and agent runs on. */
const addKeyEveryone = (i: unknown): unknown => { const x = addKey(i) as In; return { providerKey: x.providerKey, apiKey: x.apiKey, idempotencyKey: x.idempotencyKey }; };
const mayShare: LiveMap = { cap: "providers.space_key.get", input: () => ({}), out: (a) => { const k = asIn(a); return { mayShare: k.mayManage === true, spaceKeyId: typeof k.providerId === "string" ? k.providerId : "" }; } };
const share: LiveMap = { cap: "providers.set_space_use", input: (i) => { const x = asIn(i); return { providerId: String(x.providerId ?? ""), allow: x.allow === true }; } };

/** The most rows the server gives at once, from where the last answer stopped. */
const wholeList = (i: unknown): { limit: number; cursor?: string } => { const c = asIn(i).cursor; return { limit: 500, ...(c ? { cursor: String(c) } : {}) }; };

const signInStart: LiveMap = {
  cap: "providers.subscription_start",
  input: (i) => { const x = asIn(i); return { providerKey: SIGNIN_KEY[String(x.provider ?? "")] ?? String(x.provider ?? ""), idempotencyKey: String(x.idempotencyKey ?? "") }; },
  out: (a) => { const f = asIn(a); return { flowId: f.flowId, url: f.url, userCode: f.userCode, needsCode: f.needsCode === true }; },
};

const talkKey = (i: unknown) => { const x = asIn(i); return { provider: String(x.provider ?? ""), fields: [{ key: "api_key", value: String(x.key ?? ""), secret: true }], idempotencyKey: String(x.idempotencyKey ?? "") }; };

export const maps: LiveMaps = {
  get: {
    ...careMaps.get, ...servicesMaps.get, ...networkMaps.get, ...privacyMaps.get, ...messagingMaps.get, ...speedMaps.get, ...numberMaps.get,
    "settings.look": { cap: "settings.get", input: () => ({ key: "appearance.look" }) },
    "settings.phone": { cap: "network.phone", input: () => ({}) },
    ...Object.assign({}, ...OWN_MAPS.map((m) => m.get)),
    "settings.providers": { cap: "providers.list" },
    "settings.chats": { cap: "threads.list", input: () => ({ kind: ["chat"], order: "latest", limit: 200 }) },
    "settings.test-account": { cap: "providers.test", input: (i) => ({ providerId: String(asIn(i).providerId ?? "") }) },
    "settings.may-share": mayShare,
    "sys.may-share": mayShare,
    "sys.accounts": { cap: "providers.list", out: (a) => accountsFromProviders(a) },
    "sys.talk": { cap: "talk.status", input: () => ({}) },
    "ai.defaults": { cap: "engine.defaults.get", input: () => ({}) },
    "ai.mine": { cap: "engine.my_ai", input: () => ({}) },
    "settings.disk": { cap: "health.disk_space", input: () => ({}) },
    "ai.last-pick": { cap: "engine.last_pick.get", input: () => ({}) },
    "ai.models": { cap: "engine.models.list", input: () => ({}) },
    "ai.accounts": { cap: "engine.accounts.list", input: () => ({}) },
    "ai.providers": { cap: "engine.providers.list", input: () => ({}) },
    "ai.policy": { cap: "engine.policy.get", input: () => ({}) },
    "ai.prefs": { cap: "settings.list", input: () => ({}) },
    "ai.space-row": { cap: "settings.get", input: (i) => ({ key: String(asIn(i).key ?? "") }) },
    "ai.usage": { cap: "engine.usage.query" },
    "settings.people": { cap: "access.principals.list", input: (i) => ({ kind: "person", status: "active", ...wholeList(i) }) },
    "settings.devices": { cap: "devices.list", input: (i) => ({ person: asIn(i).person, limit: 500 }) },
    "settings.reset-preview": { cap: "identity.reset_preview" },
    "settings.check-projects": { cap: "projects.list", input: () => ({ limit: 500 }) },
    "settings.check": { cap: "access.check", input: (i) => i },
    "settings.grants": { cap: "access.grants.list", input: (i) => ({ ...asIn(i), limit: 200 }) },
    "settings.roles": { cap: "access.roles.list", input: () => ({ limit: 500 }) },
    "settings.teams": { cap: "access.groups.list", input: () => ({ limit: 500 }) },
    "settings.computers": { cap: "network.servers", input: () => ({}) },
    "settings.peers": { cap: "network.peers", input: () => ({}) },
    "settings.tools": { cap: "mcp.connected.list", input: () => ({}) },
    "settings.tool-activity": { cap: "mcp.activity.list", input: (i) => ({ agentId: String(asIn(i).agentId ?? ""), limit: 5 }) },
    "settings.retention": { cap: "governance.retention.get", input: () => ({}) },
    "settings.retention-jobs": { cap: "governance.jobs.list", input: () => ({}) },
    "settings.record-types": { cap: "schema.describe", input: () => ({}) },
    "settings.holds": { cap: "governance.holds.list", input: (i) => ({ limit: 100, ...(asIn(i).cursor ? { cursor: String(asIn(i).cursor) } : {}) }) },
    "settings.search": { cap: "search.query", input: (i) => ({ q: String(asIn(i).q ?? ""), types: ["person", "file", "channel", "chat"], mode: "keyword", limit: 20 }) },
    "settings.folder-search": { cap: "files.folder.search", input: (i) => ({ q: String(asIn(i).q ?? ""), scope: "folders", limit: 20 }) },
    "settings.erasures": { cap: "governance.erase.list", input: (i) => ({ limit: 20, ...(asIn(i).cursor ? { cursor: String(asIn(i).cursor) } : {}) }) },
    "settings.run": { cap: "runs.get", input: (i) => ({ runId: String(asIn(i).runId ?? "") }) },
    "settings.fresh-preview": { cap: "agents.fresh_start.preview", input: () => ({}) },
    "settings.cloud-mounts": { cap: "mounts.list", input: () => ({}) },
    "settings.cloud-accounts": { cap: "connections.list", input: (i) => ({ connector: String(asIn(i).connector), whose: "all", limit: 20 }) },
    "settings.cloud-dropbox": { cap: "dropbox.account.list", input: () => ({}) },
    "settings.cloud-browse": { cap: "mounts.browse", input: (i) => { const x = asIn(i); return { kind: String(x.kind), connectionId: String(x.connectionId), ...(x.parent ? { parent: String(x.parent) } : {}), ...(x.cursor ? { cursor: String(x.cursor) } : {}), limit: 50 }; } },
    "settings.cloud-roots": { cap: "files.tree", input: () => ({}) },
    "settings.backup-config": { cap: "backup.config_get", input: () => ({}) },
    "settings.backups": { cap: "backup.list", input: (i) => ({ limit: Number(asIn(i).limit) || 5 }) },
    "settings.backup-preview": { cap: "backup.restore_preview", input: (i) => ({ backupId: String(asIn(i).backupId ?? "") }) },
    "settings.backup-encrypt-now": { cap: "settings.get", input: () => ({ key: "backup.encrypt" }) },
    "settings.space-owner": { cap: "spaces.get", input: () => ({}) },
    "settings.space-image": { cap: "spaces.image", input: () => ({}) },
    "settings.export-status": { cap: "backup.export_status", input: (i) => ({ runId: String(asIn(i).runId ?? "") }) },
    "settings.export-file": { cap: "files.get", input: (i) => ({ fileId: String(asIn(i).fileId ?? "") }) },
    "settings.export-bytes": { cap: "files.read", input: (i) => { const x = asIn(i); return { fileId: String(x.fileId ?? ""), as: "base64", offset: Number(x.offset) || 0, length: Number(x.length) || 0 }; } },
    "settings.whoami": { cap: "identity.whoami", input: () => ({}) },
    "settings.spend": { cap: "engine.spend.get", input: () => ({ scope: "space" }) },
    "settings.invites": { cap: "members.invites.list", input: (i) => ({ state: "open", ...wholeList(i) }) },
    "settings.join-link": { cap: "members.join_link.get", input: () => ({}) },
    "settings.asking": { cap: "members.join_requests.list", input: (i) => ({ state: "waiting", ...wholeList(i) }) },
    "settings.removal": { cap: "members.remove_preview" },
    "settings.mailbox": {
      cap: "mail.mailbox.list",
      input: () => ({ scope: "mine" }),
      out: (a) => { const box = ((asIn(a).mailboxes as { id: string; state: string }[] | undefined) ?? []).find((b) => b.state === "syncing"); return box ? { mailboxId: box.id } : null; },
    },
    "settings.agents": { cap: "access.principals.list", input: () => ({ kind: "agent", status: "active" }) },
    "settings.away": { cap: "notifications.away.get", input: () => ({}) },
    "settings.notify-kinds": { cap: "notifications.kinds.list", input: () => ({}) },
    "settings.notify-rows": { cap: "settings.list", input: () => ({ page: "notifications" }) },
    "settings.notify-mutes": { cap: "notifications.mute.list", input: () => ({}) },
    "settings.notify-space": { cap: "spaces.switcher", input: () => ({}) },
    "settings.chats-space": { cap: "sessions.list", input: () => ({ limit: 1 }) },
    "settings.chats-size": { cap: "engine.chats.size", input: () => ({}) },
    "settings.chats-days": { cap: "settings.get", input: () => ({ key: "engine.chat_tool_days" }) },
    "settings.checkpoint": { cap: "engine.checkpoint.get", input: () => ({}) },
    "settings.projects": { cap: "projects.list", input: () => ({ mine: true }) },
    "settings.license": { cap: "license.status", input: () => ({}) },
    "settings.github": { cap: "github.me.status", input: () => ({}) },
    "settings.github-own": { cap: "github.me.own.get", input: () => ({}) },
    "settings.github-reach": { cap: "github.me.reach", input: () => ({}) },
    "settings.github-policy": { cap: "github.me.policy.get", input: () => ({}) },
    "settings.github-usage": { cap: "github.me.usage", input: () => ({}) },
    "usage.week": { cap: "providers.list", out: (a) => usageFromProviders(a) },
    "sys.sign-in.check": {
      cap: "providers.subscription_complete",
      input: (i) => { const x = asIn(i); return { flowId: x.flowId, ...(x.code ? { code: x.code } : {}) }; },
      out: (a) => (asIn(a).provider ? { state: "done" } : { state: "waiting" }),
    },
  },
  act: {
    "settings.phone-claim": { cap: "network.phone_claim" },
    "settings.phone-release": { cap: "network.phone_release" },
    ...careMaps.act,
    ...servicesMaps.act,
    ...networkMaps.act,
    ...privacyMaps.act,
    ...messagingMaps.act,
    ...numberMaps.act,
    "settings.space-set": { cap: "spaces.update" },
    "settings.space-folder": { cap: "files.resolve" },
    "settings.space-picture-file": { cap: "files.create" },
    "settings.space-zone": { cap: "spaces.timezone.set" },
    "settings.space-address": { cap: "spaces.switch_address" },
    ...Object.assign({}, ...OWN_MAPS.map((m) => m.act)),
    ...signinMaps,
    "settings.spend-caps": { cap: "engine.spend.caps.set" },
    "settings.spend-pause": { cap: "engine.spend.pause_all" },
    "settings.spend-resume": { cap: "engine.spend.resume_all" },
    "settings.spend-raise": { cap: "engine.spend.raise" },
    "sys.sign-in": signInStart,
    "settings.invite": { cap: "members.invites.create", out: (a) => ({ link: inviteLink(String(asIn(a).link ?? "")), id: String(asIn(asIn(a).invite).id ?? "") }) },
    "settings.join-on": { cap: "members.join_link.create" },
    "settings.join-off": { cap: "members.join_link.disable", input: () => ({}) },
    "settings.join-new": { cap: "members.join_link.rotate", input: () => ({}) },
    "settings.join-allow": { cap: "members.join_requests.approve", out: (a) => ({ link: inviteLink(String(asIn(a).link ?? "")) }) },
    "settings.join-deny": { cap: "members.join_requests.decline" },
    "settings.invite-revoke": { cap: "members.invites.revoke" },
    "settings.invite-mail": {
      cap: "mail.send",
      input: (i) => {
        const x = asIn(i);
        const [d] = draftInvites([{ email: String(x.to), link: String(x.link) }], new Map(), String(x.by), String(x.space));
        return { mailboxId: x.mailboxId, to: [{ address: d!.to }], subject: d!.subject, text: d!.text, idempotencyKey: x.idempotencyKey };
      },
    },
    "settings.device-revoke": { cap: "devices.revoke" },
    "settings.reset-start": { cap: "identity.reset_start" },
    "settings.share": { cap: "access.share" },
    "settings.unshare": { cap: "access.unshare" },
    "settings.role-assign": { cap: "access.roles.assign" },
    "settings.role-unassign": { cap: "access.roles.unassign" },
    "settings.role-preview": { cap: "access.roles.preview" },
    "settings.role-apply": { cap: "access.roles.apply" },
    "settings.role-create": { cap: "access.roles.create" },
    "settings.role-update": { cap: "access.roles.update" },
    "settings.role-delete": { cap: "access.roles.delete" },
    "settings.team-create": { cap: "access.groups.create" },
    "settings.team-add": { cap: "access.groups.add_member" },
    "settings.team-remove": { cap: "access.groups.remove_member" },
    "settings.team-update": { cap: "access.groups.update" },
    "settings.team-delete": { cap: "access.groups.delete" },
    "settings.retention-set": { cap: "governance.retention.set" },
    "settings.retention-reset": { cap: "governance.retention.reset" },
    "settings.retention-run": { cap: "governance.jobs.run_now" },
    "settings.hold-place": { cap: "governance.holds.place" },
    "settings.hold-release": { cap: "governance.holds.release" },
    "settings.erase-find": { cap: "governance.erase.find" },
    "settings.erase-apply": { cap: "governance.erase.apply" },
    "settings.fresh-run": { cap: "agents.fresh_start.run" },
    "settings.backup-run": { cap: "backup.run" },
    "settings.away-set": { cap: "notifications.away.set", input: () => ({}) },
    "settings.notify-level": { cap: "notifications.kind.set_level" },
    "settings.notify-set": { cap: "settings.set" },
    "settings.notify-unmute": { cap: "notifications.mute.clear" },
    "settings.cloud-add": { cap: "mounts.add" },
    "settings.backup-save": { cap: "backup.config_set" },
    "settings.backup-check": { cap: "backup.verify" },
    "settings.backup-restore": { cap: "backup.restore" },
    "settings.backup-delete": { cap: "backup.delete" },
    "settings.backup-encrypt": { cap: "settings.set_space" },
    "settings.export-start": { cap: "spaces.export" },
    "settings.computer-code": { cap: "network.server_join_code" },
    "settings.peer-code": { cap: "network.peer_server_code" },
    "settings.peer-remove": { cap: "network.peer_remove" },
    "settings.computer-allow": { cap: "network.server_approve" },
    "settings.computer-deny": { cap: "network.server_decline" },
    "settings.computer-remove": { cap: "network.server_remove" },
    "settings.person-remove": { cap: "members.remove" },
    "settings.ai-key": { cap: "providers.add", input: addKey },
    "settings.ai-custom": { cap: "providers.custom_add", input: addCustom },
    "settings.ai-local": { cap: "providers.add", input: addLocal },
    "settings.ai-key-everyone": { cap: "providers.space_key.set", input: addKeyEveryone },
    "sys.key-add-everyone": { cap: "providers.space_key.set", input: addKeyEveryone },
    "settings.share-account": share,
    "sys.share-account": share,
    "sys.key-add": { cap: "providers.add", input: addKey },
    "sys.talk-key": { cap: "talk.connect", input: talkKey },
    "sys.talk-key-everyone": { cap: "talk.space.connect", input: talkKey },
    "settings.remove-account": { cap: "providers.remove", input: (i) => ({ providerId: String(asIn(i).providerId ?? "") }) },
    "settings.rename-account": { cap: "vault.item.update", input: (i) => { const x = asIn(i); return { itemId: String(x.itemId ?? ""), name: String(x.name ?? "") }; } },
    "settings.rename-space-key": { cap: "providers.space_key.rename", input: (i) => ({ name: String(asIn(i).name ?? "") }) },
    "settings.replace-account-key": { cap: "vault.item.update", input: (i) => { const x = asIn(i); return { itemId: String(x.itemId ?? ""), fieldsSet: [{ key: "api_key", value: String(x.key ?? ""), secret: true }] }; } },
    "settings.replace-account-address": { cap: "vault.item.update", input: (i) => { const x = asIn(i); const key = String(x.key ?? ""); return { itemId: String(x.itemId ?? ""), fieldsSet: [{ key: "address", value: String(x.address ?? ""), secret: false }, ...(key ? [{ key: "api_key", value: key, secret: true }] : [])] }; } },
    "settings.replace-space-key": { cap: "providers.space_key.set", input: (i) => { const x = asIn(i); return { providerKey: String(x.providerKey ?? ""), apiKey: String(x.key ?? ""), idempotencyKey: String(x.idempotencyKey ?? "") }; } },
    "settings.remove-space-key": { cap: "providers.space_key.remove", input: () => ({}) },
    "settings.chats-import": { cap: "sessions.import" },
    "settings.chats-days-set": { cap: "settings.set_space", input: (i) => ({ key: "engine.chat_tool_days", value: Number(asIn(i).value) }) },
    "settings.checkpoint-set": { cap: "engine.checkpoint.set" },
    "settings.away-clear": { cap: "notifications.away.clear", input: () => ({}) },
    "settings.tool-link": { cap: "mcp.connected.link", input: () => ({}) },
    "settings.tool-remove": { cap: "mcp.connected.remove", input: (i) => ({ agentId: String(asIn(i).agentId ?? "") }) },
    "settings.setup-set": { cap: "mcp.setup.set", input: (i) => ({ agentId: String(asIn(i).agentId ?? ""), setup: asIn(i).setup === true }) },
    "settings.github-connect": { cap: "github.me.connect" },
    "settings.github-own-look": { cap: "github.me.own.get", input: () => ({ look: true }) },
    "settings.github-own-set": { cap: "github.me.own.set" },
    "settings.github-complete": { cap: "github.me.complete" },
    "settings.github-policy-set": { cap: "github.me.policy.set" },
    "settings.github-disconnect": { cap: "github.me.disconnect", input: () => ({}) },
    "settings.license-activate": { cap: "license.activate", input: (i) => ({ code: String(asIn(i).code ?? "") }) },
    "settings.file-waiting": { cap: "sessions.file_waiting", input: () => ({}) },
    "settings.license-install": { cap: "license.install", input: (i) => ({ file: String(asIn(i).file ?? "") }) },
    "ai.defaults-set": { cap: "engine.defaults.set" },
    "ai.policy-set": { cap: "engine.policy.set" },
    "ai.keeps": { cap: "providers.set_keeps_nothing" },
    "ai.pref-set": { cap: "settings.set" },
    "ai.space-set": { cap: "settings.set_space" },
    "sys.talk-set": { cap: "talk.configure" },
    "sys.talk-remove": { cap: "talk.disconnect" },
  },
};
