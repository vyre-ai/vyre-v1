// What the Websites window reads. The shapes are the product's own.
import type { CapMap } from "../../../../generated/types.ts";

export type Site = CapMap["sites.get"]["out"]["site"];
export type SiteList = { sites: Site[] };
export type Version = CapMap["sites.deployments"]["out"]["deployments"][number];
export type Versions = { deployments: Version[] };
export type Domain = CapMap["sites.domains_get"]["out"]["domains"][number];
export type Domains = { domains: Domain[] };
export type DomainState = CapMap["sites.domain_check"]["out"];
export type EnvList = CapMap["sites.env_list"]["out"];
export type EnvRow = EnvList["entries"][number];
export type EnvEntry = CapMap["sites.env_set"]["in"]["entries"][number];
export type Backups = CapMap["sites.backups_list"]["out"];
export type Backup = Backups["backups"][number];
export type Logs = { lines: string[] };
/** `github` marks a key that can open a GitHub project. */
export type VaultKey = { handle: string; name: string; github?: boolean };
