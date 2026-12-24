// Is a device still signed in: a live identity session, the device session under it, and the device itself, all for this person. Signing out, a password change, ending a session and removing a
// device each end one of the three.
import type { HostDb } from "./sqlite.ts";

/** `sessionId` narrows the question to that one session. */
export function signedInDevice(db: Pick<HostDb, "all">, person: string, device: string, sessionId?: string): boolean {
  return (
    db.all(
      `SELECT 1 AS ok FROM identity_sessions i JOIN devices_session s ON s.id=i.id JOIN devices_device d ON d.id=s.device_id WHERE i.person_id=? AND i.device_id=? AND i.revoked_at IS NULL AND s.kind='device' AND s.person=i.person_id AND s.device_id=i.device_id AND s.revoked_at IS NULL AND d.person=i.person_id AND d.revokedAt IS NULL AND d.deleted_at IS NULL${sessionId === undefined ? "" : " AND i.id=?"} LIMIT 1`,
      person,
      device,
      ...(sessionId === undefined ? [] : [sessionId]),
    ).length === 1
  );
}
