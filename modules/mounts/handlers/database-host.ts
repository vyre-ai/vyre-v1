// What the host hands the database drive (ruling 31): the slot the Vault fills with a connection address, taken once, and the way a connection is opened (tests give their own).
import { pgOpen, parsePgAddress } from "../../../lib/pg-client.ts";
import type { PgAddress, PgConn } from "../../../lib/pg-client.ts";

export interface DatabaseDrivers {
  takeAddress(ref: string): string | undefined;
  open(address: PgAddress, options: { readOnly: boolean; timeoutMs: number }): Promise<PgConn>;
  parse(url: string): PgAddress;
}

let drivers: DatabaseDrivers | null = null;

export function configureDatabases(d: (Pick<DatabaseDrivers, "takeAddress"> & Partial<DatabaseDrivers>) | null): void {
  drivers = d === null ? null : { open: pgOpen, parse: parsePgAddress, ...d };
}

export function databaseDrivers(): DatabaseDrivers | null {
  return drivers;
}
