// The Websites window on the real product: sites.* for the websites, vault.items.list for the names of keys it may point at.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveMaps } from "../provider/types.ts";

const str = (i: unknown, k: string): string => String((i as Record<string, unknown> | null)?.[k] ?? "");
/** A write goes out with what the window put in, and its answer (done, or waiting for a yes) comes back as it is. */
const asGiven = (i: unknown): unknown => i;
const site = (i: unknown): { siteId: string } => ({ siteId: str(i, "siteId") });

// a key limited to certain addresses says so itself; one with no limit is known only by its name
const forGithub = (name: string, hosts: readonly string[] = []): boolean => (hosts.length ? hosts.some((h) => /(^|\.)github\.com$/i.test(h)) : /github/i.test(name));

export const maps: LiveMaps = {
  get: {
    "sites.list": { cap: "sites.list", input: () => ({ limit: 200 }) },
    "sites.folders": { cap: "files.tree", input: () => ({}) },
    "sites.get": { cap: "sites.get", input: site },
    "sites.versions": { cap: "sites.deployments", input: (i) => ({ ...site(i), limit: 10 }) },
    "sites.domains": { cap: "sites.domains_get", input: site },
    "sites.domain_check": { cap: "sites.domain_check", input: (i) => ({ ...site(i), domain: str(i, "domain") }) },
    "sites.env": { cap: "sites.env_list", input: site },
    "sites.logs": {
      cap: "sites.logs",
      input: (i) => (str(i, "deploymentId") ? { ...site(i), deploymentId: str(i, "deploymentId"), build: true, tail: 200 } : { ...site(i), tail: 200 }),
    },
    "sites.backups": { cap: "sites.backups_list", input: site },
    "sites.backup_download": { cap: "sites.backup_download", input: (i) => ({ ...site(i), backupId: str(i, "backupId") }) },
    "sites.keys": {
      cap: "vault.items.list",
      input: () => ({ limit: 200 }),
      out: (raw) => (raw as CapMap["vault.items.list"]["out"]).items.map((k) => ({ handle: k.handle, name: k.name, github: forGithub(k.name, (k as { allowedHosts?: string[] }).allowedHosts) })),
    },
  },
  act: {
    // a website made from this computer puts its files in Files first
    "files.place.newFolder": { cap: "files.folder.create", input: asGiven },
    "files.place.create": { cap: "files.create", input: asGiven },
    "files.place.uploadUrl": { cap: "files.upload_url", input: asGiven },
    "sites.create": { cap: "sites.create", input: asGiven },
    "sites.deploy": { cap: "sites.deploy", input: asGiven },
    "sites.cancel": { cap: "sites.deploy_cancel", input: asGiven },
    "sites.rollback": { cap: "sites.rollback", input: asGiven },
    "sites.publish": { cap: "sites.publish", input: asGiven },
    "sites.promote": { cap: "sites.promote", input: asGiven },
    "sites.stop": { cap: "sites.stop", input: asGiven },
    "sites.update": { cap: "sites.update", input: asGiven },
    "sites.domain_add": { cap: "sites.domain_add", input: asGiven },
    "sites.env_set": { cap: "sites.env_set", input: asGiven },
    "sites.password_set": { cap: "sites.password_set", input: asGiven },
    "sites.addon_add": { cap: "sites.addon_add", input: asGiven },
    "sites.backup_create": { cap: "sites.backup_create", input: asGiven },
    "sites.backup_pin": { cap: "sites.backup_pin", input: asGiven },
    "sites.backup_delete": { cap: "sites.backup_delete", input: asGiven },
    "sites.backup_restore": { cap: "sites.backup_restore", input: asGiven },
  },
};
