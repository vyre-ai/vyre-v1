# mounts.get

Read one mount: state, lag, pending changes and conflicts (the sync line of a folder)

| | |
|---|---|
| Module | mounts |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/mounts/get |
| MCP tool | mounts_get (files) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  mountId: string;
};
```

## Output

```ts
type Out = {
  mount: {
    mountId: string;
    folderId: string;
    kind: "google_drive" | "sharepoint" | "onedrive" | "dropbox" | "local" | "github";
    provider: string;
    ref?: string;
    name: string;
    state: "idle" | "syncing" | "paused" | "failing" | "device_offline";
    mode: "server_copy" | "live_only";
    reviewChanges: boolean;
    lagSeconds?: number;
    lastSyncAt?: number;
    pendingChanges: number;
    conflicts: number;
    readOnly: boolean;
    twoWayOffer?: boolean;
    scanned?: number;
    fromDevice?: string;
    localPath?: string;
    error?: string;
    skippedCount?: number;
    skipped?: Array<{
        name: string;
        reason: string;
      }>;
    live?: boolean;
    liveVia?: "push" | "poll";
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "mountId": "mnt_a1b2c3"
  },
  "output": {
    "mount": {
      "conflicts": 1,
      "error": "example",
      "folderId": "fld_a1b2c3",
      "fromDevice": "Ilian's MacBook",
      "kind": "google_drive",
      "lagSeconds": 1,
      "lastSyncAt": 1760000000000,
      "live": true,
      "liveVia": "push",
      "localPath": "example",
      "mode": "server_copy",
      "mountId": "mnt_a1b2c3",
      "name": "example",
      "pendingChanges": 1,
      "provider": "Google Drive",
      "readOnly": true,
      "ref": "example",
      "reviewChanges": true,
      "scanned": 1,
      "skipped": [
        {
          "name": "example",
          "reason": "example"
        }
      ],
      "skippedCount": 1,
      "state": "idle",
      "twoWayOffer": true
    }
  }
}
```
