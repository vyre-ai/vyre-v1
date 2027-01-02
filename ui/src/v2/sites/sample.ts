// The sample set: what the harness shows with nothing behind it. It is never used on a real Space.
import type { SampleSet } from "../provider/types.ts";
import type { Backup, Domain, EnvEntry, EnvRow, Site, Version } from "./queries.ts";

const AT = Date.UTC(2026, 11, 16, 14, 0);
const base = { kind: "site" as const, owner: "usr_you", deployed: true, source: { repo: "harbor/website", branch: "main" } };
const sites: Site[] = [
  { ...base, siteId: "sit_a", name: "Harbor website", addons: [{ kind: "postgres", state: "ready", envName: "DATABASE_URL" }], state: "ready", live: true, access: "public", url: "https://harbor.example" },
  { ...base, siteId: "sit_b", name: "Client portal with a rather long name to see how it wraps", state: "failed", live: false, access: "space", url: "https://portal.harbor.example" },
  { ...base, siteId: "sit_c", name: "Price list", state: "stopped", live: false, access: "space" },
];
const version = (siteId: string, n: string, more: Partial<Version>): Version => ({ deploymentId: `dpl_${n}`, siteId, env: "production", state: "ready", at: AT, ...more });
const versions: Record<string, Version[]> = {
  sit_a: [version("sit_a", "2", { message: "New opening hours", current: true }), version("sit_a", "1", { message: "First version", at: AT - 86_400_000 })],
  sit_b: [version("sit_b", "3", { message: "Add sign in", state: "failed", problem: "It stopped because DATABASE_URL is not set." })],
  sit_c: [],
};
const domains: Record<string, Domain[]> = { sit_a: [{ domain: "www.harbor.example", dnsOk: true, certificate: "issued" }], sit_b: [], sit_c: [] };
const env: Record<string, EnvRow[]> = { sit_a: [{ name: "CONTACT_EMAIL", vaultName: "", injected: true, kind: "plain", value: "hello@harbor.example", scope: "production" }], sit_b: [], sit_c: [] };

let backupNo = 2;
const backups: Record<string, Backup[]> = {
  sit_a: [{ backupId: "bkp_2", siteId: "sit_a", state: "ready", by: "schedule", at: AT, bytes: 1_200_000 }],
};

const id = (i: unknown): string => (i as { siteId: string }).siteId;
const find = (i: unknown): Site => sites.find((s) => s.siteId === id(i))!;
const set = (i: unknown, more: Partial<Site>): { site: Site } => ({ site: Object.assign(find(i), more) });
const records = [{ type: "CNAME" as const, name: "shop", value: "sites.harbor.example" }];

export const sample: SampleSet = {
  "sites.list": () => ({ sites }),
  "sites.backups": (i: unknown) => ({ hasDatabase: !!find(i).addons?.length, database: { bytes: 8_400_000 }, backups: backups[id(i)] ?? [] }),
  "sites.backup_download": () => ({ files: [] }),
  "sites.addon_add": (i: unknown) => ({ addon: set(i, { addons: [{ kind: "postgres", state: "ready", envName: "DATABASE_URL" }] }).site.addons![0] }),
  "sites.backup_create": (i: unknown) => {
    const made: Backup = { backupId: `bkp_${++backupNo}`, siteId: id(i), state: "ready", by: "person", at: AT, bytes: 1_200_000 };
    (backups[id(i)] ??= []).unshift(made);
    return { backup: made };
  },
  "sites.backup_pin": (i: unknown) => {
    const b = (backups[id(i)] ?? []).find((x) => x.backupId === (i as { backupId: string }).backupId)!;
    b.pinned = (i as { pinned: boolean }).pinned;
    return { backup: b };
  },
  "sites.backup_delete": (i: unknown) => {
    backups[id(i)] = (backups[id(i)] ?? []).filter((x) => x.backupId !== (i as { backupId: string }).backupId);
    return { removed: true };
  },
  "sites.backup_restore": { ok: true, detail: "The database is back as that backup had it." },
  "sites.get": (i: unknown) => ({ site: find(i) }),
  "sites.versions": (i: unknown) => ({ deployments: versions[id(i)] ?? [] }),
  "sites.domains": (i: unknown) => ({ domains: domains[id(i)] ?? [] }),
  "sites.domain_check": (i: unknown) => ({ domain: (i as { domain: string }).domain, records, state: "waiting_dns" }),
  "sites.env": (i: unknown) => ({ entries: env[id(i)] ?? [], wanted: id(i) === "sit_b" ? ["DATABASE_URL"] : [] }),
  "sites.logs": { lines: ["Fetching the code", "Building", "Listening on port 3000"] },
  "sites.keys": [{ handle: "#GitHub", name: "GitHub token", github: true }, { handle: "#Database", name: "Database address" }],
  "sites.create": (i: unknown) => {
    const x = i as { name: string; source: Site["source"] };
    const made: Site = { siteId: `sit_${sites.length}`, name: x.name, kind: "site", owner: "usr_you", state: "queued", live: false, access: "space", source: x.source! };
    sites.unshift(made);
    versions[made.siteId] = [];
    return { site: made };
  },
  "sites.deploy": (i: unknown) => {
    const list = (versions[id(i)] ??= []);
    for (const v of list) delete v.current;
    list.unshift(version(id(i), String(list.length + 4), { message: "Latest version", current: true }));
    set(i, { state: "ready", live: true });
    return { deployment: list[0] };
  },
  "sites.cancel": () => ({ ok: true }),
  "sites.rollback": (i: unknown) => {
    for (const v of versions[id(i)] ?? []) {
      if (v.deploymentId === (i as { toDeploymentId: string }).toDeploymentId) v.current = true;
      else delete v.current;
    }
    return { ok: true };
  },
  "sites.publish": (i: unknown) => set(i, { live: true, state: "ready" }),
  "sites.promote": (i: unknown) => set(i, { live: true, state: "ready" }),
  "sites.stop": (i: unknown) => set(i, { live: false, state: "stopped" }),
  "sites.update": (i: unknown) => set(i, { access: (i as { access: NonNullable<Site["access"]> }).access }),
  "sites.domain_add": (i: unknown) => {
    const domain = (i as { domain: string }).domain;
    (domains[id(i)] ??= []).push({ domain, dnsOk: false, certificate: "pending" });
    return { domain, records, state: "waiting_dns" };
  },
  "sites.env_set": (i: unknown) => {
    env[id(i)] = (i as { entries: EnvEntry[] }).entries.map((e) => ({
      name: e.name,
      vaultName: e.vaultHandle ?? "",
      injected: false,
      kind: e.vaultHandle ? "secret" : "plain",
      ...(e.value === undefined ? {} : { value: e.value }),
      scope: e.scope ?? "production",
    }));
    return { ok: true };
  },
  "sites.password_set": (i: unknown) => {
    set(i, { passwordSet: true });
    return { ok: true };
  },
};
