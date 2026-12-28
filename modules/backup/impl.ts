// backup: handlers, projections and codecs. The host loads this file once the manifest says status live.
// The host calls configureBackup once at boot with the Space's data source, the export sink and the S3 transport (ruling 32: through hostSeams.setBackupHost).
import { configureBackup, handlers } from "./handlers/index.ts";
import { freshStartBackup, freshStartLook } from "./handlers/fresh-start.ts";
import type { BackupCtx, BackupDrivers } from "./handlers/index.ts";

export { handlers, configureBackup };
export { consumers, inline, projections } from "./projections.ts";
export const codecs = {};

/** The loader collects this (ruling 31). The daemon calls setBackupHost with host/src/seams/backup.ts and with null at shutdown. */
export const hostSeams = { setBackupHost: (host: BackupDrivers | null): void => configureBackup(host) };

export const hostCalls = {
  /** The backup before a fresh start, made and checked now: only agents.fresh_start.run may ask (host/src/daemon/consumers.ts). */
  "backup.fresh_start": (ctx: BackupCtx) => freshStartBackup(ctx),
  /** Which backup it would stand on: only the owner's list asks. */
  "backup.fresh_start_look": (ctx: BackupCtx) => freshStartLook(ctx),
};
